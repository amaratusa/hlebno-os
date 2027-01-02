# План фичи: Сайт «ладно.» — вход через Telegram, карточка товара и шапка доставки (XLEB-56)

## Цель и критерий готовности
Реализовать 3 приоритетных улучшения витрины «ладно.» по итогам исследования российских сервисов:
1. Вход по номеру телефона через Telegram-бота `@ladno_agent` (`/start login_<nonce>`, `request_contact`, проверка `contact.user_id === from.id`, сверка номера, автологин сайта без SMS) на `login.html` и `register.html` с сохранением второстепенного входа по почте.
2. Карточка товара (`product.html` и шторка быстрого просмотра): вес/объём рядом с ценой, блоки «Состав», «КБЖУ на 100 г» (без выдуманных цифр — «уточняется» при отсутствии данных), «Срок и условия хранения», «Аллергены» + выдача этих полей из `GET /api/v1/site/catalog`.
3. Шапка «Доставка | Самовывоз» + адрес («ул. Парашютная, 23к2» для самовывоза / выбранный адрес для доставки с открытием шторки DaData+MapLibre) + ближайшее расчётное время на главной, в каталоге, карточке и корзине с синхронизацией с `checkout.html`.

Критерий готовности: typecheck, unit-тесты зелёные, симулированный webhook Telegram подтверждает и логинит сессию, скриншоты Playwright (десктоп + мобильный WebKit iPhone 17 Pro) всех экранов и состояний просмотрены лично.

## Контракт API
- `POST /api/v1/site/auth/telegram/request`: `{ phone, name? }` → `{ ok, mode: "link_required" | "sent", challengeId, botUsername, deepLink: "https://t.me/ladno_agent?start=login_<nonce>", expiresInSec: 300 }`.
- `GET /api/v1/site/auth/telegram/status?challengeId=...`: `{ ok, status: "pending" | "confirmed" | "sent" | "verified" | "expired", expiresInSec }`.
- `POST /api/v1/site/auth/telegram/claim`: `{ challengeId, phone, name? }` → `{ ok, token, user, created, welcomeBonus }` (атомарное одноразовое потребление подтверждённой сессии).
- `POST /api/v1/site/auth/telegram/verify`: сохранён для 4-значного кода fallback.
- `POST /api/v1/site/auth/telegram/webhook`: поддерживает `/start login_<nonce>`, `/start auth_<token>`, `contact` (`contact.user_id === from.id`, сверка номера), callback `confirm_login:<nonce>`.
- `GET /api/v1/site/catalog`: каждый товар дополнительно содержит `description`, `composition`, `allergens`, `nutrition: { kcal, protein, fat, carbs } | null`, `shelfLifeHours`, `storage`.

## Части и владение файлами
- **Данные:** миграция БД не требуется — все поля (`Product.composition`, `allergens`, `nutrition`, `storage`, `shelfLifeHours`, `StorefrontChallenge`, `SiteTelegramLink`) уже есть в Prisma-схеме.
- **API (ОС, `feat/site-os-qa-integration`):**
  - `src/server/site/telegram-auth.ts`
  - `src/app/api/v1/site/auth/telegram/claim/route.ts`
  - `src/server/services/site-api.ts`
  - `tests/unit/site-telegram-auth.test.ts`
- **UI (сайт, `feat/redesign-v2`):**
  - `login.html`, `register.html`
  - `js/os-api.js`, `js/pages.js`, `js/stage2.js`, `js/stage3.js`, `js/home.js`, `js/ui.js`
  - `css/site.css`, `sw.js` (VERSION v9)

## Проверки
- ОС: `npx tsc --noEmit`, `npx vitest run tests/unit/site-telegram-auth.test.ts`, деплой в QA + проверка webhook.
- Сайт: Playwright (Chromium 1440×900 + WebKit 402×874 iPhone 17 Pro), личный просмотр всех скриншотов, деплой на превью `hlebno-site-proto`.
