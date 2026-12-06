<?php
declare(strict_types=1);
namespace Hlebno\PhpRuntime;

use PDO;
use RuntimeException;

final class BuyerRegRelease
{
    private const ORIGIN='https://xlebno.ru';
    private const DATABASE='u3502281_hlebno_live';
    private const APP_USER='u3502281_buyer_app';

    public static function settings(string $private,string $public): array
    {
        $file=$private.'/buyer-release.json';
        if (!is_file($file)||is_link($file)||((int)fileperms($file)&0077)!==0) throw new RuntimeException();
        $settings=json_decode(self::read($file,2048),true,8,JSON_THROW_ON_ERROR);
        if (!is_array($settings)||($settings['enabled']??null)!==true) throw new RuntimeException();
        $version=$settings['policyVersion']??null;
        $digest=$settings['policySha256']??null;
        $consentDigest=$settings['consentSha256']??null;
        $point=$settings['outletId']??null;
        if (!is_string($version)||!preg_match('/^v[1-9][0-9]{0,7}$/D',$version)
            ||!is_string($point)||!preg_match('/^[a-f0-9]{32}$/D',$point)
            ||!is_string($digest)||!preg_match('/^[a-f0-9]{64}$/D',$digest)) throw new RuntimeException();
        if (!is_string($consentDigest)||!preg_match('/^[a-f0-9]{64}$/D',$consentDigest)) throw new RuntimeException();
        $policy='/privacy-'.$version.'.html';
        $path=$public.$policy;
        if (!is_file($path)||is_link($path)||!hash_equals($digest,hash('sha256',self::read($path,262144))))
            throw new RuntimeException();
        $consent='/consent-'.$version.'.html';
        $consentPath=$public.$consent;
        if (!is_file($consentPath)||is_link($consentPath)||!hash_equals($consentDigest,hash('sha256',self::read($consentPath,262144)))
            ||hash_equals($digest,$consentDigest)) throw new RuntimeException();
        return [$point,$version,self::ORIGIN.$policy,self::ORIGIN.$consent];
    }

    public static function open(string $private,string $public): BuyerHttp
    {
        $root=realpath($private);
        $web=realpath($public);
        if (!$root||!$web||$root!==$private||$web!==$public
            ||$root!==dirname($web,2).'/hlebno-production-private'||basename($web)!=='xlebno.ru'
            ||basename(dirname($web))!=='www') throw new RuntimeException();
        [$point,$version,$policy,$consent]=self::settings($root,$web);
        require_once __DIR__.'/src/BuyerHttp.php';
        require_once __DIR__.'/src/BuyerDbPrivileges.php';
        require_once __DIR__.'/src/RegRuCurlEmailTransport.php';
        $key=self::secret($root.'/buyer-hmac.key',32);
        if (strlen($key)!==32) throw new RuntimeException();
        $mail=new RegRuCurlEmailTransport(trim(self::secret($root.'/auth-mail-pass',128)));
        $db=new PDO('mysql:host=127.0.0.1;port=3306;dbname='.self::DATABASE.';charset=utf8mb4',
            self::APP_USER,trim(self::secret($root.'/buyer-app-pass',128)),[
                PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false,
            ]);
        BuyerDbPrivileges::assertFor($db,self::DATABASE);
        $db->exec("SET time_zone='+00:00'");
        return new BuyerHttp($db,new EmailAuth($db,$mail,$key,$version),self::ORIGIN,$policy,$version,$point,false,true,$consent);
    }

    private static function secret(string $path,int $max): string
    {
        if (!is_file($path)||is_link($path)||((int)fileperms($path)&0077)!==0) throw new RuntimeException();
        return self::read($path,$max);
    }

    private static function read(string $path,int $max): string
    {
        $value=@file_get_contents($path,false,null,0,$max+1);
        if (!is_string($value)||$value===''||strlen($value)>$max) throw new RuntimeException();
        return $value;
    }
}
