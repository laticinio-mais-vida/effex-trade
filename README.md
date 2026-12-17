# EFFEX Trade

Sistema de acompanhamento da promotoria de vendas, base para a futura gestão de trade (metas, agenda do gestor, tarefas, campanhas, assistente de IA).

| Parte | Onde | Para quem |
|---|---|---|
| API (regras, dados, fotos, PDF) | `apps/api` | todos os apps |
| Painel administrativo (web) | `apps/admin` | administrador e supervisor |
| App mobile (um app, três módulos) | `apps/mobile` | promotor, vendedor e supervisor |

## Como rodar no computador

Pré-requisito: Node.js 22 ou mais novo. Cada parte tem seu próprio `node_modules`.

```bash
cp apps/api/.env.example apps/api/.env   # só na primeira vez (no Windows: copy)
npm run install:all          # instala api, admin e mobile

# terminal 1 - banco de dados local (PostgreSQL embutido, sem instalação de administrador)
npm run db

# terminal 2 - primeira vez: cria as tabelas e carrega dados de exemplo
cd apps/api
npx prisma migrate deploy
npm run db:seed
npm run dev                  # API em http://localhost:3333

# terminal 3 - painel
npm run admin                # http://localhost:5173

# terminal 4 - app (ver apps/mobile/README.md)
npm run mobile
```

O npm 11 pede aprovação de scripts de instalação. Os pacotes já aprovados estão em `allowScripts` no `package.json` de cada app.

O banco local fica em `%LOCALAPPDATA%\effex-trade` (fora do OneDrive, porque a sincronização corrompe arquivos do Postgres e o Postgres não aceita caminho com acento como "Área de Trabalho").

### Logins de exemplo (senha `123456`)

| Login | Perfil | Observação |
|---|---|---|
| `admin` | Administrador | painel completo, altera regras e usuários; vê todos os clientes |
| `supervisor` | Supervisor (Renata Moura) | painel da equipe e módulo supervisor no app; cidades: BA inteira |
| `vendedor1`, `vendedor2` | Vendedor | auditoria de fotos no app; carteira no ERP: vendedor 101 (9 clientes de Salvador) e 102 (os demais de Salvador e os de Lauro de Freitas) |
| `promotor1`, `promotor2`, `promotor3` | Promotor | roteiro do dia no app; cidades: Salvador (o 3 também Lauro de Freitas) |

O seed cria 18 clientes em Salvador-BA (nos roteiros) e 4 em Lauro de Freitas-BA (um deles sem localização), roteiros de segunda a sábado, 3 dias de histórico (visitas, fotos, rastro de GPS, auditorias e conferências) e o dia de hoje em andamento. Rode `npm run db:seed` de novo a qualquer momento para restaurar.

Para testar o check-in com o celular de verdade, cadastre no painel um cliente no lugar onde você está (Clientes > Novo cliente > clique no mapa), numa cidade atendida pelo promotor, e coloque-o no roteiro de hoje dele, ou peça a liberação "check-in fora da cerca" pelo app e aprove como supervisor.

## O que já funciona

**App do promotor:** roteiro do dia gerado a partir do roteiro fixo, que começa sozinho no primeiro check-in; inclusão de clientes extras (inclusive repetidos); abertura do atendimento com foto da fachada e cerca eletrônica validada na API, bloqueio de GPS falso e de fora da ordem; atendimento guiado (antes, depois identificando os produtos, confirmação de ruptura contra o mix do cliente); fotos só pela câmera (também vencimento e atividade extra); check-out na cerca; encerramento automático do atendimento esquecido; encerramento do roteiro só completo ou com as lojas pendentes justificadas; trava da justificativa (cliente de dia anterior que ficou sem atendimento e sem justificativa trava o app até o promotor justificar: ele marca os clientes (um, o dia inteiro ou todos de uma vez) e escreve um motivo e texto para os marcados; a API também recusa as ações; vale a partir do dia em que a função foi ao ar); pedidos de liberação ao supervisor; envio da localização (na loja, a cada 3 minutos; fora dela, com GPS de alta precisão, a cada 30 s em movimento ou a cada 200 m).

**Painel:** visão do dia; mapa com atualização automática (3 min), clientes do dia por status (feito, justificado, não feito, em atendimento), posição e rastro do promotor, filtro por promotor; relatório de execução (tempo em cada cliente, deslocamento com km pela rota e km percorrido pelo GPS, jornadas, rupturas, justificativas, encerramentos automáticos, exportação para planilha); quilometragem (km por promotor e por dia pelo caminho mais curto entre os clientes, mais a ida e a volta de casa, comparado com o km percorrido pelo GPS, e o trajeto de cada dia no mapa: o caminho que o GPS registrou, os pontos brutos do celular e o km de cada trecho); catálogo de produtos e mix dos clientes, vindos do ERP (o produto desativado sai do mix); avaliação de fotos (aprovar ou reprovar, com justificativa obrigatória na reprovação; é a mesma auditoria do app do supervisor); liberações; correções de auditoria (conferência das auditorias dos vendedores como correta ou incorreta, com justificativa obrigatória na incorreta, e PDF para o vendedor); contestações dos promotores; cadastros (usuários de todos os perfis com as cidades atendidas, clientes com mapa, planilha para baixar e importar a localização e as vendas dos últimos 2 meses vindas do ERP, roteiros com seleção de vários clientes e ajuste da geolocalização do cliente no mapa do roteiro (com confirmação), frequência por dia, troca dos dias da semana do cliente, cliente tirado só numa data e cliente incluído só numa data (visita pontual), atividades extras, motivos) e regras.

**Supervisor (app):** caixa de pedidos de liberação, liberação direta (inverter ordem, substituir cliente, liberar sem fotos, check-in fora da cerca), aba Roteiros (os promotores da equipe hoje; tocar num deles abre o dia), escolha do dia no Dia do promotor como as abas de Roteiros do painel (segunda a domingo, com o dia de hoje destacado; hoje abre o dia de hoje, com o andamento e as liberações e as mesmas opções dos outros dias: o ✕ do cliente do roteiro fixo tira só hoje ou noutra data, do dia da semana ou de todos os dias (a visita pontual de hoje é removida), tocar no cliente leva também a "Mudar no roteiro fixo" (dias, frequência, estrutura, atividades, localização), "Incluir cliente" (só em um dia, já com hoje, ou recorrente), alterar a ordem de hoje com a sugestão de menor deslocamento, e o botão do roteiro fixo do dia da semana de hoje; os outros dias abrem o roteiro fixo daquele dia para ver e editar com as mesmas opções de Roteiros no painel: "Incluir cliente", o mesmo em todos os dias, com a escolha no topo entre só em um dia (visita pontual, com atividade e recado) e recorrente (nos dias da semana, com a frequência de cada dia), para um ou vários clientes; mudar os dias da semana do cliente, a frequência e a estrutura; as atividades extras do cliente, com o atalho para cadastrar outra; tirar do roteiro pelo ✕ (só numa data, do dia ou de todos os dias) e desfazer a data; alterar a ordem com a sugestão de menor deslocamento e o deslocamento estimado; o mapa do dia; ajustar a localização do cliente pelo GPS do celular, no lugar do pino arrastado no mapa do painel; os botões de cerca, ordem e almoço do dia da semana e os de cada cliente; e as visitas pontuais. Sem "Salvar roteiro": cada mudança grava na hora pelas mesmas rotas do painel (`GET`/`PUT /admin/routes/:id`, `/admin/routes/:id/skips`, `/admin/route-distances`, `PATCH /admin/clients/:id`, `/admin/tasks` e as visitas pontuais), e sendo o dia de hoje já vale no app do promotor nos clientes ainda por atender), botões de hoje no Dia do promotor (cerca, ordem e almoço automático do dia, e cerca e ordem no card de cada cliente; valem só no dia e gravam na hora), visita pontual (incluir um cliente para o promotor hoje ou num dia futuro, com recado), visita com recorrência (incluir um cliente no roteiro fixo do promotor, nos dias da semana escolhidos, com a frequência e a estrutura), auditoria das fotos dos promotores, conferência das auditorias dos vendedores e contestações das fotos reprovadas; quilometragem da equipe (aba Km, a mesma do painel, com o trajeto de cada dia no mapa).

**Promotor (app), aba Recusadas:** fotos dele reprovadas nos últimos 14 dias, com quem reprovou e a justificativa, e a contestação (até 2 fotos por dia, com explicação obrigatória) e o resultado.

**Vendedor (app):** auditoria das fotos dos clientes da carteira dele no ERP, aprovando ou reprovando com justificativa.

## Clientes e cidades dos usuários

O cadastro do cliente tem só **nome fantasia** (o nome mostrado em todo o sistema), **razão social**, **cidade**, **UF** e **localização** (latitude e longitude).

**Clientes do ERP:** `sync\sincronizar-clientes.bat` lê a tabela CLIENTES da cópia do banco do ERP (Firebird, a mesma do BI Mais Vida) e manda a lista para `POST /sync/clientes`, assinada com a `SYNC_KEY` (HMAC-SHA256, como o envio do BI). A API cria os novos, atualiza nome, razão social, cidade, UF e situação dos que mudaram e inativa os que saíram do ERP, sem tocar em roteiros e visitas (`src/services/erp-sync.ts`). O cliente inativado continua no roteiro e nos dias do promotor, só marcado como inativo em Roteiros: a loja pode comprar pelo CNPJ de outra da mesma rede. Para deixar de atender, tire-o do roteiro. A localização também vem do ERP (`CLIENTES.LATITUDADE`/`LONGITUDE`) e fica marcada com a origem (`Client.locationSource`): a do ERP a sincronização atualiza; corrigida no painel ou pela planilha, ela passa a `PAINEL` e a sincronização não a muda mais (mandar o mesmo ponto não conta como correção). Cada cliente guarda o código do ERP (`Client.erpId`); nos que têm código, esses campos ficam só leitura no painel, e, depois da primeira sincronização, o cadastro manual fecha (`POST /admin/clients` responde `CLIENTE_PELO_ERP`). No mesmo pacote vão o vendedor de cada cliente (`CLIENTES.ID_VENDEDOR`, a carteira que diz quem audita as fotos) e a lista de vendedores do ERP (`VENDEDORES`, trocada inteira a cada envio, para o painel ligar cada usuário vendedor a um deles); se a leitura dos vendedores falhar, os clientes vão assim mesmo e fica a lista anterior. Detalhes e problemas comuns em [docs/publicacao_vps.md](docs/publicacao_vps.md).

**Vendas do ERP:** no mesmo pacote vão as vendas dos últimos 2 meses de cada cliente (`MESES_VENDAS` no `sync/sincronizar.py`): as notas de venda a cliente não canceladas (`VENDAS` com `TIPOCLIENTE = 'CLIENTE'`), com o total de cada produto na nota (`LISTAVENDA`, valor `VALORTOTALITEM`, sem descontar devoluções; nome, unidade e código `CODIGO` de `PRODUTOS`). O período termina no último dia com venda na cópia do banco. A API troca as vendas guardadas pelas do pacote a cada envio, na mesma transação dos clientes (`ErpSale` e `ErpSaleItem`, `src/services/erp-sales.ts`); se a leitura das vendas falhar no computador, os clientes vão assim mesmo e ficam as vendas do envio anterior. No painel, o cadastro de cada cliente do ERP mostra as vendas dele: resumo por produto (quantidade, valor, notas, última compra) e as notas (`GET /admin/clients/:id/sales`, nos clientes das cidades do supervisor). Com as vendas, a mesma transação monta o catálogo e o mix (`src/services/erp-mix.ts`): os produtos vendidos entram em `Product` pelo código interno do ERP (`Product.erpId` = `PRODUTOS.ID_PRODUTO`), com o `CODIGO` e o nome de lá (o cadastrado antes à mão com o mesmo código é adotado, com as fotos e rupturas; código repetido no ERP ganha o código interno junto), e o mix de cada cliente do ERP vira os produtos das vendas dele no período, gravando só a diferença. Pacote sem as vendas mantém o catálogo e o mix do envio anterior. Para testar no computador: `SYNC_KEY` no `apps/api/.env`, a mesma em `chave` no `sync/config.ini` e `destino = http://localhost:3333`.

Para preencher ou corrigir a localização de vários clientes de uma vez (um por um, é no mapa do cadastro):

1. Em **Clientes**, use **Baixar planilha** (ou "Baixar planilha deles", só os sem localização). A planilha tem `id;codigo_erp;razao_social;nome_fantasia;cidade;uf;latitude;longitude;origem_localizacao` (`codigo_erp` e `origem_localizacao` são só para conferência).
2. Preencha latitude e longitude (com vírgula ou ponto; no lugar das duas, também vale uma coluna `coordenadas` com o texto copiado do Google Maps, ex.: `-12.9714, -38.5014`).
3. **Importar planilha** (só administrador). A linha com `id` altera aquele cliente; sem `id`, o cliente é procurado pelo nome fantasia (ou razão social) na mesma cidade e UF, sem diferença de acento e maiúsculas, e é cadastrado se não existir. Com dois clientes de mesmo nome fantasia na cidade, a razão social desempata; se nem ela resolver, a linha volta pedindo o `id`. Latitude e longitude vazias mantêm a localização atual; iguais à atual não mudam nada; diferentes passam a valer e ficam marcadas como do painel (a sincronização com o ERP não as muda mais). Com os clientes vindo do ERP, linha sem cliente correspondente não cria cadastro, e dos clientes do ERP só a localização é importada.

Cliente **sem localização** fica cadastrado, mas não entra em roteiro, visita pontual, cliente extra nem substituição (não há como validar a cerca). Depois de ter localização, ela não pode ser apagada, só corrigida. O raio da cerca é o das regras, igual para todos os clientes. No cadastro do cliente, o administrador (ou o supervisor, nos clientes das cidades dele) pode **dispensar a cerca eletrônica**: check-in, check-out e volta do almoço nesse cliente valem de qualquer lugar (ex.: loja em shopping, onde o GPS falha). Fica guardado quem dispensou e quando, a lista de Clientes tem o filtro "Sem cerca", e cada check-in feito fora do raio por causa da dispensa aparece como "Sem cerca" no relatório de execução (`Visit.checkinWithoutGeofence`). A sincronização com o ERP não mexe nisso.

**Promotor e supervisor** têm no cadastro (Usuários) as **cidades atendidas**: UF + cidade, ou a UF inteira. Só os clientes dessas cidades aparecem para eles: o promotor na busca de cliente extra e de substituição, o supervisor na visita pontual e na substituição (cruzando também com as cidades do promotor escolhido), na lista de clientes do painel e nas fotos para auditar. O roteiro do promotor só aceita clientes das cidades dele; se uma cidade sair do cadastro, os clientes dela ficam marcados em vermelho em Roteiros e o dia só é salvo depois de tirá-los. O administrador vê todos. A comparação das cidades ignora acento e maiúsculas ("Vitória" = "VITORIA").

**Vendedor** não tem cidades: no cadastro ele é ligado a um **vendedor do ERP** (lista que vem da sincronização, tabela `VENDEDORES`) e audita só as fotos dos clientes da **carteira** desse vendedor, isto é, dos clientes que têm esse vendedor no cadastro do ERP (`CLIENTES.ID_VENDEDOR`, guardado em `Client.erpSellerId` a cada sincronização). Sem vendedor do ERP no cadastro, ele não vê nenhuma foto (a lista de usuários mostra em vermelho). Um vendedor do ERP fica ligado a um só usuário ativo. O atalho de Regras "promotores de um vendedor" também usa a carteira: os promotores com clientes dela no roteiro fixo.

## Regras do promotor

Ficam em `apps/api/src/services/settings.ts` e são ligadas e desligadas no painel em **Regras**. Cada alteração pode valer para **todos os promotores** (regra geral) ou só para **promotores escolhidos** (exceção); há um atalho para escolher os promotores que atendem os clientes de um vendedor, e a lista de exceções permite voltar cada promotor à regra geral.

| Regra | Como funciona |
|---|---|
| Roteiro completo | O promotor só encerra o roteiro com todas as lojas atendidas; para encerrar antes, justifica cada loja pendente na mesma tela. |
| Reabrir o roteiro | Depois de encerrar, o promotor pode incluir um cliente (Meu dia, "Incluir cliente e reabrir o roteiro"): o roteiro reabre, o envio de localização volta a ligar e ele encerra de novo no fim, com as mesmas regras. Escolhendo um cliente que já está no dia (atendido ou pendente), o roteiro reabre e ele vai direto para esse cliente. O intervalo entre o ponto de fim anterior e a reabertura é pausa: não conta nas horas trabalhadas nem no deslocamento, e aparece em Jornadas no relatório ("reaberto 15:00–17:00"). Vale o limite de clientes extras por dia (`WorkDayReopen`, `addExtraVisit` em `src/services/visits.ts`). |
| Cerca eletrônica | Abertura (check-in) e encerramento (check-out) só dentro do raio da loja. Não vale para o encerramento automático, quando o supervisor libera a visita, nem no cliente dispensado da cerca (cadastro do cliente). |
| Abertura do roteiro | Não existe botão de iniciar: o roteiro começa no primeiro check-in. O primeiro cliente do dia não tem tempo de deslocamento. |
| Abertura do atendimento | Exige a foto da fachada, tirada na hora do check-in. |
| Sequência do atendimento | Nesta ordem: foto de antes, fotos de depois marcando os produtos que aparecem, e confirmação de que os produtos do mix do cliente que não aparecem nas fotos de depois são ruptura. Tudo é exigido para o check-out. Mexer nas fotos de depois desfaz a confirmação. |
| Atendimento esquecido | Ao abrir o próximo atendimento, o anterior esquecido é encerrado no horário da última foto tirada nele; o deslocamento conta dessa foto até a nova abertura. Roteiro de dia anterior que ficou aberto é encerrado no último check-out. |
| Foto de depois rápida | Se a foto de depois sai menos de 3 minutos (configurável) depois da de antes, o app avisa "verifique se essa foto não é de antes, está lançando no depois". Se o promotor confirmar, a foto fica marcada no painel. Depois da primeira foto de depois, a de antes fica bloqueada. |
| Produtos do cliente | Nas fotos de depois só aparecem (e só são aceitos) os produtos do mix do cliente. Sem mix (cliente sem compras nos últimos 2 meses), aparece o catálogo inteiro. |
| Atividades extras | Cada atividade pode exigir foto ou só a confirmação do promotor (com observação), e pode ser obrigatória: obrigatória pendente trava o check-out. Recorrência escolhida por quem cria: uma vez (pontual), semanal (segunda a domingo), quinzenal, mensal ou toda visita; feita numa visita, não aparece nas outras visitas da mesma janela no cliente. A data de fim é opcional. |
| Estrutura do atendimento | Cada cliente do roteiro (e cada visita pontual) tem uma combinação livre de etapas: padrão (antes, depois e ruptura), atividade extra e contagem de estoque. Todo cliente novo entra com padrão + atividade extra. A fachada no check-in vale para todas. Na contagem de estoque a contagem é feita fora do app: o promotor só confirma que fez, e o check-out só sai com a confirmação. Só com atividade extra, o cliente entra no roteiro apenas nos dias em que houver atividade para fazer. |
| Voltar a um cliente | Cliente já atendido no dia não entra de novo como extra: o promotor reabre o atendimento e continua de onde parou (fotos, atividades e passos continuam feitos). Cada reabertura exige cerca e foto da fachada; o tempo no cliente soma as aberturas. |
| Ordem do roteiro | Ligada ou desligada por dia da semana (e por promotor, como exceção). |
| Cerca, ordem e almoço no roteiro | Botões em Roteiros, no painel (ligado = a regra vale; valem toda semana). **No dia da semana:** cerca eletrônica (desligada: check-in e check-out de qualquer lugar em todos os clientes do dia), ordem de atendimento e almoço automático (desligado: depois do horário de Regras o check-out não abre o almoço sozinho; o promotor inicia a pausa). **Em cada cliente do dia:** cerca e ordem (desligada: atendido a qualquer momento, sem travar os demais). A cerca desligada funciona como o cliente dispensado da cerca (o check-in de longe fica marcado "Sem cerca" no relatório e não deixa o promotor atualizar a localização do cliente); a ordem e o almoço automático só pesam quando ligados em Regras para o promotor naquele dia, e o botão aparece travado quando não estão. No painel, os botões entram nas alterações e vão com "Salvar roteiro". **No app do supervisor**, escolhendo um dia da semana no Dia do promotor, os mesmos botões do roteiro fixo (valem toda semana, gravam a cada toque); em Hoje, os botões ficam no Dia do promotor (os do dia acima da lista, os de cada cliente no card dele) e valem **só naquele dia**, sem mudar o roteiro fixo: cada toque grava (`PUT /supervisor/promotores/:id/today-rules`, `PUT /supervisor/visits/:id/rules`, `src/services/day-rules.ts`). Valem toda semana: o dia gerado guarda a cópia (`WorkDay.geofenceOff`, `routeOrderOff`, `autoLunchOff`; `Visit.geofenceOff`, `routeOrderOff`) e a mudança chega ao dia de hoje como as outras alterações do roteiro, mas só o botão que mudou no salvamento (a do cliente vale para o pendente e para o que está em atendimento): o que o supervisor mudou só no dia fica. Para o app que ainda não conhece os botões, a API manda a cerca desligada em `client.geofenceExempt` e a ordem desligada do cliente em `routeOrderWaived`, e já aplica a ordem e o almoço automático do dia em `rules` (`enforceRouteOrder`, `autoLunchHour`). (`RouteItem.geofence`/`routeOrder`, `RouteDayRule`, `src/services/route-rules.ts`) |
| Frequência no roteiro | Cada cliente, em cada dia da semana, é semanal (padrão), quinzenal, mensal (a mesma semana do mês da primeira visita, ex.: toda 1ª segunda) ou personalizado: pulando X semanas, ou de X em X dias. "De X em X dias" pode cair em outro dia da semana; nesse dia o cliente entra no fim da ordem. Quando cai no domingo, passa para a segunda (próximo dia útil) e a série continua contando a partir do domingo. |
| Roteiro alterado durante o dia | Salvar o roteiro em Roteiros também muda o dia de hoje do promotor, mas só nos clientes do roteiro ainda pendentes. Quem saiu do roteiro sai do dia; quem já foi atendido, justificado ou está em atendimento continua como está, com o mesmo status. Quem entrou ganha a visita no lugar dele na ordem do roteiro; a estrutura nova vale para os pendentes; se a ordem mudou, os pendentes seguem a ordem nova nos lugares que já ocupavam. Extras e substituições ficam como estão; a visita pontual pendente vira visita do roteiro se o cliente entrar nele, e volta a pontual se ele sair. Pedidos pendentes que perderam o sentido (do cliente que saiu ou de troca de ordem) são cancelados. Com o roteiro de hoje já encerrado pelo promotor, a mudança vale a partir do próximo dia. O painel mostra o que mudou hoje, e o promotor vê ao atualizar a tela do app ou voltar para ele. Tirar um cliente só de hoje segue a mesma regra. (`syncTodayWithRoute` em `src/services/workdays.ts`) |
| Tirar cliente do roteiro | O ✕ do cliente em Roteiros oferece três opções. **Só em um dia:** o cliente sai de uma data (hoje ou uma das próximas em que ele cai) e continua nas outras semanas; grava na hora, sem "Salvar roteiro" (`RouteSkip`). Sendo hoje, ele sai do app do promotor se ainda estiver pendente; já atendido, justificado ou em atendimento, o pedido é recusado. Dá para desfazer pela própria linha do cliente ("Não vai em"). Nessa data o supervisor pode incluí-lo como visita pontual. **Do dia da semana, em todas as semanas** e **de todos os dias** entram nas alterações não salvas. Quem sai do roteiro inteiro perde as datas puladas. "Mudar os dias da semana" (no ✕ ou na frequência do cliente) troca os dias e a frequência de cada um; dia novo entra no fim da ordem daquele dia. |
| Visita pontual | O supervisor inclui pelo app, e o admin pelo painel (Roteiros > Adicionar clientes > Só em uma data, vários clientes de uma vez), um cliente num único dia do promotor (hoje ou até 30 dias à frente), com a estrutura escolhida e, se quiser, uma atividade escrita na hora (obrigatória, só nessa visita). Entra no fim da lista, fora da ordem do roteiro; o promotor não pode removê-la e, se não atender, justifica. O supervisor ou o admin desfaz enquanto a visita não começou; no painel, as agendadas aparecem no dia da semana da data, abaixo do roteiro fixo. |
| Visita com recorrência (app) | Na mesma folha da visita pontual, "Com recorrência" inclui o cliente no roteiro fixo do promotor: dias da semana, frequência (semanal, quinzenal, mensal, pulando semanas ou de X em X dias, com a primeira visita) e estrutura. Entra no fim da ordem de cada dia, com as mesmas regras do roteiro salvo no painel; dia em que o cliente já está é recusado. Caindo hoje com o roteiro aberto, entra também no dia do promotor (`syncTodayWithRoute`). Mudar ou tirar o cliente do roteiro fixo continua no painel. (`POST /supervisor/promotores/:id/route-items`, `src/services/route-items.ts`) |
| Fotos com data e hora | A API grava na própria imagem uma faixa com data e hora, tipo da foto, cliente e promotor. Também corrige a orientação e limita a foto a 2048 px. O app já manda a foto reduzida a 2048 px (`apps/mobile/src/lib/photo.ts`): a da câmera inteira levava perto de um minuto para subir pela internet da loja. |
| Ponto | Início do trabalho = abertura do primeiro atendimento. Fim do trabalho = horário da última atividade (check-out, foto ou justificativa em campo), e não o horário em que o roteiro foi encerrado (que fica registrado à parte). |
| Almoço | Botão "Iniciar almoço" abaixo de "Incluir cliente extra". Durante o almoço nenhuma atividade é feita; a volta é a abertura do próximo cliente (ou a justificativa dele, se estiver fechado, feita na cerca dele ou do cliente seguinte). Um almoço por dia, só depois do primeiro atendimento. **Almoço automático:** depois das 12h (configurável; 0 desativa), quem ainda não abriu o almoço entra nele sozinho no check-out do cliente, no horário do check-out (ex.: entrou 11:40, saiu 12:30: almoço desde 12:30), se ainda houver cliente pendente; quem já abriu o almoço antes segue normal. **Tempo mínimo:** a volta (abrir, reabrir ou justificar cliente) só é liberada 60 min (configurável, por promotor; 0 desativa) depois do início do almoço; no almoço automático, conta do check-out. Até lá o app mostra a hora da liberação e o servidor recusa com `ALMOCO_MINIMO`; encerrar o roteiro não espera. Não há horário fixo, e se o almoço passar de 2h (configurável) o supervisor recebe um alerta no app e no painel, até marcar "ciente". O almoço sai do deslocamento e das horas trabalhadas. |

Também: raio da cerca, bloqueio de GPS falso, precisão mínima do GPS, ordem obrigatória do roteiro, clientes extras e limite por dia, tempo mínimo no cliente, tamanho mínimo da justificativa, rastreamento (intervalo na loja e, fora dela, intervalo e distância de envio) e atualização do mapa.

O **mix do cliente** (o que ele compra) é a base do contraste de ruptura. Vem do ERP, na sincronização dos clientes (`sync\sincronizar-clientes.bat`): são os produtos das vendas do cliente nos últimos 2 meses, refeitos a cada envio. O catálogo em **Produtos e mix** é o dos produtos vendidos, com código e nome do ERP (só leitura); lá se desativa o produto que o promotor não deve procurar na gôndola (ex.: vendido só para o balcão), que sai do mix de todos os clientes sem precisar sincronizar de novo, e a sincronização não o reativa. Depois que os produtos vêm do ERP, o cadastro e a importação manuais de produtos fecham (`PRODUTO_PELO_ERP`), e o mix dos clientes do ERP não se edita à mão (`MIX_PELO_ERP`; só o cliente fora do ERP tem o mix editado no cadastro dele). Produto marcado numa foto continua valendo se sair do mix no meio do atendimento (a foto ainda salva).

Para criar uma regra nova: acrescente o campo em `settingsSchema`, `defaultSettings` e `settingsMeta` (o painel monta o formulário sozinho) e aplique a regra no serviço correspondente (normalmente `src/services/visits.ts`).

## Km de deslocamento (relatório de execução)

Cada trecho vai da saída de um cliente (check-out) até a abertura do seguinte (check-in). O relatório mostra dois números:

- **Km pela rota:** caminho mais curto de carro entre a localização cadastrada de um cliente e a do seguinte (sem ela, onde foi a saída e o check-in), calculado na hora pelo servidor de rotas (OSRM, [infra/osrm](infra/osrm/README.md)); sem ele, em linha reta. **É o que conta no km:** se o promotor sai no meio do expediente para resolver alguma coisa pessoal, o desvio não entra. O trecho com almoço no meio conta inteiro, de um cliente ao outro. A sugestão de ordenação dos roteiros usa as mesmas distâncias.
- **Km percorrido (GPS):** o caminho que o celular registrou no trecho, com os pontos encaixados nas ruas pelo mesmo servidor (`src/services/gps-km.ts`). O almoço não conta: do início dele até a volta (a abertura do próximo cliente, ou uma justificativa, ou o encerramento do dia) o trecho fica sem km. Antes do encaixe saem os pontos de GPS falso, os com margem de erro acima de 100 m, os saltos que vão e voltam acima de 180 km/h, as paradas (3 min ou mais num raio de 150 m: o rabisco que o GPS desenha dentro de uma loja vira um ponto só; um pulo para fora do raio que volta em até 2 min também é da parada) e os "pulos" com o promotor parado (menos de 50 m ou da margem de erro do ponto). Onde faltam pontos por mais de dois intervalos de envio (sem sinal, celular desligado ou sem permissão), aquele pedaço é a rota estimada e o trecho fica marcado ("parte estimada" ou "estimado"). É calculado 5 minutos depois que o dia é encerrado (o dia esquecido aberto, depois da meia-noite) e gravado em `VisitSession.gpsMeters`: o relatório só lê. O número só muda se chegarem depois atendimentos ou pontos de GPS de um dia feito sem internet: aí a conta é apagada e refeita na rodada seguinte (`resetGpsKm` em `src/services/workdays.ts`). Em produção, sem o servidor de rotas o dia espera o servidor voltar; no computador, sem `OSRM_URL`, os pontos são ligados em linha reta.

O km percorrido não entra no km do dia: serve para conferir. A diferença entre os dois mostra desvios e trajetos fora do esperado. No trecho com almoço, o km pela rota é o caminho inteiro entre os dois clientes e o km percorrido é só o que veio antes do almoço (e depois dele, se a volta foi uma justificativa); por isso a diferença usa só os trechos sem almoço.

**Km do dia (km total):** o km pela rota de todos os trechos mais a ida e a volta de casa (com a casa do promotor marcada no cadastro, pela rota da casa até o primeiro cliente e do último até a casa, gravadas junto com o km percorrido; o rastreamento só liga no primeiro check-in). Fecha quando o km percorrido do dia é calculado (5 minutos depois do encerramento); antes disso o dia fica "a calcular" e fora dos totais. O km pela rota não é gravado: muda se a localização de um cliente for corrigida depois, o que vale também para os dias passados.

A tela **Quilometragem** do painel junta os totais por promotor e por dia (do relatório de execução) e, ao abrir um dia, o trajeto (`GET /admin/km/day`, `src/services/km-day.ts`): o km pela rota de cada trecho, o km percorrido gravado e, no mapa, o caminho que o GPS registrou pelas regras atuais (a mesma limpeza do cálculo), por cima dos pontos brutos do celular.

No app, o supervisor tem a mesma quilometragem na aba **Km**: período de até 31 dias (padrão: os últimos 7), totais, por promotor (tocar filtra) e por dia (`GET /supervisor/km`, `src/services/km-summary.ts`, que monta os dias do relatório de execução com as mesmas contas da tela do painel). Tocar num dia abre o **Trajeto do dia** (`GET /supervisor/km/day`, o mesmo `kmDay` sem os pontos brutos, só quantos tinham GPS falso): o km do dia, o mapa e o km de cada trecho; tocar num trecho, na lista ou no mapa, destaca e enquadra ele. O "Dia do promotor" tem o atalho "Ver trajeto e km do dia". O mapa é desenhado pelo próprio app (`src/features/supervisor/RouteMap.tsx`) sobre os azulejos do OpenStreetMap, os mesmos do painel, sem biblioteca nativa de mapa: a tela chega pela atualização automática, sem APK novo. É uma imagem parada, sem arrastar nem dar zoom com os dedos. Os pontos brutos do celular e o lugar da casa do promotor não aparecem no app (a casa só o administrador vê, como no painel).

## Auditoria das fotos

| Quem | Onde | O que faz |
|---|---|---|
| Vendedor | App, aba de auditoria | Aprova ou reprova as fotos dos clientes da carteira dele no ERP. A reprovação exige justificativa (mínimo de 5 caracteres). |
| Supervisor e administrador | App do supervisor (Fotos > Avaliar) ou painel (Avaliar fotos) | Aprovam ou reprovam do mesmo jeito. É uma decisão só por pessoa e foto: a feita no app aparece no painel e vice-versa, e pode ser alterada em qualquer um. Vale como está, sem conferência. No painel, o supervisor vê as fotos dos promotores da equipe dele. |
| Supervisor | App (Fotos > Vendedores) ou painel (Auditorias dos vendedores, aba Conferir) | Confere cada auditoria dos vendedores da equipe: correta ou incorreta. A incorreta exige justificativa, que vai no PDF. |
| Supervisor | Painel (Auditorias dos vendedores, aba Correções para o PDF) | Por vendedor e período: taxa de acerto, lista das incorretas e o PDF para enviar ao vendedor. |
| Promotor | App, aba Recusadas | Vê as fotos dele reprovadas nos últimos 14 dias (pela data da reprovação), com a justificativa de cada reprovação, e contesta até 2 por dia, explicando por que a foto está certa (obrigatório). Uma contestação por foto. |
| Supervisor do promotor (ou administrador) | App (Contestações) ou painel (Contestações) | Aceita: a foto passa a valer como aprovada (a reprovação do vendedor fica conferida como incorreta e entra no PDF dele; a do supervisor ou administrador vira aprovação). Nega: com resposta obrigatória, que o promotor vê. A decisão é final. |

"Pendentes" em Avaliar fotos são as fotos que quem está no painel ainda não aprovou nem reprovou. As notas de 0 a 10 do painel antigo viraram aprovações de quem deu a nota (a observação virou o texto da aprovação; migração `avaliacao_fotos_aprovar_reprovar`). Auditoria do vendedor já conferida não pode mais ser alterada por ele (`src/services/photo-audits.ts`). Reprovação do vendedor conferida como incorreta não conta mais contra o promotor (não aparece em Recusadas). Contestações: `src/services/contests.ts`.

## Relatório de tempos

Compara o **tempo em cada cliente** e o **deslocamento** (do check-out do cliente anterior ao check-in, sem o almoço) com a **média do histórico** e sinaliza o que foge do normal. A "média" é calculada pela mediana (o valor do meio), para um check-out esquecido por horas não distorcer. Código em `src/services/time-report.ts`.

- **Regra:** a referência são as visitas dos 3 meses anteriores ao dia: tempo em cliente, pela média do cliente (todos os promotores); deslocamento, pela média do promotor naquele cliente. Com menos de 3 visitas no grupo vale a média geral e a linha leva `*`. Sinaliza acima de 2x a média e 15 min acima dela; tempo muito curto (até 1/4 da média e 15 min abaixo) só vai para o supervisor. Visita = tempo no cliente > 0; o resto do roteiro do dia é "não visitado".
- **Histórico do TradePro:** `npm run importar-historico -- <arquivo.csv|.xlsx>` (colunas do "Relatório de Roteiros"; o promotor é ligado pela tabela de vínculos conferida, código do TradePro -> login, gerada com `--simular --gerar-vinculos` e usada com `--vinculos`; reimportar troca, no período do arquivo, só as linhas dos colaboradores que estão nele. Passo a passo em docs/publicacao_vps.md). A chave do cliente é o **CPF/CNPJ** (`Client.document`, preenchido pelo painel, pela planilha de clientes ou pela sincronização do ERP, que procura a coluna sozinha). Dia que existe no EFFEX vale o do EFFEX; dias antigos vêm do histórico (`TimeHistory`).
- **Painel:** Tempos de roteiro (período com data inicial e final, até 31 dias; hoje mostra o acumulado até o último registro, igual ao relatório da tarde do supervisor; PDF e JPEG consolidado ou individual, justificativa do promotor e ciente do supervisor).
- **Na hora (`src/services/time-flags.ts`):** a cada check-in e check-out a API grava os desvios novos em `TimeFlag` e devolve `timing` na resposta. O promotor é avisado só de tempo **acima** da média, com referência firme (a do próprio cliente; no deslocamento, ao menos a dele), e pode justificar; o supervisor vê a justificativa e dá ciente. O app agenda uma notificação local para o horário em que o atendimento passa do limite (e do deslocamento), mesmo minimizado, e cancela ao sair, ao ir almoçar ou ao encerrar o roteiro.
- **Push ao supervisor (`src/services/push.ts`):** com o Firebase configurado (`FCM_SERVICE_ACCOUNT`), o supervisor recebe notificação mesmo com o app fechado: desvio de tempo já fechado (acima da média ou muito curto), no momento do check-out ou do check-in que o registra. Sem a configuração, nada é enviado e o resto funciona igual.
- **App:** supervisor, aba Tempos (equipe, justificativas, ciente, PDF/JPEG para compartilhar); promotor, aba Meu tempo (só o dia dele).
- **Testar o dia de hoje:** `npm run simular-dia` recria um dia real do histórico como se estivesse acontecendo agora (só em banco local). JPEG exige `poppler-utils` no servidor (já na imagem Docker).

## Tipos de liberação do supervisor

Ficam em `apps/api/src/services/permissions.ts`, cada um com `validate` (o pedido ainda faz sentido?) e `apply` (o que muda quando aprovado). Hoje: check-in fora da cerca, liberar sem fotos, alterar ordem de atendimento e substituir cliente. Para criar outro, acrescente um item na lista `permissionTypes`; o pedido, a aprovação, o histórico e o relatório já funcionam para ele.

## Modo offline (app do promotor e do supervisor)

O painel web e a sincronização com o ERP só funcionam com internet. O app trabalha sem ela, e envia sozinho quando a conexão volta.

**Promotor.** Com o roteiro do dia baixado (o app precisa abrir com internet uma vez por dia), ele faz sem sinal: check-in e check-out na cerca, fotos, produtos, ruptura, contagem de estoque, atividades, almoço, justificativa, cliente extra e encerramento do roteiro. Só com internet: login, baixar o roteiro do dia, abrir atendimento fora da cerca, qualquer pedido ao supervisor (cerca, ordem, troca de cliente, dispensa de fotos), reabrir o roteiro encerrado, incluir de novo um cliente justificado, atualizar a localização do cliente, contestar foto e justificar desvio de tempo. O cliente extra incluído offline só mostra as atividades extras dele depois do envio. Os avisos de tempo acima do normal também só aparecem depois do envio.

**Supervisor (e vendedor).** As telas mostram os últimos dados baixados, com o horário deles na faixa do alto. As decisões (aprovar ou negar pedido, ciente, avaliar foto, conferir auditoria, contestação, justificativa, liberação direta, visita pontual, visita com recorrência) ficam guardadas e sobem depois; o item aparece como "aguardando envio". Fotos, só as que já tinham sido abertas.

Como funciona:

| Peça | Onde | O que faz |
|---|---|---|
| Fila de envio | `apps/mobile/src/lib/offline/outbox.ts` | Guarda em arquivo cada ação feita sem internet e envia em ordem, uma por vez: ao guardar, quando a rede volta, ao abrir o app e a cada ponto de GPS da jornada (inclusive em segundo plano). A ação recusada pelo servidor não trava a fila: aparece em Envios pendentes (tela Conta), com o motivo. |
| Regras no celular | `apps/mobile/src/lib/offline/engine.ts` | Espelho de `apps/api/src/services/visits.ts`: confere e aplica cada ação na cópia do dia guardada no celular. **Regra nova ou alterada no servidor precisa ser repetida aqui.** |
| Camada do promotor | `apps/mobile/src/lib/offline/promotor.ts` | `papi`: com internet e fila vazia, chama a API na hora; sem resposta, usa as regras do celular e a fila. Guarda o dia (`/promotor/day`) e o catálogo (`/promotor/offline-catalog`: produtos, mix por cliente e clientes da área). |
| Decisões do supervisor | `apps/mobile/src/lib/offline/decisions.ts` | Mesma fila, sem regra no celular: o servidor confere quando a decisão chega. |
| Leituras guardadas | `apps/mobile/src/lib/offline/read-cache.ts` | Última resposta de cada consulta; sem conexão, a tela mostra essa. |
| Envio repetido não duplica | `apps/api/src/lib/client-ops.ts` | Cada ação vai com um identificador (`X-Op-Id`, tabela `ClientOp`); reenviada, o servidor devolve a resposta da primeira vez. |
| Horário da ação | `apps/api/src/lib/moment.ts` | A ação feita offline chega com o horário do celular (`X-Occurred-At`), aceito como está, até 7 dias depois e nunca no futuro. Os serviços do promotor usam `opNow()` e `opToday()` no lugar de `new Date()` e `todayIn()`. |

Regras do envio de uma ação feita offline (o que foi feito em campo é gravado):

- O servidor não repete as conferências que o app já fez com o roteiro que tinha baixado (ordem, sequência de fotos, tempo mínimo, cerca no check-out, mix, trava de justificativa). Continuam valendo: de quem é a visita, o status dela, o roteiro encerrado e o GPS falso (`strict()` em `services/visits.ts`).
- Cliente tirado do roteiro no painel enquanto o promotor estava sem internet, e atendido assim mesmo, volta ao dia como cliente extra.
- Se a localização do cliente mudou no painel e o check-in ficou fora da cerca, a visita entra marcada como fora da cerca, sem pedido de liberação.
- O km do dia e o alerta de almoço longo já gerados são refeitos com os horários certos.
- O horário vem do relógio do celular: não há marca nem conferência no painel.
- O que não foi enviado existe só no celular: celular perdido, app desinstalado ou "limpar dados" antes do envio perde o trabalho.

## Testes

Com a API rodando e o seed carregado:

```bash
cd apps/api
npm run smoke        # verificações de ponta a ponta (login, cerca, ordem, fachada, sequência, ruptura, encerramentos, liberações, auditorias, relatório, PDF, modo offline)
npm run db:seed      # restaura os dados depois do teste
```

O smoke também roda o mesmo dia nas regras do app (`engine.ts`) e na API e compara o resultado ("Regras do app iguais às do servidor"): se uma regra mudar só de um lado, ele falha.

## Produção

Publicado em **https://effextrade.maisvida.cloud** (painel) e **https://effextrade.maisvida.cloud/api** (API), em Docker no VPS do BI: `apps/api/Dockerfile`, `deploy/` e o guia [docs/publicacao_vps.md](docs/publicacao_vps.md) (publicar versão nova com `deploy\publicar.ps1`, cópias de segurança, migrar de servidor ou de domínio). O banco começa vazio: o primeiro administrador é criado com `npm run criar-admin`.

- `JWT_SECRET`, `SYNC_KEY`, `CORS_ORIGIN` (domínio do painel), `TRUST_PROXY=true` e `OSRM_URL=http://osrm:5000` ficam no `api.env` do servidor. As migrações rodam sozinhas quando a API sobe (`prisma migrate deploy`).
- O servidor de rotas (OSRM) roda no mesmo VPS, como o serviço `osrm` do `deploy/docker-compose.yml`, só visível para a API; o mapa é preparado no próprio VPS e atualizado todo mês ([docs/publicacao_vps.md](docs/publicacao_vps.md#servidor-de-rotas-osrm)).
- O painel usa a API pelo caminho relativo `/api` (`apps/admin/.env.production`), no mesmo domínio.
- O app Android é um APK enviado aos usuários (sem Play Store), gerado no computador com `deploy\gerar-apk.ps1` na pasta `apk\`. O código novo chega por atualização automática servida pela própria API (`/api/updates`, publicações em `/opt/effex-trade/updates`), publicada com `deploy\atualizar-app.ps1`. APK novo (parte nativa) o `gerar-apk.ps1` também publica no servidor, e do build 3 em diante o próprio app oferece instalar: [docs/app_android.md](docs/app_android.md).
- A imagem da API instala a fonte DejaVu: a faixa de data e hora das fotos precisa de uma fonte no sistema.

Ainda pendente:

- Fotos: ficam em disco (`UPLOAD_DIR`) e são servidas sem login em `/uploads` (nomes impossíveis de adivinhar). O próximo passo é um storage (S3, R2 ou GCS) com links assinados; a troca fica isolada em `src/services/storage.ts`.
- App: o push ao supervisor está pronto no código, mas só liga depois de criar o projeto no Firebase e colocar os dois arquivos (passo a passo em [docs/app_android.md](docs/app_android.md#push-ao-supervisor-firebase)). Enquanto isso, ele vê os avisos ao abrir o app ou o painel.
- App: registrar o pacote `com.effex.trade` no Android Developer Console antes de 2027, quando o Google passa a exigir desenvolvedor verificado também para APK instalado fora de loja (passo a passo em [docs/app_android.md](docs/app_android.md#verificação-de-desenvolvedor-do-google-prazo-2027)).
- Pontos de GPS (`LocationPing`) não são apagados: com o km percorrido gravado, dá para definir um prazo de guarda (ex.: alguns meses).

## Integração futura com a gestão de trade

A API já expõe tudo em JSON com autenticação por token, então os próximos módulos (metas, agenda, tarefas, campanhas, assistente de IA) consomem os mesmos dados. Os pontos naturais de integração são visitas e jornadas (`Visit`, `WorkDay`), fotos e auditorias (`Photo`, `PhotoAudit`, `AuditReview`), atividades extras (`Task`, embrião de campanhas e tarefas) e rastreamento (`LocationPing`).
