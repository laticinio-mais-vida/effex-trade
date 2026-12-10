/**
 * Ferramentas do roteiro de captura: tirar o print de cada tela (inteira, com a parte que rola), medir onde estão os
 * elementos que o vídeo vai destacar e conversar com a API de teste (reiniciar os dados, agir como supervisor).
 */
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, SCREEN } from './harness.mjs'

export const API = 'http://127.0.0.1:3333'
const API_DIR = path.resolve(ROOT, '..', '..', 'apps', 'api')

/**
 * Banco só da gravação. O roteiro de captura apaga e recria os dados de demonstração, por isso nunca usa o banco do
 * apps/api/.env: trabalha num banco à parte do Postgres local (criado na primeira vez) e passa esse endereço ao seed e
 * à API de teste. TUTORIAL_DATABASE_URL troca o endereço, desde que continue sendo um banco desta máquina.
 */
export const DATABASE_URL = process.env.TUTORIAL_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/effex_tutorial'
const DATABASE = new URL(DATABASE_URL)
const DATABASE_NAME = decodeURIComponent(DATABASE.pathname.slice(1))
if (!['localhost', '127.0.0.1', '[::1]'].includes(DATABASE.hostname) || !/^[a-z][a-z0-9_]*$/.test(DATABASE_NAME)) {
  throw new Error('A gravação apaga e recria os dados: TUTORIAL_DATABASE_URL precisa apontar para um banco de teste desta máquina.')
}

/**
 * Ambiente da API de teste e do seed. O que está aqui vale mais que o apps/api/.env: banco e pasta de fotos próprios,
 * porta só local e nada de serviços de fora (rotas, push, sincronização).
 */
const apiEnv = (extra) => ({
  ...process.env,
  DATABASE_URL,
  JWT_SECRET: 'so-para-a-gravacao-do-tutorial',
  HOST: '127.0.0.1',
  UPLOAD_DIR: path.join(ROOT, 'out', 'uploads'),
  OSRM_URL: '',
  SYNC_KEY: '',
  CORS_ORIGIN: '',
  FCM_SERVICE_ACCOUNT: '',
  ...extra,
})

/** Cria o banco da gravação, se ainda não existe, e aplica as migrações do projeto. */
export function prepareDatabase() {
  const admin = new URL(DATABASE_URL)
  admin.pathname = '/postgres'
  const psql = (statement) => execFileSync('psql', [admin.href, '-v', 'ON_ERROR_STOP=1', '-Atc', statement], { encoding: 'utf8' }).trim()
  if (!psql(`select 1 from pg_database where datname = '${DATABASE_NAME}'`)) psql(`create database "${DATABASE_NAME}"`)
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: API_DIR, env: apiEnv(), stdio: ['ignore', 'ignore', 'inherit'] })
}

/** Recria os dados de demonstração com o dia ainda por começar (o seed roda às 06:30 do dia da gravação). */
export function reseed(day) {
  execFileSync('npx', ['tsx', 'prisma/seed.ts'], {
    cwd: API_DIR,
    env: apiEnv({ FAKE_NOW: `${day}T06:30:00-03:00`, FAKE_CLOCK_PORT: '', NODE_OPTIONS: `--import ${path.join(ROOT, 'api', 'fake-clock.mjs')}` }),
    stdio: ['ignore', 'ignore', 'inherit'],
  })
}

/**
 * Sobe a API de teste com o relógio controlado (um processo novo a cada gravação, para não sobrar nada em memória da
 * anterior). Devolve o processo: chame `.kill()` no fim.
 */
export async function startApi(startIso, { port = 3333, clockPort = 3399 } = {}) {
  const log = fs.openSync(path.join(ROOT, 'out', 'api.log'), 'w')
  const child = spawn(process.execPath, ['--import', path.join(ROOT, 'api', 'fake-clock.mjs'), '--import', 'tsx', 'src/server.ts'], {
    cwd: API_DIR,
    env: apiEnv({ FAKE_NOW: startIso, FAKE_CLOCK_PORT: String(clockPort), PORT: String(port) }),
    stdio: ['ignore', log, log],
  })
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return child
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 400))
  }
  child.kill()
  throw new Error('A API de teste não subiu (veja out/api.log)')
}

/** Comando direto no banco da gravação (para o que não tem rota na API, como a data em que a trava começou a valer). */
export function sql(statement) {
  return execFileSync('psql', [DATABASE_URL, '-v', 'ON_ERROR_STOP=1', '-Atc', statement], { encoding: 'utf8' }).trim()
}

/** Cliente da API para agir como outro usuário (ex.: o supervisor aprovando um pedido). */
export async function apiAs(login, password = '123456') {
  const res = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login, password }) })
  if (!res.ok) throw new Error(`Login de ${login}: ${res.status}`)
  const { token } = await res.json()
  return async (route, body) => {
    const r = await fetch(`${API}${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await r.text()
    if (!r.ok) throw new Error(`${route}: ${r.status} ${text.slice(0, 200)}`)
    return text ? JSON.parse(text) : null
  }
}

/**
 * Roda na página: acha a área que rola na tela visível (a de cima, se houver um modal aberto). Com `expand`, tira o
 * limite de altura dela (as folhas inferiores têm altura máxima), para a tela esticada mostrar o conteúdo inteiro.
 */
function findScroller(expand) {
  for (const el of document.querySelectorAll('[data-tutorial-scroller]')) el.removeAttribute('data-tutorial-scroller')
  const candidates = [...document.querySelectorAll('div')].filter((el) => {
    const style = getComputedStyle(el)
    if (style.overflowY !== 'auto' && style.overflowY !== 'scroll') return false
    const r = el.getBoundingClientRect()
    if (r.width < 200 || r.height < 150) return false
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 80))
    return !!hit && el.contains(hit)
  })
  const el = candidates.sort((a, b) => b.scrollHeight - b.clientHeight - (a.scrollHeight - a.clientHeight))[0]
  if (!el) return null
  el.scrollTop = 0
  const r = el.getBoundingClientRect()
  const modal = el.closest('[aria-modal="true"]')
  const info = {
    top: r.top,
    bottom: r.bottom,
    extra: Math.max(0, el.scrollHeight - el.clientHeight),
    // Folha inferior: onde começa o painel (o vídeo faz ele subir a partir daqui)
    panelTop: modal && el.parentElement ? el.parentElement.getBoundingClientRect().top : null,
  }
  // só depois de medir: sem o limite a folha cresce, e a tela é esticada na mesma medida (o topo dela não sai do lugar)
  if (expand) el.setAttribute('data-tutorial-scroller', '')
  return info
}

/**
 * Roda na página: lista os elementos visíveis (textos, botões, campos, imagens e os blocos que os agrupam) com a
 * posição de cada um, para o vídeo saber onde desenhar os destaques sem precisar medir de novo.
 */
function collectElements() {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const round = (n) => Math.round(n * 10) / 10
  const out = []
  const seen = new Set()
  for (const el of document.body.querySelectorAll('*')) {
    const tag = el.tagName.toLowerCase()
    if (tag === 'script' || tag === 'style' || tag === 'path' || tag === 'g') continue
    const r = el.getBoundingClientRect()
    if (r.width < 6 || r.height < 6 || r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) continue
    const style = getComputedStyle(el)
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue
    const cx = Math.min(vw - 1, Math.max(0, r.left + r.width / 2))
    const cy = Math.min(vh - 1, Math.max(0, r.top + r.height / 2))
    const hit = document.elementFromPoint(cx, cy)
    if (!hit || !(el.contains(hit) || hit.contains(el))) continue
    const item = { x: round(r.left), y: round(r.top), w: round(r.width), h: round(r.height) }
    const role = el.getAttribute('role')
    const isField = tag === 'input' || tag === 'textarea'
    const isText = el.getAttribute('dir') === 'auto' || (el.childElementCount === 0 && el.textContent.trim() !== '')
    if (role) item.r = role
    if (isField) {
      item.r = 'field'
      item.t = el.value || el.getAttribute('placeholder') || ''
    } else if (isText || role === 'button' || role === 'checkbox' || role === 'radio' || role === 'tab' || role === 'link') {
      item.t = (el.innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)
    }
    const label = el.getAttribute('aria-label')
    if (label) item.l = label
    if (tag === 'img' || role === 'img') item.r = 'img'
    const key = `${item.x}|${item.y}|${item.w}|${item.h}|${item.r ?? ''}|${item.t ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

/** Roda na página: quanto a tela de baixo (fora dos modais) está rolada, para o vídeo abrir o modal no mesmo ponto. */
function underScroll() {
  const root = document.querySelector('#root')
  let top = 0
  for (const el of root.querySelectorAll('div')) {
    if (el.scrollTop <= 0) continue
    const r = el.getBoundingClientRect()
    if (r.width > 200 && r.height > 150) top = Math.max(top, el.scrollTop)
  }
  return top
}

export function createKit(phone, outDir, { keep = false } = {}) {
  const { page } = phone
  fs.mkdirSync(outDir, { recursive: true })
  const manifestFile = path.join(outDir, 'captures.json')
  // gravação nova: saem os prints da anterior, para não sobrar na pasta um print que o roteiro deixou de tirar
  if (!keep) for (const file of fs.readdirSync(outDir)) if (file.endsWith('.png')) fs.rmSync(path.join(outDir, file))
  // `keep`: continua o registro de uma gravação anterior (prints de etapas que não serão refeitas)
  const manifest = keep && fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : { screen: SCREEN, shots: {} }
  const round = (n) => Math.round(n * 10) / 10

  /** Retângulo de um elemento, ou a união de vários (com folga opcional), em pontos da tela. */
  async function measure(target) {
    const spec = Array.isArray(target) ? { of: target } : target.of ? target : { of: [target] }
    let box = null
    for (const locator of spec.of) {
      const b = await locator.first().boundingBox()
      if (!b) throw new Error(`Elemento não encontrado para medir: ${locator}`)
      box = box
        ? { x: Math.min(box.x, b.x), y: Math.min(box.y, b.y), r: Math.max(box.r, b.x + b.width), b: Math.max(box.b, b.y + b.height) }
        : { x: b.x, y: b.y, r: b.x + b.width, b: b.y + b.height }
    }
    const pad = spec.pad ?? 0
    return { x: round(box.x - pad), y: round(box.y - pad), w: round(box.r - box.x + pad * 2), h: round(box.b - box.y + pad * 2) }
  }

  /**
   * Tira o print da tela. Com `tall`, estica a tela até caber todo o conteúdo que rola: a imagem sai com o cabeçalho
   * em cima, o conteúdo inteiro e o rodapé embaixo, e o vídeo rola o miolo entre os dois. `tall` também pode ser a
   * altura máxima da imagem, em pontos (listas compridas, das quais o vídeo só mostra o começo). Junto vai a posição
   * de cada elemento visível (`els`), já na imagem esticada; `rects` são medidas extras, por seletor.
   */
  async function snap(name, { rects = {}, tall = false, settle = 450 } = {}) {
    await page.waitForTimeout(settle)
    const geometry = { height: SCREEN.height, header: 0, footer: 0, under: round(await page.evaluate(underScroll)), panelTop: null }
    const info = await page.evaluate(findScroller, tall)
    if (info) {
      geometry.header = round(info.top)
      geometry.footer = round(SCREEN.height - info.bottom)
      geometry.panelTop = info.panelTop == null ? null : round(info.panelTop)
      if (tall && info.extra > 0) {
        const full = Math.ceil(SCREEN.height + info.extra)
        geometry.height = typeof tall === 'number' ? Math.min(full, Math.max(tall, SCREEN.height)) : full
        await page.setViewportSize({ width: SCREEN.width, height: geometry.height })
        await page.waitForTimeout(350)
      }
    }
    const boxes = {}
    for (const [key, target] of Object.entries(rects)) boxes[key] = await measure(target)
    const els = await page.evaluate(collectElements)
    await page.screenshot({ path: path.join(outDir, `${name}.png`) })
    await page.evaluate(() => document.querySelector('[data-tutorial-scroller]')?.removeAttribute('data-tutorial-scroller'))
    if (geometry.height !== SCREEN.height) {
      await page.setViewportSize({ width: SCREEN.width, height: SCREEN.height })
      await page.waitForTimeout(250)
    }
    manifest.shots[name] = { file: `${name}.png`, ...geometry, rects: boxes, clock: await page.evaluate(() => new Date().toISOString()), els }
    fs.writeFileSync(manifestFile, JSON.stringify(manifest))
    return manifest.shots[name]
  }

  const text = (value, exact = true) => page.getByText(value, { exact })
  const button = (name, exact = true) => page.getByRole('button', { name, exact })
  const alertBox = () => page.locator('[data-alert] [role=alertdialog]')
  const alertButton = (label) => page.locator('[data-alert] [role=button]').filter({ hasText: label })

  async function tap(locator, wait = 500) {
    await locator.first().tap()
    await page.waitForTimeout(wait)
  }

  /** Muda a hora (app e API) e faz o app atualizar a tela, como quando se volta para ele. */
  async function clock(iso) {
    await phone.setClock(iso)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.waitForTimeout(500)
  }

  return { page, manifest, snap, measure, text, button, alertBox, alertButton, tap, clock }
}
