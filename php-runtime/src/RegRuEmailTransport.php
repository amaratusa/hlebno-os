<?php
declare(strict_types=1);

namespace Hlebno\PhpRuntime;

use LogicException;
use PHPMailer\PHPMailer\PHPMailer;

require_once __DIR__ . '/EmailAuth.php';

final class RegRuEmailTransport implements BuyerCodeTransport
{
    public function __construct(private readonly string $account, private readonly string $password)
    {
        if (!filter_var($account,FILTER_VALIDATE_EMAIL) || !str_ends_with(strtolower($account),'@xlebno.ru')
            || $password === '') throw new LogicException('SMTP is not configured');
    }

    public function sendCode(string $email, string $code): void
    {
        $mailer = new PHPMailer(true);
        $mailer->isSMTP();
        $mailer->Host = 'mail.hosting.reg.ru';
        $mailer->Port = 465;
        $mailer->SMTPSecure = PHPMailer::ENCRYPTION_SMTPS;
        $mailer->SMTPAuth = true;
        $mailer->SMTPDebug = 0;
        $mailer->Timeout = 8;
        $mailer->CharSet = 'UTF-8';
        $mailer->Username = $this->account;
        $mailer->Password = $this->password;
        $mailer->setFrom($this->account,'ХЛЕБНО');
        $mailer->addAddress($email);
        $mailer->Subject = 'Код входа в ХЛЕБНО';
        $mailer->Body = "Код входа: " . $code . "\nДействует 10 минут. Если вы не запрашивали код, ничего делать не нужно.";
        $mailer->send();
    }
}
