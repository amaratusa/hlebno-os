<?php
declare(strict_types=1);
namespace Hlebno\PhpRuntime;

use DomainException;
use PDO;
use RuntimeException;
use Throwable;

require_once __DIR__.'/StaffAuth.php';

final class OwnerEnrollment
{
    public const COOKIE='__Host-hlebno_owner_setup';
    public const INVITE_SECONDS=1200;
    public const MAX_OTP_ATTEMPTS=6;
    private readonly StaffAuth $auth;

    public function __construct(private readonly PDO $db,private readonly string $key)
    {
        $this->auth=new StaffAuth($db,$key);
    }

    /** CLI-only caller. A live invite never gets silently replaced. No password is generated here. */
    public function arm(string $email,string $inviteDigest,int $now): void
    {
        if (PHP_SAPI!=='cli') throw new RuntimeException('CLI required');
        if (strlen($email)>254||$email!==strtolower($email)||!filter_var($email,FILTER_VALIDATE_EMAIL)
            ||!preg_match('/^[a-f0-9]{64}$/D',$inviteDigest)) throw new DomainException('bad_setup');
        $this->tx(function()use($email,$inviteDigest,$now): void{
            $row=$this->row(true);
            $this->requireNoOwner();
            if ($row&&($row['completed_at']!==null||(int)$row['expires_unix']>$now))
                throw new DomainException('setup_unavailable');
            $q=$this->db->prepare('INSERT INTO hc_owner_enrollment(slot,owner_email,invite_hash,expires_unix)
                VALUES (1,?,?,?) AS next_invite ON DUPLICATE KEY UPDATE owner_email=next_invite.owner_email,
                invite_hash=next_invite.invite_hash,expires_unix=next_invite.expires_unix,
                session_hash=NULL,seed_cipher=NULL,attempts=0,email_binding_at=UTC_TIMESTAMP(6)');
            $q->execute([$email,$inviteDigest,$now+self::INVITE_SECONDS]);
        });
    }

    /** Call only from a protected HTTPS POST, never a page preview or GET request. */
    public function begin(string $invite,int $now): string
    {
        if (!preg_match('/^[a-f0-9]{64}$/D',$invite)) throw new DomainException('setup_unavailable');
        return $this->tx(function()use($invite,$now): string {
            $row=$this->active($now,true);
            if (!is_string($row['invite_hash'])||$row['session_hash']!==null
                ||!hash_equals($row['invite_hash'],hash('sha256',$invite))) throw new DomainException('setup_unavailable');
            $session=bin2hex(random_bytes(32));
            $this->db->prepare('UPDATE hc_owner_enrollment SET invite_hash=NULL,session_hash=?,seed_cipher=? WHERE slot=1')
                ->execute([hash('sha256',$session),$this->auth->sealTotpSeed(random_bytes(20))]);
            return $session;
        });
    }

    public function form(string $session,int $now): array
    {
        $row=$this->session($session,$now,false);
        $seed=$this->unseal($row);
        try {return ['email'=>$row['owner_email'],'secret'=>self::base32($seed),'csrf'=>$this->csrf($session)];}
        finally {sodium_memzero($seed);}
    }

    public function finish(string $session,string $csrf,string $password,string $repeat,string $otp,int $now): void
    {
        if (!hash_equals($this->csrf($session),$csrf)) throw new DomainException('setup_unavailable');
        if (strlen($password)<14||strlen($password)>72||preg_match('/[\x00-\x1f\x7f]/D',$password)||
            !hash_equals($password,$repeat)) throw new DomainException('bad_password');
        $ok=$this->tx(function()use($session,$password,$otp,$now): bool {
            $row=$this->session($session,$now,true);
            $seed=$this->unseal($row);
            $valid=null;
            try {
                if (preg_match('/^[0-9]{6}$/D',$otp)) {
                    $step=intdiv($now,30);
                    foreach ([$step-1,$step,$step+1] as $s) {
                        if ($s>=0&&hash_equals(StaffAuth::codeAtStep($seed,$s),$otp)) {$valid=$s;break;}
                    }
                }
            } finally {sodium_memzero($seed);}
            if ($valid===null) {
                $this->db->exec('UPDATE hc_owner_enrollment SET attempts=attempts+1 WHERE slot=1');
                return false;
            }
            $this->requireNoOwner();
            $id=bin2hex(random_bytes(16));
            $this->db->prepare("INSERT INTO hc_staff(id,role,outlet_id,active) VALUES (?,'OWNER',NULL,1)")->execute([$id]);
            $this->db->prepare('INSERT INTO hc_staff_credential(staff_id,email,password_hash,mfa_ciphertext,last_totp_step)
                VALUES (?,?,?,?,?)')->execute([$id,$row['owner_email'],password_hash($password,PASSWORD_BCRYPT),$row['seed_cipher'],$valid]);
            $this->db->prepare('UPDATE hc_owner_enrollment SET invite_hash=NULL,session_hash=NULL,seed_cipher=NULL,
                owner_staff_id=?,completed_at=UTC_TIMESTAMP(6) WHERE slot=1')->execute([$id]);
            return true;
        });
        if (!$ok) throw new DomainException('bad_otp');
    }

    private function requireNoOwner(): void
    {
        if ($this->db->query("SELECT id FROM hc_staff WHERE role='OWNER' ORDER BY id LIMIT 1 FOR UPDATE")->fetchColumn()) {
            throw new DomainException('setup_unavailable');
        }
    }
    private function csrf(string $session): string
    {
        return hash_hmac('sha256','owner-setup:'.$session,$this->key);
    }
    private function row(bool $lock): ?array
    {
        $row=$this->db->query('SELECT * FROM hc_owner_enrollment WHERE slot=1'.($lock?' FOR UPDATE':''))->fetch(PDO::FETCH_ASSOC);
        return $row?:null;
    }
    private function active(int $now,bool $lock): array
    {
        $row=$this->row($lock);
        if (!$row||$row['completed_at']!==null||(int)$row['expires_unix']<=$now||(int)$row['attempts']>=self::MAX_OTP_ATTEMPTS) {
            throw new DomainException('setup_unavailable');
        }
        return $row;
    }
    private function session(string $cookie,int $now,bool $lock): array
    {
        $row=$this->active($now,$lock);
        if (!preg_match('/^[a-f0-9]{64}$/D',$cookie)||!is_string($row['session_hash'])
            ||!hash_equals($row['session_hash'],hash('sha256',$cookie))) throw new DomainException('setup_unavailable');
        return $row;
    }
    private function unseal(array $row): string
    {
        $n=SODIUM_CRYPTO_SECRETBOX_NONCEBYTES;
        $box=$row['seed_cipher'];
        if (!is_string($box)||strlen($box)!==$n+SODIUM_CRYPTO_SECRETBOX_MACBYTES+20) throw new RuntimeException();
        $seed=sodium_crypto_secretbox_open(substr($box,$n),substr($box,0,$n),$this->key);
        if ($seed===false) throw new RuntimeException();
        return $seed;
    }
    public static function base32(string $bytes): string
    {
        $alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';$out='';$carry=0;$n=0;
        for($i=0;$i<strlen($bytes);$i++) {
            $carry=($carry<<8)|ord($bytes[$i]);$n+=8;
            while ($n>=5) {$n-=5;$out.=$alphabet[($carry>>$n)&31];}
            $carry&=(1<<$n)-1;
        }
        if ($n) $out.=$alphabet[($carry<<(5-$n))&31];
        return $out;
    }
    private function tx(callable $call): mixed
    {
        $this->db->beginTransaction();
        try {$r=$call();$this->db->commit();return $r;}
        catch (Throwable $e) {if ($this->db->inTransaction()) $this->db->rollBack();throw $e;}
    }
}
