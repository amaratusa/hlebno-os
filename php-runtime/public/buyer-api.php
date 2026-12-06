<?php
declare(strict_types=1);

use Hlebno\PhpRuntime\BuyerCodeTransport;
use Hlebno\PhpRuntime\BuyerHttp;
use Hlebno\PhpRuntime\EmailAuth;

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: private, no-store');
header('X-Content-Type-Options: nosniff');

$unavailable=static function(): never {
    http_response_code(503);
    echo json_encode(['error'=>'Кабинет пока не подключён.'],JSON_UNESCAPED_UNICODE);
    exit;
};

// Release hold: this draft cannot be configured to operate on real customer data.
if (getenv('HLEBNO_BUYER_MODE') !== 'synthetic' || ($_SERVER['HTTPS']??'')!=='on') $unavailable();
$config=realpath(getenv('HLEBNO_BUYER_CONFIG') ?: '/__disabled__');
$docRoot=realpath($_SERVER['DOCUMENT_ROOT']??'');
if ($config===false || $docRoot===false || !str_starts_with($config, str_replace('\\','/',dirname($docRoot)).'/private/')
    || str_starts_with($config,$docRoot.'/') || !is_readable($config)) $unavailable();

try {
    require_once dirname(__DIR__).'/src/BuyerHttp.php';
    $c=require $config;
    $origin=$c['origin']??'';
    $dsn=$c['dsn']??'';
    if (!is_array($c) || !is_string($origin) || !is_string($dsn)
        || !preg_match('~^https://[a-z0-9-]+\.example\.test$~D',$origin)
        || !preg_match('~^mysql:host=(?:127\.0\.0\.1|localhost);port=[0-9]{2,5};dbname=hlebno_php_test;charset=utf8mb4$~D',$dsn)
        || !($c['transport']??null) instanceof BuyerCodeTransport) $unavailable();
    $db=new PDO($dsn,$c['user'],$c['password'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
    $db->exec("SET time_zone='+00:00'");
    // No ability for the synthetic web entry point to send mail: always use an in-process discard transport.
    $sink=new class implements BuyerCodeTransport { public function sendCode(string $email,string $code): void {} };
    $auth=new EmailAuth($db,$sink,$c['secret'],$c['policy']);
    $api=new BuyerHttp($db,$auth,$origin,$c['privacyUrl'],$c['policy'],$c['point']);
    $body=file_get_contents('php://input',false,null,0,8193);
    $in=$_GET['action']??'';
    $cookie=$_COOKIE[EmailAuth::SESSION_COOKIE]??'';
    $result=$api->handle(is_string($in)?$in:'',$_SERVER['REQUEST_METHOD']??'',$_SERVER['HTTP_HOST']??'',
        $_SERVER['HTTP_ORIGIN']??'',$_SERVER['CONTENT_TYPE']??'',is_string($body)?$body:'',
        is_string($cookie)?$cookie:'',$_SERVER['REMOTE_ADDR']??'',$_SERVER['HTTP_SEC_FETCH_SITE']??'');
    http_response_code($result['status']);
    if (isset($result['allow'])) header('Allow: '.$result['allow']);
    if (isset($result['cookie'])) setcookie(EmailAuth::SESSION_COOKIE,$result['cookie']['token'],[
        'expires'=>time()+($result['cookie']['maxAge'] ?: -3600),'path'=>'/','secure'=>true,
        'httponly'=>true,'samesite'=>'Lax',
    ]);
    echo json_encode($result['body'],JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE);
} catch (Throwable) { $unavailable(); }
