-- O botão do almoço em Roteiros é o almoço automático (depois do horário de Regras, o check-out abre o almoço), e não o
-- tempo mínimo de almoço: as colunas mudam de nome, e o que já foi desligado continua desligado
ALTER TABLE "RouteDayRule" RENAME COLUMN "lunchMinimum" TO "autoLunch";
ALTER TABLE "WorkDay" RENAME COLUMN "lunchMinimumOff" TO "autoLunchOff";
