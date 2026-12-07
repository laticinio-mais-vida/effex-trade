# Premiação dos promotores: apêndice da feature

Branch: `feature/premiacao`. Atualizado em 04/12/2026.

Este arquivo existe para retomar o trabalho numa sessão nova. Para começar, basta colar:

> Leia docs/PREMIACAO.md e siga para a próxima etapa pendente. Planeje antes e me mostre o plano.

## Objetivo

Fazer a premiação mensal dos promotores pelo sistema, no lugar da planilha PROMOTORIA.xlsm com macro. Os critérios estão no documento "Critérios de Premiação — Promotoria":
- **Fotos:** até R$150 por mês.
- **Roteiro:** até R$150 por mês.
- **Supervisor:** R$500 × média de fotos da equipe, mais R$500 × média de aderência da equipe, mais R$502,70 fixos de rede social.

Hoje a parte manual é ler as justificativas e separar o que foi culpa do promotor (desconta) do que foi culpa da empresa (não desconta). É isso que o sistema vai fazer.

## Regras combinadas

| Assunto | Decisão |
|---|---|
| Fotos (regra oficial) | Aprovadas ÷ todas as fotos do mês. Foto não avaliada conta como não aprovada. |
| Roteiro (aderência) | (total − justificativas Recusadas − não feitos) ÷ total |
| Tempos e desvios | Fora da premiação por enquanto. Talvez entrem no futuro. |
| Avaliação de justificativa | **Aceita** não desconta; **Recusada** desconta. |
| Quem avalia | O supervisor avalia a equipe dele pelo app. O admin avalia pelo painel e pode mudar a decisão do supervisor. Cada um avalia no seu ritmo e pode mudar a decisão até o mês fechar. |
| Avaliar em lote | É possível selecionar várias justificativas de uma vez, e há um contador de pendentes. |
| O promotor vê a decisão? | **Não.** Ele só vê o status das fotos, como já acontece hoje. |
| Trava no app | Se um cliente de dia anterior ficar sem justificativa, o app do promotor trava inteiro até ele justificar. A trava também vale no servidor. Não existe recusa automática. Tem o botão "justificar o dia inteiro". A trava só vale a partir do lançamento. |
| Fechar o mês | Só depois de tudo avaliado. O fechamento grava uma foto dos números e exporta uma planilha. A premiação é paga no início do mês seguinte, referente ao mês anterior completo. |
| Justificativas antigas | As anteriores ao lançamento também entram na lista de avaliação, mas não travam o app. |
| Aba Premiação | Só para o admin. Faixas editáveis. Permite tirar um promotor da média do supervisor. |
| Cards do promotor | Aparecem na tela inicial e contam até ontem. Valor real, já com as recusas. No card, fotos = aprovadas ÷ avaliadas, com o aviso "X aguardando avaliação". |
| Descartado ou para o futuro | Motivos aceitos automaticamente (futuro). Afastamento do promotor (descartado). |

## Etapas

### Etapa 1: trava da justificativa. ✅ Feita (commit 3a6f247)

**Testes**
- O teste automático da API (`npm run smoke`) passou por completo, com 9 verificações novas da trava.
- A checagem de tipos passou na API e no app.
- A tela da trava foi testada no celular (Expo Go) em 04/12/2026 e funcionou.

**Na API**
- `apps/api/prisma/migrations/20261204120000_trava_justificativa/`: cria a configuração `justificationLockFrom` com a data em que a migração roda. É a data de lançamento, e só os dias a partir dela travam.
- `apps/api/src/services/late-justifications.ts`: contar, listar e justificar as pendências. Erros que podem aparecer:
  - `JUSTIFICATIVA_PENDENTE` (409)
  - `JUSTIFICATIVA_CURTA` (422)
  - `ROTEIRO_MUDOU` (409)
- `apps/api/src/routes/promotor.ts`:
  - um bloqueio que recusa as ações do promotor (tudo, exceto leituras e a própria justificativa) enquanto houver pendência;
  - `GET /promotor/day` passa a devolver `lateJustifications`;
  - rotas novas `GET` e `POST /promotor/late-justifications`.
- `apps/api/prisma/seed.ts`: o seed liga a trava a partir de hoje.
- `apps/api/scripts/smoke.ts`: nova seção "Trava da justificativa".

**No app**
- `apps/mobile/src/features/promotor/LateJustificationGate.tsx`: tela cheia por cima de tudo. Os clientes aparecem separados por dia, com a opção "justificar o dia inteiro" e o botão "Sair da conta".
- `apps/mobile/src/features/promotor/ReasonOptions.tsx`: a escolha de motivo saiu da tela de encerrar o roteiro e virou um componente próprio, usado nas duas telas.
- `apps/mobile/src/app/promotor/_layout.tsx`: mostra a tela da trava.
- `apps/mobile/src/lib/api.ts`, `events.ts`, `types.ts` e `features/promotor/DayContext.tsx`: se a API responder `JUSTIFICATIVA_PENDENTE`, o app recarrega o dia e mostra a trava.

**Atenção ao publicar:** os promotores precisam de uma versão nova do app. Quem estiver com o app antigo e tiver pendência fica sem conseguir agir e vê só a mensagem de erro.

### Etapa 2: avaliação das justificativas. ✅ Feita (commit 69b437f)

**Testes**
- `npm run smoke` passou por completo, com a seção nova "Avaliação das justificativas" (permissões, lote atômico, decisão do admin acima da do supervisor, filtros, mês fechado, cliente refeito).
- A checagem de tipos passou na API, no app e no painel.
- As telas foram testadas em 07/12/2026: aba Gestão no celular (supervisor) e página Justificativas no painel (admin) funcionaram.

**Regras decididas nesta etapa**
- A decisão do admin vale acima da do supervisor: depois dela, o supervisor não muda. Recusar não exige observação.
- O supervisor escolhe quantas justificativas ver por tela (25, 50, 100 ou 200). Não há "selecionar todos do filtro": só "selecionar todas desta tela" (até 200 por decisão).
- **Cliente refeito no mesmo dia:** se o promotor voltar a um cliente já justificado (inclusão como cliente extra), a mesma visita volta a ser pendente. A justificativa e a decisão saem da visita e ficam na tabela `JustificationDiscard`, só no banco, sem tela. O cliente conta uma vez só.
- "Mês fechado" é o botão Fechar mês da etapa 3. A trava já existe: a configuração `premiacaoClosedMonths` (lista de "AAAA-MM") começa vazia, e a etapa 3 passa a preenchê-la.

**Na API**
- `prisma/migrations/20261207145834_avaliacao_justificativa/`: enum `JustificationDecision` (ACEITA, RECUSADA) e as tabelas `JustificationReview` (uma por visita justificada: decisão, observação, quem decidiu, quando) e `JustificationDiscard` (registro interno).
- `src/services/justification-reviews.ts`: listar com filtros, contar pendentes, decidir em lote (tudo ou nada) e apagar a justificativa de um cliente refeito.
- `src/routes/supervisor.ts`: `GET /supervisor/justifications`, `POST /supervisor/justifications/decide` e `pendingJustifications` no `/supervisor/summary`. O painel do admin usa as mesmas rotas.
- `src/services/visits.ts`: `addExtraVisit` reaproveita a visita justificada do dia (cliente refeito).
- `src/routes/admin/operacao.ts`: `pendingJustifications` no dashboard.
- Filtros da lista: mês, promotor, supervisor (só admin), situação, motivo, nome do cliente, justificada depois do dia, quem decidiu.
- Erros novos: `JUSTIFICATIVA_FORA_DO_ESCOPO` (403), `DECISAO_DO_ADMIN` (409), `MES_FECHADO` (409).

**No app (supervisor)**
- A aba **Liberações** virou **Gestão**, com seletor no topo: Liberações (e alertas), Justificativas e Contestações. As Contestações saíram da aba Fotos, que ficou com Avaliar e Vendedores. O contador da aba Gestão soma liberações, alertas, justificativas e contestações.
- `features/justifications/JustificationScreen.tsx`: filtros, seleção de várias, Aceitar e Recusar com observação opcional.
- `features/supervisor/RequestsScreen.tsx`: a tela de Liberações, movida sem mudanças.

**No painel (admin)**
- Página `/justificativas` (menu Operação), com tabela, filtros, seleção em lote, quem decidiu e contador no menu e na tela Hoje.

### Etapa 3: aba Premiação no painel (só admin). ⏳ Próxima

- **Números ao vivo do mês, por promotor:**
  - fotos (aprovadas ÷ todas);
  - aderência (total − Recusadas − não feitos) ÷ total;
  - faixa e valor de cada critério.
- **Supervisor:** a média da equipe e a fórmula do supervisor.
- **Faixas e valores editáveis**, guardados nas configurações (Setting).
- **Tirar um promotor da média do supervisor.**
- **Fechar o mês:** bloqueado enquanto houver justificativa sem avaliação. O fechamento grava uma foto dos números e trava as decisões do mês.
- **Exportar** em planilha (exceljs).

### Etapa 4: cards na tela inicial do promotor. ⏳

- **Card "Meus ganhos":** quanto está ganhando hoje e quanto ganharia batendo as metas (R$300).
- **Um card por critério (roteiro e fotos):** percentual, etiqueta da faixa e detalhes que abrem ao tocar.
- **Regras do card:**
  - conta até ontem;
  - mostra o valor real, já com as recusas;
  - fotos = aprovadas ÷ avaliadas, com "X aguardando avaliação".

## Regras de trabalho

- Responder em português do Brasil.
- **Planejar antes de construir:** mostrar o plano de cada etapa e só programar com pedido explícito.
- Commit e push só quando o usuário pedir.
- **Nada vai para a VPS (produção) sem um "pode" explícito.**
- Terminar cada etapa testada e avisar antes de passar para a próxima.

## Ambiente local

- **Banco:** `npm run db`, na raiz do projeto (PostgreSQL na porta 5433).
- **API:** `npm run dev` (porta 3333).
- **Migrações:** `npx prisma migrate deploy`, dentro de `apps/api`.
- **Dados de teste:** `npm run db:seed`. Rodar de novo depois do smoke, porque o smoke altera os dados.
- **Teste automático:** `npm run smoke`, com a API rodando. O login tem limite de tentativas; se aparecer `MUITAS_TENTATIVAS`, esperar 1 minuto.
