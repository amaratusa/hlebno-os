<?php
declare(strict_types=1);
use Hlebno\PhpRuntime\BuyerDbPrivileges;
use Hlebno\PhpRuntime\BuyerCodeTransport;
use Hlebno\PhpRuntime\BuyerHttp;
use Hlebno\PhpRuntime\EmailAuth;
require_once __DIR__.'/../src/BuyerDbPrivileges.php';
require_once __DIR__.'/../src/BuyerHttp.php';

$dsn=getenv('HLEBNO_TEST_MYSQL_DSN')?:'';
if(!preg_match('/^mysql:host=127\.0\.0\.1;port=[0-9]{2,5};dbname=hlebno_php_test;charset=utf8mb4$/D',$dsn)) throw new RuntimeException();
$settings=[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false];
$db=new PDO($dsn,'buyer_fixture','fixture-buyer-only',$settings);
$setup=new PDO($dsn,'fixture_user','runner-fixture-only',$settings);
BuyerDbPrivileges::assertFor($db,'hlebno_php_test');
$check=static function(bool $pass):void{if(!$pass)throw new RuntimeException('buyer permission assertion');};
$point=bin2hex(random_bytes(16)); $sku=bin2hex(random_bytes(16));
$setup->prepare("INSERT INTO hc_outlet(id,name,accepts_pickup) VALUES (?,'Fixture only',1)")->execute([$point]);
$setup->prepare("INSERT INTO hc_offer(outlet_id,product_id,name,price_kop,is_published)
VALUES (?,?,'Fixture bread',17500,1)")->execute([$point,$sku]);
$mail=new class implements BuyerCodeTransport{public string $otp='';public function sendCode(string $email,string $code):void{$this->otp=$code;}};
$host='buyer.example.test';$origin='https://'.$host;$auth=new EmailAuth($db,$mail,random_bytes(32),'v1');
$api=new BuyerHttp($db,$auth,$origin,$origin.'/privacy-v1.html','v1',$point,true,true,$origin.'/consent-v1.html');
$req=static fn(string $op,string $method,array $data=[],string $session='')=>
    $api->handle($op,$method,$host,$origin,'application/json',json_encode((object)$data),$session,'192.0.2.99');
$start=$req('start','POST',['channel'=>'email','mode'=>'login','contact'=>'db-role@example.test','consent'=>true,'policyVersion'=>'v1']);
$check($start['status']===200);
$verified=$req('verify','POST',['id'=>$start['body']['id'],'code'=>$mail->otp]);
$check($verified['status']===200&&isset($verified['body']['account']['card']['number']));
$token=$verified['cookie']['token'];
$check($req('catalog','GET',session:$token)['body']['products'][0]['id']===$sku);
$payload=['method'=>'pickup','key'=>'01234567-fedc-4def-8abc-0123456789ab',
    'name'=>'Fixture buyer','phone'=>'+12025550199','saveName'=>true,'items'=>[['id'=>$sku,'qty'=>2,'priceKop'=>17500]]];
$order=$req('order','POST',$payload,$token);
$replay=$req('order','POST',$payload,$token);
$check($replay===$order);
$check($order['status']===200&&$order['body']['totalKop']===35000);
$row=$setup->prepare('SELECT outlet_id,total_kop FROM hc_order WHERE number=?');
$row->execute([$order['body']['number']]); $staged=$row->fetch(PDO::FETCH_ASSOC);
$check($staged['outlet_id']===$point&&(int)$staged['total_kop']===35000);
$check(count($req('orders','GET',session:$token)['body']['orders'])===1);
$check($req('logout','POST',session:$token)['status']===200);
$denied=static function(string $sql)use($db,$check):void{
    try{$db->exec($sql);}
    catch(PDOException $e){$check(in_array((int)$e->errorInfo[1],[1044,1142,1143],true));return;}
    throw new RuntimeException('unexpected SQL permission');
};
$denied('SELECT * FROM hc_staff_credential LIMIT 0');
$denied("UPDATE hc_order SET status='COMPLETED' WHERE 1=0");
$denied('DELETE FROM hc_buyer WHERE 1=0');
$denied('CREATE TABLE unauthorized_fixture (id INT)');
$blocked=false;
try{BuyerDbPrivileges::assertFor($setup,'hlebno_php_test');}catch(RuntimeException){$blocked=true;}
$check($blocked);
echo "STOREFRONT_ROLE_E2E_PASS\n";
