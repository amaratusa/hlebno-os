<?php
declare(strict_types=1);

namespace Hlebno\PhpRuntime;

use DomainException;

require_once __DIR__.'/StaffAuth.php';
require_once __DIR__.'/StaffOrders.php';
require_once __DIR__.'/StaffInboxView.php';

final class StaffHttp
{
    public function __construct(private readonly StaffAuth $auth,private readonly StaffOrders $orders,
        private readonly string $origin) {}

    public function handle(string $method,string $action,string $host,string $origin,string $site,
        string $type,array $body,string $peer,string $cookie,?int $timeForTest=null): array
    {
        if ($host!==parse_url($this->origin,PHP_URL_HOST)||!in_array($action,['login','orders','logout','status','setup','setup-save'],true))
            return $this->plain(404,'Страница не найдена');
        if ($method==='GET') {
            if ($action==='login') return $this->loginForm();
            if ($action==='setup') {
                try {return ['status'=>200,'html'=>$this->orders->setup()->html($cookie)];}
                catch (DomainException) {return $this->plain(404,'Настройка недоступна.');}
            }
            if ($action!=='orders') return $this->plain(405,'Метод не поддерживается')+['allow'=>'POST'];
            try {
                $html=StaffInboxView::html($this->orders->list($cookie));
                if ($this->orders->setup()->isOwner($cookie)) {
                    $html=preg_replace('~</h1>~','</h1><p><a href="?action=setup">Самовывоз и каталог</a></p>',$html,1);
                }
                $html=str_replace('</main>','<form method="post" action="?action=logout"><button>Выйти</button></form></main>',$html);
                return ['status'=>200,'html'=>$html];
            } catch (DomainException) {
                return $this->redirect('login',['token'=>'','maxAge'=>0]);
            }
        }
        if ($method!=='POST'||in_array($action,['orders','setup'],true)) return $this->plain(405,'Метод не поддерживается')
            +['allow'=>in_array($action,['orders','setup'],true)?'GET':'GET, POST'];
        if (!hash_equals($this->origin,$origin)||$site==='cross-site')
            return $this->plain(403,'Запрос не из кабинета');
        if (strtolower(trim(explode(';',$type,2)[0]))!=='application/x-www-form-urlencoded')
            return $this->plain(415,'Неизвестный формат запроса');
        if ($action==='setup-save') {
            try {
                $this->orders->setup()->save($cookie,$body);
                return ['status'=>303,'location'=>'?action=setup','html'=>''];
            } catch (DomainException $e) {
                if ($e->getMessage()==='owner_required') return $this->plain(404,'Настройка недоступна.');
                $message=match($e->getMessage()) {
                    'catalog_empty'=>'Сначала опубликуйте хотя бы один товар.',
                    'bad_price'=>'Укажите цену в рублях и копейках.',
                    'bad_offer'=>'Товар не принадлежит этой точке.',
                    default=>'Проверьте название, адрес и часы выдачи.',
                };
                return $this->plain(400,$message);
            }
        }
        if ($action==='status') {
            $number=$body['number']??null;$expected=$body['expected']??null;$next=$body['next']??null;
            if (!is_string($number)||!is_string($expected)||!is_string($next)) {
                return $this->plain(400,'Не удалось прочитать данные заказа.');
            }
            try {
                $this->orders->changeStatus($cookie,$number,$expected,$next);
                return ['status'=>303,'location'=>'?action=orders','html'=>''];
            } catch (DomainException $e) {
                return match($e->getMessage()) {
                    'stale_transition'=>$this->plain(409,'Статус уже изменился. Вернитесь к заказам и обновите список.'),
                    'bad_transition'=>$this->plain(400,'Такой переход недоступен.'),
                    default=>$this->plain(404,'Этот заказ недоступен.'),
                };
            }
        }
        if ($action==='logout') {
            $this->auth->logout($cookie);
            return $this->redirect('login',['token'=>'','maxAge'=>0]);
        }
        $e=$body['email']??null;
        $p=$body['password']??null;
        $c=$body['otp']??null;
        if (!is_string($e)||!is_string($p)||!is_string($c)||!preg_match('/^[A-Za-z0-9._+-]+@example\.test$/iD',$e))
            return $this->loginForm(400,'Для этого стенда нужна тестовая учётная запись.');
        try {
            $new=$this->auth->login($e,$p,$c,$peer,$timeForTest);
            $this->auth->logout($cookie);
            return $this->redirect('orders',['token'=>$new,'maxAge'=>StaffAuth::SESSION_TTL]);
        } catch (DomainException $ex) {
            return $ex->getMessage()==='rate_limited'
                ?$this->loginForm(429,'Слишком много попыток. Попробуйте позже.')
                :$this->loginForm(401,'Не удалось войти. Проверьте данные и код.');
        }
    }

    private function loginForm(int $status=200,string $error=''): array
    {
        $message=$error===''?'':'<p role="alert">'.htmlspecialchars($error,ENT_QUOTES|ENT_SUBSTITUTE,'UTF-8').'</p>';
        $view='<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            .'<meta name="robots" content="noindex,nofollow"><title>Вход сотрудников · ХЛЕБНО</title><main>'
            .'<h1>Вход сотрудников</h1><p>Введите пароль и код из приложения-аутентификатора.</p>'
            .$message.'<form method="post" action="?action=login">'
            .'<p><label>Почта <input type="email" name="email" autocomplete="username" required></label></p>'
            .'<p><label>Пароль <input type="password" name="password" autocomplete="current-password" required></label></p>'
            .'<p><label>Код <input type="text" inputmode="numeric" name="otp" maxlength="6" autocomplete="one-time-code" required></label></p>'
            .'<button>Войти</button></form></main></html>';
        return ['status'=>$status,'html'=>$view];
    }

    private function redirect(string $to,array $cookie): array
    {
        return ['status'=>303,'location'=>'?action='.$to,'cookie'=>$cookie,'html'=>''];
    }

    private function plain(int $status,string $text): array
    {
        return ['status'=>$status,'html'=>'<!doctype html><meta charset="utf-8"><p>'
            .htmlspecialchars($text,ENT_QUOTES|ENT_SUBSTITUTE,'UTF-8').'</p>'];
    }
}
