<?php
declare(strict_types=1);

use Hlebno\PhpRuntime\StaffAuth;
use Hlebno\PhpRuntime\StaffHttp;
use Hlebno\PhpRuntime\StaffOrders;

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: private, no-store');
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');
header('Referrer-Policy: no-referrer');
header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'");

$closed=static function(): never { http_response_code(503); echo 'Служебный пилот не подключён.'; exit; };
// Never put this entry point into the customer storefront build.
if (getenv('HLEBNO_STAFF_MODE')!=='synthetic' || ($_SERVER['HTTPS']??'')!=='on') $closed();
$config=realpath(getenv('HLEBNO_STAFF_CONFIG') ?: '/__disabled__');
$doc=realpath($_SERVER['DOCUMENT_ROOT']??'');
if ($config===false||$doc===false||!str_starts_with($config,dirname($doc).'/private/')
    ||str_starts_with($config,$doc.'/')||!is_readable($config)) $closed();
if ((int)($_SERVER['CONTENT_LENGTH']??0)>4096) { http_response_code(413); exit; }

try {
    require_once dirname(__DIR__).'/src/StaffHttp.php';
    $c=require $config;
    if (!is_array($c)) $closed();
    $origin=$c['origin']??'';
    $dsn=$c['dsn']??'';
    if (!is_string($origin)||!is_string($dsn)||!preg_match('~^https://staff-[a-z0-9-]+\.example\.test$~D',$origin)
        ||!preg_match('~^mysql:host=(?:127\.0\.0\.1|localhost);port=[0-9]{2,5};dbname=hlebno_php_test;charset=utf8mb4$~D',$dsn)) $closed();
    $db=new PDO($dsn,$c['user'],$c['password'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
    $db->exec("SET time_zone='+00:00'");
    $controller=new StaffHttp(new StaffAuth($db,$c['mfaKey']),new StaffOrders($db),$origin);
    $a=$_GET['action']??'orders';$t=$_COOKIE[StaffAuth::SESSION_COOKIE]??'';
    $resp=$controller->handle($_SERVER['REQUEST_METHOD']??'',is_string($a)?$a:'',
        $_SERVER['HTTP_HOST']??'',$_SERVER['HTTP_ORIGIN']??'',$_SERVER['HTTP_SEC_FETCH_SITE']??'',
        $_SERVER['CONTENT_TYPE']??'',$_POST,$_SERVER['REMOTE_ADDR']??'',is_string($t)?$t:'');
    http_response_code($resp['status']);
    if (isset($resp['allow'])) header('Allow: '.$resp['allow']);
    if (isset($resp['cookie'])) setcookie(StaffAuth::SESSION_COOKIE,$resp['cookie']['token'],[
        'expires'=>time()+($resp['cookie']['maxAge'] ?: -3600),
        'path'=>'/','secure'=>true,'httponly'=>true,'samesite'=>'Lax',
    ]);
    if (isset($resp['location'])) header('Location: '.$resp['location'],true,303);
    echo $resp['html'];
} catch (Throwable) { $closed(); }
