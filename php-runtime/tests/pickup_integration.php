<?php
declare(strict_types=1);

require __DIR__ . '/../src/PickupOrder.php';

use Hlebno\PhpRuntime\PickupOrder;

$dsn = getenv('HLEBNO_TEST_MYSQL_DSN') ?: '';
if (!preg_match('/^mysql:host=(?:127\\.0\\.0\\.1|localhost);port=[0-9]{2,5};dbname=hlebno_php_test;charset=utf8mb4$/D', $dsn)) {
    throw new RuntimeException('Only an isolated loopback hlebno_php_test database is allowed');
}
$db = new PDO($dsn, getenv('HLEBNO_TEST_MYSQL_USER') ?: '', getenv('HLEBNO_TEST_MYSQL_PASSWORD') ?: '', [
    PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES=>false,
]);
if ($db->query('SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()')->fetchColumn() != 0) {
    throw new RuntimeException('Expected a new, empty test database');
}
$migration = file_get_contents(__DIR__ . '/../migrations/001_buyer_order.sql');
if ($migration === false) throw new RuntimeException('Cannot read migration');
foreach (array_filter(array_map('trim', explode(';', $migration))) as $statement) $db->exec($statement);

function same(mixed $expected, mixed $actual, string $what): void {
    if ($expected !== $actual) throw new RuntimeException($what);
}
function reject(callable $run, string $reason): void {
    try { $run(); } catch (DomainException $e) { same($reason, $e->getMessage(), 'wrong rejection'); return; }
    throw new RuntimeException('Expected ' . $reason);
}
$buyer = str_repeat('a', 32); $other = str_repeat('c', 32);
$point = str_repeat('b', 32); $sku = str_repeat('d', 32);
$db->prepare('INSERT INTO hc_buyer(id,card_number) VALUES (?,?),(?,?)')
    ->execute([$buyer,str_repeat('e',32),$other,str_repeat('f',32)]);
$db->prepare('INSERT INTO hc_outlet(id,name,accepts_pickup) VALUES (?,?,TRUE)')->execute([$point,'Synthetic point']);
$db->prepare('INSERT INTO hc_offer(outlet_id,product_id,name,price_kop,is_published) VALUES (?,?,?,?,TRUE)')
    ->execute([$point,$sku,'Synthetic product',35000]);
$db->prepare("INSERT INTO hc_buyer_contact(kind,canonical,buyer_id,verified_at) VALUES ('phone',?,?,NOW())")
    ->execute(['+12025550103',$buyer]);
$original = [['id'=>$sku,'qty'=>2,'priceKop'=>35000]];
$key = '01234567-89ab-4def-8abc-0123456789ab';
$next = '01234567-89ac-4def-8abc-0123456789ab';
$first = PickupOrder::place($db,$buyer,$point,$key,'Fixture','+12025550101',$original);
same(false,$first['replayed'],'first request treated as retry');
same(70000,$first['totalKop'],'server total wrong');
$replay = PickupOrder::place($db,$buyer,$point,$key,'Fixture','+12025550101',$original);
same($first['number'],$replay['number'],'retry duplicates order');
same(true,$replay['replayed'],'retry not detected');
reject(fn()=>PickupOrder::place($db,$buyer,$point,$key,'Changed','+12025550101',$original),'idempotency_conflict');
reject(fn()=>PickupOrder::place($db,$buyer,$point,$next,'Fixture','+12025550101',
    [['id'=>$sku,'qty'=>2,'priceKop'=>30000]]),'catalog_changed');
reject(fn()=>PickupOrder::place($db,$buyer,$point,$next,'Fixture','+12025550101',[$original[0],$original[0]]),'invalid_item');
same(1,(int)$db->query('SELECT COUNT(*) FROM hc_order')->fetchColumn(),'failed request changed database');
same('+12025550103',$db->query('SELECT canonical FROM hc_buyer_contact')->fetchColumn(),'receipt phone changed verified contact');
$separate = PickupOrder::place($db,$other,$point,$key,'Other fixture','+12025550102',$original);
same(false,$separate['replayed'],'different buyers shared an idempotency scope');
same(2,(int)$db->query('SELECT COUNT(*) FROM hc_order')->fetchColumn(),'missing second fixture order');
echo "PHP/MySQL pickup test passed\n";
