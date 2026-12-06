<?php
declare(strict_types=1);
namespace Hlebno\PhpRuntime;

use PDO;
use RuntimeException;

require_once __DIR__.'/src/BuyerHttp.php';
require_once __DIR__.'/src/StaffHttp.php';

/** Only callable behind the separate, verified HTTPS QA gate. Never deploy to production. */
final class RegBrowserQa
{
    public const BUYER = 'qa-shop.xlebno.ru';
    public const STAFF = 'qa-office.xlebno.ru';
    public const MAILBOX = 'qa-auth@xlebno.ru';
    public const POLICY = 'qa-v1';
    public const DB = 'u3502281_hlebnoqa';

    public static function db(string $private): PDO
    {
        if (basename(realpath($private) ?: '')!=='hlebno-qa-private') throw new RuntimeException();
        $p=self::file($private,'mysql-pass');
        $db=new PDO('mysql:host=127.0.0.1;port=3306;dbname='.self::DB.';charset=utf8mb4',self::DB,$p,[
            PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES=>false,
        ]);
        if ($db->query('SELECT DATABASE()')->fetchColumn()!==self::DB) throw new RuntimeException();
        $db->exec("SET time_zone='+00:00'");
        return $db;
    }
    public static function file(string $private,string $name): string
    {
        $s=@file_get_contents($private.'/'.$name,false,null,0,1025);
        if (!is_string($s)||$s===''||strlen($s)>1024) throw new RuntimeException();
        return trim($s);
    }
    public static function buyer(string $private, string $action): void
    {
        self::check(self::BUYER);
        header('Content-Type: application/json; charset=utf-8');
        $db=self::db($private);
        $point=self::file($private,'browser-outlet');
        $key=hex2bin(self::file($private,'browser-buyer-key'));
        $mail=self::file($private,'mail.curlconf');
        if ($key===false||strlen($key)!==32||!preg_match('/^user = "(qa-auth@xlebno\.ru:[A-Za-z0-9!-]{24,80})"$/D',$mail,$m))
            throw new RuntimeException();
        $transport=new RegQaMailer($m[1]);
        $until=(int)@file_get_contents($private.'/auth-sender.qa-until',false,null,0,25);
        if ($until>time() && $until<=time()+600) {
            require_once __DIR__.'/src/RegRuCurlEmailTransport.php';
            $secret=self::file(dirname($private).'/hlebno-production-private','auth-mail-pass');
            $transport=new RegQaScopedSender(new RegRuCurlEmailTransport($secret));
        }
        $api=new BuyerHttp($db,new EmailAuth($db,$transport,$key,self::POLICY),'https://'.self::BUYER,
            'https://'.self::BUYER.'/qa-privacy',self::POLICY,$point,false,true);
        $body=file_get_contents('php://input',false,null,0,8193);
        if (!is_string($body)) $body='';
        // Reject every other recipient before creating a database challenge or attempting SMTP.
        if ($action==='start'&&strlen($body)<=8192) {
            $request=json_decode($body,true);
            if (!is_array($request)||($request['contact']??null)!==self::MAILBOX) {
                http_response_code(400); echo '{"error":"Only the controlled QA mailbox is allowed."}';return;
            }
        }
        $r=$api->handle($action,self::server('REQUEST_METHOD'),self::BUYER,self::server('HTTP_ORIGIN'),
            self::server('CONTENT_TYPE'),$body,self::cookie(EmailAuth::SESSION_COOKIE),
            self::server('REMOTE_ADDR'),self::server('HTTP_SEC_FETCH_SITE'));
        self::emit($r,EmailAuth::SESSION_COOKIE);
        echo json_encode($r['body'],JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE);
    }
    public static function staff(string $private, string $action): void
    {
        self::check(self::STAFF);
        header('Content-Type: text/html; charset=utf-8');
        header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'");
        if ((int)self::server('CONTENT_LENGTH')>4096) { http_response_code(413); return; }
        $db=self::db($private);
        $key=hex2bin(self::file($private,'browser-staff-key'));
        if ($key===false||strlen($key)!==32) throw new RuntimeException();
        $controller=new StaffHttp(new StaffAuth($db,$key),new StaffOrders($db),'https://'.self::STAFF);
        $r=$controller->handle(self::server('REQUEST_METHOD'),$action,self::STAFF,self::server('HTTP_ORIGIN'),
            self::server('HTTP_SEC_FETCH_SITE'),self::server('CONTENT_TYPE'),$_POST,
            self::server('REMOTE_ADDR'),self::cookie(StaffAuth::SESSION_COOKIE));
        self::emit($r,StaffAuth::SESSION_COOKIE);
        if (isset($r['location'])) header('Location: '.$r['location'],true,303);
        echo $r['html'];
    }
    private static function check(string $expected): void
    {
        if (!defined('HLEBNO_QA_BASIC_VERIFIED')||HLEBNO_QA_BASIC_VERIFIED!==true
            ||self::server('HTTPS')!=='on'||self::server('HTTP_HOST')!==$expected) throw new RuntimeException();
        header('Cache-Control: private, no-store');
        header('X-Content-Type-Options: nosniff');
        header('X-Robots-Tag: noindex, nofollow');
        header('Referrer-Policy: '.($expected===self::STAFF?'same-origin':'no-referrer'));
        header('X-Frame-Options: DENY');
    }
    private static function emit(array $r,string $key): void
    {
        http_response_code($r['status']);
        if (isset($r['allow'])) header('Allow: '.$r['allow']);
        if (isset($r['cookie'])) setcookie($key,$r['cookie']['token'],[
            'expires'=>time()+($r['cookie']['maxAge'] ?: -3600),'path'=>'/','secure'=>true,
            'httponly'=>true,'samesite'=>'Lax',
        ]);
    }
    private static function server(string $name): string
    {
        $value=$_SERVER[$name]??'';
        return is_string($value)?$value:'';
    }
    private static function cookie(string $name): string
    {
        $value=$_COOKIE[$name]??'';
        return is_string($value)?$value:'';
    }
}

final class RegQaMailer implements BuyerCodeTransport
{
    public function __construct(private readonly string $credential) {}
    public function sendCode(string $email,string $code): void
    {
        if ($email!==RegBrowserQa::MAILBOX||!preg_match('/^[0-9]{6}$/D',$code)) throw new RuntimeException();
        $id=bin2hex(random_bytes(12)).'@xlebno.ru';
        $raw="Date: ".date(DATE_RFC2822)."\r\nFrom: <$email>\r\nTo: <$email>\r\n"
            ."Subject: HLEBNO browser QA\r\nMessage-ID: <$id>\r\nMIME-Version: 1.0\r\n"
            ."Content-Type: text/plain; charset=US-ASCII\r\n\r\nQA-OTP: $code\r\n";
        $f=fopen('php://memory','r+');fwrite($f,$raw);rewind($f);
        $h=curl_init('smtps://mail.hosting.reg.ru:465');
        try {
            curl_setopt_array($h,[CURLOPT_USERPWD=>$this->credential,CURLOPT_MAIL_FROM=>$email,
                CURLOPT_MAIL_RCPT=>[$email],CURLOPT_UPLOAD=>true,CURLOPT_INFILE=>$f,
                CURLOPT_INFILESIZE=>strlen($raw),CURLOPT_RETURNTRANSFER=>true,CURLOPT_SSL_VERIFYPEER=>true,
                CURLOPT_SSL_VERIFYHOST=>2,CURLOPT_CONNECTTIMEOUT=>5,CURLOPT_TIMEOUT=>12]);
            if (curl_exec($h)===false||curl_getinfo($h,CURLINFO_RESPONSE_CODE)!==250) throw new RuntimeException();
        } finally {fclose($f);}
    }
}

/** The temporary production-sender test cannot address customers. */
final class RegQaScopedSender implements BuyerCodeTransport
{
    public function __construct(private readonly BuyerCodeTransport $delegate) {}
    public function sendCode(string $email,string $code): void
    {
        if ($email!==RegBrowserQa::MAILBOX) throw new RuntimeException('QA recipient blocked');
        $this->delegate->sendCode($email,$code);
    }
}
