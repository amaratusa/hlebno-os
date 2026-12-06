<?php
declare(strict_types=1);
use Hlebno\PhpRuntime\OwnerEnrollment;
use Hlebno\PhpRuntime\OwnerEnrollmentHttp;
use Hlebno\PhpRuntime\OwnerRegRuntime;

if (($_SERVER['HTTPS']??'')!=='on'||($_SERVER['HTTP_HOST']??'')!=='xlebno.online') {http_response_code(404);exit;}
$private=dirname(__DIR__,2).'/hlebno-production-private';
$code=$private.'/owner-runtime';
if (!is_file($code.'/OwnerRegRuntime.php')) {http_response_code(503);exit;}
require_once $code.'/OwnerRegRuntime.php';
require_once $code.'/OwnerEnrollmentHttp.php';
if (!OwnerRegRuntime::allowed('owner-setup.php')) {http_response_code(404);exit;}
$nonce=bin2hex(random_bytes(12));OwnerRegRuntime::headers($nonce);
if (!OwnerRegRuntime::bounded()) {http_response_code(403);exit('Форма не распознана.');}
try {
    [$db,$key]=OwnerRegRuntime::open($private);
    $http=new OwnerEnrollmentHttp(new OwnerEnrollment($db,$key),OwnerRegRuntime::ORIGIN);
    $a=$_GET['action']??'';$s=$_COOKIE[OwnerEnrollment::COOKIE]??'';
    $r=$http->handle(OwnerRegRuntime::server('REQUEST_METHOD'),OwnerRegRuntime::HOST,OwnerRegRuntime::server('HTTP_ORIGIN'),
        OwnerRegRuntime::server('HTTP_SEC_FETCH_SITE'),OwnerRegRuntime::server('CONTENT_TYPE'),is_string($a)?$a:'',
        $_POST,is_string($s)?$s:'',$nonce,time());
    http_response_code($r['status']);
    if (isset($r['cookie'])) OwnerRegRuntime::cookie(OwnerEnrollment::COOKIE,$r['cookie'],$r['cookie']===''?-3600:OwnerEnrollment::INVITE_SECONDS);
    if (isset($r['location'])) header('Location: '.$r['location'],true,303);
    if($a==='done'&&!$db->query('SELECT owner_staff_id FROM hc_owner_enrollment WHERE slot=1')->fetchColumn()) {http_response_code(404);exit('Сеанс настройки не подтверждён.');}
    if($a==='done') {
        echo str_replace('</main>','<p><a style="color:#f5c888" href="/owner-access.php">Проверить вход собственника</a></p></main>',$r['html']);
    } else {echo $r['html'];}
} catch(Throwable) {http_response_code(503);echo 'Настройка временно недоступна.';}
