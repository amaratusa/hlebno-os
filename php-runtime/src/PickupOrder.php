<?php
declare(strict_types=1);

namespace Hlebno\PhpRuntime;

use DomainException;
use PDO;
use Throwable;

final class PickupOrder
{
    // The HTTP boundary must supply a buyer ID from an authenticated session.
    // A submitted account ID, phone or email is not proof of identity.
    public static function place(PDO $db, string $buyer, string $point, string $key,
        string $name, string $phone, array $lines): array
    {
        $name = trim($name);
        if (!preg_match('/^[a-f0-9]{32}$/D', $buyer) || !preg_match('/^[a-f0-9]{32}$/D', $point)
            || !preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/D', $key)
            || !preg_match('/^[^\p{C}]{1,100}$/uD', $name)
            || !preg_match('/^\+[1-9][0-9]{7,14}$/D', $phone)
            || count($lines) < 1 || count($lines) > 40) {
            throw new DomainException('invalid_order');
        }

        $items = [];
        foreach ($lines as $line) {
            if (!is_array($line)) throw new DomainException('invalid_item');
            $sku = $line['id'] ?? null;
            $qty = $line['qty'] ?? null;
            $quoted = $line['priceKop'] ?? null;
            if (!is_string($sku) || !preg_match('/^[a-f0-9]{32}$/D', $sku)
                || !is_int($qty) || $qty < 1 || $qty > 100 || !is_int($quoted)
                || $quoted < 1 || $quoted > 100000000 || isset($items[$sku])) {
                throw new DomainException('invalid_item');
            }
            $items[$sku] = [$qty, $quoted];
        }
        ksort($items, SORT_STRING);
        $fingerprint = hash('sha256', json_encode([$point,$name,$phone,$items], JSON_THROW_ON_ERROR));
        $db->beginTransaction();
        try {
            // Serialize checkouts of one buyer so even simultaneous retries cannot double-create.
            $lock = $db->prepare('SELECT id FROM hc_buyer WHERE id = ? FOR UPDATE');
            $lock->execute([$buyer]);
            if (!$lock->fetchColumn()) throw new DomainException('no_buyer');
            $read = $db->prepare('SELECT number,total_kop,status,request_fingerprint FROM hc_order
                WHERE buyer_id = ? AND request_key = ? FOR UPDATE');
            $read->execute([$buyer, $key]);
            $old = $read->fetch(PDO::FETCH_ASSOC);
            if ($old !== false) {
                if (!hash_equals($old['request_fingerprint'], $fingerprint)) {
                    throw new DomainException('idempotency_conflict');
                }
                $db->commit();
                return ['number'=>(string)$old['number'], 'totalKop'=>(int)$old['total_kop'],
                    'status'=>$old['status'], 'replayed'=>true];
            }

            $pick = $db->prepare('SELECT id FROM hc_outlet WHERE id = ? AND accepts_pickup = 1 FOR SHARE');
            $pick->execute([$point]);
            if (!$pick->fetchColumn()) throw new DomainException('pickup_unavailable');
            $offer = $db->prepare('SELECT name,price_kop FROM hc_offer
                WHERE outlet_id = ? AND product_id = ? AND is_published = 1 FOR SHARE');
            $total = 0;
            $snapshots = [];
            foreach ($items as $sku => [$qty, $quoted]) {
                $offer->execute([$point, $sku]);
                $row = $offer->fetch(PDO::FETCH_ASSOC);
                if ($row === false || (int)$row['price_kop'] !== $quoted) {
                    throw new DomainException('catalog_changed');
                }
                $total += $qty * (int)$row['price_kop'];
                $snapshots[] = [$sku, $row['name'], $qty, (int)$row['price_kop']];
            }
            $id = bin2hex(random_bytes(16));
            $insert = $db->prepare('INSERT INTO hc_order (id,buyer_id,outlet_id,request_key,request_fingerprint,
                recipient_name,recipient_phone,total_kop) VALUES (?,?,?,?,?,?,?,?)');
            $insert->execute([$id,$buyer,$point,$key,$fingerprint,$name,$phone,$total]);
            $number = $db->lastInsertId();
            $insertLine = $db->prepare('INSERT INTO hc_order_line
                (order_id,product_id,product_name,qty,unit_kop) VALUES (?,?,?,?,?)');
            foreach ($snapshots as $line) $insertLine->execute([$id,...$line]);
            $db->commit();
            return ['number'=>$number, 'totalKop'=>$total, 'status'=>'NEW', 'replayed'=>false];
        } catch (Throwable $error) {
            if ($db->inTransaction()) $db->rollBack();
            throw $error;
        }
    }
}
