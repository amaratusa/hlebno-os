<?php
declare(strict_types=1);

namespace Hlebno\PhpRuntime;

use DomainException;
use PDO;

require_once __DIR__.'/StaffOrderStatus.php';
require_once __DIR__.'/OutletSetup.php';

final class StaffOrders
{
    public function __construct(private readonly PDO $db) {}

    public function setup(): OutletSetup
    {
        return new OutletSetup($this->db);
    }

    public function changeStatus(string $token,string $number,string $expected,string $next): void
    {
        (new StaffOrderStatus($this->db))->change($token,$number,$expected,$next);
    }

    // Intended for the separated staff host only; buyer HTTP does not include this service.
    public function list(string $staffToken, ?string $requestedPoint = null): array
    {
        if (!preg_match('/^[a-f0-9]{64}$/D',$staffToken)) throw new DomainException('staff_required');
        if ($requestedPoint !== null && !preg_match('/^[a-f0-9]{32}$/D',$requestedPoint)) {
            throw new DomainException('bad_outlet');
        }
        // Authorization is checked in the same DB statement that reads every order.
        // This prevents a disabled/reassigned account from keeping data via a cached authorization lookup.
        $sql="SELECT (st.role IN ('OWNER','MANAGER')) AS can_change,o.number,o.status,o.total_kop,o.recipient_name,o.recipient_phone,
                    p.name AS outlet_name,DATE_FORMAT(o.created_at,'%Y-%m-%dT%H:%i:%sZ') AS created
              FROM hc_staff_session sess INNER JOIN hc_staff st ON sess.staff_id=st.id
              LEFT JOIN hc_order o ON (st.role IN ('OWNER','CEO') OR o.outlet_id=st.outlet_id)
                    AND (? IS NULL OR o.outlet_id=?)
              LEFT JOIN hc_outlet p ON p.id=o.outlet_id
              WHERE sess.token_hash=? AND sess.expires_at>UTC_TIMESTAMP(6) AND st.active=1
                AND (st.role IN ('OWNER','CEO') OR
                    (st.role='MANAGER' AND st.outlet_id IS NOT NULL AND (? IS NULL OR st.outlet_id=?)))
              ORDER BY o.created_at DESC,o.number DESC
              LIMIT 100";
        $q=$this->db->prepare($sql);
        $q->execute([$requestedPoint,$requestedPoint,hash('sha256',$staffToken),$requestedPoint,$requestedPoint]);
        $rows=$q->fetchAll(PDO::FETCH_ASSOC);
        if (!$rows) throw new DomainException('staff_required');
        $out=[];
        foreach ($rows as $row) {
            if ($row['number']===null) continue;
            $out[]=['number'=>(string)$row['number'],'totalKop'=>(int)$row['total_kop'],
                'status'=>$row['status'],'canChange'=>(bool)$row['can_change'],'outlet'=>$row['outlet_name'],'createdAt'=>$row['created'],
                'recipientName'=>$row['recipient_name'],'recipientPhone'=>$row['recipient_phone']];
        }
        return $out;
    }
}
