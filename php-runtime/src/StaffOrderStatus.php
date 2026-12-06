<?php
declare(strict_types=1);
namespace Hlebno\PhpRuntime;

use DomainException;
use PDO;
use Throwable;

final class StaffOrderStatus
{
    private const TRANSITIONS=[
        'NEW'=>['ACCEPTED','CANCELLED'],
        'ACCEPTED'=>['READY','CANCELLED'],
        'READY'=>['COMPLETED','CANCELLED'],
        'COMPLETED'=>[],
        'CANCELLED'=>[],
    ];

    public function __construct(private readonly PDO $db) {}

    public static function allowed(string $status): array
    {
        return self::TRANSITIONS[$status]??[];
    }

    /** The current session, active employee and order scope are checked inside the same transaction. */
    public function change(string $token,string $number,string $expected,string $next): void
    {
        if (!preg_match('/^[a-f0-9]{64}$/D',$token)) throw new DomainException('staff_required');
        if (!preg_match('/^[1-9][0-9]{0,18}$/D',$number) ||
            (strlen($number)===19&&strcmp($number,'9223372036854775807')>0) ||
            !in_array($next,self::TRANSITIONS[$expected]??[],true)) throw new DomainException('bad_transition');

        $this->db->beginTransaction();
        try {
            $stmt=$this->db->prepare("SELECT ord.status,st.id AS actor
                FROM hc_order ord
                JOIN hc_staff_session sess ON sess.token_hash=? AND sess.expires_at>UTC_TIMESTAMP(6)
                JOIN hc_staff st ON st.id=sess.staff_id AND st.active=TRUE
                WHERE ord.number=?
                  AND (st.role='OWNER' OR (st.role='MANAGER' AND st.outlet_id=ord.outlet_id))
                FOR UPDATE");
            $stmt->execute([hash('sha256',$token),$number]);$row=$stmt->fetch(PDO::FETCH_ASSOC);
            if (!$row) throw new DomainException('order_unavailable');
            if ($row['status']!==$expected) throw new DomainException('stale_transition');
            $update=$this->db->prepare('UPDATE hc_order SET status=? WHERE number=? AND status=?');
            $update->execute([$next,$number,$expected]);
            if ($update->rowCount()!==1) throw new DomainException('stale_transition');
            $this->db->prepare('INSERT INTO hc_order_status_event(order_number,staff_id,from_state,to_state)
                VALUES (?,?,?,?)')->execute([$number,$row['actor'],$expected,$next]);
            $this->db->commit();
        } catch (Throwable $error) {
            if ($this->db->inTransaction()) $this->db->rollBack();
            throw $error;
        }
    }
}
