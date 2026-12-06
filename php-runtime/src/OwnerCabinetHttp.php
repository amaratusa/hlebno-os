<?php
declare(strict_types=1);
namespace Hlebno\PhpRuntime;

use PDO;
use InvalidArgumentException;

require_once __DIR__.'/StaffHttp.php';

final class OwnerCabinetHttp
{
    private const READ=['orders','setup'];
    private const WRITE=['status','setup-save','logout'];

    public function __construct(private readonly PDO $db,private readonly StaffHttp $staff,private readonly string $origin)
    {
        if(!preg_match('~^https://[a-z0-9]+(?:[.-][a-z0-9]+)+$~D',$origin))
            throw new InvalidArgumentException('Invalid owner origin');
    }

    public function handle(string $method,string $action,string $host,string $origin,string $site,
        string $type,array $form,string $peer,string $token): array
    {
        if ($host!==parse_url($this->origin,PHP_URL_HOST)||!in_array($action,array_merge(self::READ,self::WRITE),true)) {
            return ['status'=>404,'html'=>'Страница не найдена.'];
        }
        $allowed=in_array($action,self::READ,true)?'GET':'POST';
        if ($method!==$allowed) return ['status'=>405,'allow'=>$allowed,'html'=>'Метод не поддерживается.'];
        if (!$this->eligible($token)) return ['status'=>303,'location'=>'/owner-access.php','html'=>''];
        $result=$this->staff->handle($method,$action,$host,$origin,$site,$type,$form,$peer,$token);
        if (($result['location']??'')==='?action=login') $result['location']='/owner-access.php';
        if ($method==='GET'&&$result['status']===200) {
            $result['html']=str_replace('<main>','<main><p style="color:#f2c187">Рабочий кабинет · публичный приём заказов ещё не включён</p>',$result['html']);
        }
        return $result;
    }

    private function eligible(string $token): bool
    {
        if (!preg_match('/^[a-f0-9]{64}$/D',$token)) return false;
        $q=$this->db->prepare("SELECT 1 FROM hc_staff_session x JOIN hc_staff s ON s.id=x.staff_id
            JOIN hc_owner_enrollment en ON en.owner_staff_id=s.id AND en.completed_at IS NOT NULL
            WHERE x.token_hash=? AND x.expires_at>UTC_TIMESTAMP(6) AND s.active=1 AND s.role='OWNER'");
        $q->execute([hash('sha256',$token)]);
        return (bool)$q->fetchColumn();
    }
}
