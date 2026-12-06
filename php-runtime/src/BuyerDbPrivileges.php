<?php
declare(strict_types=1);
namespace Hlebno\PhpRuntime;

use PDO;
use RuntimeException;

final class BuyerDbPrivileges
{
    private const RIGHTS=[
        'hc_outlet'=>['SELECT'],
        'hc_outlet_pickup_profile'=>['SELECT'],
        'hc_offer'=>['SELECT'],
        'hc_buyer'=>['SELECT','INSERT','UPDATE'],
        'hc_buyer_contact'=>['SELECT','INSERT'],
        'hc_buyer_consent'=>['SELECT','INSERT','UPDATE'],
        'hc_order'=>['SELECT','INSERT'],
        'hc_order_line'=>['INSERT'],
        'hc_email_otp'=>['SELECT','INSERT','UPDATE','DELETE'],
        'hc_auth_rate'=>['SELECT','INSERT','UPDATE','DELETE'],
        'hc_buyer_session'=>['SELECT','INSERT','DELETE'],
    ];

    public static function assertFor(PDO $db,string $schema): void
    {
        if ($db->query('SELECT DATABASE()')->fetchColumn()!==$schema
            ||$db->query('SELECT CURRENT_ROLE()')->fetchColumn()!=='NONE') throw new RuntimeException();
        $grants=$db->query('SHOW GRANTS FOR CURRENT_USER')->fetchAll(PDO::FETCH_COLUMN);
        self::assertGrants($grants,$schema);
    }

    /** MySQL renders direct grants using quoted identifiers. Reject anything outside the explicit contract. */
    public static function assertGrants(array $grants,string $schema): void
    {
        if(!preg_match('/^[a-z0-9_]+$/D',$schema)) throw new RuntimeException();
        $actual=[];
        $principal='\x60[0-9A-Za-z_]+\x60@\x60[0-9A-Za-z_.%:-]+\x60';
        foreach($grants as $grant){
            if(!is_string($grant))throw new RuntimeException();
            if(preg_match('~^GRANT USAGE ON \*\.\* TO '.$principal.'$~D',$grant))continue;
            if(!preg_match('~^GRANT ([A-Z, ]+) ON \x60([a-z0-9_]+)\x60\.\x60([a-z0-9_]+)\x60 TO '.$principal.'$~D',$grant,$m)
                ||$m[2]!==$schema||!isset(self::RIGHTS[$m[3]])||isset($actual[$m[3]]))throw new RuntimeException();
            $actual[$m[3]]=explode(', ',$m[1]);
        }
        foreach(self::RIGHTS as $table=>$required){
            $found=$actual[$table]??[];
            sort($found);sort($required);
            if ($found!==$required) throw new RuntimeException();
        }
    }

    /** SQL for the hosting DB administrator. This function does not apply or request permissions. */
    public static function statements(string $schema,string $user,string $host): array
    {
        if(!preg_match('/^[a-z0-9_]+$/D',$schema)||!preg_match('/^[a-z0-9_]+$/D',$user)
            ||!in_array($host,['localhost','127.0.0.1','%'],true)
            ||($host==='%'&&$schema!=='hlebno_php_test')) throw new RuntimeException();
        $quotes=chr(96);
        $result=[];
        foreach(self::RIGHTS as $table=>$rights)
            $result[]="GRANT ".implode(', ',$rights)." ON ". $quotes.$schema.$quotes.'.'.$quotes.$table.$quotes
                ." TO '". $user ."'@'". $host ."'";
        return $result;
    }
}
