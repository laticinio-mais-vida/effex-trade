/**
 * "Celular de gravação" do tutorial: abre o app (compilado para navegador) numa tela de celular e deixa o roteiro de
 * captura controlar relógio, GPS e câmera.
 *
 * O navegador não sai para a internet. O app compilado chama o endereço de produção, mas o navegador é aberto com esse
 * nome apontando para um servidor local (abaixo), que entrega os arquivos do app e repassa /api para a API de teste
 * desta máquina. Qualquer outro endereço não resolve.
 *
 * A única coisa que vem de fora são os azulejos do mapa (tela "Trajeto do dia" do supervisor): o pedido do app também
 * cai no servidor local, que entrega o que já está guardado em out/tiles e só baixa do OpenStreetMap o que falta.
 */
import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
/** Endereço que o app compilado usa (PRODUCTION_API_URL em apps/mobile/src/lib/config.ts), servido aqui localmente. */
export const APP_HOST = 'effextrade.maisvida.cloud'
export const APP_ORIGIN = `https://${APP_HOST}`
/** De onde o app pede os azulejos do mapa (TILE_URL em apps/mobile/src/features/supervisor/RouteMap.tsx). */
export const TILE_HOST = 'tile.openstreetmap.org'
const TILE_DIR = path.join(ROOT, 'out', 'tiles')
/** Como a gravação se apresenta ao servidor de azulejos (uso leve: cada azulejo é baixado uma vez e fica guardado). */
const TILE_AGENT = 'gravacao-de-tutorial/1.0 (prints de tela; azulejos em cache local)'

/**
 * Tela do celular em pontos (dp): 412 x 915, comum nos aparelhos Android de tela Full HD+ (nessa largura os nomes das
 * cinco abas cabem inteiros). Os prints saem com o triplo de pontos (1236 x 2745 px) para aguentar o zoom do vídeo.
 */
export const SCREEN = { width: 412, height: 915, scale: 3, statusBar: 32, navBar: 24 }

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
}

function selfSignedCert() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tutorial-cert-'))
  const key = path.join(dir, 'key.pem')
  const cert = path.join(dir, 'cert.pem')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', `/CN=${APP_HOST}`], { stdio: 'ignore' })
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) }
}

/**
 * Azulejos do mapa: devolve o arquivo guardado em out/tiles, baixando antes o que ainda não está lá (null se não deu).
 * `tiles` soma o que foi entregue, baixado e o que falhou, para o roteiro de captura conferir.
 */
function tileCache() {
  const tiles = { served: 0, downloaded: 0, failed: [] }
  const jobs = new Map()
  const get = (rel) => {
    if (!/^\d{1,2}\/\d+\/\d+\.png$/.test(rel)) return Promise.resolve(null)
    const file = path.join(TILE_DIR, rel)
    if (fs.existsSync(file)) return Promise.resolve(file)
    if (!jobs.has(rel)) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const partial = `${file}.baixando`
      jobs.set(
        rel,
        new Promise((resolve) => {
          // curl (e não fetch) para respeitar o proxy e os certificados configurados na máquina
          execFile('curl', ['-sS', '-f', '-m', '25', '-A', TILE_AGENT, '-o', partial, `https://${TILE_HOST}/${rel}`], (error) => {
            if (error) {
              fs.rmSync(partial, { force: true })
              tiles.failed.push(rel)
              return resolve(null)
            }
            fs.renameSync(partial, file)
            tiles.downloaded++
            resolve(file)
          })
        }),
      )
    }
    return jobs.get(rel)
  }
  return { tiles, get }
}

/**
 * Servidor local: arquivos do app, /api repassado para a API de teste, /__tutorial com os arquivos de apoio e, para os
 * pedidos feitos ao endereço dos azulejos do mapa, o cache de out/tiles. `server.tiles` conta os azulejos.
 */
export function startServer({ dist, apiPort = 3333, port = 8443 }) {
  const map = tileCache()
  const sendFile = (res, file) => {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' })
    fs.createReadStream(file).pipe(res)
  }
  const inside = (base, rel) => {
    const file = path.join(base, decodeURIComponent(rel))
    return file.startsWith(base) && fs.existsSync(file) && fs.statSync(file).isFile() ? file : null
  }
  const server = https.createServer(selfSignedCert(), (req, res) => {
    const url = new URL(req.url ?? '/', APP_ORIGIN)
    if ((req.headers.host ?? '').split(':')[0] === TILE_HOST) {
      // o app busca os azulejos de outra origem (a dele): o servidor de verdade também libera qualquer origem
      const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }
      if (req.method === 'OPTIONS') return res.writeHead(204, cors).end()
      map.get(url.pathname.slice(1)).then((file) => {
        if (!file) return res.writeHead(404, cors).end()
        map.tiles.served++
        res.writeHead(200, { ...cors, 'Content-Type': 'image/png', 'Cache-Control': 'no-store' })
        fs.createReadStream(file).pipe(res)
      })
      return
    }
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const upstream = http.request(
        { host: '127.0.0.1', port: apiPort, method: req.method, path: (url.pathname.slice(4) || '/') + url.search, headers: { ...req.headers, host: `localhost:${apiPort}` } },
        (up) => {
          res.writeHead(up.statusCode ?? 502, up.headers)
          up.pipe(res)
        },
      )
      upstream.on('error', () => res.writeHead(502).end('API de teste fora do ar'))
      req.pipe(upstream)
      return
    }
    if (url.pathname.startsWith('/__tutorial/')) {
      const file = inside(path.join(ROOT, 'assets'), url.pathname.slice('/__tutorial/'.length))
      return file ? sendFile(res, file) : res.writeHead(404).end()
    }
    sendFile(res, inside(dist, url.pathname) ?? path.join(dist, 'index.html'))
  })
  server.tiles = map.tiles
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)))
}

/** Muda a hora da API de teste, pela porta de controle de api/fake-clock.mjs. */
export async function setApiClock(iso, clockPort = 3399) {
  const res = await fetch(`http://127.0.0.1:${clockPort}/set?iso=${encodeURIComponent(iso)}`)
  if (!res.ok) throw new Error(`Relógio da API: ${res.status}`)
}

/** Roda no navegador antes do app: relógio controlado, GPS inicial e fonte do alerta do sistema. */
function pageSetup({ geo }) {
  const RealDate = Date
  let offset = Number(localStorage.getItem('tutorial.clockOffset') ?? 0)
  globalThis.Date = new Proxy(RealDate, {
    construct(target, args, newTarget) {
      return Reflect.construct(target, args.length === 0 ? [RealDate.now() + offset] : args, newTarget)
    },
    apply() {
      return new RealDate(RealDate.now() + offset).toString()
    },
    get(target, prop, receiver) {
      if (prop === 'now') return () => RealDate.now() + offset
      return Reflect.get(target, prop, receiver)
    },
  })
  globalThis.__clock = {
    set(iso) {
      offset = RealDate.parse(iso) - RealDate.now()
      localStorage.setItem('tutorial.clockOffset', String(offset))
    },
  }
  globalThis.__geo = JSON.parse(localStorage.getItem('tutorial.geo') ?? 'null') ?? geo
  document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent =
      [400, 500].map((w) => `@font-face{font-family:Roboto;font-weight:${w};src:url(/__tutorial/fonts/roboto-${w}.woff2) format('woff2');}`).join('') +
      // print de tela esticada: a área que rola mostra o conteúdo inteiro (veja snap, em kit.mjs)
      '[data-tutorial-scroller]{max-height:none !important;}'
    document.head.appendChild(style)
  })
}

/**
 * Abre o navegador com a tela do celular. Devolve a página e os controles da gravação:
 * - setClock(iso): muda a hora no app e na API ao mesmo tempo;
 * - setGeo({ latitude, longitude, accuracy }): posição do GPS;
 * - camera.next = caminho da imagem que a próxima "foto" vai usar (null cancela a câmera);
 * - tiles: os azulejos do mapa que o app pediu (a caminho, carregados e os que falharam).
 */
export async function openPhone({ port = 8443, clockPort = 3399, startAt, geo = { latitude: -12.9714, longitude: -38.5014, accuracy: 8 } }) {
  // Navegador sem saída para a internet: sem proxy, o nome do app e o dos azulejos do mapa apontam para o servidor
  // local e nenhum outro resolve
  const browser = await chromium.launch({
    args: ['--no-proxy-server', `--host-resolver-rules=MAP ${APP_HOST} 127.0.0.1:${port}, MAP ${TILE_HOST} 127.0.0.1:${port}, MAP * ~NOTFOUND`],
    env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !/proxy/i.test(name))),
  })
  const context = await browser.newContext({
    viewport: { width: SCREEN.width, height: SCREEN.height },
    deviceScaleFactor: SCREEN.scale,
    isMobile: true,
    hasTouch: true,
    locale: 'pt-BR',
    timezoneId: 'America/Bahia',
    ignoreHTTPSErrors: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
  })
  const outside = []
  context.on('request', (request) => {
    const url = request.url()
    if (!url.startsWith(APP_ORIGIN) && !url.startsWith(`https://${TILE_HOST}/`) && !url.startsWith('blob:') && !url.startsWith('data:')) outside.push(url)
  })
  // Azulejos do mapa pedidos pelo app: quantos ainda estão a caminho, quantos chegaram e quantos falharam
  const tiles = { pending: 0, loaded: 0, failed: 0 }
  const isTile = (request) => request.url().startsWith(`https://${TILE_HOST}/`) && request.method() === 'GET'
  context.on('request', (request) => {
    if (isTile(request)) tiles.pending++
  })
  context.on('requestfinished', async (request) => {
    if (!isTile(request)) return
    const response = await request.response().catch(() => null)
    tiles.pending--
    if (response?.ok()) tiles.loaded++
    else tiles.failed++
  })
  context.on('requestfailed', (request) => {
    if (!isTile(request)) return
    tiles.pending--
    tiles.failed++
  })
  await context.addInitScript(pageSetup, { geo })

  const camera = { next: null, shots: 0 }
  await context.exposeFunction('__takePhoto', async () => {
    const file = camera.next
    camera.next = null
    if (!file) return null
    camera.shots++
    const { width, height } = imageSize(file)
    return { base64: fs.readFileSync(file).toString('base64'), type: file.endsWith('.png') ? 'image/png' : 'image/jpeg', width, height }
  })

  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })

  // Área segura do aparelho (barra de status em cima, barra de gestos embaixo), como no Android de ponta a ponta
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: SCREEN.statusBar, bottom: SCREEN.navBar } })

  let pendingClock = startAt ?? null
  if (startAt) await setApiClock(startAt, clockPort)

  return {
    browser,
    context,
    page,
    camera,
    errors,
    outside,
    tiles,
    async goto(route = '/') {
      await page.goto(`${APP_ORIGIN}${route}`)
      if (pendingClock) {
        // primeira página: grava a hora e recarrega para o app já nascer com ela
        await page.evaluate((iso) => globalThis.__clock.set(iso), pendingClock)
        pendingClock = null
        await page.reload()
      }
    },
    async setClock(iso) {
      await setApiClock(iso, clockPort)
      await page.evaluate((value) => globalThis.__clock.set(value), iso)
    },
    async setGeo(position) {
      await page.evaluate((value) => {
        globalThis.__geo = value
        localStorage.setItem('tutorial.geo', JSON.stringify(value))
      }, position)
    },
    async close() {
      await browser.close()
    },
  }
}

/** Largura e altura de um JPEG ou PNG (sem depender de biblioteca). */
export function imageSize(file) {
  const buf = fs.readFileSync(file)
  if (buf.readUInt32BE(0) === 0x89504e47) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  let i = 2
  while (i < buf.length) {
    const marker = buf[i + 1]
    const size = buf.readUInt16BE(i + 2)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) }
    }
    i += 2 + size
  }
  throw new Error(`Formato de imagem não reconhecido: ${file}`)
}
