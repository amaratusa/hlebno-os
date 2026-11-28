-- Одна живая цель каждого вида на кассира и рабочий день.
-- Сначала отключаем дубликаты (оставляем самую раннюю), затем частичный уникальный индекс.

UPDATE "CoachGoal" g
SET status = 'DISABLED', "updatedAt" = now()
WHERE g.status IN ('ACTIVE', 'PROPOSED')
  AND EXISTS (
    SELECT 1 FROM "CoachGoal" k
    WHERE k."userId" = g."userId"
      AND k.date = g.date
      AND k.kind = g.kind
      AND k.status IN ('ACTIVE', 'PROPOSED')
      AND (k."createdAt" < g."createdAt" OR (k."createdAt" = g."createdAt" AND k.id < g.id))
  );

CREATE UNIQUE INDEX "CoachGoal_user_date_kind_live"
  ON "CoachGoal" ("userId", date, kind)
  WHERE status IN ('ACTIVE', 'PROPOSED');
