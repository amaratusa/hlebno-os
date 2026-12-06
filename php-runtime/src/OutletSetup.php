<?php
declare(strict_types=1);
namespace Hlebno\PhpRuntime;

use DomainException;
use PDO;
use Throwable;

final class OutletSetup
{
    public function __construct(private readonly PDO $db) {}

    public function isOwner(string $token): bool
    {
        return $this->actor($token,false)!==null;
    }

    private function actor(string $token,bool $lock): ?string
    {
        if (!preg_match('/^[a-f0-9]{64}$/D',$token)) return null;
        $q=$this->db->prepare("SELECT st.id FROM hc_staff_session s JOIN hc_staff st ON st.id=s.staff_id
            WHERE s.token_hash=? AND s.expires_at>UTC_TIMESTAMP(6) AND st.active=1 AND st.role='OWNER'".
            ($lock?' FOR UPDATE':''));
        $q->execute([hash('sha256',$token)]);
        $id=$q->fetchColumn();
        return is_string($id)?$id:null;
    }

    public function save(string $token,array $post): void
    {
        $this->db->beginTransaction();
        try {
            $actor=$this->actor($token,true);
            if ($actor===null) throw new DomainException('owner_required');
            $mode=$post['mode']??null;
            if ($mode==='create_outlet'||$mode==='save_outlet') {
                $name=self::label($post,'name',100);
                $address=self::label($post,'address',240);
                $hours=self::label($post,'hours',160);
                if ($mode==='create_outlet') {
                    $id=bin2hex(random_bytes(16));
                    $this->db->prepare('INSERT INTO hc_outlet(id,name,accepts_pickup) VALUES (?,?,0)')->execute([$id,$name]);
                } else {
                    $id=$this->outlet($post);
                    $on=self::enabled($post,'accepts');
                    if ($on) {
                        $q=$this->db->prepare('SELECT 1 FROM hc_offer WHERE outlet_id=? AND is_published=1 LIMIT 1');
                        $q->execute([$id]);
                        if (!$q->fetchColumn()) throw new DomainException('catalog_empty');
                    }
                    $this->db->prepare('UPDATE hc_outlet SET name=?,accepts_pickup=? WHERE id=?')->execute([$name,(int)$on,$id]);
                }
                $q=$this->db->prepare('INSERT INTO hc_outlet_pickup_profile(outlet_id,address,hours_label,updated_by) VALUES (?,?,?,?) AS incoming
                    ON DUPLICATE KEY UPDATE address=incoming.address,hours_label=incoming.hours_label,
                    updated_by=incoming.updated_by,updated_at=UTC_TIMESTAMP(6)');
                $q->execute([$id,$address,$hours,$actor]);
            } elseif ($mode==='save_offer') {
                $id=$this->outlet($post);
                $name=self::label($post,'name',100);
                $amount=$post['price']??null;
                if (!is_string($amount)||!preg_match('/^([0-9]{1,7})(?:[.,]([0-9]{1,2}))?$/D',trim($amount),$m)) {
                    throw new DomainException('bad_price');
                }
                $kop=(int)$m[1]*100+(int)str_pad($m[2]??'',2,'0');
                if ($kop<1||$kop>100000000) throw new DomainException('bad_price');
                $offer=$post['product']??'';
                $pub=(int)self::enabled($post,'published');
                if ($offer==='') {
                    $this->db->prepare('INSERT INTO hc_offer(outlet_id,product_id,name,price_kop,is_published) VALUES (?,?,?,?,?)')
                        ->execute([$id,bin2hex(random_bytes(16)),$name,$kop,$pub]);
                } else {
                    if (!is_string($offer)||!preg_match('/^[a-f0-9]{32}$/D',$offer)) throw new DomainException('bad_offer');
                    $q=$this->db->prepare('SELECT 1 FROM hc_offer WHERE outlet_id=? AND product_id=? FOR UPDATE');
                    $q->execute([$id,$offer]);
                    if (!$q->fetchColumn()) throw new DomainException('bad_offer');
                    $this->db->prepare('UPDATE hc_offer SET name=?,price_kop=?,is_published=? WHERE outlet_id=? AND product_id=?')
                        ->execute([$name,$kop,$pub,$id,$offer]);
                }
            } else {throw new DomainException('bad_mode');}
            $this->db->commit();
        } catch (Throwable $e) {
            if ($this->db->inTransaction()) $this->db->rollBack();
            throw $e;
        }
    }

    public function html(string $token): string
    {
        $this->db->beginTransaction();
        try {
            if ($this->actor($token,true)===null) throw new DomainException('owner_required');
            $outlets=$this->db->query('SELECT o.id,o.name,o.accepts_pickup,p.address,p.hours_label
                FROM hc_outlet o LEFT JOIN hc_outlet_pickup_profile p ON p.outlet_id=o.id ORDER BY o.name,o.id LIMIT 30')->fetchAll(PDO::FETCH_ASSOC);
            $q=$this->db->prepare('SELECT product_id,name,price_kop,is_published FROM hc_offer WHERE outlet_id=? ORDER BY name,product_id LIMIT 150');
            foreach($outlets as &$row) {$q->execute([$row['id']]);$row['offers']=$q->fetchAll(PDO::FETCH_ASSOC);}
            unset($row);$this->db->commit();
        } catch (Throwable $e) {
            if ($this->db->inTransaction()) $this->db->rollBack();
            throw $e;
        }
        $h=static fn($text)=>htmlspecialchars((string)$text,ENT_QUOTES|ENT_SUBSTITUTE,'UTF-8');
        $doc='<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
            .'<title>Самовывоз и каталог · ХЛЕБНО</title><style>body{margin:auto;padding:1rem;max-width:54rem;font:16px system-ui;background:#181613;color:#f6eee2}input,button{font:inherit;max-width:100%;box-sizing:border-box;margin:.2rem;padding:.45rem}a{color:#f6c998}label{display:block}section{border:1px solid #655849;padding:1rem;margin:1rem 0;border-radius:12px}form+form{margin-top:1rem}</style>'
            .'<main><a href="?action=orders">К заказам</a><h1>Самовывоз и каталог</h1><p>Новые точки создаются закрытыми. Товары можно сначала сохранить скрытыми.</p>'
            .'<section><h2>Добавить точку</h2>'.self::fields($h,'create_outlet',[]).'</section>';
        foreach($outlets as $row){
            $doc.='<section><h2>'.$h($row['name']).'</h2>'.self::fields($h,'save_outlet',$row).'<h3>Новая позиция</h3>'
                .self::offer($h,$row['id'],[]).'<h3>Товары и цены</h3>';
            foreach($row['offers'] as $offer) $doc.=self::offer($h,$row['id'],$offer);
            $doc.='</section>';
        }
        return $doc.'</main></html>';
    }

    private static function fields(callable $h,string $mode,array $o): string
    {
        return '<form method="post" action="?action=setup-save"><input type="hidden" name="mode" value="'.$h($mode).'">'
            .'<input type="hidden" name="outlet" value="'.$h($o['id']??'').'">'
            .'<label>Название <input name="name" maxlength="100" required value="'.$h($o['name']??'').'"></label>'
            .'<label>Адрес <input name="address" maxlength="240" required value="'.$h($o['address']??'').'"></label>'
            .'<label>Часы выдачи <input name="hours" maxlength="160" required value="'.$h($o['hours_label']??'').'"></label>'
            .($mode==='save_outlet'?'<label><input type="checkbox" name="accepts" value="1"'.(!empty($o['accepts_pickup'])?' checked':'').'> Принимать самовывоз</label>':'')
            .'<button>Сохранить точку</button></form>';
    }

    private static function offer(callable $h,string $id,array $o): string
    {
        return '<form method="post" action="?action=setup-save"><input type="hidden" name="mode" value="save_offer">'
            .'<input type="hidden" name="outlet" value="'.$h($id).'"><input type="hidden" name="product" value="'.$h($o['product_id']??'').'">'
            .'<label>Товар <input name="name" maxlength="100" required value="'.$h($o['name']??'').'"></label>'
            .'<label>Цена, ₽ <input name="price" inputmode="decimal" required value="'.$h(isset($o['price_kop'])?number_format((int)$o['price_kop']/100,2,',',''):'').'"></label>'
            .'<label><input type="checkbox" name="published" value="1"'.(!empty($o['is_published'])?' checked':'').'> Показывать на витрине</label>'
            .'<button>Сохранить позицию</button></form>';
    }

    private function outlet(array $input): string
    {
        $id=$input['outlet']??null;
        if (!is_string($id)||!preg_match('/^[a-f0-9]{32}$/D',$id)) throw new DomainException('bad_outlet');
        $q=$this->db->prepare('SELECT id FROM hc_outlet WHERE id=? FOR UPDATE');$q->execute([$id]);
        if (!$q->fetchColumn()) throw new DomainException('bad_outlet');
        return $id;
    }
    private static function label(array $input,string $key,int $max): string
    {
        $v=$input[$key]??null;
        if (!is_string($v)||strlen($v)>4*$max||!preg_match('/^[^\p{C}]{1,'.$max.'}$/uD',trim($v))) throw new DomainException('bad_label');
        return trim($v);
    }
    private static function enabled(array $input,string $key): bool
    {
        $v=$input[$key]??null;
        if ($v!==null&&$v!=='1') throw new DomainException('bad_flag');
        return $v==='1';
    }
}
