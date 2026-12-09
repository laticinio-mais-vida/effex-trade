# Premiação dos promotores: apêndice da feature

Branch: `feature/premiacao`. Atualizado em 09/12/2026.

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
| Fotos (regra oficial) | Só as fotos **de depois**: aprovadas ÷ **avaliadas** do mês. Foto sem avaliação ainda não pesa (mudou em 07/12/2026). Os outros tipos não entram (mudou em 08/12/2026). Meses já fechados ficam como estão. |
| Roteiro (aderência) | (total − justificativas Recusadas − não feitos) ÷ total |
| Tempos e desvios | Fora da premiação por enquanto. Talvez entrem no futuro. |
| Avaliação de justificativa | **Aceita** não desconta; **Recusada** desconta. |
| Quem avalia | O supervisor avalia a equipe dele pelo app. O admin avalia pelo painel e pode mudar a decisão do supervisor. Cada um avalia no seu ritmo e pode mudar a decisão até o mês fechar. |
| Avaliar em lote | É possível selecionar várias justificativas de uma vez, e há um contador de pendentes. |
| O promotor vê a decisão? | **Não.** Ele só vê o status das fotos, como já acontece hoje. |
| Trava no app | Se um cliente de dia anterior ficar sem justificativa, o app do promotor trava inteiro até ele justificar. A trava também vale no servidor. Não existe recusa automática. O promotor marca os clientes (um, o dia inteiro ou todos de uma vez) e escreve um motivo e texto para os marcados (mudou em 09/12/2026: antes era um a um ou "justificar o dia inteiro", dia por dia). A trava só vale a partir do lançamento. |
| Fechar o mês | Só depois de tudo avaliado. O fechamento grava uma foto dos números e exporta uma planilha. A premiação é paga no início do mês seguinte, referente ao mês anterior completo. |
| Justificativas antigas | **Só entram na avaliação as de 01/12/2026 em diante.** Os meses anteriores já foram fechados fora do sistema: as justificativas deles não aparecem na lista, não entram no contador e não podem ser decididas. Também não travam o app (a trava vale só a partir do lançamento). A data fica na configuração `justificationReviewFrom`, gravada por migração. |
| Aba Premiação | Só para o admin. Faixas editáveis. Permite tirar um promotor da média do supervisor. |
| Cards do promotor | Aparecem na tela inicial e contam até ontem. Valor real, já com as recusas, mostrado só como total ("N visitas fora da conta"), sem apontar quais justificativas e sem contar as aguardando avaliação. Fotos: mesma regra do fechamento (aprovadas ÷ avaliadas), com "X aguardando avaliação" no detalhe. |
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
- `apps/mobile/src/features/promotor/LateJustificationGate.tsx`: tela cheia por cima de tudo. Os clientes aparecem separados por dia; o promotor marca um, o dia ou todos e, na etapa seguinte, escreve o motivo e o texto dos marcados. Cada envio grava só os marcados, e a lista diminui até liberar o app. Tem o botão "Sair da conta".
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

### Etapa 3: aba Premiação no painel (só admin). ✅ Feita

**Testes**
- `npm run smoke` passou por completo, com a seção nova "Premiação" (permissões, faixas, hierarquia das fotos, cálculo, fechamento, mês fechado imutável, reabertura, planilha).
- A checagem de tipos passou na API e no painel.
- A tela foi testada no painel com dados simulados (`npm run simular-premiacao`, em `apps/api`; `--sem-pendentes` libera o fechamento e `--limpar` apaga).

**Regras decididas nesta etapa**
- **Supervisor fica de fora por enquanto** (fórmula, tabela e "tirar da média"). Entra no futuro.
- **Faixas editáveis no painel**, valendo "a partir de" (≥). Padrão da imagem da campanha: fotos 80% = R$50, 90% = R$100, 100% = R$150; roteiro 90% = R$50, 95% = R$100, 100% = R$150. Abaixo da menor faixa, R$0. Ficam em `Setting` (`premiacaoConfig`).
- **Foto aprovada pela hierarquia:** vale a decisão do nível mais alto que avaliou (administrador, depois supervisor, depois vendedor). A auditoria do vendedor que o supervisor conferiu como incorreta conta ao contrário. Dois do mesmo nível: qualquer reprovação reprova. Sem avaliação: ainda não pesa na conta (ver regra de fotos acima). ~~Todos os tipos de foto entram~~: desde 08/12/2026 só as fotos de depois entram (ver correções de 08/12).
- **Roteiro:** (visitas − justificativas Recusadas − não feitos) ÷ visitas. Visita "em atendimento" num dia que já passou conta como não feita. Justificativa pendente ainda não desconta.
- **Mês corrente** é contado só até ontem. Só dá para fechar um mês que já terminou e sem justificativa pendente. Fotos sem avaliação não impedem o fechamento (ainda não pesam na conta).
- **Fechar** grava uma foto (snapshot) dos números e das faixas e coloca o mês em `premiacaoClosedMonths`. O mês fechado é lido da foto e não muda mais. **Reabrir** é só do admin e registra quem e quando.
- **"De até R$ X possíveis"** (no cartão do total): número de promotores × (maior prêmio de fotos + maior prêmio de roteiro). É o que seria pago se todos acertassem 100% nos dois critérios.
- A planilha é um adendo: o trabalho é feito no painel.

**Na API**
- `prisma/migrations/20261207200000_premiacao_fechamento/`: tabela `PremiacaoClosing` (mês, quem fechou, foto dos números, quem reabriu e quando).
- `src/services/premiacao.ts`: faixas, foto aprovada, cálculo do mês, fechar e reabrir.
- `src/services/premiacao-xlsx.ts`: planilha (exceljs) com aba da premiação por promotor e aba das faixas.
- `src/routes/admin/premiacao.ts` (só admin): `GET /admin/premiacao?month=`, `GET` e `PUT /admin/premiacao/config`, `POST /admin/premiacao/close` e `/reopen`, `GET /admin/premiacao/export?month=`.
- Erros novos: `MES_NAO_TERMINOU` (400), `JUSTIFICATIVAS_PENDENTES` (409). `MES_FECHADO` também vale para fechar duas vezes.
- `scripts/simular-premiacao.ts`: dados simulados de um mês, só para banco de teste.

**No painel (admin)**
- Página `/premiacao` (menu Operação, escondida do supervisor): seletor de mês (começa no mês anterior), totais, tabela por promotor, editor de faixas, Fechar mês, Reabrir mês e Exportar planilha.

### Etapa 4: cards na tela inicial do promotor. ✅ Feita (commit 49e9e0d, testada no celular)

**Decisões (07/12/2026)**
- Roteiro no card: só o percentual final e "N visitas fora da conta" (recusadas + não feitos somados). Não aponta quais justificativas e não mostra as aguardando avaliação.
- Fotos: a regra passou a ser aprovadas ÷ avaliadas **também no fechamento e no painel**, então o card bate com o valor pago. Meses já fechados não mudam (a foto gravada deles fica como está, e o painel mostra `total` quando o campo `evaluated` não existe).
- Só o mês corrente. No primeiro dia do mês: "Seus números do mês aparecem a partir de amanhã". O mês anterior nunca aparece.
- Os cards ficam abaixo do cartão "Agora".

**Testes**
- `npm run smoke` passou por completo, com 5 verificações novas dos cards (bate com o painel, faixas editadas, não revela decisão, supervisor sem acesso) e as de fotos ajustadas à regra nova.
- A checagem de tipos passou na API, no app e no painel.
- Testada no celular (Expo Go) em 08/12/2026. Para ter dados do mês corrente: `npm run simular-premiacao -- --mes AAAA-MM` (agora aceita o mês corrente, só até ontem; `--limpar` apaga).

**Na API**
- `src/services/premiacao.ts`: fotos = aprovadas ÷ avaliadas (campo novo `photos.evaluated`); `computeMonth` aceita filtro por promotor; `promotorPremiacaoView` monta o card.
- `src/routes/promotor.ts`: `GET /promotor/premiacao` (só leitura, liberada durante a trava).
- `premiacao-xlsx.ts`: nota da planilha com a regra nova.

**No app**
- `features/promotor/PremiacaoCards.tsx`: "Meus ganhos" (valor atual, meta e barra), cards Roteiro e Fotos e folha de detalhes com a escada de faixas e o que falta para a próxima.
- `app/promotor/(tabs)/index.tsx`: carrega junto do dia e atualiza no puxar para recarregar. Se a rota falhar, os cards não aparecem.

**Publicação:** a rota é nova e o app antigo a ignora; os cards só aparecem na versão nova do app.

### Corte da avaliação em 01/12/2026. ✅ Feito (commit dbb5c7f)

- Migração `20261208120000_avaliacao_a_partir_de_dezembro`: grava `justificationReviewFrom` = `2026-12-01`. A data é fixa de propósito: se a publicação escorregar para janeiro, dezembro (mês pago no início de janeiro) continua entrando.
- `services/justification-reviews.ts`: a lista, o contador de pendentes e a decisão em lote ignoram visitas anteriores à data. Sem a chave, vale tudo (é o caso do banco local, porque o seed apaga as configurações).
- O smoke ganhou 4 verificações (somem da lista e do contador, 403 ao decidir, voltam sem a chave). Total: 378 ok.
- A premiação por mês não mudou: meses anteriores a dezembro continuam calculáveis no painel com o que existir no banco.

### Correções de 08/12/2026 (✅ publicadas em 09/12/2026, commit 434b7cb)

- **Fechar mês bloqueado por justificativa invisível:** novembro tinha 9 justificativas sem avaliação que o corte de 01/12 esconde da lista, e elas bloqueavam o fechamento. Agora justificativa anterior ao corte não bloqueia e não conta como "aguardando" (fica neutra, não desconta). `computeMonth` usa `reviewFromDate()`.
- **Botão "Avaliar agora"** da aba Premiação abre `/justificativas?month=AAAA-MM`, e a página lê o mês da URL.
- **Trava desde 01/12:** migração `20261208130000_trava_desde_dezembro` muda `justificationLockFrom` de 2026-12-08 para 2026-12-01 (só se ainda for 08/12). Em produção, 80 clientes não feitos de 1 a 7/12 passam a travar o app dos promotores **na hora da publicação**.
- **Só as fotos de depois são avaliadas:** são as únicas que contam na premiação (painel, fechamento, planilha e card do promotor) e as únicas que aparecem como pendentes: na aba Avaliar do app (vendedor e supervisor) e no contador dela, na página Fotos do painel com o filtro "pendentes", no contador da tela Hoje e na conferência das auditorias dos vendedores (lista "pendentes" e contador). Nas listas "avaliadas"/"conferidas" e "todas", os outros tipos (fachada, antes, ruptura, vencimento, atividade extra) continuam aparecendo para consulta e ainda podem ser avaliados. A regra fica em `photoToEvaluate` (`services/photo-audits.ts`). Só a API mudou: o app não precisa de versão nova (o filtro "Tipo" do app ainda oferece os outros tipos, que vêm vazios em "pendentes"). Meses fechados não mudam (leem a foto gravada). O smoke ganhou 5 verificações na seção Premiação.
- **Publicar na manhã de 09/12/2026** (combinado com o usuário), antes do expediente, para os promotores receberem a atualização ao abrir o app: `deploy\publicar.ps1` (API, painel e migração) e depois `deploy\atualizar-app.ps1`. O app não mudou nesta correção, então a atualização do app não é necessária, só a da API e do painel.

- **Publicado em 09/12/2026 às 08:35**, só a API e o painel. A migração `trava_desde_dezembro` rodou e `justificationLockFrom` ficou em 2026-12-01. A cópia de segurança está em `/opt/backups/effex-trade/effex-2026-12-09.dump`.

### Justificar pelo promotor (09/12/2026, ✅ publicado)

**Motivo:** depois da publicação, a promotora Roze Diana ficou com o app travado por 73 clientes de 01/12 a 08/12, porque ficou sem celular. Mesmo com o "justificar o dia inteiro", seriam 7 dias para preencher, e não havia como o admin destravar.

**Regras (decididas com o usuário)**
- Só o **administrador** pode justificar pelo promotor, pelo painel (talvez o supervisor no futuro).
- A justificativa já entra como **Aceita**, decidida pelo admin. Não desconta da aderência, e o supervisor não muda. O admin ainda pode mudar para Recusada até o mês fechar.
- Fica registrado **quem justificou** (`Visit.justifiedById`). Na lista de avaliação, aparece a etiqueta "Justificada por X (administrador)".
- Só entram os clientes que travam o app: dias anteriores, a partir de `justificationLockFrom`, ainda pendentes.
- Um motivo e um texto para todos os clientes escolhidos. Vale o mesmo mínimo de caracteres do app, e o texto vazio é recusado.
- Ou grava todos, ou nenhum. Se o promotor justificar pelo app no mesmo momento, vem `ROTEIRO_MUDOU` e a lista é recarregada.
- Mês fechado: recusa com `MES_FECHADO`. Dia anterior ao corte da avaliação (`justificationReviewFrom`): é justificado, mas sem decisão (com as datas atuais, isso não acontece).
- **O app destrava sozinho:** a lista da trava tem "puxar para atualizar" e, quando fica vazia, libera o app. Ele também recarrega quando o promotor volta ao app. O app não precisa de versão nova.

**Na API**
- Migração `20261209120000_justificada_pelo_admin`: coluna `justifiedById` em `Visit` (chave para `User`) e em `JustificationDiscard`. Só cria colunas vazias, sem mexer em dado existente.
- `services/late-justifications.ts`: `lateJustificationsOverview`, `lateJustificationsOf` e `justifyLateForPromotor`.
- `routes/admin/premiacao.ts` (só admin): `GET /admin/late-justifications` (promotores travados, com total e período), `GET /admin/late-justifications/:promotorId` (clientes por dia) e `POST /admin/late-justifications` (`promotorId`, `visitIds`, `reasonId`, `text`; até 500 de uma vez).
- `services/justification-reviews.ts`: a lista traz `justifiedBy`. O "cliente refeito" também apaga `justifiedById` e o guarda no registro interno.

**No painel**
- Página Justificativas: botão **Justificar pelo promotor** (só o admin vê). A janela mostra os promotores travados, o motivo e o texto para todos, e os clientes por dia, já todos marcados (dá para desmarcar um cliente ou o dia). Antes de gravar, pede confirmação com o total.

**Testes**
- `npm run smoke`: seção nova "Justificar pelo promotor" com 32 verificações. Elas cobrem permissões (supervisor, promotor e vendedor recebem 403), validações, tudo ou nada, mês fechado, parcial (o app continua travado), total (o app destrava), app com a lista antiga, corte da avaliação, etiqueta na lista e o supervisor que não muda a decisão. O "cliente refeito" também passou a conferir o `justifiedById`. Total: 436 ok, já junto com a mudança do app de hoje (commit 4fc8810: o promotor marca vários clientes e justifica de uma vez). As duas convivem: o promotor justifica em lote pelo app, e o admin pelo painel quando o promotor não consegue.
- Checagem de tipos na API e no painel, e build do painel.
- **Falha anterior, não relacionada:** "trecho com almoço no meio: o almoço não conta no km percorrido" falha em 09/12 também com o código publicado (commit 434b7cb, conferido). Depende da data do seed e não foi investigada.
- **Ajuste no teste das fotos de 08/12:** a verificação "pendentes só com fotos de depois" pegava um admin qualquer do banco. Agora conta pelo admin logado.

**Para testar localmente:** `npm run db:seed` e depois ponha `justificationLockFrom` alguns dias para trás. Com 7 dias, o Lucas Oliveira (promotor3) fica com 3 clientes travados.

## Teste geral da branch (08/12/2026)

- `npm run smoke` completo: 378 ok. Migrações aplicadas do zero num banco vazio, sem diferença para o schema. Checagem de tipos na API, no app e no painel, e build do painel.
- Atenção ao publicar: (1) a data da trava é o dia em que a migração rodar na VPS, e quem estiver com app antigo e tiver cliente de dia anterior sem justificativa fica sem agir, então publique a versão nova do app antes ou junto; (2) a migração não foi testada contra os dados reais da VPS; (3) o `npm audit` da API aponta 13 vulnerabilidades de dependências (1 crítica, 5 altas), que parecem anteriores à branch e não foram investigadas.
- Dica do smoke: o login tem limite de tentativas, então rodar duas vezes seguidas dá `MUITAS_TENTATIVAS`. Espere 1 minuto e rode `npm run db:seed` antes de cada rodada, porque o smoke altera os dados.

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
