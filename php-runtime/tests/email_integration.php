<?php
declare(strict_types=1);

// Runs pickup verification and prepares a disposable MySQL database in this process.
require __DIR__ . '/pickup_integration.php';
require __DIR__ . '/../src/EmailAuth.php';

use Hlebno\PhpRuntime\BuyerCodeTransport;
use Hlebno\PhpRuntime\EmailAuth;

$m = file_get_contents(__DIR__ . '/../migrations/002_email_auth.sql');
foreach (array_filter(array_map('trim', explode(';', $m))) as $statement) $db->exec($statement);
$mail = new class implements BuyerCodeTransport {
    public array $sent = [];
    public bool $fail = false;
    public function sendCode(string $email, string $code): void {
        $this->sent[$email] = $code;
        if ($this->fail) throw new RuntimeException('synthetic transport failure');
    }
};
$auth = new EmailAuth($db,$mail,random_bytes(32),'test-policy-v1');
$input = 'buyer@example.test';
$ip = '192.0.2.1'; // RFC 5737 fixture, never forwarded to a provider.
reject(fn()=> $auth->start($input,$ip,false,'test-policy-v1'),'consent_required');
reject(fn()=> $auth->start($input,$ip,true,'older-copy'),'consent_required');
$ch = $auth->start($input,$ip,true,'test-policy-v1');
reject(fn()=> $auth->start($input,$ip,true,'test-policy-v1'),'rate_limited');
$correct = $mail->sent[$input];
$wrong = $correct === '111111' ? '222222' : '111111';
reject(fn()=> $auth->verify($ch['id'],$wrong),'invalid_code');
$a = $auth->verify($ch['id'],$correct);
reject(fn()=> $auth->verify($ch['id'],$correct),'invalid_code');
same($a['account']['id'],$auth->sessionAccount($a['sessionToken']),'session not established');
same(false,$db->query("SELECT token_hash FROM hc_buyer_session")->fetchColumn() === $a['sessionToken'],'session stored in plaintext');
$auth->logout($a['sessionToken']);
same(null,$auth->sessionAccount($a['sessionToken']),'session active after logout');
$db->exec('UPDATE hc_email_otp SET created_at=UTC_TIMESTAMP(6)-INTERVAL 2 MINUTE');
$b = $auth->start(strtoupper($input),$ip,true,'test-policy-v1');
$b = $auth->verify($b['id'],$mail->sent[$input]);
same($a['account']['id'],$b['account']['id'],'returning buyer duplicated');
same($a['account']['card_number'],$b['account']['card_number'],'return created a second loyalty card');
same(1,(int)$db->query('SELECT COUNT(*) FROM hc_buyer_consent')->fetchColumn(),'consent duplicated or absent');
$end = $auth->start('expired@example.test',$ip,true,'test-policy-v1');
$db->prepare('UPDATE hc_email_otp SET expires_at=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND WHERE id=?')->execute([$end['id']]);
reject(fn()=> $auth->verify($end['id'],$mail->sent['expired@example.test']),'invalid_code');
$locked = $auth->start('blocked@example.test',$ip,true,'test-policy-v1');
$bad = $mail->sent['blocked@example.test'] === '000000' ? '111111' : '000000';
for ($n=0; $n<5; $n++) reject(fn()=> $auth->verify($locked['id'],$bad),'invalid_code');
reject(fn()=> $auth->verify($locked['id'],$mail->sent['blocked@example.test']),'invalid_code');
$mail->fail=true;
reject(fn()=> $auth->start('mail-failure@example.test',$ip,true,'test-policy-v1'),'email_unavailable');
$id = $db->query("SELECT id FROM hc_email_otp WHERE email='mail-failure@example.test'")->fetchColumn();
reject(fn()=> $auth->verify($id,$mail->sent['mail-failure@example.test']),'invalid_code');
echo "PHP/MySQL email, consent and stable card tests passed\n";
