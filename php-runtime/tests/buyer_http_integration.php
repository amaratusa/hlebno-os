<?php
declare(strict_types=1);

require __DIR__ . '/email_integration.php';
require __DIR__ . '/../src/BuyerHttp.php';

use Hlebno\PhpRuntime\BuyerHttp;

$mail->fail=false;
$origin='https://buyer.example.test';
$host='buyer.example.test';
$api=new BuyerHttp($db,$auth,$origin,$origin.'/privacy.html','test-policy-v1',$point);
$call=static function(string $action,string $method='GET',array $payload=[],string $token='',?string $from=null,
    ?string $hostname=null,string $type='application/json',string $fetchSite='same-origin') use($api,$origin,$host): array {
    return $api->handle($action,$method,$hostname??$host,$from??$origin,$type,
        json_encode((object)$payload,JSON_THROW_ON_ERROR),$token,'192.0.2.9',$fetchSite);
};
same(404,$call('staff')['status'],'staff routes are not allowed');
same(404,$call('session',hostname:'wrong.example.test')['status'],'wrong host accepted');
same(405,$call('verify')['status'],'wrong method accepted');
same(403,$call('start','POST',from:'https://wrong.example.test')['status'],'foreign origin accepted');
same(403,$call('start','POST',fetchSite:'cross-site')['status'],'cross-site browser request accepted');
same(415,$call('start','POST',type:'text/plain')['status'],'wrong content type accepted');
same(413,$api->handle('start','POST',$host,$origin,'application/json',str_repeat('a',8193),'','192.0.2.9')['status'],'oversize accepted');
same(401,$call('catalog')['status'],'catalog unexpectedly authenticated');
same(false,$call('session')['body']['methods']['phone'],'phone signup should not be offered');
$login=static function(string $contact)use($call,$mail):array{
    $start=$call('start','POST',['channel'=>'email','mode'=>'login','contact'=>$contact,
        'consent'=>true,'policyVersion'=>'test-policy-v1']);
    same(200,$start['status'],'start failed');
    $login=$call('verify','POST',['id'=>$start['body']['id'],'code'=>$mail->sent[$contact]]);
    same(200,$login['status'],'verify failed');
    same(false,isset($login['body']['sessionToken']),'raw token included in JSON');
    same(64,strlen($login['cookie']['token']),'session token length');
    return $login;
};
$l=$login('httpbuyer@example.test');$token=$l['cookie']['token'];
same($l['body']['account']['card']['number'],$call('session',token:$token)['body']['account']['card']['number'],'account/session mismatch');
same(35000,$call('catalog',token:$token)['body']['products'][0]['priceKop'],'catalog price mismatch');
$basket=['method'=>'pickup','key'=>'c1234567-89ab-4def-8abc-0123456789ab','name'=>'Test recipient',
    'phone'=>'+1 (202) 555-0122','items'=>[['id'=>$sku,'qty'=>2,'priceKop'=>35000]]];
$o=$call('order','POST',$basket,$token);
same(200,$o['status'],'order failed');
same($o['body']['number'],$call('order','POST',$basket,$token)['body']['number'],'HTTP retries duplicated order');
same(1,count($call('orders',token:$token)['body']['orders']),'missing test order in history');
same(null,$call('session',token:$token)['body']['account']['phone'],'recipient phone became login contact');
$l2=$login('otherbuyer@example.test');
same([],$call('orders',token:$l2['cookie']['token'])['body']['orders'],'another buyer can see prior buyer order');
same(0,$call('logout','POST',[],$token)['cookie']['maxAge'],'logout did not expire cookie');
same(401,$call('orders',token:$token)['status'],'buyer can still use logged-out token');
echo "Web contract: verified OTP, cart, pickup, isolated history and logout\n";
