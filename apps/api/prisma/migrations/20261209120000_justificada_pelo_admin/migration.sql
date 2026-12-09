-- Justificativa feita pelo administrador no lugar do promotor (painel, página Justificativas). Vazio: o próprio
-- promotor justificou (todas as justificativas que já existem).
ALTER TABLE "Visit" ADD COLUMN "justifiedById" TEXT;
ALTER TABLE "JustificationDiscard" ADD COLUMN "justifiedById" TEXT;

-- AddForeignKey
ALTER TABLE "Visit" ADD CONSTRAINT "Visit_justifiedById_fkey" FOREIGN KEY ("justifiedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
