// API-тесты работают только с отдельной тестовой базой.
const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL не задан — API-тесты не запускаются на рабочей базе");
process.env.DATABASE_URL = url;
process.env.SESSION_SECRET ??= "test-session-secret-at-least-32-characters-long";
// Ограничение частоты запросов отключено в тестах (кроме отдельного теста лимитов).
process.env.RATE_LIMIT ??= "off";
process.env.APP_URL ??= "http://hlebno.test";

// Внешнюю модель в тестах не вызываем — только шаблон и детерминированные расчёты.
delete process.env.AI_API_KEY;
