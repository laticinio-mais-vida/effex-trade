-- A trava da justificativa passa a valer desde 01/12/2026 (antes: a partir do dia em que a migração trava_justificativa
-- rodou). Só muda se a data ainda for a gravada por aquela migração (08/12/2026); se alguém já a ajustou, não mexe.
UPDATE "Setting"
SET "value" = to_jsonb('2026-12-01'::text), "updatedAt" = now()
WHERE "key" = 'justificationLockFrom' AND "value" = to_jsonb('2026-12-08'::text);
