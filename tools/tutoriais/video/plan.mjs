/**
 * Planeja o vídeo de um tutorial: junta os prints (out/<tutorial>/capture), a narração (out/<tutorial>/narration) e o
 * roteiro de cenas (video/<tutorial>/storyboard.mjs) e escreve a linha do tempo que a página de composição desenha
 * (out/<tutorial>/video/timeline.js).
 *
 *   node video/plan.mjs promotor                         escreve a linha do tempo e mostra o resumo
 *   node video/plan.mjs promotor --els visita1-aberta    lista os elementos de um print (ajuda a escrever o roteiro)
 *   node video/plan.mjs promotor --els visita1-aberta Passo   idem, só os que têm "Passo" no texto
 *   node video/plan.mjs promotor --beats                 quando cada fala começa e termina (para conferir trechos)
 */
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { REPO, folders } from '../tutorials.mjs'
import { Director } from './director.mjs'

const read = async (file) => JSON.parse(await fs.readFile(file, 'utf8'))

async function loadManifest(id) {
  return read(path.join(folders(id).capture, 'captures.json')).catch(() => {
    throw new Error(`Faltam os prints: rode capture/${id}.mjs primeiro (veja o README).`)
  })
}

async function loadNarration(id, lines) {
  const narration = {}
  for (const line of lines) {
    const data = await read(path.join(folders(id).narration, `${line.id}.json`)).catch(() => null)
    if (!data || data.text !== line.text) throw new Error(`A fala "${line.id}" não tem áudio atualizado: rode video/narrate.mjs ${id}.`)
    narration[line.id] = { ...data, file: `${line.id}.mp3` }
  }
  return narration
}

/**
 * Cor dos ícones do celular sobre cada print: clara ou escura, conforme o que o print tem na faixa da barra de status
 * (em cima) e na da barrinha de gestos (embaixo).
 */
async function tones(manifest, nodes, captureDir) {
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
      const file = path.join(captureDir, node.img)
      const pixels = Math.round(node.H * scale)
      cache.set(node.img, { top: await tone(file, 0, manifest.screen.statusBar * scale), bottom: await tone(file, pixels - manifest.screen.navBar * scale, manifest.screen.navBar * scale) })
    }
    node.tone = cache.get(node.img)
  }
}

/** Monta a linha do tempo do tutorial e grava em out/<tutorial>/video. */
export async function plan(id, { quiet = false } = {}) {
  const dirs = folders(id)
  const manifest = await loadManifest(id)
  const { chapters, cover, lines } = await import(`./${id}/narration.mjs`)
  const director = new Director({ manifest, narration: await loadNarration(id, lines), chapters, cover })
  const { default: storyboard } = await import(`./${id}/storyboard.mjs`)
  storyboard(director)
  const timeline = director.compile()
  await tones(manifest, timeline.nodes, dirs.capture)
  await fs.mkdir(dirs.video, { recursive: true })
  await fs.writeFile(path.join(dirs.video, 'timeline.js'), `window.TIMELINE = ${JSON.stringify(timeline)}\n`)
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
async function listElements(id, name, filter) {
  const manifest = await loadManifest(id)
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
  const [id, ...args] = process.argv.slice(2)
  try {
    if (args[0] === '--els') await listElements(id, args[1], args[2])
    else if (args[0] === '--beats') {
      const { beats } = await plan(id, { quiet: true })
      for (const beat of beats) console.log(`${beat.start.toFixed(1).padStart(6)}  fala até ${beat.speech.toFixed(1).padStart(6)}  cena até ${beat.end.toFixed(1).padStart(6)}  ${beat.id}`)
    } else await plan(id)
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}
