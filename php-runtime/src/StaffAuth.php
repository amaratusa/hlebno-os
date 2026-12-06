<?php
declare(strict_types=1);

namespace Hlebno\PhpRuntime;

use DomainException;
use LogicException;
use PDO;
use Throwable;

final class StaffAuth
{
    public const SESSION_COOKIE = '__Host-hlebno_staff';
    public const SESSION_TTL = 28800;
    // Public, timing-only hash. A nonexistent staff account never authenticates.
    private const DUMMY_HASH = '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2uheWG/igi.';

    public function __construct(private readonly PDO $db,private readonly string $mfaKey)
    {
        if (!extension_loaded('sodium') || strlen($mfaKey)!==SODIUM_CRYPTO_SECRETBOX_KEYBYTES) {
            throw new LogicException('Staff authentication is not configured');
        }
    }

    // Owner enrollment/migration is CLI-only and deliberately not wired to HTTP.
    public function sealTotpSeed(string $seed): string
    {
        if (strlen($seed)<20 || strlen($seed)>64) throw new LogicException('Invalid authenticator seed');
        $nonce=random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);
        return $nonce.sodium_crypto_secretbox($seed,$nonce,$this->mfaKey);
    }

    // Called only by the future closed staff HTTP controller, with trusted peer IP.
    public function login(string $email,string $password,string $otp,string $peerIp,?int $timeForTest=null): string
    {
        $email=strtolower(trim($email));
        if (strlen($email)>254 || !preg_match('/^[!-~]+$/D',$email) || !filter_var($email,FILTER_VALIDATE_EMAIL)
            || strlen($password)<1 || strlen($password)>200 || str_contains($password,chr(0))
            || !filter_var($peerIp,FILTER_VALIDATE_IP)) {
            throw new DomainException('invalid_login');
        }
        $now=$timeForTest??time();
        $this->db->beginTransaction();
        try {
            // Serialize and persist the counters before checking credentials. Never roll back a bad password's counters.
            $ipAllowed=$this->rate('ip:'.bin2hex((string)inet_pton($peerIp)),$now,20);
            $emailAllowed=$this->rate('email:'.$email,$now,6);
            $this->db->commit();
        } catch (Throwable $e) {
            if ($this->db->inTransaction()) $this->db->rollBack();
            throw $e;
        }
        if (!$ipAllowed || !$emailAllowed) throw new DomainException('rate_limited');

        $this->db->beginTransaction();
        try {
            $q=$this->db->prepare("SELECT c.staff_id,c.password_hash,c.mfa_ciphertext,c.last_totp_step
                FROM hc_staff_credential c INNER JOIN hc_staff s ON s.id=c.staff_id
                WHERE c.email=? AND s.active=1 AND s.role IN ('OWNER','CEO','MANAGER') FOR UPDATE");
            $q->execute([$email]);$row=$q->fetch(PDO::FETCH_ASSOC);
            $matches=password_verify($password,$row['password_hash']??self::DUMMY_HASH);
            if (!$row || !$matches || !preg_match('/^[0-9]{6}$/D',$otp)) throw new DomainException('invalid_login');
            $packed=$row['mfa_ciphertext'];
            $n=SODIUM_CRYPTO_SECRETBOX_NONCEBYTES;
            if (!is_string($packed) || strlen($packed)<$n+SODIUM_CRYPTO_SECRETBOX_MACBYTES+20) {
                throw new DomainException('invalid_login');
            }
            $seed=sodium_crypto_secretbox_open(substr($packed,$n),substr($packed,0,$n),$this->mfaKey);
            if ($seed===false) throw new DomainException('invalid_login');
            $step=intdiv($now,30);
            $valid=null;
            foreach ([$step-1,$step,$step+1] as $candidate) {
                if ($candidate>=0 && ($row['last_totp_step']===null || $candidate>(int)$row['last_totp_step'])
                    && hash_equals(self::codeAtStep($seed,$candidate),$otp)) $valid=$candidate;
            }
            sodium_memzero($seed);
            if ($valid===null) throw new DomainException('invalid_login');
            $token=bin2hex(random_bytes(32));
            $this->db->prepare('UPDATE hc_staff_credential SET last_totp_step=? WHERE staff_id=?')
                ->execute([$valid,$row['staff_id']]);
            $this->db->prepare('INSERT INTO hc_staff_session(token_hash,staff_id,expires_at)
                VALUES (?,?,UTC_TIMESTAMP(6)+INTERVAL 8 HOUR)')->execute([hash('sha256',$token),$row['staff_id']]);
            $this->db->commit();
            return $token;
        } catch (Throwable $e) {
            if ($this->db->inTransaction()) $this->db->rollBack();
            throw $e;
        }
    }

    public function logout(string $token): void
    {
        if (!preg_match('/^[a-f0-9]{64}$/D',$token)) return;
        $this->db->prepare('DELETE FROM hc_staff_session WHERE token_hash=?')->execute([hash('sha256',$token)]);
    }

    // RFC 6238 with HMAC-SHA1, 30-second step, six-digit authenticator output.
    public static function codeAtStep(string $seed,int $step): string
    {
        $message=pack('N2',intdiv($step,4294967296),$step%4294967296);
        $hmac=hash_hmac('sha1',$message,$seed,true);
        $offset=ord($hmac[strlen($hmac)-1])&15;
        $number=unpack('N',substr($hmac,$offset,4))[1]&0x7fffffff;
        return str_pad((string)($number%1000000),6,'0',STR_PAD_LEFT);
    }

    private function rate(string $scope,int $now,int $max): bool
    {
        $key=hash_hmac('sha256','staff:' . $scope,$this->mfaKey);
        $window=intdiv($now,900);
        $this->db->prepare('INSERT INTO hc_staff_rate(scope_key,window_start,hits) VALUES (?,?,1)
            ON DUPLICATE KEY UPDATE hits=LEAST(hits+1,65535)')->execute([$key,$window]);
        $q=$this->db->prepare('SELECT hits FROM hc_staff_rate WHERE scope_key=? AND window_start=? FOR UPDATE');
        $q->execute([$key,$window]);
        return (int)$q->fetchColumn()<=$max;
    }
}
