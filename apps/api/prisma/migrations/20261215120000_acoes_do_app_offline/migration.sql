-- Modo offline do app: cada ação enviada pelo celular leva um identificador próprio (X-Op-Id). Reenviada depois de uma
-- queda de conexão, ela não é executada de novo: o app recebe a resposta guardada aqui (src/lib/client-ops.ts).
CREATE TABLE "ClientOp" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" INTEGER,
    "response" JSONB,

    CONSTRAINT "ClientOp_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ClientOp_receivedAt_idx" ON "ClientOp"("receivedAt");

ALTER TABLE "ClientOp" ADD CONSTRAINT "ClientOp_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
