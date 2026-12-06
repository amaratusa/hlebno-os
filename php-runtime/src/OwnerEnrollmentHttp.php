<?php
declare(strict_types=1);
namespace Hlebno\PhpRuntime;

use DomainException;
use InvalidArgumentException;

require_once __DIR__.'/OwnerEnrollment.php';

final class OwnerEnrollmentHttp
{
    public function __construct(private readonly OwnerEnrollment $service,private readonly string $origin,
        private readonly string $path='/owner-setup.php')
    {
        if (!preg_match('~^https://[a-z0-9]+(?:[.-][a-z0-9]+)+$~D',$origin)||
            !preg_match('~^/[a-z0-9-]+\.php$~D',$path)) throw new InvalidArgumentException('Invalid owner setup route');
    }

    public function handle(string $method,string $host,string $origin,string $site,string $contentType,
        string $action,array $form,string $session,string $nonce,int $now): array
    {
        if ($host!==parse_url($this->origin,PHP_URL_HOST)||!preg_match('/^[a-f0-9]{24}$/D',$nonce)) return $this->message(404,'Страница не найдена.');
        if ($method==='GET') {
            if ($action==='done') return $this->message(200,'Аккаунт собственника создан. Сохрани доступ к приложению-аутентификатору.');
            if ($action!=='') return $this->message(404,'Страница не найдена.');
            return $this->show($session,$nonce,$now);
        }
        if ($method!=='POST') return $this->message(405,'Метод не поддерживается.');
        if ($site==='cross-site'||!in_array($origin,[$this->origin,'','null'],true)) return $this->message(403,'Запрос не со страницы настройки.');
        if (strtolower(trim(explode(';',$contentType,2)[0]))!=='application/x-www-form-urlencoded') {
            return $this->message(415,'Неизвестный формат запроса.');
        }
        try {
            if ($action==='begin') {
                $session=$this->service->begin(self::value($form,'invite',64),$now);
                return ['status'=>303,'location'=>$this->path,'cookie'=>$session,'html'=>''];
            }
            if ($action==='finish') {
                $this->service->finish($session,self::value($form,'csrf',64),
                    self::value($form,'password',72),self::value($form,'repeat',72),self::value($form,'otp',6),$now);
                return ['status'=>303,'location'=>$this->path.'?action=done','cookie'=>'','html'=>''];
            }
        } catch(DomainException $e) {
            return match($e->getMessage()){
                'bad_otp'=>$this->show($session,$nonce,$now,422,'Код не подошёл. Проверь время на телефоне и попробуй следующий код.'),
                'bad_password'=>$this->show($session,$nonce,$now,422,'Нужно минимум 14 символов, оба пароля должны совпадать.'),
                default=>$this->message(403,'Ссылка уже использована, просрочена или открыта не в том браузере.'),
            };
        }
        return $this->message(404,'Страница не найдена.');
    }

    private function show(string $session,string $nonce,int $now,int $status=200,string $error=''): array
    {
        if ($session==='') {
            $content='<h1>Настройка собственника</h1><p>Открой одноразовую ссылку на устройстве, где будешь настраивать вход.</p>'
                .'<form method="post" action="'.$this->path.'?action=begin"><input name="invite" type="hidden">'
                .'<button disabled>Начать настройку</button></form><script nonce="'.$nonce.'">'
                .'const t=location.hash.slice(1);if(/^[a-f0-9]{64}$/.test(t)){document.querySelector("[name=invite]").value=t;'
                .'document.querySelector("button").disabled=false;history.replaceState(null,"",location.pathname);}</script>';
            return ['status'=>200,'html'=>self::page($content)];
        }
        try {$r=$this->service->form($session,$now);}
        catch(DomainException) {return $this->message(403,'Сеанс настройки закончился. Нужна новая ссылка.');}
        $e=static fn(string $a)=>htmlspecialchars($a,ENT_QUOTES|ENT_SUBSTITUTE,'UTF-8');
        $content='<h1>Настройка собственника</h1><p>Логин: '.$e($r['email']).'</p>'
            .'<p>В приложении-аутентификаторе добавь аккаунт ХЛЕБНО по ключу. Тип: по времени. Затем введи шестизначный код.</p>'
            .'<p><label>Ключ аутентификатора <input readonly value="'.$e($r['secret']).'" aria-label="Ключ аутентификатора"></label></p>'
            .($error!==''?'<p role="alert">'.$e($error).'</p>':'')
            .'<form method="post" action="'.$this->path.'?action=finish"><input type="hidden" name="csrf" value="'.$e($r['csrf']).'">'
            .'<p><label>Новый пароль <input name="password" type="password" minlength="14" maxlength="72" autocomplete="new-password" required></label></p>'
            .'<p><label>Повтори пароль <input name="repeat" type="password" minlength="14" maxlength="72" autocomplete="new-password" required></label></p>'
            .'<p><label>Код аутентификатора <input name="otp" type="text" pattern="[0-9]{6}" maxlength="6" inputmode="numeric" autocomplete="one-time-code" required></label></p>'
            .'<button>Создать аккаунт</button></form>';
        return ['status'=>$status,'html'=>self::page($content)];
    }

    private static function value(array $form,string $key,int $limit): string
    {
        $value=$form[$key]??null;
        return is_string($value)&&strlen($value)<=$limit?$value:'';
    }
    private function message(int $status,string $text): array
    {
        return ['status'=>$status,'html'=>self::page('<h1>ХЛЕБНО ОС</h1><p>'.htmlspecialchars($text,ENT_QUOTES|ENT_SUBSTITUTE,'UTF-8').'</p>')];
    }
    private static function page(string $body): string
    {
        return '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
            .'<title>ХЛЕБНО ОС · Настройка собственника</title><style>body{margin:auto;max-width:32rem;padding:1.2rem;font:17px system-ui;background:#191613;color:#f8efe4}input,button{padding:.55rem;font:inherit;max-width:100%;box-sizing:border-box}input{display:block;width:100%;margin:.3rem 0 .7rem}</style>'
            .'<main>'.$body.'</main></html>';
    }
}
