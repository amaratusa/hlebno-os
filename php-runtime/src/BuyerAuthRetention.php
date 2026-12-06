<?php
declare(strict_types=1);
namespace Hlebno\PhpRuntime;

use PDO;

/** Buyer-only retention. Time is UTC from MySQL; no identity data is returned. */
final class BuyerAuthRetention
{
    private const TARGETS=[
        'expired_codes'=>['hc_email_otp','expires_at','expires_at < UTC_TIMESTAMP(6) - INTERVAL 24 HOUR'],
        'expired_sessions'=>['hc_buyer_session','expires_at','expires_at < UTC_TIMESTAMP(6) - INTERVAL 24 HOUR'],
        'old_rate_windows'=>['hc_auth_rate','window_start','window_start < FLOOR(UNIX_TIMESTAMP()/3600) - 24'],
    ];

    public static function run(PDO $db,bool $apply=false): array
    {
        $counts=[];
        foreach(self::TARGETS as $label=>[$table,$index,$where]){
            if($apply){
                // Small autocommit batches to avoid prolonged locks on live sign-in tables.
                $counts[$label]=$db->exec("DELETE FROM $table WHERE $where ORDER BY $index LIMIT 1000");
            }else{
                $counts[$label]=(int)$db->query("SELECT COUNT(*) FROM $table WHERE $where")->fetchColumn();
            }
        }
        return $counts;
    }
}
