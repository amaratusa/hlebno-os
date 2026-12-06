<?php
declare(strict_types=1);
require __DIR__ . '/staff_order_inbox.php';
require __DIR__ . '/../src/StaffAuth.php';
require __DIR__ . '/../src/StaffInboxView.php';
use Hlebno\PhpRuntime\StaffAuth;
use Hlebno\PhpRuntime\StaffInboxView;

$sql=file_get_contents(__DIR__.'/../migrations/004_staff_auth.sql');
foreach(array_filter(array_map('trim',explode(';',$sql))) as $part)$db->exec($part);
same('287082',StaffAuth::codeAtStep('12345678901234567890',1),'RFC 6238 test vector');
$staffAuth=new StaffAuth($db,random_bytes(32));
$realId=bin2hex(random_bytes(16));
$staffEmail='owner@example.test';
$password='synthetic-password-for-ci-only';
$seed=random_bytes(20);
$now=1500000000;
$otp=StaffAuth::codeAtStep($seed,intdiv($now,30));
$db->prepare("INSERT INTO hc_staff(id,role,active) VALUES (?,'OWNER',TRUE)")->execute([$realId]);
$db->prepare('INSERT INTO hc_staff_credential(staff_id,email,password_hash,mfa_ciphertext) VALUES (?,?,?,?)')
 ->execute([$realId,$staffEmail,password_hash($password,PASSWORD_BCRYPT),$staffAuth->sealTotpSeed($seed)]);
$staffIp='192.0.2.33';
reject(fn()=> $staffAuth->login($staffEmail,'bad-password',$otp,$staffIp,$now),'invalid_login');
reject(fn()=> $staffAuth->login($staffEmail,$password,'x',$staffIp,$now),'invalid_login');
$authToken=$staffAuth->login($staffEmail,$password,$otp,$staffIp,$now);
same(64,strlen($authToken),'invalid owner session token');
reject(fn()=> $staffAuth->login($staffEmail,$password,$otp,$staffIp,$now),'invalid_login');
$orders=$svc->list($authToken);
same(true,in_array($o['body']['number'],array_column($orders,'number'),true),'MFA owner cannot see web order');
$markup=StaffInboxView::html([['number'=>'1','status'=>'NEW','totalKop'=>1000,'outlet'=>'<точка>','recipientName'=>'<имя>','recipientPhone'=>'+12025550122']]);
same(true,str_contains($markup,'&lt;имя&gt;'),'recipient name was not HTML-escaped');
same(false,str_contains($markup,'<точка>'),'outlet label was not HTML-escaped');
$staffAuth->logout($authToken);
reject(fn()=> $svc->list($authToken),'staff_required');
for($i=0;$i<2;$i++) reject(fn()=> $staffAuth->login($staffEmail,'wrong',$otp,$staffIp,$now),'invalid_login');
reject(fn()=> $staffAuth->login($staffEmail,$password,$otp,$staffIp,$now),'rate_limited');
echo "Owner password, authenticator MFA, session revocation and private view pass\n";
