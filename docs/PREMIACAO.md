# Premiação dos promotores: apêndice da feature

Branch: `feature/premiacao`. Atualizado em 07/12/2026.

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

### Etapa 3: aba Premiação no painel (só admin). ✅ Feita

**Testes**
- `npm run smoke` passou por completo, com a seção nova "Premiação" (permissões, faixas, hierarquia das fotos, cálculo, fechamento, mês fechado imutável, reabertura, planilha).
- A checagem de tipos passou na API e no painel.
- A tela foi testada no painel com dados simulados (`npm run simular-premiacao`, em `apps/api`; `--sem-pendentes` libera o fechamento e `--limpar` apaga).

**Regras decididas nesta etapa**
- **Supervisor fica de fora por enquanto** (fórmula, tabela e "tirar da média"). Entra no futuro.
- **Faixas editáveis no painel**, valendo "a partir de" (≥). Padrão da imagem da campanha: fotos 80% = R$50, 90% = R$100, 100% = R$150; roteiro 90% = R$50, 95% = R$100, 100% = R$150. Abaixo da menor faixa, R$0. Ficam em `Setting` (`premiacaoConfig`).
- **Foto aprovada pela hierarquia:** vale a decisão do nível mais alto que avaliou (administrador, depois supervisor, depois vendedor). A auditoria do vendedor que o supervisor conferiu como incorreta conta ao contrário. Dois do mesmo nível: qualquer reprovação reprova. Sem avaliação: não conta como aprovada. Todos os tipos de foto entram (inclusive atividade extra).
- **Roteiro:** (visitas − justificativas Recusadas − não feitos) ÷ visitas. Visita "em atendimento" num dia que já passou conta como não feita. Justificativa pendente ainda não desconta.
- **Mês corrente** é contado só até ontem. Só dá para fechar um mês que já terminou e sem justificativa pendente. Fotos sem avaliação não impedem o fechamento (contam como não aprovadas).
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

### Etapa 4: cards na tela inicial do promotor. ⏳ Próxima (plano pronto, sem código ainda)

**Escopo (do combinado)**
- **Card "Meus ganhos":** quanto está ganhando hoje e quanto ganharia batendo as metas (hoje R$300, mas calculado das faixas editáveis, nunca fixo).
- **Um card por critério (roteiro e fotos):** percentual, etiqueta da faixa e detalhes que abrem ao tocar.
- **Regras:** conta até ontem; valor real, já com as recusas; fotos = aprovadas ÷ avaliadas, com "X aguardando avaliação".

**Plano**
1. **API.** Nova rota `GET /promotor/premiacao` (token do promotor, só os dados dele). Reaproveita `computeMonth` (`services/premiacao.ts`), que ganha um filtro por promotor para não calcular a equipe toda. Devolve, para o mês corrente até ontem:
   - fotos: total, aprovadas, avaliadas, aguardando avaliação, percentual (aprovadas ÷ avaliadas) e faixa;
   - roteiro: visitas, feitas, justificadas, não feitas, percentual e faixa;
   - as faixas dos dois critérios (para mostrar "falta X% para a próxima faixa" e "R$ a mais");
   - valor de hoje, valor máximo (maior faixa de cada critério) e a data "contado até".
   É só leitura: continua liberada durante a trava da justificativa. Não mostra nenhuma decisão individual de justificativa.
2. **App (`apps/mobile`).** Em `app/promotor/(tabs)/index.tsx`, logo abaixo do cartão "Agora" (para não empurrar a ação principal para baixo):
   - componente `features/promotor/PremiacaoCards.tsx`, com o card "Meus ganhos" (valor atual, meta e barra de progresso) e dois cards compactos (Roteiro e Fotos), com percentual e etiqueta da faixa;
   - ao tocar em um critério abre um `Sheet` (já existe em `components/ui`) com os detalhes: contagens, a escada de faixas (a atual destacada) e o que falta para a próxima;
   - carrega junto do dia (nova consulta no `DayContext` ou `useQuery` própria) e atualiza no puxar para recarregar.
3. **Estados vazios.** Primeiro dia do mês (nada contado ainda) mostra "Seus números do mês aparecem a partir de amanhã". Sem fotos avaliadas: "Aguardando as primeiras avaliações". Se a rota falhar, os cards somem sem travar a tela inicial.
4. **Testes.** Seção nova no `npm run smoke` (números do promotor batem com o painel, promotor não vê o de outro, funciona com a trava ligada, faixas editadas refletem no card); checagem de tipos na API e no app; teste no celular (Expo Go). O `simular-premiacao` hoje só cria meses já terminados; para ver o card é preciso criar dados do mês corrente até ontem (ajustar o script para aceitar o mês corrente, parando em ontem).

**Pontos a decidir com o usuário antes de programar**
1. **"Já com as recusas" x "promotor não vê a decisão".** As duas regras se chocam: se o percentual do roteiro já desconta as recusadas, o promotor consegue deduzir qual justificativa foi recusada. Proposta: o card mostra só o percentual final e a contagem "N visitas fora da conta", sem apontar quais justificativas, e as aguardando avaliação aparecem à parte ("N justificativas aguardando avaliação"). Confirmar se é isso.
2. **Fotos aprovadas ÷ avaliadas no card x ÷ todas no fechamento.** O card é uma prévia otimista (foto sem avaliação ainda não pesa), e o valor oficial pode ser menor no fechamento. Proposta: deixar isso claro no texto do card ("valor previsto; fotos sem avaliação ainda podem mudar") e usar a hierarquia de decisão (admin > supervisor > vendedor) igual ao painel.
3. **Mês novo.** No começo do mês não há dados. Opção A: mostrar só "a partir de amanhã". Opção B: mostrar também o resultado do mês anterior (já fechado ou não). Recomendação: A.
4. **Mês anterior ainda não fechado.** O promotor vê o valor do mês anterior? Recomendação: não (só o mês corrente), para ele não ver um número que ainda pode mudar.
5. **Onde fica o card.** Recomendação: abaixo do cartão "Agora". Alternativa: no fim da tela, antes de "Outras ações".

**Publicação:** a rota é nova e o app antigo a ignora, então não quebra quem não atualizar; mas os cards só aparecem na versão nova do app.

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
