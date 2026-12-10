-- Carteira do vendedor no ERP: o vendedor avalia só as fotos dos clientes dele.
-- Client.erpSellerId: vendedor do cliente no ERP (CLIENTES.ID_VENDEDOR), preenchido pela próxima sincronização.
-- User.erpSellerId: qual vendedor do ERP o usuário vendedor é, escolhido no cadastro do usuário no painel.
-- ErpSeller: os vendedores do ERP (tabela VENDEDORES), trocados a cada sincronização.
ALTER TABLE "User" ADD COLUMN "erpSellerId" INTEGER;
ALTER TABLE "Client" ADD COLUMN "erpSellerId" INTEGER;

CREATE TABLE "ErpSeller" (
    "id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "fullName" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ErpSeller_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Client_erpSellerId_idx" ON "Client"("erpSellerId");
