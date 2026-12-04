-- Trava da justificativa: a partir do dia em que esta migração roda, cliente de dia anterior que ficou sem atendimento e
-- sem justificativa trava o app do promotor até ser justificado. Os "não feitos" de antes desta data não entram.
-- Data local da operação (America/Bahia); services/late-justifications.ts lê a chave "justificationLockFrom".
INSERT INTO "Setting" ("key", "value", "updatedAt")
VALUES ('justificationLockFrom', to_jsonb(to_char(now() AT TIME ZONE 'America/Bahia', 'YYYY-MM-DD')), now())
ON CONFLICT ("key") DO NOTHING;
