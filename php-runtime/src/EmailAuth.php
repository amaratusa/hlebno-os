<?php
declare(strict_types=1);

namespace Hlebno\PhpRuntime;

use DomainException;
use LogicException;
use PDO;
use Throwable;

interface BuyerCodeTransport
{
    // Receives only a validated recipient and short-lived OTP; never log the code.
    public function sendCode(string $email, string $code): void;
}

final class EmailAuth
{
    public const SESSION_COOKIE = '__Host-hlebno_buyer';
    public const SESSION_TTL = 604800;

    public function __construct(
        private readonly PDO $db,
        private readonly BuyerCodeTransport $transport,
        private readonly string $secret,
        private readonly string $policy,
    ) {
        if (strlen($secret) < 32 || !preg_match('/^[A-Za-z0-9._-]{1,40}$/D', $policy)) {
            throw new LogicException('Invalid email auth configuration');
        }
    }

    // Use the peer IP from the web server, not an untrusted forwarded header.
    public function start(string $email, string $peerIp, bool $consent, string $displayedVersion): array
    {
        $email = strtolower(trim($email));
        if (strlen($email) > 254 || !preg_match('/^[!-~]+$/D', $email)
            || !filter_var($email, FILTER_VALIDATE_EMAIL) || !filter_var($peerIp, FILTER_VALIDATE_IP)) {
            throw new DomainException('invalid_contact');
        }
        if (!$consent || !hash_equals($this->policy, $displayedVersion)) {
            throw new DomainException('consent_required');
        }
        $id = bin2hex(random_bytes(16));
        $code = str_pad((string) random_int(0,999999), 6, '0', STR_PAD_LEFT);
        $this->db->beginTransaction();
        try {
            $this->limit('ip:' . bin2hex((string)inet_pton($peerIp)), 20);
            $this->limit('email:' . $email, 4);
            $q = $this->db->prepare('SELECT TIMESTAMPDIFF(SECOND,created_at,UTC_TIMESTAMP(6))
                FROM hc_email_otp WHERE email = ? FOR UPDATE');
            $q->execute([$email]);
            $recent = $q->fetchColumn();
            if ($recent !== false && (int)$recent < 60) throw new DomainException('rate_limited');
            $q = $this->db->prepare('INSERT INTO hc_email_otp
                (email,id,code_mac,consent_version,created_at,expires_at)
                VALUES (?,?,?,?,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6) + INTERVAL 10 MINUTE) AS incoming
                ON DUPLICATE KEY UPDATE id=incoming.id,code_mac=incoming.code_mac,
                consent_version=incoming.consent_version,created_at=incoming.created_at,
                expires_at=incoming.expires_at,attempts=0,consumed_at=NULL');
            $q->execute([$email,$id,$this->mac($id,$code),$this->policy]);
            $this->db->commit();
        } catch (Throwable $e) {
            if ($this->db->inTransaction()) $this->db->rollBack();
            throw $e;
        }
        try {
            $this->transport->sendCode($email, $code);
        } catch (Throwable) {
            // Do not leave a usable challenge if we cannot establish delivery.
            $this->db->prepare('UPDATE hc_email_otp SET consumed_at=UTC_TIMESTAMP(6) WHERE email=? AND id=?')
                ->execute([$email,$id]);
            throw new DomainException('email_unavailable');
        }
        return ['id'=>$id,'expiresIn'=>600];
    }

    // Caller passes token only through Secure+HttpOnly+SameSite cookie, never JSON or URL.
    public function verify(string $id, string $code): array
    {
        if (!preg_match('/^[a-f0-9]{32}$/D', $id) || !preg_match('/^[0-9]{6}$/D', $code)) {
            throw new DomainException('invalid_code');
        }
        $this->db->beginTransaction();
        try {
            $q = $this->db->prepare('SELECT email,code_mac,consent_version,attempts,consumed_at,
                expires_at>UTC_TIMESTAMP(6) AS active FROM hc_email_otp WHERE id=? FOR UPDATE');
            $q->execute([$id]);
            $entry = $q->fetch(PDO::FETCH_ASSOC);
            if (!$entry || $entry['consumed_at'] !== null || !(int)$entry['active'] || (int)$entry['attempts'] >= 5
                || !hash_equals($this->policy,$entry['consent_version'])) {
                throw new DomainException('invalid_code');
            }
            if (!hash_equals($entry['code_mac'],$this->mac($id,$code))) {
                $this->db->prepare('UPDATE hc_email_otp SET attempts=attempts+1 WHERE id=?')->execute([$id]);
                $this->db->commit();
                throw new DomainException('invalid_code');
            }
            $email = $entry['email'];
            $find = $this->db->prepare("SELECT b.id,b.card_number FROM hc_buyer b JOIN hc_buyer_contact c
                ON c.buyer_id=b.id WHERE c.kind='email' AND c.canonical=? FOR UPDATE OF b FOR SHARE OF c");
            $find->execute([$email]);
            $account = $find->fetch(PDO::FETCH_ASSOC);
            if (!$account) {
                $account = ['id'=>bin2hex(random_bytes(16)), 'card_number'=>bin2hex(random_bytes(16))];
                $this->db->prepare('INSERT INTO hc_buyer(id,card_number) VALUES (?,?)')
                    ->execute([$account['id'],$account['card_number']]);
                $this->db->prepare("INSERT INTO hc_buyer_contact(kind,canonical,buyer_id,verified_at)
                    VALUES ('email',?,?,UTC_TIMESTAMP(6))")->execute([$email,$account['id']]);
            }
            $this->db->prepare('INSERT INTO hc_buyer_consent(buyer_id,policy_version,accepted_at)
                VALUES (?,?,UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE accepted_at=accepted_at')
                ->execute([$account['id'],$this->policy]);
            $token = bin2hex(random_bytes(32));
            $this->db->prepare('INSERT INTO hc_buyer_session(token_hash,buyer_id,expires_at)
                VALUES (?,?,UTC_TIMESTAMP(6) + INTERVAL 7 DAY)')->execute([hash('sha256',$token),$account['id']]);
            $this->db->prepare('UPDATE hc_email_otp SET consumed_at=UTC_TIMESTAMP(6) WHERE id=?')->execute([$id]);
            $this->db->commit();
            return ['account'=>$account,'sessionToken'=>$token];
        } catch (Throwable $e) {
            if ($this->db->inTransaction()) $this->db->rollBack();
            throw $e;
        }
    }

    public function sessionAccount(string $token): ?string
    {
        if (!preg_match('/^[a-f0-9]{64}$/D', $token)) return null;
        $q = $this->db->prepare('SELECT buyer_id FROM hc_buyer_session
            WHERE token_hash=? AND expires_at>UTC_TIMESTAMP(6)');
        $q->execute([hash('sha256',$token)]);
        $id = $q->fetchColumn();
        return $id === false ? null : (string)$id;
    }

    public function logout(string $token): void
    {
        if (!preg_match('/^[a-f0-9]{64}$/D',$token)) return;
        $this->db->prepare('DELETE FROM hc_buyer_session WHERE token_hash=?')->execute([hash('sha256',$token)]);
    }

    private function mac(string $id, string $code): string
    {
        return hash_hmac('sha256', 'otp:' . $id . ':' . $code, $this->secret);
    }

    private function limit(string $scope, int $max): void
    {
        $key = hash_hmac('sha256','rate:' . $scope,$this->secret);
        $window = intdiv(time(),3600);
        $this->db->prepare('INSERT INTO hc_auth_rate(scope_key,window_start,hits) VALUES (?,?,1)
            ON DUPLICATE KEY UPDATE hits=hits+1')->execute([$key,$window]);
        $q = $this->db->prepare('SELECT hits FROM hc_auth_rate WHERE scope_key=? AND window_start=? FOR UPDATE');
        $q->execute([$key,$window]);
        if ((int)$q->fetchColumn() > $max) throw new DomainException('rate_limited');
    }
}
