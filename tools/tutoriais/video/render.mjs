/**
 * Grava o vídeo de um tutorial: abre a página de composição num navegador sem tela, pede quadro por quadro
 * (window.renderAt) e manda as fotos para o ffmpeg. A narração é montada à parte e juntada no fim.
 *
 *   node video/render.mjs promotor                       vídeo inteiro -> out/promotor/video/tutorial-promotor.mp4
 *   node video/render.mjs promotor --from 30 --to 60     só um trecho, com o som dele -> out/promotor/video/trecho.mp4
 *   node video/render.mjs promotor --stills 12.5,48      quadros soltos em out/promotor/video/stills (para conferir)
 *   node video/render.mjs promotor --every 3             um quadro a cada 3 s
 *   outras opções: --workers 4 (navegadores em paralelo), --out arquivo.mp4, --crf 18
 *
 * Precisa de ffmpeg e ffprobe no PATH. O navegador não acessa a internet: só o servidor local desta pasta.
 */
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { REPO, ROOT, folders } from '../tutorials.mjs'
import { plan } from './plan.mjs'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const run = promisify(execFile)

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.woff2': 'font/woff2' }

function options() {
  const args = process.argv.slice(2)
  const value = (name, fallback = null) => {
    const i = args.indexOf(`--${name}`)
    return i < 0 ? fallback : args[i + 1]
  }
  return {
    from: value('from') == null ? null : Number(value('from')),
    to: value('to') == null ? null : Number(value('to')),
    stills: value('stills')?.split(',').map(Number) ?? null,
    every: value('every') == null ? null : Number(value('every')),
    workers: Number(value('workers', Math.max(1, Math.min(4, os.cpus().length)))),
    crf: Number(value('crf', 18)),
    out: value('out'),
  }
}

/**
 * Servidor local só de arquivos: esta pasta, o material do tutorial que está sendo gravado (em /tutorial/) e as fontes
 * e a marca que já estão no repositório.
 */
function startServer(dirs) {
  const mounts = [
    ['/brand/fonts/', path.join(REPO, 'apps/mobile/assets/fonts')],
    ['/brand/marca/', path.join(REPO, 'apps/admin/public/marca')],
    ['/tutorial/', dirs.base],
    ['/', ROOT],
  ]
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://local').pathname)
    const [prefix, base] = mounts.find(([start]) => url.startsWith(start))
    const file = path.join(base, url.slice(prefix.length))
    if (!file.startsWith(base + path.sep) || !MIME[path.extname(file)] || !fs.existsSync(file)) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)], 'Cache-Control': 'no-store' })
    fs.createReadStream(file).pipe(res)
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` })))
}

/** Um navegador com a página de composição aberta no tamanho exato do vídeo. */
async function openStudio(origin, frame) {
  const browser = await chromium.launch({
    args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--force-color-profile=srgb', '--font-render-hinting=none', '--disable-lcd-text'],
    env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !/proxy/i.test(name))),
  })
  const context = await browser.newContext({ viewport: { width: frame.w, height: frame.h }, deviceScaleFactor: 1 })
  const page = await context.newPage()
  const problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('requestfailed', (request) => problems.push(`não carregou: ${request.url()}`))
  await page.goto(`${origin}/video/compose/index.html`)
  const cdp = await context.newCDPSession(page)
  const shoot = async (t) => {
    await page.evaluate((time) => window.renderAt(time), t)
    if (problems.length) throw new Error(problems.join('\n'))
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true })
    return Buffer.from(data, 'base64')
  }
  return { page, shoot, close: () => browser.close() }
}

/** Grava os quadros [first, last) num arquivo de vídeo sem som. */
async function recordSegment(studio, timeline, first, last, file, crf, onFrame) {
  const fps = timeline.frame.fps
  const ffmpeg = spawn(
    'ffmpeg',
    ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', 'pipe:0',
      '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf), '-g', String(fps * 2), '-an', file],
    { stdio: ['pipe', 'inherit', 'inherit'] },
  )
  const done = once(ffmpeg, 'close')
  for (let frame = first; frame < last; frame++) {
    const png = await studio.shoot(frame / fps)
    if (!ffmpeg.stdin.write(png)) await once(ffmpeg.stdin, 'drain')
    onFrame()
  }
  ffmpeg.stdin.end()
  const [code] = await done
  if (code !== 0) throw new Error(`ffmpeg parou com erro (${code}) em ${file}`)
}

/** Volume médio de um áudio, em LUFS (a medida que acompanha o que o ouvido percebe). */
async function loudness(file) {
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'])
  const level = Number(JSON.parse(stderr.slice(stderr.lastIndexOf('{'))).input_i)
  if (!Number.isFinite(level)) throw new Error(`Não consegui medir o volume de ${file}`)
  return level
}

/** Volume da narração (padrão para vídeo visto no celular) e teto dos picos, em dB. */
const VOICE = { level: -16, ceiling: -2 }

/**
 * Narração inteira num arquivo só: cada fala no seu instante e no andamento do vídeo.
 * As falas são geradas uma a uma e chegam com volumes bem diferentes (mais de 8 dB entre a mais baixa e a mais alta).
 * Por isso cada uma é levada ao mesmo volume antes de juntar, e um limitador segura os picos que passarem do teto.
 */
async function buildAudio(timeline, narrationDir, file) {
  const files = timeline.audio.map((item) => path.join(narrationDir, item.file))
  const levels = []
  for (const voice of files) levels.push(await loudness(voice))
  const voices = timeline.audio.map((item, i) => `[${i}:a]volume=${(VOICE.level - levels[i]).toFixed(2)}dB,atempo=${timeline.tempo},adelay=${Math.round(item.start * 1000)}:all=1[v${i}]`)
  const limit = (10 ** (VOICE.ceiling / 20)).toFixed(4)
  const mix =
    `${timeline.audio.map((_, i) => `[v${i}]`).join('')}amix=inputs=${timeline.audio.length}:normalize=0:dropout_transition=0,` +
    `aresample=48000,alimiter=limit=${limit}:attack=5:release=80:level=false:latency=true,apad=whole_dur=${timeline.duration}`
  await run('ffmpeg', ['-y', '-loglevel', 'error', ...files.flatMap((voice) => ['-i', voice]), '-filter_complex', `${voices.join(';')};${mix}[out]`, '-map', '[out]', '-t', String(timeline.duration), '-ar', '48000', '-ac', '2', file])
}

async function main() {
  const opt = options()
  const tutorial = process.argv[2]
  const dirs = folders(tutorial)
  const { timeline, warnings } = await plan(tutorial, { quiet: true })
  for (const warning of warnings) console.log(`aviso: ${warning}`)
  const fps = timeline.frame.fps
  const dir = dirs.video
  const { server, origin } = await startServer(dirs)
  try {
    // ---------- quadros soltos ----------
    if (opt.stills || opt.every) {
      const times = opt.stills ?? Array.from({ length: Math.ceil(((opt.to ?? timeline.duration) - (opt.from ?? 0)) / opt.every) }, (_, i) => (opt.from ?? 0) + i * opt.every)
      const stills = path.join(dir, 'stills')
      fs.rmSync(stills, { recursive: true, force: true })
      fs.mkdirSync(stills, { recursive: true })
      const studio = await openStudio(origin, timeline.frame)
      const long = await studio.page.evaluate(() => window.checkCaptions())
      for (const caption of long) console.log(`aviso: legenda com ${caption.lines} linhas em ${caption.t.toFixed(1)}s: ${caption.text}`)
      for (const t of times) fs.writeFileSync(path.join(stills, `${t.toFixed(2).padStart(7, '0')}.png`), await studio.shoot(Math.min(t, timeline.duration - 1 / fps)))
      await studio.close()
      console.log(`${times.length} quadros em ${stills}`)
      return
    }

    // ---------- vídeo ----------
    const first = Math.round((opt.from ?? 0) * fps)
    const last = Math.round(Math.min(opt.to ?? timeline.duration, timeline.duration) * fps)
    const partial = opt.from != null || opt.to != null
    const output = path.resolve(opt.out ?? path.join(dir, partial ? 'trecho.mp4' : `tutorial-${tutorial}.mp4`))
    const parts = path.join(dir, 'partes')
    fs.rmSync(parts, { recursive: true, force: true })
    fs.mkdirSync(parts, { recursive: true })

    // o vídeo é gravado em pedaços de 12 s, vários navegadores ao mesmo tempo
    const segments = []
    for (let frame = first; frame < last; frame += fps * 12) segments.push({ first: frame, last: Math.min(last, frame + fps * 12), file: path.join(parts, `${String(segments.length).padStart(3, '0')}.mp4`) })
    const queue = [...segments]
    const started = Date.now()
    let frames = 0
    const progress = setInterval(() => {
      const rate = frames / ((Date.now() - started) / 1000)
      console.log(`  ${frames}/${last - first} quadros (${rate.toFixed(1)}/s, faltam ~${Math.ceil((last - first - frames) / rate / 60)} min)`)
    }, 20000)
    const audioFile = path.join(dir, 'narracao.wav')
    const audio = buildAudio(timeline, dirs.narration, audioFile)
    await Promise.all(
      Array.from({ length: Math.min(opt.workers, segments.length) }, async () => {
        const studio = await openStudio(origin, timeline.frame)
        try {
          for (let segment = queue.shift(); segment; segment = queue.shift()) await recordSegment(studio, timeline, segment.first, segment.last, segment.file, opt.crf, () => frames++)
        } finally {
          await studio.close()
        }
      }),
    ).finally(() => clearInterval(progress))
    await audio

    const list = path.join(parts, 'lista.txt')
    fs.writeFileSync(list, segments.map((segment) => `file '${segment.file}'`).join('\n'))
    await run('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-ss', String(first / fps), '-t', String((last - first) / fps), '-i', audioFile,
      '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', output])
    fs.rmSync(parts, { recursive: true, force: true })
    const size = fs.statSync(output).size / 1024 / 1024
    console.log(`Pronto: ${output} (${((last - first) / fps).toFixed(1)} s, ${size.toFixed(1)} MB, ${((Date.now() - started) / 60000).toFixed(1)} min de gravação)`)
  } finally {
    server.close()
  }
}

main().catch((error) => {
  console.error(error.message ?? error)
  process.exit(1)
})
