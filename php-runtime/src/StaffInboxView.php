<?php
declare(strict_types=1);

namespace Hlebno\PhpRuntime;

final class StaffInboxView
{
    private const ACTION_LABELS=[
        'ACCEPTED'=>'Подтвердить','READY'=>'Готов к выдаче',
        'COMPLETED'=>'Завершить','CANCELLED'=>'Отменить',
    ];

    public static function html(array $orders): string
    {
        $escape=static fn(mixed $v):string=>htmlspecialchars((string)$v,ENT_QUOTES|ENT_SUBSTITUTE,'UTF-8');
        $status=[
            'NEW'=>'Получен','ACCEPTED'=>'Подтверждён','READY'=>'Готов к выдаче',
            'COMPLETED'=>'Выполнен','CANCELLED'=>'Отменён',
        ];
        $out='<!doctype html><html lang="ru"><head><meta charset="utf-8">'
            .'<meta name="viewport" content="width=device-width, initial-scale=1">'
            .'<meta name="robots" content="noindex,nofollow"><title>Заказы с сайта · ХЛЕБНО</title>'
            .'<style>body{font:16px system-ui;color:#f3ebe0;background:#171511;margin:0}main{max-width:48rem;'
            .'margin:auto;padding:1.25rem 1rem}h1{font-size:1.75rem;margin:.25rem 0}p{line-height:1.5}.hint{color:#c7bfb2}'
            .'ul{list-style:none;padding:0;display:grid;gap:.9rem}li{border:1px solid #514b40;border-radius:1rem;'
            .'padding:1rem;background:#242019}li div{display:flex;justify-content:space-between;flex-wrap:wrap;'
            .'gap:.6rem}li p{margin:.5rem 0 0}a{color:#f5d49e}.badge{color:#f5d49e}</style></head>'
            .'<body><main><h1>Заказы с сайта</h1><p class="hint">Самовывоз · последнее поступление сверху</p>';
        if (!$orders) return $out.'<p>Новых записей пока нет.</p></main></body></html>';
        $out.='<ul aria-label="Заказы">';
        foreach ($orders as $row) {
            $amt=number_format(((int)$row['totalKop'])/100,2,',',' ');
            $out.='<li><div><strong>№ '.$escape($row['number']).'</strong><strong>'.$escape($amt).' ₽</strong></div>'
                .'<p><span class="badge">'.$escape($status[$row['status']]??'Статус уточняется').'</span> · '
                .$escape($row['outlet']).'</p><p>'.$escape($row['recipientName']).' · '.$escape($row['recipientPhone']).'</p>';
            if (($row['canChange']??false)===true && ($targets=StaffOrderStatus::allowed($row['status']))) {
                $out.='<form method="post" action="?action=status" aria-label="Статус заказа № '.$escape($row['number']).'">'
                    .'<input type="hidden" name="number" value="'.$escape($row['number']).'">'
                    .'<input type="hidden" name="expected" value="'.$escape($row['status']).'">';
                foreach ($targets as $to) {
                    $out.='<button type="submit" name="next" value="'.$escape($to).'">'.$escape(self::ACTION_LABELS[$to]).'</button> ';
                }
                $out.='</form>';
            }
            $out.='</li>';
        }
        return $out.'</ul></main></body></html>';
    }
}
