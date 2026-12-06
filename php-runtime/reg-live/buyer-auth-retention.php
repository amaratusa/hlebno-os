<?php
declare(strict_types=1);

// This CLI job lives outside www. No HTTP access, no account or order data in output.
if(PHP_SAPI!=='cli'){http_response_code(404);exit;}
if($argc!==2||!in_array($argv[1],['--dry-run','--apply'],true)){
    fwrite(STDERR,"usage: buyer-auth-retention.php --dry-run|--apply\n");exit(2);
}
ini_set('display_errors','0');
require_once __DIR__.'/src/BuyerAuthRetention.php';
require_once __DIR__.'/src/BuyerDbPrivileges.php';
try{
    $private=dirname(__DIR__);
    if (basename(__DIR__)!=='buyer-runtime'||basename($private)!=='hlebno-production-private'
        ||realpath($private)!==$private) throw new RuntimeException();
    $path=$private.'/buyer-app-pass';
    if(!is_file($path)||is_link($path)||((int)fileperms($path)&0077)!==0) throw new RuntimeException();
    $secret=@file_get_contents($path,false,null,0,129);
    if(!is_string($secret)||trim($secret)===''||strlen($secret)>128) throw new RuntimeException();
    $db=new PDO('mysql:host=127.0.0.1;port=3306;dbname=u3502281_hlebno_live;charset=utf8mb4',
        'u3502281_buyer_app',trim($secret),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
    unset($secret);
    \Hlebno\PhpRuntime\BuyerDbPrivileges::assertFor($db,'u3502281_hlebno_live');
    $counts=\Hlebno\PhpRuntime\BuyerAuthRetention::run($db,$argv[1]==='--apply');
    echo json_encode(['mode'=>$argv[1],'rows'=>$counts],JSON_THROW_ON_ERROR),"\n";
}catch(Throwable){
    fwrite(STDERR,"Buyer auth retention failed.\n");exit(1);
}
