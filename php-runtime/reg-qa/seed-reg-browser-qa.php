<?php
declare(strict_types=1);

use Hlebno\PhpRuntime\RegBrowserQa;
use Hlebno\PhpRuntime\StaffAuth;

if (PHP_SAPI!=='cli'||$argc!==2||$argv[1]!=='--reg-qa-only'||!extension_loaded('sodium')) exit(2);
umask(0077);
require __DIR__.'/RegBrowserQa.php';
$private=dirname(__DIR__);
$lock=fopen($private.'/browser-qa.seed.lock','c');
if (!$lock||!flock($lock,LOCK_EX|LOCK_NB)) exit(3);

function writeNew(string $path,string $data): void
{
    $h=@fopen($path,'x');
    if (!$h) throw new RuntimeException('private file already exists');
    try {
        if (fwrite($h,$data)!==strlen($data)) throw new RuntimeException('private write failed');
    } finally {fclose($h);}
}
$db=null;$created=[];$committed=false;
try {
    foreach (['browser-outlet','browser-buyer-key','browser-staff-key','browser-staff-fixtures.json'] as $f) {
        if (file_exists($private.'/'.$f)||is_link($private.'/'.$f)) throw new RuntimeException('refuse to overwrite test access');
    }
    $db=RegBrowserQa::db($private);
    $buyerKey=random_bytes(32);
    $staffKey=random_bytes(32);
    $auth=new StaffAuth($db,$staffKey);
    $primary=bin2hex(random_bytes(16));$secondary=bin2hex(random_bytes(16));$sku=bin2hex(random_bytes(16));
    $db->beginTransaction();
    $q=$db->prepare('INSERT INTO hc_outlet(id,name,accepts_pickup) VALUES (?,?,?)');
    $q->execute([$primary,'QA: pilot pickup',1]);
    $q->execute([$secondary,'QA: separate outlet',0]);
    $db->prepare('INSERT INTO hc_offer(outlet_id,product_id,name,price_kop,is_published) VALUES (?,?,?,?,1)')
        ->execute([$primary,$sku,'QA: demo bread',15000]);
    $accounts=[];
    $q=$db->prepare('INSERT INTO hc_staff(id,role,outlet_id,active) VALUES (?,?,?,1)');
    $c=$db->prepare('INSERT INTO hc_staff_credential(staff_id,email,password_hash,mfa_ciphertext) VALUES (?,?,?,?)');
    foreach ([['owner','OWNER',null],['manager','MANAGER',$primary],['other-point','MANAGER',$secondary]] as [$n,$role,$outlet]) {
        $id=bin2hex(random_bytes(16));$email='hlebno-qa-'.$n.'@example.test';
        $password=bin2hex(random_bytes(18));$seed=random_bytes(20);
        $q->execute([$id,$role,$outlet]);
        $c->execute([$id,$email,password_hash($password,PASSWORD_BCRYPT),$auth->sealTotpSeed($seed)]);
        $accounts[$n]=['email'=>$email,'password'=>$password,'seedHex'=>bin2hex($seed)];
    }
    foreach (['browser-outlet'=>$primary,'browser-buyer-key'=>bin2hex($buyerKey),'browser-staff-key'=>bin2hex($staffKey),
        'browser-staff-fixtures.json'=>json_encode($accounts,JSON_THROW_ON_ERROR)] as $f=>$value) {
        $path=$private.'/'.$f;
        writeNew($path,$value);
        $created[]=$path;
    }
    $db->commit();$committed=true;
    echo "REG_BROWSER_QA_SEEDED: buyer catalog and three isolated staff roles\n";
} catch (Throwable) {
    if ($db?->inTransaction()) $db->rollBack();
    if (!$committed) foreach ($created as $path) @unlink($path);
    fwrite(STDERR,"No seed applied. Check the separate QA configuration privately.\n");
    exit(1);
}
