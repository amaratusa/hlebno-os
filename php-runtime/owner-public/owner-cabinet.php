<?php
declare(strict_types=1);

use Hlebno\PhpRuntime\OwnerCabinetHttp;
use Hlebno\PhpRuntime\OwnerRegRuntime;
use Hlebno\PhpRuntime\StaffAuth;
use Hlebno\PhpRuntime\StaffHttp;
use Hlebno\PhpRuntime\StaffOrders;

if (($_SERVER['HTTPS']??'')!=='on'||($_SERVER['HTTP_HOST']??'')!=='xlebno.online') {http_response_code(404);exit;}
$private=dirname(__DIR__,2).'/hlebno-production-private';
$code=$private.'/owner-runtime';
if (!is_file($code.'/OwnerRegRuntime.php')) {http_response_code(503);exit;}
require_once $code.'/OwnerRegRuntime.php';
if (!OwnerRegRuntime::allowed('owner-cabinet.php')) {http_response_code(404);exit;}
OwnerRegRuntime::headers();
if(!OwnerRegRuntime::bounded()){http_response_code(403);exit;}
$session=$_COOKIE['__Host-hlebno_staff']??'';
if (!is_string($session)||!preg_match('/^[a-f0-9]{64}$/D',$session)) {
    header('Location: /owner-access.php',true,303);exit;
}
try {
    require_once $code.'/OwnerCabinetHttp.php';
    [$db,$key]=OwnerRegRuntime::open($private);
    $staff=new StaffHttp(new StaffAuth($db,$key),new StaffOrders($db),OwnerRegRuntime::ORIGIN);
    $http=new OwnerCabinetHttp($db,$staff,OwnerRegRuntime::ORIGIN);
    $a=$_GET['action']??'orders';
    $r=$http->handle(OwnerRegRuntime::server('REQUEST_METHOD'),is_string($a)?$a:'',
        OwnerRegRuntime::HOST,OwnerRegRuntime::server('HTTP_ORIGIN'),OwnerRegRuntime::server('HTTP_SEC_FETCH_SITE'),
        OwnerRegRuntime::server('CONTENT_TYPE'),$_POST,OwnerRegRuntime::server('REMOTE_ADDR'),$session);
    http_response_code($r['status']);
    if (isset($r['allow'])) header('Allow: '.$r['allow']);
    if (isset($r['cookie'])) OwnerRegRuntime::cookie(StaffAuth::SESSION_COOKIE,$r['cookie']['token'],$r['cookie']['maxAge']?:-3600);
    if (isset($r['location'])) header('Location: '.$r['location'],true,303);
    echo $r['html'];
} catch(Throwable) {
    http_response_code(503);echo 'Кабинет временно недоступен.';
}
