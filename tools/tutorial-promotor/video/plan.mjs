/**
 * Planeja o vídeo: junta os prints (out/capture), a narração (out/narration) e o roteiro de cenas (storyboard.mjs) e
 * escreve a linha do tempo que a página de composição desenha (out/video/timeline.js).
 *
 *   node video/plan.mjs                         escreve a linha do tempo e mostra o resumo
 *   node video/plan.mjs --els visita1-aberta    lista os elementos de um print (ajuda a escrever o roteiro)
 *   node video/plan.mjs --els visita1-aberta Passo   idem, só os que têm "Passo" no texto
 *   node video/plan.mjs --beats                 quando cada fala começa e termina (para conferir trechos do vídeo)
 */
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Director } from './director.mjs'
import { chapters, lines } from './narration.mjs'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const REPO = path.resolve(ROOT, '../..')
export const OUT = path.join(ROOT, 'out')

const read = async (file) => JSON.parse(await fs.readFile(file, 'utf8'))

async function loadManifest() {
  return read(path.join(OUT, 'capture/captures.json')).catch(() => {
    throw new Error('Faltam os prints: rode capture/capture.mjs primeiro (veja o README).')
  })
}

async function loadNarration() {
  const narration = {}
  for (const line of lines) {
    const data = await read(path.join(OUT, 'narration', `${line.id}.json`)).catch(() => null)
    if (!data || data.text !== line.text) throw new Error(`A fala "${line.id}" não tem áudio atualizado: rode video/narrate.mjs.`)
    narration[line.id] = { ...data, file: `${line.id}.mp3` }
  }
  return narration
}

/**
 * Cor dos ícones do celular sobre cada print: clara ou escura, conforme o que o print tem na faixa da barra de status
 * (em cima) e na da barrinha de gestos (embaixo).
 */
async function tones(manifest, nodes) {
  const sharp = createRequire(path.join(REPO, 'apps/api/package.json'))('sharp')
  const scale = manifest.screen.scale
  const cache = new Map()
  const tone = async (file, top, height) => {
    const [r, g, b] = await sharp(file).extract({ left: 0, top, width: manifest.screen.width * scale, height }).resize(1, 1, { fit: 'fill' }).removeAlpha().raw().toBuffer()
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.42 ? 'light' : 'dark'
  }
  for (const node of nodes) {
    if (node.type !== 'shot') continue
    if (!cache.has(node.img)) {
      const file = path.join(OUT, 'capture', node.img)
      const pixels = Math.round(node.H * scale)
      cache.set(node.img, { top: await tone(file, 0, manifest.screen.statusBar * scale), bottom: await tone(file, pixels - manifest.screen.navBar * scale, manifest.screen.navBar * scale) })
    }
    node.tone = cache.get(node.img)
  }
}

/** Monta a linha do tempo e grava em out/video. */
export async function plan({ quiet = false } = {}) {
  const manifest = await loadManifest()
  const director = new Director({ manifest, narration: await loadNarration(), chapters })
  const { default: storyboard } = await import('./storyboard.mjs')
  storyboard(director)
  const timeline = director.compile()
  await tones(manifest, timeline.nodes)
  await fs.mkdir(path.join(OUT, 'video'), { recursive: true })
  await fs.writeFile(path.join(OUT, 'video/timeline.js'), `window.TIMELINE = ${JSON.stringify(timeline)}\n`)
  if (!quiet) {
    const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
    console.log(`Vídeo: ${clock(timeline.duration)} (${timeline.duration.toFixed(1)} s), ${timeline.nodes.length} elementos, ${timeline.captions.length} legendas`)
    for (const chapter of timeline.chapters) console.log(`  ${clock(chapter.start)}  ${chapter.n}. ${chapter.title}`)
    const used = new Set(timeline.nodes.filter((node) => node.type === 'shot').map((node) => node.img))
    const unused = Object.values(manifest.shots).filter((shot) => !used.has(shot.file))
    if (unused.length) console.log(`Prints fora do roteiro (${unused.length}): ${unused.map((shot) => shot.file.replace('.png', '')).join(', ')}`)
    for (const warning of director.warnings) console.log(`  aviso: ${warning}`)
  }
  return { timeline, warnings: director.warnings, beats: director.beats }
}

/** Lista os elementos de um print: posição, tamanho, papel e texto. */
async function listElements(name, filter) {
  const manifest = await loadManifest()
  const shot = manifest.shots[name]
  if (!shot) throw new Error(`Print não encontrado: ${name}. Existem: ${Object.keys(manifest.shots).join(', ')}`)
  console.log(`${name}: altura ${shot.height}, cabeçalho ${shot.header}, rodapé ${shot.footer}, folha em ${shot.panelTop ?? '-'}, rolagem de trás ${shot.under ?? '-'}`)
  for (const el of shot.els) {
    const text = el.t ?? el.l
    if (text == null && !el.r) continue
    if (filter && !`${text ?? ''} ${el.r ?? ''}`.includes(filter)) continue
    const at = `${Math.round(el.x)},${Math.round(el.y)}`.padEnd(9)
    const size = `${Math.round(el.w)}x${Math.round(el.h)}`.padEnd(8)
    console.log(`  ${at} ${size} ${(el.r ?? '').padEnd(9)} ${text ?? ''}`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  try {
    if (args[0] === '--els') await listElements(args[1], args[2])
    else if (args[0] === '--beats') {
      const { beats } = await plan({ quiet: true })
      for (const beat of beats) console.log(`${beat.start.toFixed(1).padStart(6)}  fala até ${beat.speech.toFixed(1).padStart(6)}  cena até ${beat.end.toFixed(1).padStart(6)}  ${beat.id}`)
    } else await plan()
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}
