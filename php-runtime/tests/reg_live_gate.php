<?php
declare(strict_types=1);
require dirname(__DIR__).'/reg-live/BuyerRegRelease.php';
use Hlebno\PhpRuntime\BuyerRegRelease;
function check(bool $ok): void { if (!$ok) throw new RuntimeException('release gate assertion'); }
function blocked(string $private,string $public): void {
    $passed=false;
    try { BuyerRegRelease::settings($private,$public); $passed=true; } catch (Throwable) {}
    check(!$passed);
}
$root=sys_get_temp_dir().'/hlebno-release-'.bin2hex(random_bytes(8));
$private=$root.'/private';
$public=$root.'/public';
mkdir($private,0700,true); mkdir($public,0700);
$config=$private.'/buyer-release.json';
$policy=$public.'/privacy-v1.html';
$consent=$public.'/consent-v1.html';
$consentBody='Synthetic consent text; not valid for launch';
$body='Synthetic privacy document; not valid for a real launch';
$data=['enabled'=>true,'policyVersion'=>'v1','policySha256'=>hash('sha256',$body),'consentSha256'=>hash('sha256',$consentBody),'outletId'=>str_repeat('a',32)];
$save=static function (array $data) use($config): void {
    file_put_contents($config,json_encode($data,JSON_THROW_ON_ERROR)); chmod($config,0600); clearstatcache();
};
try {
    blocked($private,$public);
    $save(['enabled'=>false]+$data); blocked($private,$public);
    $save($data); blocked($private,$public);
    file_put_contents($policy,$body.'changed'); blocked($private,$public);
    file_put_contents($policy,$body);
    blocked($private,$public);
    file_put_contents($consent,$consentBody.'changed'); blocked($private,$public);
    file_put_contents($consent,$consentBody);
    check(BuyerRegRelease::settings($private,$public)===[$data['outletId'],'v1','https://xlebno.ru/privacy-v1.html','https://xlebno.ru/consent-v1.html']);
    chmod($config,0644); clearstatcache(); blocked($private,$public);
    $save(['enabled'=>'true']+$data); blocked($private,$public);
    $save(['policyVersion'=>'qa-v1']+$data); blocked($private,$public);
    $save(['outletId'=>'']+$data); blocked($private,$public);
    $save($data); unlink($policy); symlink($config,$policy); blocked($private,$public);
    echo "REG_LIVE_GATE_PASS\n";
} finally {
    if (is_file($config)) unlink($config);
    if (is_file($policy)||is_link($policy)) unlink($policy);
    if (is_file($consent)) unlink($consent);
    rmdir($private); rmdir($public); rmdir($root);
}
