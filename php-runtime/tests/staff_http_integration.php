<?php
declare(strict_types=1);
require __DIR__ . '/staff_auth_integration.php';
require __DIR__ . '/../src/StaffHttp.php';

use Hlebno\PhpRuntime\StaffAuth;
use Hlebno\PhpRuntime\StaffHttp;

$staffOrigin='https://staff-pilot.example.test';
$staffHost='staff-pilot.example.test';
$staffHttp=new StaffHttp($staffAuth,$svc,$staffOrigin);
$staffNow=$now+900;
$nextOtp=StaffAuth::codeAtStep($seed,intdiv($staffNow,30));
$b=['email'=>$staffEmail,'password'=>$password,'otp'=>$nextOtp];
$req=static fn(string $method,string $action,array $payload=[],string $token='',?string $origin=null): array =>
    $staffHttp->handle($method,$action,$staffHost,$origin??$staffOrigin,'same-origin','application/x-www-form-urlencoded',
        $payload,$staffIp,$token,$staffNow);
same(200,$req('GET','login')['status'],'login form missing');
same(303,$req('GET','orders')['status'],'unauthenticated view not redirected');
same(403,$req('POST','login',$b,origin:'https://buyer.example.test')['status'],'other site can login staff');
$bResult=$req('POST','login',$b);
same(303,$bResult['status'],'valid staff preview login failed');
same('?action=orders',$bResult['location'],'wrong auth redirect');
$staffCookie=$bResult['cookie']['token'];
$screen=$req('GET','orders',token:$staffCookie);
same(200,$screen['status'],'private staff view not rendered');
same(true,str_contains($screen['html'],'Заказы с сайта'),'order list title absent');
same(true,str_contains($screen['html'],'№ '.$o['body']['number']),'buyer order missing in staff view');
same(false,str_contains($screen['html'],$staffCookie),'raw session token leaked into HTML');
same(303,$req('GET','orders',token:$l2['cookie']['token'])['status'],'buyer cookie accepted by staff view');

$sql=file_get_contents(__DIR__.'/../migrations/005_order_status_history.sql');
foreach(array_filter(array_map('trim',explode(';',$sql))) as $part) $db->exec($part);
[$actingId,$acting]=$make('MANAGER',$point);
[,$neighbor]=$make('MANAGER',$otherPoint);
[,$ceo]=$make('CEO');
$number=(string)$o['body']['number'];
$payload=['number'=>$number,'expected'=>'NEW','next'=>'ACCEPTED'];
same(true,str_contains($screen['html'],'?action=status'),'status controls absent');
same(false,str_contains($req('GET','orders',token:$ceo)['html'],'?action=status'),'reader received write controls');
same(405,$req('GET','status',$payload,$acting)['status'],'GET changed a status');
same(403,$req('POST','status',$payload,$acting,'https://buyer.example.test')['status'],'foreign origin changed status');
same(404,$req('POST','status',$payload,$neighbor)['status'],'neighboring manager changed the order');
same(404,$req('POST','status',$payload,$ceo)['status'],'unconfigured role changed the order');
same(404,$req('POST','status',$payload,$l2['cookie']['token'])['status'],'buyer session changed the order');
same(400,$req('POST','status',array_replace($payload,['next'=>'COMPLETED']),$acting)['status'],'illegal jump accepted');
same(303,$req('POST','status',$payload,$acting)['status'],'outlet manager cannot confirm order');
same(409,$req('POST','status',$payload,$acting)['status'],'stale update accepted');
// Simulate the one-minute resend cooldown passing, in this disposable fixture only.
$db->prepare('UPDATE hc_email_otp SET created_at=UTC_TIMESTAMP(6)-INTERVAL 61 SECOND WHERE email=?')->execute(['httpbuyer@example.test']);
$buyerAgain=$login('httpbuyer@example.test')['cookie']['token'];
same('CONFIRMED',$call('orders',token:$buyerAgain)['body']['orders'][0]['status'],'buyer cannot see changed status after sign-in');
same([],$call('orders',token:$l2['cookie']['token'])['body']['orders'],'unrelated customer sees order');
same(303,$req('POST','status',['number'=>$number,'expected'=>'ACCEPTED','next'=>'READY'],$staffCookie)['status'],'owner cannot mark ready');
same(303,$req('POST','status',['number'=>$number,'expected'=>'READY','next'=>'COMPLETED'],$acting)['status'],'manager cannot complete order');
same('DONE',$call('orders',token:$buyerAgain)['body']['orders'][0]['status'],'buyer cannot see completion');
same(70000,$call('orders',token:$buyerAgain)['body']['orders'][0]['totalKop'],'status changed order amount');
$history=$db->query('SELECT staff_id,from_state,to_state FROM hc_order_status_event ORDER BY event_id')->fetchAll(PDO::FETCH_ASSOC);
same(3,count($history),'missing or duplicate audit event');
same(['staff_id'=>$actingId,'from_state'=>'NEW','to_state'=>'ACCEPTED'],$history[0],'first actor or transition not recorded');
echo "Staff status, outlet isolation, audit trail and buyer history passed\n";


$sql=file_get_contents(__DIR__.'/../migrations/006_outlet_setup.sql');
foreach(array_filter(array_map('trim',explode(';',$sql))) as $part) $db->exec($part);
same(200,$req('GET','setup',token:$staffCookie)['status'],'owner cannot view pickup setup');
same(404,$req('GET','setup',token:$acting)['status'],'manager can see owner-only setup');
$fixtureProfile=['mode'=>'create_outlet','name'=>'New fixture outlet','address'=>'Test address 23','hours'=>'09:00–18:00'];
same(404,$req('POST','setup-save',$fixtureProfile,$acting)['status'],'manager created an outlet');
same(403,$req('POST','setup-save',$fixtureProfile,$staffCookie,'https://buyer.example.test')['status'],'foreign origin saved outlet');
same(303,$req('POST','setup-save',$fixtureProfile,$staffCookie)['status'],'owner could not create outlet');
$new=$db->query("SELECT o.id,o.accepts_pickup,p.address,p.hours_label FROM hc_outlet o JOIN hc_outlet_pickup_profile p ON p.outlet_id=o.id WHERE o.name='New fixture outlet'")->fetch(PDO::FETCH_ASSOC);
same(0,(int)$new['accepts_pickup'],'new outlet opened prematurely');
same('Test address 23',$new['address'],'outlet address not saved');
same('09:00–18:00',$new['hours_label'],'outlet hours not saved');
$openEmpty=array_replace($fixtureProfile,['mode'=>'save_outlet','outlet'=>$new['id'],'accepts'=>'1']);
same(400,$req('POST','setup-save',$openEmpty,$staffCookie)['status'],'empty outlet started accepting orders');
$hidden=['mode'=>'save_offer','outlet'=>$point,'product'=>'','name'=>'Fixture rye new','price'=>'175,50'];
same(400,$req('POST','setup-save',array_replace($hidden,['price'=>'0']),$staffCookie)['status'],'invalid price saved');
same(303,$req('POST','setup-save',$hidden,$staffCookie)['status'],'draft offer not saved');
$draft=$db->query("SELECT product_id,price_kop FROM hc_offer WHERE name='Fixture rye new'")->fetch(PDO::FETCH_ASSOC);
same(17550,(int)$draft['price_kop'],'kopecks were not preserved');
$publicList=static fn()=>array_column($call('catalog',token:$buyerAgain)['body']['products'],'priceKop','id');
same(false,isset($publicList()[$draft['product_id']]),'unpublished offer shown to buyer');
$publish=array_replace($hidden,['product'=>$draft['product_id'],'published'=>'1']);
same(400,$req('POST','setup-save',array_replace($publish,['outlet'=>$new['id']]),$staffCookie)['status'],'cross-point offer changed');
same(303,$req('POST','setup-save',$publish,$staffCookie)['status'],'owner could not publish');
same(17550,$publicList()[$draft['product_id']],'buyer catalog did not see the published price');
same(303,$req('POST','setup-save',array_replace($publish,['price'=>'179.90']),$staffCookie)['status'],'owner could not update price');
same(17990,$publicList()[$draft['product_id']],'buyer catalog kept stale price');
same(70000,$call('orders',token:$buyerAgain)['body']['orders'][0]['totalKop'],'setting a price recomputed a past receipt');
$existing=['mode'=>'save_outlet','outlet'=>$point,'name'=>'Configured fixture outlet',
    'address'=>'Current test address 52','hours'=>'Weekdays 09:00–18:00','accepts'=>'1'];
same(303,$req('POST','setup-save',$existing,$staffCookie)['status'],'owner could not save existing pickup details');
$withPickup=new \Hlebno\PhpRuntime\BuyerHttp($db,$auth,$origin,$origin.'/privacy.html','test-policy-v1',$point,true,true);
$publicInfo=$withPickup->handle('catalog','GET',$host,'','','',$buyerAgain,'192.0.2.9')['body'];
same('Current test address 52',$publicInfo['pickupAddress'],'buyer did not see pickup address');
same('Weekdays 09:00–18:00',$publicInfo['pickupHours'],'buyer did not see pickup hours');
echo "Owner-only outlet setup, pickup switch, hidden/published offers and exact catalog price passed\n";

same(0,$req('POST','logout',token:$staffCookie)['cookie']['maxAge'],'logout cookie not expired');
same(303,$req('GET','orders',token:$staffCookie)['status'],'logged-out staff still authorized');
echo "Closed staff HTTP login, buyer order rendering and logout passed\n";

require_once __DIR__.'/../src/BuyerAuthRetention.php';
$before=[];
foreach (['hc_buyer','hc_buyer_consent','hc_order','hc_order_line'] as $table) {
    $before[$table]=(int)$db->query("SELECT COUNT(*) FROM $table")->fetchColumn();
}
$currentBuyer=$db->query('SELECT id FROM hc_buyer LIMIT 1')->fetchColumn();
$session=$db->prepare('INSERT INTO hc_buyer_session(token_hash,buyer_id,expires_at)
    VALUES (?, ?, UTC_TIMESTAMP(6)-INTERVAL 25 HOUR), (?, ?, UTC_TIMESTAMP(6)+INTERVAL 1 HOUR)');
$session->execute([str_repeat('1',64),$currentBuyer,str_repeat('2',64),$currentBuyer]);
$db->exec("INSERT INTO hc_auth_rate(scope_key,window_start,hits)
    VALUES (REPEAT('3',64),FLOOR(UNIX_TIMESTAMP()/3600)-26,1),(REPEAT('4',64),FLOOR(UNIX_TIMESTAMP()/3600),1)");
$db->exec("INSERT INTO hc_email_otp(email,id,code_mac,consent_version,created_at,expires_at)
    VALUES ('retention-old@example.test',REPEAT('5',32),REPEAT('5',64),'v1',UTC_TIMESTAMP(6)-INTERVAL 26 HOUR,UTC_TIMESTAMP(6)-INTERVAL 25 HOUR),
    ('retention-active@example.test',REPEAT('6',32),REPEAT('6',64),'v1',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)+INTERVAL 10 MINUTE)");
$expected=['expired_codes'=>1,'expired_sessions'=>1,'old_rate_windows'=>1];
same($expected,\Hlebno\PhpRuntime\BuyerAuthRetention::run($db),'dry run did not count only eligible records');
same($expected,\Hlebno\PhpRuntime\BuyerAuthRetention::run($db),'dry run modified the data');
same($expected,\Hlebno\PhpRuntime\BuyerAuthRetention::run($db,true),'cleanup removed the wrong counts');
same(['expired_codes'=>0,'expired_sessions'=>0,'old_rate_windows'=>0],
    \Hlebno\PhpRuntime\BuyerAuthRetention::run($db,true),'cleanup is not repeatable');
same(1,(int)$db->query("SELECT COUNT(*) FROM hc_buyer_session WHERE token_hash=REPEAT('2',64)")->fetchColumn(),'active session was removed');
same(1,(int)$db->query("SELECT COUNT(*) FROM hc_auth_rate WHERE scope_key=REPEAT('4',64)")->fetchColumn(),'current rate window was removed');
same(1,(int)$db->query("SELECT COUNT(*) FROM hc_email_otp WHERE email='retention-active@example.test'")->fetchColumn(),'active challenge was removed');
foreach ($before as $table=>$count) same($count,(int)$db->query("SELECT COUNT(*) FROM $table")->fetchColumn(),$table.' unexpectedly changed');
echo "BUYER_AUTH_RETENTION_PASS\n";
