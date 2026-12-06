<?php
declare(strict_types=1);

require __DIR__ . '/buyer_http_integration.php';
require __DIR__ . '/../src/StaffOrders.php';

use Hlebno\PhpRuntime\PickupOrder;
use Hlebno\PhpRuntime\StaffOrders;

$sql=file_get_contents(__DIR__ . '/../migrations/003_staff_order_inbox.sql');
foreach (array_filter(array_map('trim',explode(';',$sql))) as $part) $db->exec($part);
$otherPoint=str_repeat('1',32);
$db->prepare('INSERT INTO hc_outlet(id,name,accepts_pickup) VALUES (?,?,TRUE)')->execute([$otherPoint,'Other synthetic point']);
$db->prepare('INSERT INTO hc_offer(outlet_id,product_id,name,price_kop,is_published) VALUES (?,?,?,?,TRUE)')
    ->execute([$otherPoint,$sku,'Fixture',36000]);
$separateOrder=PickupOrder::place($db,$other,$otherPoint,'91234567-89ab-4def-8abc-0123456789ab',
    'Separate fixture recipient','+12025550099',[['id'=>$sku,'qty'=>1,'priceKop'=>36000]]);
$make=static function(string $role,?string $point=null,bool $active=true)use($db):array{
    $id=bin2hex(random_bytes(16));$token=bin2hex(random_bytes(32));
    $db->prepare('INSERT INTO hc_staff(id,role,outlet_id,active) VALUES (?,?,?,?)')
        ->execute([$id,$role,$point,$active?1:0]);
    $db->prepare('INSERT INTO hc_staff_session(token_hash,staff_id,expires_at)
        VALUES (?,?,UTC_TIMESTAMP(6)+INTERVAL 1 HOUR)')->execute([hash('sha256',$token),$id]);
    return [$id,$token];
};
[$ownerId,$owner]=$make('OWNER');
[$managerId,$manager]=$make('MANAGER',$point);
[,$cashier]=$make('CASHIER',$point);
[,$inactive]=$make('OWNER',null,false);
$svc=new StaffOrders($db);
$all=array_column($svc->list($owner),'number');
same(true,in_array($separateOrder['number'],$all,true),'owner is missing second outlet');
$own=array_column($svc->list($manager),'number');
same(true,in_array($o['body']['number'],$own,true),'web pickup is missing from manager inbox');
same(false,in_array($separateOrder['number'],$own,true),'manager unexpectedly sees other outlet');
reject(fn()=> $svc->list($manager,$otherPoint),'staff_required');
reject(fn()=> $svc->list($cashier),'staff_required');
reject(fn()=> $svc->list($inactive),'staff_required');
reject(fn()=> $svc->list($l2['cookie']['token']),'staff_required');
$db->prepare('UPDATE hc_staff SET outlet_id=? WHERE id=?')->execute([$otherPoint,$managerId]);
same([$separateOrder['number']],array_column($svc->list($manager),'number'),'reassigned manager still sees old outlet');
$db->prepare('UPDATE hc_staff_session SET expires_at=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND WHERE staff_id=?')->execute([$ownerId]);
reject(fn()=> $svc->list($owner),'staff_required');
echo "Website orders read by owner and outlet-scoped manager only\n";
