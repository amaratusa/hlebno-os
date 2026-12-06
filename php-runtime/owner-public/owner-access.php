<?php
declare(strict_types=1);
use Hlebno\PhpRuntime\OwnerRegRuntime;
use Hlebno\PhpRuntime\StaffAuth;

if (($_SERVER['HTTPS']??'')!=='on'||($_SERVER['HTTP_HOST']??'')!=='xlebno.online') {http_response_code(404);exit;}
$private=dirname(__DIR__,2).'/hlebno-production-private';
$code=$private.'/owner-runtime';
if (!is_file($code.'/OwnerRegRuntime.php')) {http_response_code(503);exit;}
require_once $code.'/OwnerRegRuntime.php';
require_once $code.'/StaffAuth.php';
if (!OwnerRegRuntime::allowed('owner-access.php')) {http_response_code(404);exit;}
OwnerRegRuntime::headers();
if (!OwnerRegRuntime::bounded()) {http_response_code(403);exit;}
try {
    [$db,$key]=OwnerRegRuntime::open($private);$auth=new StaffAuth($db,$key);
    $raw=$_COOKIE[StaffAuth::SESSION_COOKIE]??'';$session=is_string($raw)?$raw:'';
    $method=OwnerRegRuntime::server('REQUEST_METHOD');$message='';$authenticated=false;
    if ($method==='POST') {
        if (OwnerRegRuntime::server('HTTP_ORIGIN')!==OwnerRegRuntime::ORIGIN) {http_response_code(403);exit;}
        if (($_POST['mode']??'')==='logout') {
            $auth->logout($session);OwnerRegRuntime::cookie(StaffAuth::SESSION_COOKIE,'',-3600);
            header('Location: /owner-access.php',true,303);exit;
        }
        $email=$_POST['email']??null;$pass=$_POST['password']??null;$code=$_POST['otp']??null;
        try {
            if (!is_string($email)||!is_string($pass)||!is_string($code)) throw new DomainException('invalid_login');
            $expected=$db->query("SELECT en.owner_email FROM hc_owner_enrollment en JOIN hc_staff s ON s.id=en.owner_staff_id
                WHERE en.slot=1 AND s.role='OWNER' AND s.active=1")->fetchColumn();
            if (!is_string($expected)||strtolower(trim($email))!==$expected) throw new DomainException('invalid_login');
            $sessionNew=$auth->login($email,$pass,$code,OwnerRegRuntime::server('REMOTE_ADDR'));
            $auth->logout($session);OwnerRegRuntime::cookie(StaffAuth::SESSION_COOKIE,$sessionNew,StaffAuth::SESSION_TTL);
            header('Location: /owner-access.php',true,303);exit;
        } catch(DomainException) {http_response_code(401);$message='<p role="alert">Вход не подтверждён. Проверь почту, пароль и новый код.</p>';}
    } elseif ($method==='GET') {
        if (preg_match('/^[a-f0-9]{64}$/D',$session)) {
            $q=$db->prepare("SELECT 1 FROM hc_staff_session x JOIN hc_staff s ON s.id=x.staff_id
                JOIN hc_owner_enrollment en ON en.owner_staff_id=s.id
                WHERE x.token_hash=? AND x.expires_at>UTC_TIMESTAMP(6) AND s.active=1 AND s.role='OWNER'");
            $q->execute([hash('sha256',$session)]);$authenticated=(bool)$q->fetchColumn();
        }
    } else {http_response_code(405);exit;}
    echo '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
        .'<title>ХЛЕБНО ОС · Вход собственника</title><style>body{margin:auto;max-width:32rem;padding:1.2rem;font:17px system-ui;background:#191613;color:#f8efe4}button,input{font:inherit;padding:.55rem}input{display:block;box-sizing:border-box;width:100%}</style><main>';
    if($authenticated){
        echo '<h1>Вход подтверждён</h1><p>Ты вошёл как собственник ХЛЕБНО. Доступны заказы сайта и настройки самовывоза. Публичный приём заказов ещё не включён.</p><p><a style="color:#f5c888" href="/owner-cabinet.php">Открыть кабинет</a></p>'
            .'<form method="post"><input type="hidden" name="mode" value="logout"><button>Выйти</button></form>';
    }else{
        echo '<h1>Вход собственника</h1>'.$message.'<form method="post">'
            .'<p><label>Почта <input type="email" name="email" autocomplete="username" required></label></p>'
            .'<p><label>Пароль <input type="password" name="password" autocomplete="current-password" required maxlength="72"></label></p>'
            .'<p><label>Текущий код <input name="otp" type="text" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" required></label></p>'
            .'<button>Войти</button></form>';
    }
    echo '</main></html>';
} catch(Throwable){http_response_code(503);echo 'Вход временно недоступен.';}
