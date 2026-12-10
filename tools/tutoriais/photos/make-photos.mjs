/**
 * Fotos ilustrativas para a gravação do tutorial (fachada, gôndola antes e depois, etiqueta de preço, validade e
 * ponta de gôndola). São desenhos, sem marca nem loja de verdade: o app carimba data, cliente e promotor por cima,
 * como faz com as fotos da câmera.
 *
 * Uso: node photos/make-photos.mjs [pasta de saída]   (padrão: out/photos)
 */
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.resolve(process.argv[2] ?? path.join(ROOT, 'out', 'photos'))
const W = 1200
const H = 1600

function mulberry32(seed) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const r1 = (n) => Math.round(n * 10) / 10

/** Clareia (t > 0) ou escurece (t < 0) uma cor #rrggbb. */
function shade(hex, t) {
  const n = parseInt(hex.slice(1), 16)
  const mix = (c) => Math.round(t >= 0 ? c + (255 - c) * t : c * (1 + t))
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(mix)
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`
}

const FONT = `font-family="Inter, 'Liberation Sans', sans-serif"`

// ---------- Produtos (x, y = canto inferior esquerdo; todos "em pé" sobre a prateleira) ----------

/** Caixa de leite longa vida. */
function carton(x, y, w, h, color, word = 'LEITE') {
  const top = y - h
  const roof = h * 0.13
  return `<g>
    <rect x="${x}" y="${r1(top + roof)}" width="${w}" height="${r1(h - roof)}" rx="5" fill="#f7f8fa"/>
    <path d="M${x} ${r1(top + roof)} L${r1(x + w * 0.1)} ${r1(top + 6)} H${r1(x + w * 0.9)} L${x + w} ${r1(top + roof)} Z" fill="#e3e7ec"/>
    <rect x="${r1(x + w * 0.1)}" y="${top}" width="${r1(w * 0.8)}" height="8" rx="3" fill="#cfd5dc"/>
    <rect x="${x}" y="${r1(top + roof + h * 0.1)}" width="${w}" height="${r1(h * 0.34)}" fill="${color}"/>
    <path d="M${r1(x + w / 2)} ${r1(top + roof + h * 0.5)} c ${r1(w * 0.16)} ${r1(h * 0.07)} ${r1(w * 0.16)} ${r1(h * 0.15)} 0 ${r1(h * 0.16)} c ${r1(-w * 0.16)} ${r1(-h * 0.01)} ${r1(-w * 0.16)} ${r1(-h * 0.09)} 0 ${r1(-h * 0.16)} Z" fill="${shade(color, 0.25)}"/>
    <text x="${r1(x + w / 2)}" y="${r1(top + roof + h * 0.3)}" text-anchor="middle" ${FONT} font-weight="800" font-size="${r1(w * 0.2)}" fill="#fff">${word}</text>
    <rect x="${r1(x + w * 0.2)}" y="${r1(y - h * 0.16)}" width="${r1(w * 0.6)}" height="5" rx="2" fill="#c3cad2"/>
    <rect x="${r1(x + w * 0.28)}" y="${r1(y - h * 0.11)}" width="${r1(w * 0.44)}" height="5" rx="2" fill="#d5dae0"/>
    <rect x="${x}" y="${r1(top + roof)}" width="${r1(w * 0.14)}" height="${r1(h - roof)}" rx="5" fill="#000" opacity="0.06"/>
  </g>`
}

/** Garrafa de bebida láctea. */
function bottle(x, y, w, h, color) {
  const top = y - h
  const neck = w * 0.3
  return `<g>
    <rect x="${r1(x + neck)}" y="${top}" width="${r1(w - neck * 2)}" height="${r1(h * 0.1)}" rx="4" fill="${shade(color, -0.25)}"/>
    <path d="M${r1(x + neck)} ${r1(top + h * 0.1)} C${r1(x + neck)} ${r1(top + h * 0.2)} ${x} ${r1(top + h * 0.2)} ${x} ${r1(top + h * 0.32)} V${y - 8} Q${x} ${y} ${x + 8} ${y} H${x + w - 8} Q${x + w} ${y} ${x + w} ${y - 8} V${r1(top + h * 0.32)} C${x + w} ${r1(top + h * 0.2)} ${r1(x + w - neck)} ${r1(top + h * 0.2)} ${r1(x + w - neck)} ${r1(top + h * 0.1)} Z" fill="#fbfbf8"/>
    <rect x="${x}" y="${r1(top + h * 0.4)}" width="${w}" height="${r1(h * 0.38)}" fill="${color}"/>
    <circle cx="${r1(x + w / 2)}" cy="${r1(top + h * 0.59)}" r="${r1(w * 0.26)}" fill="${shade(color, 0.45)}"/>
    <rect x="${r1(x + w * 0.2)}" y="${r1(top + h * 0.84)}" width="${r1(w * 0.6)}" height="4" rx="2" fill="#d0d4d8"/>
    <rect x="${r1(x + w * 0.1)}" y="${r1(top + h * 0.3)}" width="${r1(w * 0.12)}" height="${r1(h * 0.64)}" rx="4" fill="#fff" opacity="0.35"/>
  </g>`
}

/** Copo de iogurte. */
function cup(x, y, w, h, color) {
  const top = y - h
  const inset = w * 0.12
  return `<g>
    <path d="M${x} ${r1(top + 7)} H${x + w} L${r1(x + w - inset)} ${y - 4} Q${r1(x + w - inset - 2)} ${y} ${r1(x + w - inset - 6)} ${y} H${r1(x + inset + 6)} Q${r1(x + inset + 2)} ${y} ${r1(x + inset)} ${y - 4} Z" fill="#fdfdfb"/>
    <path d="M${r1(x + inset * 0.25)} ${r1(top + h * 0.3)} H${r1(x + w - inset * 0.25)} L${r1(x + w - inset * 0.8)} ${r1(top + h * 0.8)} H${r1(x + inset * 0.8)} Z" fill="${color}"/>
    <circle cx="${r1(x + w / 2)}" cy="${r1(top + h * 0.55)}" r="${r1(h * 0.15)}" fill="${shade(color, 0.5)}"/>
    <rect x="${r1(x - 3)}" y="${top}" width="${w + 6}" height="9" rx="4" fill="#d9dde2"/>
    <rect x="${r1(x - 3)}" y="${top}" width="${w + 6}" height="4" rx="2" fill="#eef0f3"/>
  </g>`
}

/** Copo de requeijão (vidro com tampa colorida). */
function jar(x, y, w, h, color) {
  const top = y - h
  return `<g>
    <path d="M${r1(x + w * 0.04)} ${r1(top + h * 0.16)} H${r1(x + w * 0.96)} L${r1(x + w * 0.9)} ${y - 6} Q${r1(x + w * 0.89)} ${y} ${r1(x + w * 0.84)} ${y} H${r1(x + w * 0.16)} Q${r1(x + w * 0.11)} ${y} ${r1(x + w * 0.1)} ${y - 6} Z" fill="#f4efe2"/>
    <rect x="${r1(x + w * 0.08)}" y="${r1(top + h * 0.36)}" width="${r1(w * 0.84)}" height="${r1(h * 0.42)}" fill="${color}"/>
    <rect x="${r1(x + w * 0.2)}" y="${r1(top + h * 0.48)}" width="${r1(w * 0.6)}" height="${r1(h * 0.09)}" rx="3" fill="#fff" opacity="0.9"/>
    <rect x="${r1(x + w * 0.28)}" y="${r1(top + h * 0.63)}" width="${r1(w * 0.44)}" height="${r1(h * 0.05)}" rx="2" fill="#fff" opacity="0.6"/>
    <rect x="${x}" y="${top}" width="${w}" height="${r1(h * 0.17)}" rx="6" fill="${shade(color, -0.3)}"/>
    <rect x="${r1(x + w * 0.14)}" y="${r1(top + h * 0.2)}" width="${r1(w * 0.08)}" height="${r1(h * 0.7)}" rx="3" fill="#fff" opacity="0.4"/>
  </g>`
}

/** Pote de manteiga. */
function tub(x, y, w, h, color) {
  const top = y - h
  return `<g>
    <path d="M${r1(x + w * 0.03)} ${r1(top + h * 0.22)} H${r1(x + w * 0.97)} L${r1(x + w * 0.92)} ${y - 5} Q${r1(x + w * 0.91)} ${y} ${r1(x + w * 0.87)} ${y} H${r1(x + w * 0.13)} Q${r1(x + w * 0.09)} ${y} ${r1(x + w * 0.08)} ${y - 5} Z" fill="${color}"/>
    <ellipse cx="${r1(x + w / 2)}" cy="${r1(top + h * 0.62)}" rx="${r1(w * 0.27)}" ry="${r1(h * 0.24)}" fill="#fff8d8"/>
    <rect x="${r1(x + w * 0.34)}" y="${r1(top + h * 0.56)}" width="${r1(w * 0.32)}" height="${r1(h * 0.09)}" rx="3" fill="${shade(color, -0.25)}"/>
    <rect x="${x}" y="${top}" width="${w}" height="${r1(h * 0.24)}" rx="7" fill="${shade(color, 0.3)}"/>
  </g>`
}

/** Peça de queijo embalada. */
function cheese(x, y, w, h, color) {
  const top = y - h
  return `<g>
    <rect x="${x}" y="${top}" width="${w}" height="${h}" rx="9" fill="#f3cf5b"/>
    <rect x="${x}" y="${top}" width="${w}" height="${h}" rx="9" fill="url(#gloss)"/>
    <rect x="${r1(x + w * 0.14)}" y="${r1(top + h * 0.2)}" width="${r1(w * 0.72)}" height="${r1(h * 0.6)}" rx="6" fill="${color}"/>
    <rect x="${r1(x + w * 0.24)}" y="${r1(top + h * 0.36)}" width="${r1(w * 0.52)}" height="${r1(h * 0.11)}" rx="3" fill="#fff"/>
    <rect x="${r1(x + w * 0.32)}" y="${r1(top + h * 0.56)}" width="${r1(w * 0.36)}" height="${r1(h * 0.07)}" rx="2" fill="#fff" opacity="0.6"/>
  </g>`
}

const DRAW = { carton, bottle, cup, jar, tub, cheese }

// ---------- Cena: gôndola de laticínios ----------

const SHELF_LEFT = 70
const SHELF_RIGHT = 1130

/** Etiqueta de preço no trilho da prateleira. */
function priceTag(x, y, price, tilt = 0, yellow = false) {
  return `<g transform="rotate(${tilt} ${x + 42} ${y + 15})">
    <rect x="${x}" y="${y}" width="84" height="30" rx="3" fill="${yellow ? '#ffe45c' : '#ffffff'}" stroke="#c7ccd2"/>
    <rect x="${x + 6}" y="${y + 6}" width="26" height="4" fill="#8a929b"/>
    <rect x="${x + 6}" y="${y + 13}" width="18" height="3" fill="#b3bac1"/>
    <text x="${x + 78}" y="${y + 23}" text-anchor="end" ${FONT} font-weight="800" font-size="17" fill="#1c2733">${price}</text>
  </g>`
}

/**
 * Linhas da gôndola. Cada grupo é um produto do mix: `kind` desenha, `n` posições lado a lado, `stack` empilhados.
 * `key` casa com o que o promotor marca na foto de depois (o grupo vazio no "depois" é a ruptura do tutorial).
 */
const ROWS = [
  {
    base: 470,
    gap: 12,
    groups: [
      { key: 'leite-integral', kind: 'carton', n: 3, w: 104, h: 290, color: '#2563c9', price: '5,49' },
      { key: 'leite-desnatado', kind: 'carton', n: 3, w: 104, h: 290, color: '#2f9e68', price: '5,79' },
      { key: 'creme-de-leite', kind: 'carton', n: 3, w: 104, h: 230, color: '#d2482f', word: 'CREME', price: '3,99' },
    ],
  },
  {
    base: 820,
    gap: 14,
    groups: [
      { key: 'bebida-morango', kind: 'bottle', n: 6, w: 74, h: 250, color: '#e2557f', price: '6,90' },
      { key: 'bebida-pessego', kind: 'bottle', n: 6, w: 74, h: 250, color: '#ee8f3a', price: '6,90' },
    ],
  },
  {
    base: 1150,
    gap: 12,
    groups: [
      { key: 'iogurte-morango', kind: 'cup', n: 4, w: 92, h: 108, stack: 2, color: '#d9415f', price: '2,49' },
      { key: 'iogurte-pessego', kind: 'cup', n: 3, w: 92, h: 108, stack: 2, color: '#ee8f3a', price: '2,49' },
      { key: 'iogurte-natural', kind: 'cup', n: 3, w: 92, h: 108, stack: 2, color: '#3f7fd1', price: '2,29' },
    ],
  },
  {
    base: 1470,
    gap: 12,
    sectionGap: 26,
    groups: [
      { key: 'requeijao', kind: 'jar', n: 2, w: 96, h: 156, color: '#c8372d', price: '8,99' },
      { key: 'manteiga', kind: 'tub', n: 2, w: 120, h: 84, stack: 2, color: '#e3b21f', price: '11,90' },
      { key: 'doce-de-leite', kind: 'jar', n: 2, w: 100, h: 150, color: '#a8662b', price: '9,49' },
      { key: 'mussarela', kind: 'cheese', n: 2, w: 150, h: 96, stack: 2, color: '#1f6fb5', price: '24,90' },
    ],
  },
]

/** Fundo da gôndola: estrutura, luz, prateleiras e trilhos de preço. */
function shelfFrame() {
  const boards = ROWS.map(
    (row) => `
    <rect x="40" y="${row.base}" width="1120" height="16" fill="#f1f3f5"/>
    <rect x="40" y="${row.base + 16}" width="1120" height="40" fill="#fbfbfa"/>
    <rect x="40" y="${row.base + 16}" width="1120" height="3" fill="#cfd4d9"/>
    <rect x="40" y="${row.base + 54}" width="1120" height="26" fill="url(#under)"/>`,
  ).join('')
  const backs = ROWS.map((row, i) => {
    const top = i === 0 ? 120 : ROWS[i - 1].base + 56
    return `<rect x="40" y="${top}" width="1120" height="${row.base - top}" fill="url(#back)"/>`
  }).join('')
  return `
    <rect width="${W}" height="${H}" fill="#cfd6db"/>
    <rect x="0" y="0" width="${W}" height="120" fill="#2c3743"/>
    <rect x="40" y="96" width="1120" height="14" rx="7" fill="#fffbe6"/>
    <rect x="40" y="110" width="1120" height="90" fill="url(#led)"/>
    ${backs}
    ${boards}
    <rect x="0" y="120" width="40" height="${H}" fill="#aeb7be"/>
    <rect x="1160" y="120" width="40" height="${H}" fill="#aeb7be"/>
    <rect x="0" y="1540" width="${W}" height="60" fill="#3a4550"/>`
}

/**
 * Monta a gôndola. `empty` = grupos sem produto; `messy` = antes do trabalho do promotor (buracos, produtos tombados
 * e misturados, etiquetas tortas). Sem `messy`, tudo cheio e alinhado. `view` = enquadramento de quem tirou a foto
 * (veja `wrap`): é o que faz duas fotos da mesma gôndola não saírem iguais.
 */
function shelfScene({ seed, messy = false, empty = [], view = null }) {
  const rand = mulberry32(seed)
  const between = (a, b) => a + rand() * (b - a)
  const items = []
  const tags = []
  for (const row of ROWS) {
    const total = row.groups.reduce((s, g) => s + g.n * g.w + (g.n - 1) * row.gap, 0) + (row.groups.length - 1) * (row.sectionGap ?? row.gap)
    let x = SHELF_LEFT + (SHELF_RIGHT - SHELF_LEFT - total) / 2
    for (const group of row.groups) {
      const out = empty.includes(group.key)
      const groupWidth = group.n * group.w + (group.n - 1) * row.gap
      tags.push(priceTag(x + groupWidth / 2 - 42, row.base + 21, group.price, messy ? between(-7, 7) : 0, out && !messy))
      for (let i = 0; i < group.n; i++) {
        const px = x + i * (group.w + row.gap)
        for (let level = 0; level < (group.stack ?? 1); level++) {
          const py = row.base - level * group.h
          if (out) continue
          const args = [group.color, group.word].filter((v) => v !== undefined)
          if (!messy) {
            // fileira de trás, mais escura, para dar profundidade
            items.push(`<g transform="translate(7 -7)" opacity="0.5">${DRAW[group.kind](px, py, group.w, group.h, shade(group.color, -0.35), ...args.slice(1))}</g>`)
            items.push(DRAW[group.kind](px, py, group.w, group.h, ...args))
            continue
          }
          const roll = rand()
          if (roll < 0.34 || (level > 0 && roll < 0.7)) continue // buraco
          if (roll < 0.44 && level === 0) {
            // tombado
            items.push(`<g transform="rotate(${between(74, 96)} ${px + group.w / 2} ${py - group.w / 2})">${DRAW[group.kind](px, py, group.w, group.h, ...args)}</g>`)
            continue
          }
          if (roll < 0.52 && level === 0) {
            // produto de outro lugar no meio deste
            const otherRow = ROWS[Math.floor(rand() * ROWS.length)]
            const other = otherRow.groups[Math.floor(rand() * otherRow.groups.length)]
            const scale = Math.min(1, (group.w + 10) / other.w)
            items.push(`<g transform="translate(${r1(px + between(-6, 6))} ${py}) scale(${r1(scale)}) translate(0 0)">${DRAW[other.kind](0, 0, other.w, other.h, other.color, ...(other.word ? [other.word] : []))}</g>`)
            continue
          }
          items.push(`<g transform="translate(${r1(between(-9, 9))} 0) rotate(${r1(between(-5, 5))} ${px + group.w / 2} ${py})">${DRAW[group.kind](px, py, group.w, group.h, ...args)}</g>`)
        }
      }
      x += groupWidth + (row.sectionGap ?? row.gap)
    }
  }
  const box = messy
    ? `<g transform="rotate(-4 960 1500)"><rect x="850" y="1418" width="230" height="140" fill="#b98a52"/><rect x="850" y="1418" width="230" height="26" fill="#a47742"/><rect x="950" y="1418" width="30" height="140" fill="#d9b98a" opacity="0.7"/></g>`
    : ''
  return wrap(`${shelfFrame()}${items.join('')}${tags.join('')}${box}`, { warm: view?.warm ?? !messy, view })
}

// ---------- Cena: fachada ----------

function facadeScene({ line1, line2, color, awning }) {
  const stripes = Array.from({ length: 12 }, (_, i) => `<rect x="${90 + i * 85}" y="640" width="85" height="92" fill="${i % 2 ? '#ffffff' : awning}"/>`).join('')
  const scallops = Array.from({ length: 12 }, (_, i) => `<path d="M${90 + i * 85} 732 a42.5 30 0 0 0 85 0 Z" fill="${i % 2 ? '#ffffff' : awning}"/>`).join('')
  const poster = (x, y, c, text) => `<g><rect x="${x}" y="${y}" width="150" height="190" rx="6" fill="${c}"/><text x="${x + 75}" y="${y + 62}" text-anchor="middle" ${FONT} font-weight="800" font-size="30" fill="#fff">${text}</text><rect x="${x + 28}" y="${y + 92}" width="94" height="58" rx="8" fill="#fff" opacity="0.9"/><rect x="${x + 44}" y="${y + 112}" width="62" height="18" rx="4" fill="${c}"/></g>`
  const crate = (x, y, c) => `<g><rect x="${x}" y="${y}" width="120" height="62" rx="5" fill="#9b6a3c"/><rect x="${x}" y="${y + 20}" width="120" height="6" fill="#7d5229"/>${Array.from({ length: 5 }, (_, i) => `<circle cx="${x + 16 + i * 22}" cy="${y + 2}" r="13" fill="${c}"/>`).join('')}</g>`
  return wrap(
    `
    <rect width="${W}" height="${H}" fill="url(#sky)"/>
    <g fill="#fff" opacity="0.85"><ellipse cx="220" cy="170" rx="120" ry="34"/><ellipse cx="300" cy="142" rx="80" ry="30"/><ellipse cx="930" cy="230" rx="140" ry="36"/><ellipse cx="1010" cy="204" rx="74" ry="28"/></g>
    <rect x="0" y="330" width="${W}" height="140" fill="#b9c9d6" opacity="0.6"/>
    <rect x="60" y="360" width="1080" height="900" fill="#f3ede1"/>
    <rect x="60" y="360" width="1080" height="26" fill="#d8cfbf"/>
    <rect x="90" y="420" width="1020" height="220" rx="10" fill="${color}"/>
    <rect x="90" y="420" width="1020" height="220" rx="10" fill="url(#gloss)"/>
    <text x="600" y="520" text-anchor="middle" ${FONT} font-weight="800" font-size="74" letter-spacing="6" fill="#ffffff">${line1}</text>
    <text x="600" y="600" text-anchor="middle" ${FONT} font-weight="700" font-size="56" letter-spacing="3" fill="#ffffff" opacity="0.95">${line2}</text>
    ${stripes}${scallops}
    <rect x="110" y="790" width="310" height="380" rx="6" fill="#274052"/>
    <rect x="780" y="790" width="310" height="380" rx="6" fill="#274052"/>
    <rect x="110" y="790" width="310" height="380" rx="6" fill="url(#glass)"/>
    <rect x="780" y="790" width="310" height="380" rx="6" fill="url(#glass)"/>
    ${poster(130, 820, '#d2482f', 'OFERTA')}${poster(800, 820, '#2f9e68', 'FRESCO')}${poster(920, 950, '#e0a21b', 'HOJE')}
    <rect x="450" y="770" width="300" height="490" fill="#1d2f3d"/>
    <rect x="462" y="782" width="134" height="478" fill="#35566d"/>
    <rect x="604" y="782" width="134" height="478" fill="#35566d"/>
    <rect x="462" y="782" width="134" height="478" fill="url(#glass)"/>
    <rect x="604" y="782" width="134" height="478" fill="url(#glass)"/>
    <rect x="582" y="1000" width="8" height="70" rx="4" fill="#d7dde2"/><rect x="610" y="1000" width="8" height="70" rx="4" fill="#d7dde2"/>
    <rect x="490" y="700" width="220" height="56" rx="8" fill="#1d2f3d"/>
    <text x="600" y="738" text-anchor="middle" ${FONT} font-weight="700" font-size="30" fill="#ffffff">ENTRADA</text>
    ${crate(130, 1196, '#e2572f')}${crate(270, 1196, '#f0b429')}${crate(800, 1196, '#7cb342')}${crate(940, 1196, '#e2572f')}
    <rect x="0" y="1260" width="${W}" height="150" fill="#c9c4b8"/>
    <rect x="0" y="1260" width="${W}" height="8" fill="#aaa497"/>
    ${Array.from({ length: 7 }, (_, i) => `<rect x="${i * 200 - 20}" y="1268" width="3" height="142" fill="#b3ad9f"/>`).join('')}
    <rect x="0" y="1410" width="${W}" height="24" fill="#8d897f"/>
    <rect x="0" y="1434" width="${W}" height="166" fill="#4b4f55"/>
    ${Array.from({ length: 5 }, (_, i) => `<rect x="${40 + i * 260}" y="1512" width="130" height="12" fill="#e8e2c8"/>`).join('')}
    <rect x="1020" y="1010" width="16" height="250" fill="#6d4c33"/>
    <circle cx="1028" cy="960" r="92" fill="#3f8f4f"/><circle cx="975" cy="1000" r="60" fill="#4aa35c"/><circle cx="1085" cy="1002" r="56" fill="#368246"/>
    <rect x="980" y="1236" width="96" height="40" rx="6" fill="#8a6a4d"/>`,
    { warm: true },
  )
}

// ---------- Cena: etiqueta de preço (atividade "Conferir preço do Leite UHT") ----------

function priceScene() {
  const big = (x) => `<g transform="translate(${x} 0) scale(3.1)">${carton(0, 270, 104, 290, '#2563c9')}</g>`
  return wrap(
    `
    <rect width="${W}" height="${H}" fill="#3a4550"/>
    <rect x="0" y="0" width="${W}" height="840" fill="url(#back)"/>
    ${big(-120)}${big(250)}${big(620)}${big(990)}
    <rect x="0" y="838" width="${W}" height="40" fill="#eef0f2"/>
    <rect x="0" y="878" width="${W}" height="250" fill="#fbfbfa"/>
    <rect x="0" y="878" width="${W}" height="6" fill="#cfd4d9"/>
    <rect x="0" y="1128" width="${W}" height="120" fill="url(#under)"/>
    <g transform="rotate(-1.5 600 1000)">
      <rect x="190" y="902" width="820" height="204" rx="10" fill="#ffe45c" stroke="#d6bb2c" stroke-width="3"/>
      <text x="226" y="962" ${FONT} font-weight="800" font-size="40" fill="#1c2733">LEITE UHT INTEGRAL 1L</text>
      <text x="226" y="1008" ${FONT} font-weight="500" font-size="28" fill="#4a5560">Caixa 1 litro · cód. 000123</text>
      <g fill="#1c2733">${Array.from({ length: 26 }, (_, i) => `<rect x="${226 + i * 9}" y="1030" width="${i % 3 === 0 ? 5 : 3}" height="52"/>`).join('')}</g>
      <text x="976" y="1068" text-anchor="end" ${FONT} font-weight="800" font-size="120" fill="#c8372d">5,49</text>
      <text x="640" y="1068" ${FONT} font-weight="800" font-size="44" fill="#c8372d">R$</text>
    </g>
    <rect x="0" y="1248" width="${W}" height="352" fill="#55606b"/>
    <g opacity="0.85">${[40, 330, 620, 910].map((x) => `<g transform="translate(${x} 1250) scale(2.4)">${bottle(0, 250, 74, 250, '#e2557f')}</g>`).join('')}</g>`,
    { warm: true },
  )
}

// ---------- Cena: validade (foto de vencimento) ----------

function expiryScene() {
  return wrap(
    `
    <rect width="${W}" height="${H}" fill="#cbd3d9"/>
    <g filter="url(#blur)" opacity="0.9">
      <rect x="0" y="0" width="${W}" height="700" fill="url(#back)"/>
      ${[30, 300, 570, 840].map((x, i) => `<g transform="translate(${x} 80) scale(2.6)">${cup(0, 216, 92, 108, ['#d9415f', '#3f7fd1', '#e0a21b', '#d9415f'][i])}${cup(0, 108, 92, 108, ['#d9415f', '#3f7fd1', '#e0a21b', '#d9415f'][i])}</g>`).join('')}
      <rect x="0" y="700" width="${W}" height="60" fill="#f4f5f6"/>
      <rect x="0" y="760" width="${W}" height="840" fill="#5d6873"/>
    </g>
    <g transform="translate(170 330) scale(9.2)">${cup(0, 108, 92, 108, '#d9415f')}</g>
    <g transform="rotate(-3 600 640)">
      <rect x="318" y="560" width="564" height="170" rx="12" fill="#ffffff" stroke="#c9ced4" stroke-width="3"/>
      <text x="352" y="622" ${FONT} font-weight="600" font-size="38" fill="#3c4650">FAB 04/11/2026   L 0412</text>
      <text x="352" y="698" ${FONT} font-weight="800" font-size="62" fill="#1c2733">VAL 18/12/2026</text>
    </g>`,
    { warm: true },
  )
}

// ---------- Cena: ponta de gôndola da campanha ----------

function endcapScene() {
  const row = (base, kind, h, w, colors, stack = 1) =>
    Array.from({ length: Math.floor(780 / (w + 14)) }, (_, i) =>
      Array.from({ length: stack }, (_, level) => DRAW[kind](214 + i * (w + 14), base - level * h, w, h, colors[i % colors.length])).join(''),
    ).join('')
  return wrap(
    `
    <rect width="${W}" height="${H}" fill="#d9dde0"/>
    <rect x="0" y="1380" width="${W}" height="220" fill="#b9b3a6"/>
    ${Array.from({ length: 7 }, (_, i) => `<rect x="${i * 200 - 30}" y="1380" width="4" height="220" fill="#a39d90"/>`).join('')}
    <rect x="0" y="0" width="150" height="1380" fill="#c3c9cd"/><rect x="1050" y="0" width="150" height="1380" fill="#c3c9cd"/>
    <ellipse cx="600" cy="1392" rx="470" ry="26" fill="#000" opacity="0.18"/>
    <rect x="170" y="90" width="860" height="1300" rx="14" fill="#f6a41c"/>
    <rect x="200" y="330" width="800" height="1040" fill="#fff6dd"/>
    <rect x="170" y="90" width="860" height="250" rx="14" fill="#f07f13"/>
    <circle cx="330" cy="214" r="66" fill="#ffe45c"/>
    ${Array.from({ length: 12 }, (_, i) => `<rect x="324" y="118" width="12" height="26" rx="6" fill="#ffe45c" transform="rotate(${i * 30} 330 214)"/>`).join('')}
    <text x="430" y="206" ${FONT} font-weight="800" font-size="84" fill="#ffffff">IOGURTE</text>
    <text x="430" y="296" ${FONT} font-weight="800" font-size="84" fill="#fff3c4">VERÃO</text>
    <rect x="200" y="330" width="800" height="330" fill="url(#back)" opacity="0.5"/>
    ${row(650, 'bottle', 250, 74, ['#e2557f', '#3aa7c9', '#e0a21b'])}
    <rect x="200" y="650" width="800" height="46" fill="#f07f13"/>
    ${row(980, 'cup', 108, 92, ['#d9415f', '#e0a21b', '#3f7fd1'], 2)}
    <rect x="200" y="980" width="800" height="46" fill="#f07f13"/>
    ${row(1320, 'cup', 108, 92, ['#e0a21b', '#d9415f'], 2)}
    <rect x="200" y="1320" width="800" height="50" fill="#f07f13"/>
    <g transform="rotate(-6 880 700)"><rect x="770" y="640" width="220" height="110" rx="12" fill="#c8372d"/><text x="880" y="686" text-anchor="middle" ${FONT} font-weight="800" font-size="34" fill="#fff">LEVE 3</text><text x="880" y="730" text-anchor="middle" ${FONT} font-weight="800" font-size="34" fill="#ffe45c">PAGUE 2</text></g>`,
    { warm: true },
  )
}

/**
 * Moldura comum: gradientes, luz e um leve granulado para a imagem não parecer chapada.
 * `view` muda o enquadramento da cena: `zoom` (mais perto), `dx` e `dy` (para o lado, para cima ou para baixo) e
 * `tilt` (celular torto, em graus).
 */
function wrap(body, { warm = false, view = null } = {}) {
  if (view) {
    const { zoom = 1, dx = 0, dy = 0, tilt = 0 } = view
    body = `<rect width="${W}" height="${H}" fill="#aeb7be"/><g transform="translate(${W / 2 + dx} ${H / 2 + dy}) rotate(${tilt}) scale(${zoom}) translate(${-W / 2} ${-H / 2})">${body}</g>`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="back" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9aa5ae"/><stop offset="0.35" stop-color="#c9d1d7"/><stop offset="1" stop-color="#dde3e7"/></linearGradient>
    <linearGradient id="under" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0.38"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient>
    <linearGradient id="led" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff8d6" stop-opacity="0.75"/><stop offset="1" stop-color="#fff8d6" stop-opacity="0"/></linearGradient>
    <linearGradient id="gloss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.22"/><stop offset="0.5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.12"/></linearGradient>
    <linearGradient id="glass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.28"/><stop offset="0.45" stop-color="#fff" stop-opacity="0.04"/><stop offset="0.55" stop-color="#fff" stop-opacity="0.16"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6fb4e8"/><stop offset="0.6" stop-color="#cfe8f8"/><stop offset="1" stop-color="#e9f3f8"/></linearGradient>
    <radialGradient id="vignette" cx="0.5" cy="0.45" r="0.75"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.38"/></radialGradient>
    <filter id="blur"><feGaussianBlur stdDeviation="9"/></filter>
    <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7"/><feColorMatrix values="0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0.55 0"/></filter>
  </defs>
  ${body}
  ${warm ? `<rect width="${W}" height="${H}" fill="#ffb347" opacity="0.05"/>` : `<rect width="${W}" height="${H}" fill="#3b5b8c" opacity="0.07"/>`}
  <rect width="${W}" height="${H}" fill="url(#vignette)"/>
  <rect width="${W}" height="${H}" filter="url(#grain)" opacity="0.16" style="mix-blend-mode:overlay"/>
</svg>`
}

// ---------- Saída ----------

/** O que a foto de depois mostra: usado pelo roteiro de captura para marcar os produtos certos. */
export const SHELF_KEYS = ROWS.flatMap((row) => row.groups.map((g) => g.key))

/** Fachadas das lojas que aparecem nos roteiros gravados, com o nome de cada uma no letreiro. */
const FACADES = [
  { file: 'fachada-1', line1: 'SUPERMERCADO', line2: 'PITUBA CENTER', color: '#c8372d', awning: '#c8372d' },
  { file: 'fachada-2', line1: 'MERCADO', line2: 'BOM SABOR', color: '#1f6fb5', awning: '#f0b429' },
  { file: 'fachada-3', line1: 'ATACAREJO', line2: 'COSTA AZUL', color: '#17508a', awning: '#17508a' },
  { file: 'fachada-4', line1: 'MERCADINHO', line2: 'BOCA DO RIO', color: '#2f9e68', awning: '#2f9e68' },
  { file: 'fachada-5', line1: 'SUPERMERCADO', line2: 'IMBUÍ', color: '#d9732b', awning: '#d9732b' },
  { file: 'fachada-6', line1: 'EMPÓRIO', line2: 'PERNAMBUÉS', color: '#6b4fa3', awning: '#6b4fa3' },
  { file: 'fachada-7', line1: 'ATACADO', line2: 'CALÇADA', color: '#b8892b', awning: '#b8892b' },
  { file: 'fachada-8', line1: 'SUPERMERCADO', line2: 'BARRA SUL', color: '#0f7a7a', awning: '#0f7a7a' },
  { file: 'fachada-9', line1: 'MERCADO', line2: 'FEDERAÇÃO', color: '#a8324a', awning: '#a8324a' },
  { file: 'fachada-10', line1: 'HIPER', line2: 'RIO VERMELHO', color: '#c0392b', awning: '#f0b429' },
  { file: 'fachada-11', line1: 'SUPERMERCADO', line2: 'ITAPUÃ', color: '#2a6f97', awning: '#2a6f97' },
  { file: 'fachada-12', line1: 'MERCADO', line2: 'STELLA MARIS', color: '#3f7d3a', awning: '#3f7d3a' },
  { file: 'fachada-13', line1: 'HIPER', line2: 'PARALELA', color: '#5b4b8a', awning: '#e07a1f' },
]

async function main() {
  fs.mkdirSync(OUT, { recursive: true })
  const scenes = [
    ...FACADES.map((f) => [f.file, facadeScene(f)]),
    ['antes', shelfScene({ seed: 11, messy: true })],
    ['depois', shelfScene({ seed: 11, empty: ['manteiga'] })],
    ['antes-2', shelfScene({ seed: 23, messy: true })],
    ['depois-2', shelfScene({ seed: 23 })],
    // a mesma gôndola fotografada por outras pessoas, em outras lojas: enquadramentos e faltas diferentes
    ['depois-3', shelfScene({ seed: 23, empty: ['iogurte-natural'], view: { zoom: 1.16, dx: -46, dy: -70, tilt: -1.4 } })],
    ['depois-4', shelfScene({ seed: 23, view: { zoom: 1.34, dx: 120, dy: 150, tilt: 1.1, warm: false } })],
    ['depois-5', shelfScene({ seed: 23, empty: ['requeijao'], view: { zoom: 1.08, dx: 30, dy: 44, tilt: 2.2 } })],
    ['depois-6', shelfScene({ seed: 23, view: { zoom: 1.52, dx: -150, dy: -260, tilt: -0.6, warm: false } })],
    ['depois-7', shelfScene({ seed: 23, view: { zoom: 1.1, dx: 64, dy: -36, tilt: -1.9 } })],
    ['depois-8', shelfScene({ seed: 23, view: { zoom: 1.24, dx: -96, dy: 84, tilt: 0.8, warm: false } })],
    ['depois-9', shelfScene({ seed: 23, view: { zoom: 1.05, dx: -24, dy: 22, tilt: 1.6 } })],
    // foto de depois que não devia ter sido enviada: a gôndola continua desarrumada (exemplo de foto reprovada)
    ['depois-ruim', shelfScene({ seed: 37, messy: true, view: { zoom: 1.2, dx: 40, dy: -120, tilt: -2.6 } })],
    ['preco', priceScene()],
    ['vencimento', expiryScene()],
    ['ponta', endcapScene()],
  ]
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: W, height: H } })
  for (const [name, svg] of scenes) {
    await page.setContent(`<body style="margin:0">${svg}</body>`)
    await page.screenshot({ path: path.join(OUT, `${name}.jpg`), type: 'jpeg', quality: 88 })
  }
  await browser.close()
  console.log(`${scenes.length} fotos em ${OUT}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
