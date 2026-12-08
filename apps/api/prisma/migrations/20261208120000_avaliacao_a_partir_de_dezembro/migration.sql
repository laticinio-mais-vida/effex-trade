-- Avaliação das justificativas: só entram as do mês atual em diante (dezembro/2026). Os meses anteriores já foram
-- fechados fora do sistema. services/justification-reviews.ts lê a chave "justificationReviewFrom".
INSERT INTO "Setting" ("key", "value", "updatedAt")
VALUES ('justificationReviewFrom', to_jsonb('2026-12-01'::text), now())
ON CONFLICT ("key") DO NOTHING;
