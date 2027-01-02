# План фич RU P2: Истории, «Горячее сейчас», Подписка «Утренний хлеб», «Спасаем выпечку»

## Цель и критерий готовности
Реализовать 4 функции витрины «ладно.» (`amaratusa/hlebno-site`, ветка `feat/redesign-v2`) и бэкенда `ладно. OS` (`amaratusa/hlebno-os`, ветка `feat/site-os-qa-integration`):
1. **Истории на главной (пункт 7):** лента круглых историй под шапкой/поиском, полноэкранный просмотрщик с прогресс-барами, тапами влево/вправо, свайпом вниз, локальным состоянием «просмотрено». Управление из OS (модель `SiteStory` + CRUD-страница в разделе «Маркетинг»). Без всплывающей рекламы при загрузке.
2. **«Горячее сейчас» (пункт 8):** блок на главной и бейдж на карточках товаров с недавними партиями из производства OS (`ProductionTask` со статусом `DONE` и `completedAt` в окне 90 мин). При отсутствии свежих партий блок скрыт, данные не выдумываются.
3. **Подписка «Утренний хлеб» (пункт 9):** страница оформления подписки на хлеб (выбор позиций категории «Хлеб», дней недели, утреннего 2-часового интервала 08:00–10:00 / 10:00–12:00 / 12:00–14:00, адреса), расчёт цены за доставку и оценки за месяц (≈ 4 недели), управление (пауза / возобновление / отмена) в личном кабинете, гостевой экран «Войдите, чтобы оформить подписку». В OS — модель `SiteSubscription`, API с авторизацией, страница списка в «Маркетинге» и задокументированная функция-заглушка генерации заказов (оплата — мок Сбербанка).
4. **«Спасаем выпечку» (пункт 10):** вечерняя скидка с 20:00 до 21:00 МСК **только** на категорию «Выпечка» (хлеб и прочие категории не участвуют). Процент скидки настраивается в OS (по умолчанию 30%). Сервер сам проверяет время по МСК и категорию при расчёте каталога и создании заказа.

**Критерий готовности:**
- `tsc --noEmit` в OS: 0 ошибок.
- Новые unit-тесты Vitest зелёные (окно вечерней скидки с краевыми случаями таймзоны, ограничение категории «Выпечка», валидация/расчёт подписок и генератор заказов, расчёт «Горячее сейчас»).
- Миграция применена только к QA БД (`yydeenxkypuonuolxusp`) и записана в `_prisma_migrations`. Демо-БД не затронута.
- Деплой OS на QA (`https://hlebno-os-qa.vercel.app`) и сайта на превью (`https://hlebno-site-proto.vercel.app`, `sw.js` v13).
- Сняты и лично проверены скриншоты Playwright (WebKit 402×874 dpr 3 + desktop 1280) всех экранов и состояний, включая бургер-меню целиком.
- Обновлены описания PR #1 (`hlebno-site`) и PR #22 (`hlebno-os`), заведена и закрыта задача в Jira `XLEB`.

## Контракт API

### Публичные / клиентские маршруты сайта (CORS)
- `GET /api/v1/site/stories` → `{ stories: Array<{ id, title, badge, coverImage, slides, isDemo, sortOrder }> }`
- `GET /api/v1/site/hot-now` → `{ windowMinutes: number, items: Array<{ productId, slug, name, category, price, completedAt, minutesAgo, label, batchCode, isTest }> }`
- `GET /api/v1/site/catalog` (расширение):
  - верхнеуровневое поле `eveningDiscount: { enabled, active, discountPct, startHourMsk, endHourMsk, category: "Выпечка", mskTime, teaser }`
  - на товаре: `price` (итоговая с учётом скидки в окно), `originalPrice`, `eveningDiscountApplied`, `eveningDiscountPct`
  - QA-override времени (`?qaTime=HH:MM` / `X-QA-Time`) работает **только** при `SITE_QA_TIME_OVERRIDE_ENABLED=1` (выключено в prod).
- `POST /api/v1/site/orders` (расширение):
  - сервер сам проверяет категорию «Выпечка» и текущее время по МСК, применяет вечернюю скидку к строкам заказа, никогда не доверяет цене клиента.
- `GET /api/v1/site/subscriptions` (Bearer auth, 401 для гостя) → `{ subscriptions: [...] }`
- `POST /api/v1/site/subscriptions` (Bearer auth) → `{ subscription }` (201), валидация: только товары категории «Хлеб», дни 1..7, утренний слот 8/10/12, адрес.
- `PATCH /api/v1/site/subscriptions/[id]` (Bearer auth) → `{ subscription }`, смена статуса (`ACTIVE`/`PAUSED`/`CANCELLED`) или параметров.

### Маршруты владельца OS (`requireApiAuth`)
- `GET/POST /api/v1/ops/site-stories`, `PATCH/DELETE /api/v1/ops/site-stories/[id]` (`marketing.view` / `marketing.edit`)
- `GET /api/v1/ops/site-subscriptions` (`marketing.view`)
- `GET/PUT /api/v1/ops/site-evening-discount` (`marketing.view` / `marketing.edit`)

## Части и владение файлами
1. **Данные (OS Prisma):**
   - `prisma/schema.prisma` (модели `SiteStory`, `SiteSubscription`)
   - `prisma/migrations/20270102160000_site_stories_subscriptions/migration.sql`
2. **Доменная логика и тесты (OS lib + tests):**
   - `src/lib/site/evening-discount.ts` + `src/lib/site/__tests__/evening-discount.test.ts`
   - `src/lib/site/hot-now.ts` + `src/lib/site/__tests__/hot-now.test.ts`
   - `src/lib/site/subscription.ts` + `src/lib/site/__tests__/subscription.test.ts`
3. **Сервисы и API (OS server + routes):**
   - `src/server/services/site-p2.ts` (истории, горячее сейчас, подписки, генератор заказов-заглушка, настройки вечерней скидки)
   - `src/server/services/site-api.ts` (интеграция вечерней скидки в `getSiteCatalog` и `createSiteOrder`, разрешение `PATCH` в CORS)
   - `src/app/api/v1/site/stories/route.ts`
   - `src/app/api/v1/site/hot-now/route.ts`
   - `src/app/api/v1/site/subscriptions/route.ts`
   - `src/app/api/v1/site/subscriptions/[id]/route.ts`
   - `src/app/api/v1/ops/site-stories/route.ts`, `[id]/route.ts`
   - `src/app/api/v1/ops/site-subscriptions/route.ts`
   - `src/app/api/v1/ops/site-evening-discount/route.ts`
4. **UI владельца (OS app):**
   - `src/app/(app)/marketing/nav.tsx`
   - `src/app/(app)/marketing/stories/page.tsx` + `stories-view.tsx` (управление историями + настройка вечерней скидки)
   - `src/app/(app)/marketing/subscriptions/page.tsx` + `subscriptions-view.tsx`
5. **Витрина сайта (`hlebno-site`):**
   - `js/os-api.js` (методы `stories`, `hotNow`, `subscriptions`, `createSubscription`, `updateSubscription`, проброс `eveningDiscount` и QA-времени на превью)
   - `js/site-p2.js` (модуль историй + просмотрщик, блок «Горячее сейчас», блок/тизер «Спасаем выпечку», бейджи на карточках, логика страницы `subscription.html`)
   - `js/home.js`, `js/pages.js`, `js/cabinet.js`, `js/ui.js` (точки встраивания блоков, бейджей, ссылки в бургере и секции подписок в кабинете)
   - `subscription.html`, `index.html`, `catalog.html`, `product.html`, `profile.html`, `checkout.html`, `cart.html`
   - `css/site.css`, `sw.js` (v13)

## Проверки
- `npx tsc --noEmit` в OS
- `npx vitest run src/lib/site/__tests__` в OS
- Playwright WebKit mobile 402×874 dpr 3 + desktop 1280 на превью/QA, просмотр всех скриншотов.
