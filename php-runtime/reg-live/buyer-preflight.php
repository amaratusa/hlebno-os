<?php
declare(strict_types=1);

// Read-only acceptance for the staged candidate. Do not put it under www.
if(PHP_SAPI!=='cli'){http_response_code(404);exit;}
require_once __DIR__.'/src/BuyerDbPrivileges.php';
try{
    $p=realpath(__DIR__.'/..');
    if(!$p||basename($p)!=='hlebno-production-private'||!preg_match('/^buyer-stage-[a-f0-9]{7,40}$/D',basename(__DIR__)))throw new RuntimeException();
    foreach(['buyer-app-pass','buyer-hmac.key','auth-mail-pass'] as $name){
        $file=$p.'/'.$name;
        if(!is_file($file)||is_link($file)||((int)fileperms($file)&0077)!==0)throw new RuntimeException();
    }
    if(filesize($p.'/buyer-hmac.key')!==32||file_exists($p.'/buyer-release.json')||is_link($p.'/buyer-release.json'))throw new RuntimeException();
    $pw=@file_get_contents($p.'/buyer-app-pass',false,null,0,129);
    if(!is_string($pw)||!preg_match('/^[a-f0-9]{48}$/D',trim($pw)))throw new RuntimeException();
    $db=new PDO('mysql:host=127.0.0.1;port=3306;dbname=u3502281_hlebno_live;charset=utf8mb4',
        'u3502281_buyer_app',trim($pw),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
    unset($pw);
    \Hlebno\PhpRuntime\BuyerDbPrivileges::assertFor($db,'u3502281_hlebno_live');
    $db->exec('START TRANSACTION READ ONLY');
    try{
        $offers=(int)$db->query('SELECT COUNT(*) FROM hc_offer WHERE is_published=1')->fetchColumn();
        $prepared=(int)$db->query('SELECT COUNT(*) FROM hc_outlet o INNER JOIN hc_outlet_pickup_profile p ON p.outlet_id=o.id
            WHERE o.accepts_pickup=1 AND p.address<>"" AND p.hours_label<>""')->fetchColumn();
        if($offers<1||$prepared<1)throw new RuntimeException();
        $noStaff=false;
        try{$db->query('SELECT * FROM hc_staff_credential LIMIT 0');}
        catch(PDOException $e){$noStaff=(int)($e->errorInfo[1]??0)===1142;}
        if(!$noStaff)throw new RuntimeException();
        $db->exec('COMMIT');
    }catch(Throwable){$db->exec('ROLLBACK');throw new RuntimeException();}
    echo "REG_BUYER_PREFLIGHT_PASS grants,live-switch-absent,secrets-mode,point,catalog,staff-denied,read-only\n";
}catch(Throwable){
    fwrite(STDERR,"REG_BUYER_PREFLIGHT_FAILED\n");exit(1);
}
