<?php
declare(strict_types=1);
namespace Hlebno\PhpRuntime;

use PDO;
use RuntimeException;

/** Isolated working owner shell. No buyer routes, configuration display, or public registration. */
final class OwnerRegRuntime
{
    public const HOST='xlebno.online';
    public const ORIGIN='https://xlebno.online';
    private const DATABASE='u3502281_hlebno_live';
    private const APP_USER='u3502281_owner_app';

    public static function open(string $dir): array
    {
        $p=realpath($dir);
        if (!$p||basename($p)!=='hlebno-production-private') throw new RuntimeException();
        $password=@file_get_contents($p.'/owner-app-pass');
        $key=@file_get_contents($p.'/owner-mfa.key');
        if (!is_string($password)||!is_string($key)||strlen($key)!==32) throw new RuntimeException();
        $db=new PDO('mysql:host=127.0.0.1;port=3306;dbname='.self::DATABASE.';charset=utf8mb4',
            self::APP_USER,trim($password),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false]);
        if ($db->query('SELECT DATABASE()')->fetchColumn()!==self::DATABASE) throw new RuntimeException();
        $db->exec("SET time_zone='+00:00'");
        return [$db,$key];
    }

    public static function allowed(string $file): bool
    {
        $path=parse_url(self::server('REQUEST_URI'),PHP_URL_PATH);
        return self::server('HTTPS')==='on'&&self::server('HTTP_HOST')===self::HOST&&$path==='/'.$file;
    }

    public static function server(string $key): string
    {
        $v=$_SERVER[$key]??'';
        return is_string($v)?$v:'';
    }

    public static function headers(string $nonce=''): void
    {
        ini_set('display_errors','0');
        header('Content-Type: text/html; charset=utf-8');
        header('Cache-Control: private, no-store');
        header('X-Robots-Tag: noindex, nofollow');
        header('X-Content-Type-Options: nosniff');
        header('X-Frame-Options: DENY');
        header('Referrer-Policy: same-origin');
        $script=$nonce===''?"'none'":"'nonce-$nonce'";
        header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; script-src $script; frame-ancestors 'none'; form-action 'self'; base-uri 'none'");
    }

    public static function bounded(): bool
    {
        if (self::server('REQUEST_METHOD')!=='POST') return true;
        return (int)self::server('CONTENT_LENGTH')<=4096
            &&self::server('HTTP_SEC_FETCH_SITE')!=='cross-site'
            &&in_array(self::server('HTTP_ORIGIN'),[self::ORIGIN,'null',''],true)
            &&strtolower(trim(explode(';',self::server('CONTENT_TYPE'),2)[0]))==='application/x-www-form-urlencoded';
    }

    public static function cookie(string $name,string $value,int $seconds): void
    {
        setcookie($name,$value,['expires'=>time()+$seconds,'path'=>'/','secure'=>true,'httponly'=>true,'samesite'=>'Lax']);
    }
}
