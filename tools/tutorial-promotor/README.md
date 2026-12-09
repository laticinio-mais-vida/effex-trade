# Vídeo tutorial do promotor

Gera o vídeo que ensina a usar o aplicativo na visão do promotor: um celular rodando o app, com prints reais das telas,
quadros e setas destacando o que a narração explica, legendas e capítulos. O vídeo sai em pé (1080 x 1920, 30 quadros
por segundo), pronto para assistir no celular.

Nada aqui entra no app de verdade: é uma ferramenta à parte, que usa o código de `apps/mobile` e de `apps/api` sem
alterá-los. Tudo o que ela gera fica em `out/`, que não vai para o git.

## Como funciona

1. **O app de verdade, numa tela de celular.** `capture/build-app.mjs` compila `apps/mobile` para navegador. O código
   das telas é o mesmo do aplicativo; só o que depende do aparelho (câmera, GPS, alertas do sistema, cofre do login,
   notificações) é trocado pelos adaptadores de `web-shims/`, para o roteiro de gravação poder controlar.
2. **Um dia de trabalho, gravado em prints.** `capture/capture.mjs` usa o app como um promotor, do login ao encerramento
   do roteiro, contra uma API de teste com o relógio controlado (`api/fake-clock.mjs`): o dia parece ir das 07:40 às
   15:30, mas a gravação leva poucos minutos. Cada tela vira um print (`out/capture/*.png`) e o arquivo
   `out/capture/captures.json` guarda onde está cada texto e botão, para o vídeo saber onde apontar.
3. **A narração.** O texto está em `video/narration.mjs`. `video/narrate.mjs` gera a voz sintética (ElevenLabs) fala por
   fala, com o tempo de cada letra, que sincroniza legendas e destaques com a voz.
4. **O roteiro de cenas.** `video/storyboard.mjs` diz, para cada fala, que tela aparece, onde o dedo toca e o que é
   destacado em cada palavra. `video/plan.mjs` transforma isso na linha do tempo, e `video/render.mjs` desenha quadro
   por quadro (`video/compose/`) num navegador sem tela e junta tudo com o ffmpeg.

## O que precisa estar instalado

- Linux (ou WSL no Windows), com `ffmpeg`, `ffprobe`, `openssl` e `psql` no PATH.
- Node.js 22 ou mais novo, com as dependências de `apps/api` instaladas (`npm --prefix apps/api install`).
- O Postgres local do projeto no ar (`npm run db`, na raiz). A gravação cria nele um banco só dela, `effex_tutorial`,
  e **apaga e recria os dados desse banco a cada gravação**. O banco de desenvolvimento (`effex`) e o `apps/api/.env`
  não são usados.
- Nesta pasta, uma vez: `npm install` e `npx playwright install chromium` (o navegador que tira os prints e desenha o
  vídeo).
- Para gerar a narração: uma chave da ElevenLabs em `ELEVENLABS_API_KEY`. As falas já geradas ficam em `out/narration`
  e são reaproveitadas: enquanto essa pasta existir e o texto não mudar, não precisa da chave.

## Passo a passo

```bash
cd tools/tutorial-promotor

node capture/build-app.mjs      # 1. app compilado para navegador   -> out/mobile-web/dist
node photos/make-photos.mjs     # 2. fotos da "câmera" (desenhos)    -> out/photos
node capture/capture.mjs        # 3. prints do dia do promotor       -> out/capture
node video/narrate.mjs          # 4. narração                        -> out/narration
node video/plan.mjs             # 5. confere o roteiro: duração, capítulos e avisos
node video/render.mjs           # 6. grava o vídeo                   -> out/video/tutorial-promotor.mp4
```

Os passos 1 a 3 só precisam ser refeitos quando as telas do app mudam; o 4, quando o texto da narração muda (só as
falas alteradas são geradas de novo). Para mexer só em cenas e destaques, bastam o 5 e o 6.

O vídeo inteiro leva de 10 a 15 minutos para gravar. Para conferir antes:

```bash
node video/render.mjs --stills 12.5,48      # quadros soltos em out/video/stills
node video/render.mjs --from 30 --to 60     # só um trecho, com som, em out/video/trecho.mp4
node video/plan.mjs --beats                 # quando cada fala começa e termina
node video/plan.mjs --els meudia-inicio     # textos e botões de um print (para escrever o roteiro)
```

O arquivo final tem cerca de 85 MB. Para mandar por mensagem, uma versão menor (perto de 25 MB):

```bash
ffmpeg -i out/video/tutorial-promotor.mp4 -vf scale=720:1280:flags=lanczos -c:v libx264 -preset slow -crf 23 \
  -c:a aac -b:a 96k -movflags +faststart out/video/tutorial-promotor-720p.mp4
```

## Para alterar o vídeo

- **O que é dito:** `video/narration.mjs`. O texto vai para um serviço de voz de fora: não escreva nome de empresa, do
  aplicativo, de pessoas ou de clientes. Números e siglas vão por extenso.
- **O que aparece e o que é destacado:** `video/storyboard.mjs`. Cada `d.beat('capitulo.fala', ...)` é uma fala;
  `s.at('palavra')` espera a narração chegar naquela palavra. Os comandos (`d.screen`, `d.tap`, `d.box`, `d.point`,
  `d.focus`, `d.camera`...) estão documentados em `video/director.mjs`.
- **O dia gravado** (clientes, horários, imprevistos): `capture/capture.mjs`. Parte dos dados de demonstração muda a
  cada gravação (quais fotos aparecem em Recusadas, o percentual de fotos da premiação, os minutos de atendimento).
  Por isso o roteiro aponta esses destaques pela posição ou pelo começo do texto, não pelo nome do cliente nem pelo
  valor: depois de gravar de novo, confira essas cenas com `--stills`.
- **A aparência** (cores, celular, legendas, cartões de capítulo): `video/compose/style.css` e `engine.js`.

## O que é real e o que é montagem

- As telas são prints do app de verdade, com os dados de demonstração do projeto (`apps/api/prisma/seed.ts`).
- As janelas de aviso e a barra de cima do celular são desenhadas no estilo do Android; no aparelho, o desenho exato
  muda conforme o modelo.
- A câmera é simulada e as fotos são desenhos (`photos/make-photos.mjs`), sem loja nem marca de verdade. O carimbo de
  data, cliente e promotor por cima da foto é o do app.
- Os saltos de horário ("Alguns minutos depois") e as aprovações do supervisor são feitos pelo roteiro de gravação.
- O endereço do servidor e o botão de trocar de servidor não aparecem nos prints do login e da aba Conta: a gravação
  esconde os dois antes do print (`hideServer`, em `capture/capture.mjs`). No aparelho, eles continuam lá.

As fontes em `assets/fonts` são a Roboto (SIL Open Font License, texto em `assets/fonts/LICENSE-Roboto.txt`).
