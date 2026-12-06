<?php
declare(strict_types=1);
namespace Hlebno\PhpRuntime;

use LogicException;
use RuntimeException;

require_once __DIR__.'/EmailAuth.php';

/** TLS authenticated mail sender for Reg.ru Host-0; no debug output or raw message logging. */
final class RegRuCurlEmailTransport implements BuyerCodeTransport
{
    public const SENDER='auth@xlebno.ru';

    public function __construct(private readonly string $password)
    {
        if (!preg_match('/^[A-Za-z0-9!-]{24,80}$/D',$password)||!extension_loaded('curl')) {
            throw new LogicException('SMTP is not configured');
        }
    }

    public function sendCode(string $email,string $code): void
    {
        if (strlen($email)>254||!filter_var($email,FILTER_VALIDATE_EMAIL)
            ||preg_match('/[^!-~]|[<>]/D',$email)||!preg_match('/^[0-9]{6}$/D',$code)) {
            throw new LogicException('Invalid login message');
        }
        $subject='=?UTF-8?B?'.base64_encode('Код входа в ХЛЕБНО').'?=';
        $body="Код входа: ".$code."\r\n\r\nКод действует 10 минут. Если вы не запрашивали код, просто проигнорируйте письмо.\r\n";
        $wire="Date: ".gmdate('D, d M Y H:i:s').' +0000'."\r\nFrom: <".self::SENDER.">\r\nTo: <$email>\r\n"
            ."Subject: $subject\r\nMessage-ID: <".bin2hex(random_bytes(16))."@xlebno.ru>\r\n"
            ."MIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"
            .chunk_split(base64_encode($body),76,"\r\n");
        $fp=fopen('php://memory','r+');
        if(!$fp) throw new RuntimeException('SMTP unavailable');
        try {
            if(fwrite($fp,$wire)!==strlen($wire)||!rewind($fp)) throw new RuntimeException('SMTP unavailable');
            $curl=curl_init('smtps://mail.hosting.reg.ru:465');
            if(!$curl) throw new RuntimeException('SMTP unavailable');
            if(!curl_setopt_array($curl,[CURLOPT_USERPWD=>self::SENDER.':'.$this->password,
                CURLOPT_MAIL_FROM=>'<'.self::SENDER.'>',CURLOPT_MAIL_RCPT=>['<'.$email.'>'],
                CURLOPT_UPLOAD=>true,CURLOPT_INFILE=>$fp,CURLOPT_INFILESIZE=>strlen($wire),
                CURLOPT_SSL_VERIFYPEER=>true,CURLOPT_SSL_VERIFYHOST=>2,CURLOPT_CONNECTTIMEOUT=>5,
                CURLOPT_TIMEOUT=>15,CURLOPT_RETURNTRANSFER=>true,CURLOPT_VERBOSE=>false])) {
                throw new RuntimeException('SMTP unavailable');
            }
            if(curl_exec($curl)===false||curl_getinfo($curl,CURLINFO_RESPONSE_CODE)!==250) throw new RuntimeException('SMTP unavailable');
        } finally {fclose($fp);}
    }
}
