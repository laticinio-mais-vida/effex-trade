# Vídeos tutoriais do aplicativo

Gera os vídeos que ensinam a usar o aplicativo: um celular rodando o app, com prints reais das telas, quadros e setas
destacando o que a narração explica, legendas e capítulos. Os vídeos saem em pé (1080 x 1920, 30 quadros por
segundo), prontos para assistir no celular.

| Tutorial     | O que mostra                                                              | Duração |
| ------------ | ------------------------------------------------------------------------- | ------- |
| `promotor`   | Um dia de trabalho do promotor, do login ao encerramento do roteiro.      | 7:17    |
| `supervisor` | O trabalho do supervisor nas seis abas dele, ao longo de um dia.          | 10:57   |
| `vendedor`   | A avaliação das fotos pelo vendedor, da fila à conferência do supervisor. | 4:08    |

Os capítulos de cada vídeo aparecem no resumo de `node video/plan.mjs <tutorial>`.

Nada aqui entra no app de verdade: é uma ferramenta à parte, que usa o código de `apps/mobile` e de `apps/api` sem
alterá-los. Tudo o que ela gera fica em `out/`, que não vai para o git.

## Como funciona

1. **O app de verdade, numa tela de celular.** `capture/build-app.mjs` compila `apps/mobile` para navegador. O código
   das telas é o mesmo do aplicativo; só o que depende do aparelho (câmera, GPS, alertas do sistema, cofre do login,
   notificações) é trocado pelos adaptadores de `web-shims/`, para o roteiro de gravação poder controlar.
2. **Um dia de trabalho, gravado em prints.** Cada tutorial tem o seu roteiro de captura, que usa o app contra uma API
   de teste com o relógio controlado (`api/fake-clock.mjs`): o dia parece durar horas, mas a gravação leva poucos
   minutos. Cada tela vira um print (`out/<tutorial>/capture/*.png`) e o arquivo `captures.json`, na mesma pasta,
   guarda onde está cada texto e botão, para o vídeo saber onde apontar.
   - `capture/promotor.mjs` usa o app como um promotor, do login ao encerramento do roteiro.
   - `capture/supervisor.mjs` usa o app como o supervisor. Enquanto isso, a equipe dele (três promotores e um
     vendedor) trabalha pela API de teste: `capture/team-day.mjs` diz o que cada um faz, hora a hora, e
     `capture/bot.mjs` faz cada ação pelas mesmas rotas que o app do promotor chama. Tudo o que o supervisor decide
     (aprovar, negar, aceitar, dar ciente) é feito na tela, toque por toque. No fim do dia, ele abre a aba Km e o
     trajeto de um dia no mapa.
   - `capture/vendedor.mjs` usa o app como o vendedor. Os promotores mandam as fotos pela API de teste, e o
     supervisor confere as avaliações por ela também (`capture/vendor-day.mjs`). As avaliações que o vídeo mostra
     (aprovar, reprovar, corrigir) são feitas na tela.

   Nos dois últimos, o que acontece fora do celular gravado fica marcado por hora em `capture/schedule.mjs`, e o
   roteiro de captura manda acontecer o que está marcado até a hora em que a gravação está.
3. **A narração.** O texto de cada tutorial está em `video/<tutorial>/narration.mjs`. `video/narrate.mjs` gera a voz
   sintética (ElevenLabs) fala por fala, com o tempo de cada letra, que sincroniza legendas e destaques com a voz.
4. **O roteiro de cenas.** `video/<tutorial>/storyboard.mjs` diz, para cada fala, que tela aparece, onde o dedo toca e
   o que é destacado em cada palavra. `video/plan.mjs` transforma isso na linha do tempo, e `video/render.mjs` desenha
   quadro por quadro (`video/compose/`) num navegador sem tela e junta tudo com o ffmpeg.

O app compilado (`out/mobile-web`), as fotos de cena (`out/photos`) e o banco da gravação servem a todos os tutoriais;
os prints, a narração e o vídeo de cada um ficam em `out/<tutorial>/`. A lista dos tutoriais está em `tutorials.mjs`.

## O que precisa estar instalado

- Linux (ou WSL no Windows), com `ffmpeg`, `ffprobe`, `openssl` e `psql` no PATH.
- Node.js 22 ou mais novo, com as dependências de `apps/api` instaladas (`npm --prefix apps/api install`).
- O Postgres local do projeto no ar (`npm run db`, na raiz). A gravação cria nele um banco só dela, `effex_tutorial`,
  e **apaga e recria os dados desse banco a cada gravação**. O banco de desenvolvimento (`effex`) e o `apps/api/.env`
  não são usados.
- Nesta pasta, uma vez: `npm install` e `npx playwright install chromium` (o navegador que tira os prints e desenha o
  vídeo).
- Para o tutorial do supervisor, na primeira gravação: acesso de rede a `tile.openstreetmap.org`. É de lá que vem o
  fundo do mapa do trajeto, o mesmo que o app usa. Os azulejos baixados ficam em `out/tiles` e servem às gravações
  seguintes; se faltar algum, a gravação para com `O mapa ficou sem fundo`.
- Para gerar a narração: uma chave da ElevenLabs em `ELEVENLABS_API_KEY`. As falas já geradas ficam em
  `out/<tutorial>/narration` e são reaproveitadas: enquanto essa pasta existir e o texto não mudar, não precisa da
  chave.

## Passo a passo

```bash
cd tools/tutoriais

# uma vez, para todos os tutoriais
node capture/build-app.mjs            # 1. app compilado para navegador   -> out/mobile-web/dist
node photos/make-photos.mjs           # 2. fotos da "câmera" (desenhos)    -> out/photos

# para cada tutorial (aqui, o do supervisor; para os outros, troque supervisor por promotor ou por vendedor)
node capture/supervisor.mjs           # 3. prints do dia                   -> out/supervisor/capture
node video/narrate.mjs supervisor     # 4. narração                        -> out/supervisor/narration
node video/plan.mjs supervisor        # 5. confere o roteiro: duração, capítulos e avisos
node video/render.mjs supervisor      # 6. grava o vídeo                   -> out/supervisor/video/tutorial-supervisor.mp4
```

Os passos 1 a 3 só precisam ser refeitos quando as telas do app mudam; o 4, quando o texto da narração muda (só as
falas alteradas são geradas de novo). Para mexer só em cenas e destaques, bastam o 5 e o 6.

As gravações de prints usam o mesmo banco e as mesmas portas: rode uma de cada vez. A do supervisor leva uns cinco
minutos, porque espera o app buscar as novidades no servidor (ele faz isso a cada 45 segundos de relógio de verdade)
para os avisos de "pedido novo" aparecerem na tela. A do vendedor espera, do mesmo jeito, o contador da aba se
atualizar (uma vez por minuto).

O vídeo inteiro leva de 8 a 20 minutos para gravar, conforme a duração. Para conferir antes:

```bash
node video/render.mjs supervisor --stills 12.5,48      # quadros soltos em out/supervisor/video/stills
node video/render.mjs supervisor --from 30 --to 60     # só um trecho, com som, em out/supervisor/video/trecho.mp4
node video/plan.mjs supervisor --beats                 # quando cada fala começa e termina
node video/plan.mjs supervisor --els gestao            # textos e botões de um print (para escrever o roteiro)
```

Os arquivos finais têm de 40 a 120 MB, conforme a duração. Para mandar por mensagem, uma versão menor (de 11 a 32 MB):

```bash
ffmpeg -i out/supervisor/video/tutorial-supervisor.mp4 -vf scale=720:1280:flags=lanczos -c:v libx264 -preset slow \
  -crf 23 -c:a aac -b:a 96k -movflags +faststart out/supervisor/video/tutorial-supervisor-720p.mp4
```

## Para alterar um vídeo

- **O que é dito:** `video/<tutorial>/narration.mjs`. O texto vai para um serviço de voz de fora: não escreva nome de
  empresa, do aplicativo, de pessoas ou de clientes. Números e siglas vão por extenso.
- **O que aparece e o que é destacado:** `video/<tutorial>/storyboard.mjs`. Cada `d.beat('capitulo.fala', ...)` é uma
  fala; `s.at('palavra')` espera a narração chegar naquela palavra. Os comandos (`d.screen`, `d.tap`, `d.box`,
  `d.point`, `d.focus`, `d.camera`...) estão documentados em `video/director.mjs`.
- **O dia gravado** (clientes, horários, imprevistos): `capture/promotor.mjs`; no tutorial do supervisor,
  `capture/team-day.mjs` (o que a equipe faz) e `capture/supervisor.mjs` (o que o supervisor faz na tela); no do
  vendedor, `capture/vendor-day.mjs` e `capture/vendedor.mjs`. Parte dos dados de demonstração muda a cada gravação
  (no do promotor, por exemplo: quais fotos aparecem em Recusadas, o percentual de fotos da premiação, os minutos de
  atendimento; no do vendedor: quantas fotos de dias anteriores há na fila e quem já avaliou cada uma). Por isso os
  roteiros apontam esses destaques pela posição ou pelo começo do texto, não pelo nome do cliente nem pelo valor.
  Depois de gravar de novo, rode o `video/plan.mjs` (ele para com `Print "...": não achei ...` quando um destaque não
  encontra o texto no print) e confira as cenas com `--stills`.
- **A aparência** (cores, celular, legendas, cartões de capítulo): `video/compose/style.css` e `engine.js`. Vale para
  todos os vídeos.

Para criar outro tutorial: acrescente o nome em `tutorials.mjs` e escreva o roteiro de captura (`capture/<nome>.mjs`),
as falas (`video/<nome>/narration.mjs`) e as cenas (`video/<nome>/storyboard.mjs`), tomando os de um tutorial que já
existe como modelo.

## O que é real e o que é montagem

- As telas são prints do app de verdade, com os dados de demonstração do projeto (`apps/api/prisma/seed.ts`).
- As janelas de aviso e a barra de cima do celular são desenhadas no estilo do Android; no aparelho, o desenho exato
  muda conforme o modelo.
- A câmera é simulada e as fotos são desenhos (`photos/make-photos.mjs`), sem loja nem marca de verdade. O carimbo de
  data, cliente e promotor por cima da foto é o do app.
- Os saltos de horário ("Alguns minutos depois", "Mais tarde") são feitos pelo roteiro de gravação. No tutorial do
  promotor, as aprovações do supervisor também.
- No tutorial do supervisor, o celular gravado é o do supervisor. O dia da equipe não passa por um celular: os
  atendimentos, as fotos, os pedidos, as justificativas e as contestações dos promotores, e as avaliações do vendedor,
  são feitos pela API de teste, pelas mesmas rotas e com as mesmas regras do app (cerca eletrônica, ordem do roteiro,
  passos do atendimento).
- Para a fila do supervisor ter só o que acontece no dia gravado, a gravação arruma os dados de demonstração antes
  (`capture/team-day.mjs`): apaga o pedido de liberação que já nasce pendente, decide as contestações antigas e, só
  enquanto um promotor envia as justificativas de dias anteriores, recua a data a partir da qual a trava de
  justificativas vale.
- O mapa do trajeto do dia tem o fundo de verdade do OpenStreetMap. O navegador que tira os prints não fala com a
  internet: quem baixa os azulejos é o servidor local da gravação (`capture/harness.mjs`), uma vez, e os guarda em
  `out/tiles`.
- Os dados de demonstração não têm o endereço de casa dos promotores. Para a ida e a volta de casa entrarem na conta
  do km, a gravação põe um ponto inventado para cada um (`HOMES`, em `capture/supervisor.mjs`).
- A API de teste roda sem servidor de rotas (`OSRM_URL`): a distância "pela rota" sai em linha reta entre os
  clientes, e o caminho do GPS não é encaixado nas ruas. Num servidor com as rotas ligadas (`infra/osrm`), os números
  do km e a diferença para a rota são outros.
- O km de um dia só é gravado alguns minutos depois que o promotor encerra o dia. Por isso os dias com km, no vídeo,
  são os anteriores ao dia gravado (eles vêm dos dados de demonstração), e o dia gravado aparece como "A calcular".
- No tutorial do vendedor, o celular gravado é o do vendedor, e as avaliações que o vídeo mostra são feitas na tela.
  Pela API de teste ficam os atendimentos dos promotores, a contestação de um deles, a conferência do supervisor e as
  três avaliações que o vendedor já tinha feito antes de a gravação começar (`capture/vendor-day.mjs`).
- O navegador não tem o gesto de puxar a lista para atualizar: nesse ponto a gravação abre o app de novo, que busca a
  fila do mesmo jeito, e a seta do gesto é desenhada pelo vídeo.
- O endereço do servidor e o botão de trocar de servidor não aparecem nos prints do login e da aba Conta: a gravação
  esconde os dois antes do print (`hideServer`, nos roteiros de captura). No aparelho, eles continuam lá.

As fontes em `assets/fonts` são a Roboto (SIL Open Font License, texto em `assets/fonts/LICENSE-Roboto.txt`).
