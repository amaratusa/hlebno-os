<?php
declare(strict_types=1);

use Hlebno\PhpRuntime\BuyerRegRelease;
use Hlebno\PhpRuntime\EmailAuth;

ini_set('display_errors','0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: private, no-store');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex');

$stop = static function (int $status, string $error): never {
    http_response_code($status);
    echo json_encode(['error'=>$error],JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE);
    exit;
};
$server = static function (string $name): string {
    $value=$_SERVER[$name]??'';
    return is_string($value)?$value:'';
};
if ($server('HTTP_HOST')!=='xlebno.ru'||$server('HTTPS')!=='on') $stop(404,'Не найдено');
$methods=['session'=>'GET','catalog'=>'GET','orders'=>'GET',
    'start'=>'POST','verify'=>'POST','logout'=>'POST','order'=>'POST'];
$action=$_GET['action']??'';
if (!is_string($action)||!isset($methods[$action])) $stop(404,'Не найдено');
$method=$server('REQUEST_METHOD');
if ($method!==$methods[$action]) {
    header('Allow: '.$methods[$action]);
    $stop(405,'Метод не поддерживается');
}
$body='';
if ($method==='POST') {
    if ($server('HTTP_ORIGIN')!=='https://xlebno.ru'||$server('HTTP_SEC_FETCH_SITE')==='cross-site')
        $stop(403,'Запрос не с витрины');
    if ((int)$server('CONTENT_LENGTH')>8192) $stop(413,'Запрос слишком велик');
    $body=file_get_contents('php://input',false,null,0,8193);
    if (!is_string($body)||strlen($body)>8192) $stop(413,'Запрос слишком велик');
}
$private=dirname(__DIR__,2).'/hlebno-production-private';
$runtime=$private.'/buyer-runtime/BuyerRegRelease.php';
if (!is_file($runtime)) $stop(503,'Кабинет пока не подключён.');
try {
    require_once $runtime;
    $api=BuyerRegRelease::open($private,__DIR__);
    $cookie=$_COOKIE[EmailAuth::SESSION_COOKIE]??'';
    $result=$api->handle($action,$method,'xlebno.ru',$server('HTTP_ORIGIN'),$server('CONTENT_TYPE'),
        $body,is_string($cookie)?$cookie:'',$server('REMOTE_ADDR'),$server('HTTP_SEC_FETCH_SITE'));
    if (isset($result['allow'])) header('Allow: '.$result['allow']);
    if (isset($result['cookie'])) setcookie(EmailAuth::SESSION_COOKIE,$result['cookie']['token'],[
        'expires'=>time()+($result['cookie']['maxAge'] ?: -3600),'path'=>'/',
        'secure'=>true,'httponly'=>true,'samesite'=>'Lax',
    ]);
    http_response_code($result['status']);
    echo json_encode($result['body'],JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE);
} catch (Throwable) {
    // Do not log request data, DB errors, SMTP credentials, or absolute paths in public responses.
    $stop(503,'Кабинет временно недоступен.');
}
