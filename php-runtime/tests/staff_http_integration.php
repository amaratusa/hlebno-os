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
same(0,$req('POST','logout',token:$staffCookie)['cookie']['maxAge'],'logout cookie not expired');
same(303,$req('GET','orders',token:$staffCookie)['status'],'logged-out staff still authorized');
echo "Closed staff HTTP login, buyer order rendering and logout passed\n";
