<?php
declare(strict_types=1);

namespace Hlebno\PhpRuntime;

use DomainException;
use LogicException;
use PDO;

require_once __DIR__ . '/EmailAuth.php';
require_once __DIR__ . '/PickupOrder.php';

final class BuyerHttp
{
    private const GET = ['session','catalog','orders'];
    private const POST = ['start','verify','logout','order'];

    public function __construct(private readonly PDO $db, private readonly EmailAuth $auth,
        private readonly string $origin, private readonly string $privacyUrl,
        private readonly string $policy, private readonly string $point, private readonly bool $synthetic = true, private readonly bool $hasPickupProfile = false,
        private readonly ?string $consentUrl = null)
    {
        if (!preg_match('~^https://[a-z0-9]+(?:[.-][a-z0-9]+)+$~D',$origin)
            || !str_starts_with($privacyUrl, $origin . '/') || preg_match('/[\r\n]/', $privacyUrl)
            || ($consentUrl !== null && $consentUrl !== $origin.'/consent-'.$policy.'.html')
            || !preg_match('/^[a-f0-9]{32}$/D', $point)) {
            throw new LogicException('Bad storefront settings');
        }
    }

    /** @return array{status:int,body:array,cookie?:array{token:string,maxAge:int},allow?:string} */
    public function handle(string $action, string $method, string $host, string $origin, string $type,
        string $body, string $session, string $peer, string $fetchSite = ''): array
    {
        if ($host !== parse_url($this->origin, PHP_URL_HOST)) return self::error(404,'Не найдено');
        if (in_array($action,self::GET,true)) $allow='GET';
        elseif (in_array($action,self::POST,true)) $allow='POST';
        else return self::error(404,'Не найдено');
        if ($allow !== $method) return self::error(405,'Метод не поддерживается') + ['allow'=>$allow];
        $payload = [];
        if ($method === 'POST') {
            if (!hash_equals($this->origin,$origin) || $fetchSite === 'cross-site') {
                return self::error(403,'Запрос не с витрины');
            }
            if (strtolower(trim(explode(';',$type,2)[0])) !== 'application/json') {
                return self::error(415,'Ожидаются данные JSON');
            }
            if (strlen($body)>8192) return self::error(413,'Запрос слишком велик');
            try {
                $raw=json_decode($body,false,16,JSON_THROW_ON_ERROR);
                if (!$raw instanceof \stdClass) return self::error(400,'Проверьте форму');
                $payload=json_decode($body,true,16,JSON_THROW_ON_ERROR);
            } catch (\JsonException) { return self::error(400,'Проверьте форму'); }
        }
        $buyer=$this->auth->sessionAccount($session);
        try {
            if ($action === 'session') return self::ok([
                'account'=>$buyer === null ? null : $this->profile($buyer),
                'privacy'=>$this->privacyUrl,'privacyVersion'=>$this->policy,'consentUrl'=>$this->consentUrl,
                'methods'=>['email'=>true,'phone'=>false],
            ]);
            if ($action === 'start') {
                if (($payload['channel']??null)!=='email' || ($payload['mode']??null)!=='login')
                    return self::error(400,'Доступен вход по email');
                $email=self::field($payload,'contact');
                if ($this->synthetic && !preg_match('/^[A-Za-z0-9._+-]+@example\.test$/iD',$email)) {
                    return self::error(400,'Для теста нужен адрес example.test');
                }
                return self::ok($this->auth->start($email,$peer,
                    ($payload['consent']??null)===true,self::field($payload,'policyVersion')));
            }
            if ($action === 'verify') {
                $result=$this->auth->verify(self::field($payload,'id'),self::field($payload,'code'));
                if ($buyer !== null) $this->auth->logout($session);
                return self::ok(['account'=>$this->profile($result['account']['id'])])
                    + ['cookie'=>['token'=>$result['sessionToken'],'maxAge'=>EmailAuth::SESSION_TTL]];
            }
            if ($action === 'logout') {
                if ($buyer !== null) $this->auth->logout($session);
                return self::ok(['ok'=>true]) + ['cookie'=>['token'=>'','maxAge'=>0]];
            }
            if ($buyer === null) return self::error(401,'Войдите, чтобы продолжить');
            if ($action === 'catalog') {
                $q=$this->db->prepare('SELECT name FROM hc_outlet WHERE id=? AND accepts_pickup=1');
                $q->execute([$this->point]); $name=$q->fetchColumn();
                $products=[];
                if ($name !== false) {
                    $q=$this->db->prepare('SELECT product_id AS id,name,price_kop FROM hc_offer
                        WHERE outlet_id=? AND is_published=1 ORDER BY name,product_id LIMIT 200');
                    $q->execute([$this->point]);
                    foreach ($q as $row) $products[]=['id'=>$row['id'],'name'=>$row['name'],'priceKop'=>(int)$row['price_kop']];
                }
                $profile=[];
                if ($name!==false && $this->hasPickupProfile) {
                    $q=$this->db->prepare('SELECT address,hours_label FROM hc_outlet_pickup_profile WHERE outlet_id=?');
                    $q->execute([$this->point]);
                    $profile=$q->fetch(PDO::FETCH_ASSOC)?:[];
                }
                return self::ok(['outlet'=>$name === false ? null : $name,'delivery'=>false,'products'=>$products,
                    'pickupAddress'=>$profile['address']??null,'pickupHours'=>$profile['hours_label']??null]);
            }
            if ($action === 'order') {
                if (($payload['method']??null)!=='pickup' || !is_array($payload['items']??null)
                    || !array_is_list($payload['items'])) return self::error(400,'Доступен только самовывоз');
                $phone=self::field($payload,'phone');
                if (!preg_match('/^[+0-9() .-]{8,30}$/D',$phone)) return self::error(400,'Укажите телефон получателя');
                $phone=preg_replace('/[() .-]/','',$phone) ?? '';
                if (preg_match('/^8[0-9]{10}$/D',$phone)) $phone='+7'.substr($phone,1);
                $row=PickupOrder::place($this->db,$buyer,$this->point,self::field($payload,'key'),
                    self::field($payload,'name'),$phone,$payload['items']);
                if (($payload['saveName']??null)===true) {
                    // Checkout is already durable. A retry safely replays it before attempting this optional update.
                    $this->db->prepare('UPDATE hc_buyer SET display_name=? WHERE id=? AND display_name IS NULL')
                        ->execute([trim(self::field($payload,'name')),$buyer]);
                }
                return self::ok(['number'=>$row['number'],'status'=>self::status($row['status']),
                    'totalKop'=>$row['totalKop'],'isDelivery'=>false]);
            }
            $q=$this->db->prepare("SELECT number,status,total_kop,DATE_FORMAT(created_at,'%Y-%m-%dT%H:%i:%sZ') AS created
                FROM hc_order WHERE buyer_id=? ORDER BY created_at DESC,number DESC LIMIT 30");
            $q->execute([$buyer]);$orders=[];
            foreach ($q as $row) $orders[]=['number'=>(string)$row['number'],'status'=>self::status($row['status']),
                'totalKop'=>(int)$row['total_kop'],'isDelivery'=>false,'createdAt'=>$row['created']];
            return self::ok(['orders'=>$orders]);
        } catch (DomainException $e) {
            return match($e->getMessage()) {
                'rate_limited'=>self::error(429,'Слишком много попыток. Попробуйте позже.'),
                'catalog_changed'=>self::error(409,'Каталог изменился. Проверьте цены и состав заказа.'),
                'pickup_unavailable'=>self::error(409,'Точка пока не принимает заказы.'),
                'idempotency_conflict'=>self::error(409,'Данные повтора отличаются. Проверьте историю заказов.'),
                'email_unavailable'=>self::error(503,'Не удалось отправить код. Попробуйте позже.'),
                'invalid_code'=>self::error(400,'Код неверный или истёк.'),
                'consent_required'=>self::error(400,'Подтвердите актуальные условия обработки данных.'),
                default=>self::error(400,'Проверьте заполненные поля.'),
            };
        }
    }

    private function profile(string $id): ?array
    {
        $q=$this->db->prepare("SELECT b.display_name,b.card_number,
            (SELECT c.canonical FROM hc_buyer_contact c WHERE c.buyer_id=b.id AND c.kind='email' ORDER BY c.verified_at LIMIT 1) AS email
            FROM hc_buyer b WHERE b.id=?");
        $q->execute([$id]);$row=$q->fetch(PDO::FETCH_ASSOC);
        if ($row===false) return null;
        return ['name'=>$row['display_name'],'email'=>$row['email'],'phone'=>null,
            'card'=>['number'=>$row['card_number']]];
    }
    private static function field(array $data,string $name): string
    {
        if (!is_string($data[$name]??null)) throw new DomainException('invalid_field');
        return $data[$name];
    }
    private static function status(string $status): string
    {
        return match($status){'ACCEPTED'=>'CONFIRMED','COMPLETED'=>'DONE',default=>$status};
    }
    private static function ok(array $value): array { return ['status'=>200,'body'=>$value]; }
    private static function error(int $status,string $value): array { return ['status'=>$status,'body'=>['error'=>$value]]; }
}
