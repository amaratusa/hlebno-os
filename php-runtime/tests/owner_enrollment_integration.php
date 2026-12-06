<?php
declare(strict_types=1);
require __DIR__.'/../src/OwnerEnrollmentHttp.php';

use Hlebno\PhpRuntime\OwnerEnrollment;
use Hlebno\PhpRuntime\OwnerEnrollmentHttp;
use Hlebno\PhpRuntime\StaffAuth;

function want(mixed $a,mixed $b,string $m): void {if ($a!==$b) throw new RuntimeException($m);}
function decode32(string $base32): string {
    $alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';$out='';$c=0;$n=0;
    foreach(str_split($base32) as $k){$c=($c<<5)|strpos($alphabet,$k);$n+=5;
        if($n>=8){$n-=8;$out.=chr(($c>>$n)&255);$c&=(1<<$n)-1;}}
    return $out;
}
$dsn=getenv('HLEBNO_TEST_MYSQL_DSN')?:'';
if(!preg_match('~^mysql:host=127\.0\.0\.1;port=[0-9]{2,5};dbname=hlebno_php_test;charset=utf8mb4$~D',$dsn)) throw new RuntimeException('QA database only');
$db=new PDO($dsn,getenv('HLEBNO_TEST_MYSQL_USER')?:'',getenv('HLEBNO_TEST_MYSQL_PASSWORD')?:'',
    [PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
want(0,(int)$db->query('SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()')->fetchColumn(),'expected empty QA schema');
foreach(glob(__DIR__.'/../migrations/00*.sql') as $f) foreach(array_filter(array_map('trim',explode(';',file_get_contents($f)))) as $sql) $db->exec($sql);
$key=random_bytes(32);$svc=new OwnerEnrollment($db,$key);
$http=new OwnerEnrollmentHttp($svc,'https://owner.example.test');
$now=time();$invite=bin2hex(random_bytes(32));
$req=static fn($method,$action,$payload=[],$cookie='',$origin='https://owner.example.test',$site='same-origin') =>
    $http->handle($method,'owner.example.test',$origin,$site,'application/x-www-form-urlencoded',$action,$payload,$cookie,str_repeat('a',24),$now);
$svc->arm('owner@example.test',hash('sha256',$invite),$now);
want('MZXW6YTBOI',OwnerEnrollment::base32('foobar'),'RFC base32 sample failed');
want(200,$req('GET','')['status'],'start page unavailable');
want(403,$req('POST','begin',['invite'=>$invite],'','https://other.example.test','cross-site')['status'],'external invite request accepted');
want(403,$req('POST','begin',['invite'=>str_repeat('a',64)])['status'],'wrong invite accepted');
$b=$req('POST','begin',['invite'=>$invite],'','null');
want(303,$b['status'],'browser setup did not claim invite');
want(403,$req('POST','begin',['invite'=>$invite])['status'],'invite reused');
want(403,$http->handle('GET','owner.example.test','','same-origin','','',[],$b['cookie'],str_repeat('a',24),$now+OwnerEnrollment::INVITE_SECONDS)['status'],'expired session still active');
$cookie=$b['cookie'];$view=$svc->form($cookie,$now);
want(200,$req('GET','',[],$cookie)['status'],'form not rendered');
$seed=decode32($view['secret']);want(20,strlen($seed),'invalid authenticator seed length');$step=intdiv($now,30);
$otp=StaffAuth::codeAtStep($seed,$step);
$window=array_map(fn($s)=>StaffAuth::codeAtStep($seed,$s),[$step-1,$step,$step+1]);
$bad='000000';while(in_array($bad,$window,true))$bad=str_pad((string)((int)$bad+1),6,'0',STR_PAD_LEFT);
$pw='synthetic-owner-fixture-'.$invite;
$pw=substr($pw,0,48);
$data=['csrf'=>$view['csrf'],'password'=>$pw,'repeat'=>$pw,'otp'=>$otp];
want(403,$req('POST','finish',array_replace($data,['csrf'=>str_repeat('f',64)]),$cookie)['status'],'forged CSRF was accepted');
want(422,$req('POST','finish',array_replace($data,['repeat'=>'different']),$cookie)['status'],'mismatched password was accepted');
want(422,$req('POST','finish',array_replace($data,['otp'=>$bad]),$cookie)['status'],'wrong TOTP accepted');
want(0,(int)$db->query("SELECT COUNT(*) FROM hc_staff WHERE role='OWNER'")->fetchColumn(),'owner created before validation');
want(303,$req('POST','finish',$data,$cookie)['status'],'owner activation failed');
want(403,$req('POST','finish',$data,$cookie)['status'],'completed session reused');
want(1,(int)$db->query("SELECT COUNT(*) FROM hc_staff WHERE role='OWNER' AND active=1")->fetchColumn(),'wrong owner count');
want(1,(int)$db->query('SELECT COUNT(*) FROM hc_owner_enrollment WHERE completed_at IS NOT NULL AND seed_cipher IS NULL AND session_hash IS NULL')->fetchColumn(),'enrollment secrets not cleared');
$staff=new StaffAuth($db,$key);
$next=($step+2)*30;
want(64,strlen($staff->login('owner@example.test',$pw,StaffAuth::codeAtStep($seed,$step+2),'192.0.2.45',$next)),'fresh owner login failed');
try {$svc->arm('second@example.test',str_repeat('b',64),$now+3600);throw new RuntimeException('second owner could enroll');}
catch (DomainException $e) {want('setup_unavailable',$e->getMessage(),'wrong second owner rejection');}
echo "FIRST_OWNER_QA_PASS one-use invite, MFA, CSRF, setup expiration, protected owner login\n";
