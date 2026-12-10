/**
 * Diretor do vídeo: transforma o roteiro (storyboard.mjs) numa linha do tempo que a página de composição só precisa
 * desenhar. Tudo o que se decide aqui vira número: em que segundo cada tela entra, onde fica cada quadro de destaque,
 * para onde a seta aponta, quando a legenda troca.
 *
 * Medidas: a tela do celular usa os mesmos pontos do print (412 x 915); o quadro do vídeo é 1080 x 1920 px.
 */

export const SCREEN = { w: 412, h: 915 }
export const FRAME = { w: 1080, h: 1920, fps: 30 }
/** Celular em repouso: escala e canto da tela dentro do quadro, e o ponto para onde a câmera leva o que está em foco. */
export const REST = { k: 1.56, ox: (FRAME.w - SCREEN.w * 1.56) / 2, oy: 178 }
export const FOCUS = { x: 540, y: 892 }
/** Faixa do quadro que fica livre entre a barra de cima e a legenda (onde uma etiqueta pode aparecer). */
const SAFE = { x0: 10, x1: FRAME.w - 10, y0: 132, y1: 1652 }
/** A fala gerada é calma; o vídeo acelera um pouco, sem mudar o tom da voz. */
export const TEMPO = 1.08

// ---------- seletores: como o roteiro aponta um elemento do print ----------
/** Texto exato de um elemento (o n-ésimo, na ordem da tela). */
export const T = (text, nth = 0) => ({ k: 'text', text, nth })
/** Elemento cujo texto contém o trecho. */
export const has = (text, nth = 0) => ({ k: 'has', text, nth })
/** Botão pelo texto. */
export const btn = (text, nth = 0) => ({ k: 'btn', text, nth })
/** Elemento pelo papel (checkbox, radio, img, field...). */
export const role = (r, nth = 0) => ({ k: 'role', r, nth })
/** Retângulo que envolve vários alvos. */
export const union = (...of) => ({ k: 'union', of })
/** O cartão (bloco de largura inteira) que contém todos os alvos; se não houver, o menor bloco que os contém. */
export const card = (...of) => ({ k: 'card', of })
/** Alvo com folga (positiva) ou recuo (negativa). */
export const grow = (sel, pad) => ({ k: 'grow', sel, pad })
/** Retângulo direto, em pontos do print. */
export const raw = (x, y, w, h) => ({ k: 'raw', x, y, w, h })
/**
 * Só a parte escrita de um texto alinhado à esquerda (o bloco dele costuma ocupar a largura toda do cartão).
 * `perChar`: largura média de uma letra, em pontos (8.9 serve para os títulos de cartão do app).
 */
export const ink = (sel, perChar = 8.9) => ({ k: 'ink', sel, perChar })
/** Região da tela do celular (e não do print): serve para aproximar o vídeo de uma área, qualquer que seja a rolagem. */
export const view = (x, y, w, h) => ({ x, y, w, h, zone: 'screen' })

const area = (r) => r.w * r.h
const contains = (outer, inner, tol = 1) =>
  outer.x <= inner.x + tol && outer.y <= inner.y + tol && outer.x + outer.w >= inner.x + inner.w - tol && outer.y + outer.h >= inner.y + inner.h - tol
const boxOf = (rects) => {
  const x = Math.min(...rects.map((r) => r.x))
  const y = Math.min(...rects.map((r) => r.y))
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y }
}
/** Dos candidatos, fica só com os mais internos (o texto, e não os blocos que o repetem). */
const innermost = (list) => list.filter((a) => !list.some((b) => b !== a && contains(a, b) && area(b) < area(a)))

function resolve(sel, shot, name) {
  const fail = (what) => {
    throw new Error(`Print "${name}": não achei ${what}`)
  }
  const pick = (list, nth, what) => list[nth] ?? fail(`${what} (${nth + 1}º)`)
  switch (sel.k) {
    case 'raw':
      return { x: sel.x, y: sel.y, w: sel.w, h: sel.h }
    case 'text':
      return pick(innermost(shot.els.filter((e) => e.t === sel.text)), sel.nth, `o texto "${sel.text}"`)
    case 'has':
      return pick(innermost(shot.els.filter((e) => e.t?.includes(sel.text))), sel.nth, `texto contendo "${sel.text}"`)
    case 'btn': {
      const buttons = shot.els.filter((e) => e.r === 'button' && e.t != null)
      const exact = buttons.filter((e) => e.t === sel.text)
      return pick(exact.length ? exact : buttons.filter((e) => e.t.includes(sel.text)), sel.nth, `o botão "${sel.text}"`)
    }
    case 'role':
      return pick(shot.els.filter((e) => e.r === sel.r), sel.nth, `elemento "${sel.r}"`)
    case 'union':
      return boxOf(sel.of.map((s) => resolve(s, shot, name)))
    case 'card': {
      const inner = boxOf(sel.of.map((s) => resolve(s, shot, name)))
      const around = shot.els.filter((e) => contains(e, inner) && area(e) > area(inner) * 1.04 && e.w < SCREEN.w - 2).sort((a, b) => area(a) - area(b))
      return around.find((e) => e.w >= 370) ?? around[0] ?? inner
    }
    case 'ink': {
      const r = resolve(sel.sel, shot, name)
      return { x: r.x, y: r.y, w: Math.min(r.w, (r.t ?? '').length * sel.perChar), h: r.h }
    }
    case 'grow': {
      const r = resolve(sel.sel, shot, name)
      return { x: r.x - sel.pad, y: r.y - sel.pad, w: r.w + sel.pad * 2, h: r.h + sel.pad * 2 }
    }
    default:
      throw new Error(`Seletor desconhecido: ${JSON.stringify(sel)}`)
  }
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const round = (n, p = 1000) => Math.round(n * p) / p

/** Duração de cada troca de tela. */
/** Cartão de capítulo: tempo total e o instante em que o celular já está coberto (quando a tela de trás troca). */
const CARD = { total: 2, swap: 0.7 }
const TRANSITIONS = { cut: 0, wipe: 0, fade: 0.24, tab: 0.18, push: 0.36, pop: 0.32, sheet: 0.38, unsheet: 0.28, alert: 0.2, unalert: 0.16, modal: 0.38, unmodal: 0.3 }
const UNDER = new Set(['pop', 'unsheet', 'unalert', 'unmodal'])

export class Director {
  /**
   * @param manifest captures.json (prints, com a posição dos elementos)
   * @param narration { 'capitulo.fala': { text, duration, chars, starts, ends, file } }
   * @param chapters capítulos do roteiro ([{ id, title }])
   * @param cover título da abertura ({ title, accent, sub })
   */
  constructor({ manifest, narration, chapters, cover }) {
    this.shots = manifest.shots
    this.narration = narration
    this.chapterInfo = chapters
    this.cover = cover
    this.t = 0
    this.nodes = []
    this.audio = []
    this.captions = []
    this.chapters = []
    this.annos = []
    this.warnings = []
    this.beats = []
    this.top = null
    this.z = 10
    this.seq = 0
    this.camBusy = 0
    this.stage = this.node('stage', { t0: 0 })
    this.key(this.stage, 'k', 0, REST.k)
    this.key(this.stage, 'ox', 0, REST.ox)
    this.key(this.stage, 'oy', 0, REST.oy)
    this.key(this.stage, 'o', 0, 0)
    this.key(this.stage, 'rise', 0, 0)
    this.cam = { k: REST.k, ox: REST.ox, oy: REST.oy }
    this.status = this.node('status', { t0: 0 })
    this.hud = this.node('hud', { t0: 0 })
    this.key(this.hud, 'o', 0, 0)
  }

  // ---------- base: nós e curvas ----------
  node(type, props = {}) {
    const node = { id: `${type}${++this.seq}`, type, t0: this.t, t1: null, tracks: {}, ...props }
    this.nodes.push(node)
    return node
  }

  /** Valor a partir de `t` (salto). */
  key(node, prop, t, value) {
    ;(node.tracks[prop] ??= []).push([round(t), value, 'step'])
  }

  /** Anima de `from` até `to` entre t0 e t1. */
  tween(node, prop, t0, t1, from, to, ease = 'out') {
    const track = (node.tracks[prop] ??= [])
    track.push([round(t0), from, 'step'], [round(Math.max(t1, t0 + 0.001)), to, ease])
  }

  last(node, prop, fallback = 0) {
    const track = node.tracks[prop]
    return track?.length ? track[track.length - 1][1] : fallback
  }

  /** Anima a partir do valor atual. */
  tweenTo(node, prop, t0, t1, to, ease = 'io') {
    this.tween(node, prop, t0, t1, this.last(node, prop), to, ease)
  }

  // ---------- tempo ----------
  wait(seconds) {
    this.t += seconds
    return this
  }

  // ---------- telas ----------
  shot(name) {
    const shot = this.shots[name]
    if (!shot) throw new Error(`Print não encontrado: ${name}`)
    return shot
  }

  find(sel, layer = this.top) {
    return resolve(sel, layer.shot, layer.name)
  }

  extra(layer = this.top) {
    return Math.max(0, layer.shot.height - SCREEN.h)
  }

  /** Posição de um retângulo do print na tela do celular, com a rolagem atual. */
  toScreen(r, layer = this.top) {
    const { header, footer, height } = layer.shot
    const cy = r.y + r.h / 2
    if (cy < header) return { x: r.x, y: r.y, w: r.w, h: r.h, zone: 'hdr' }
    if (cy > height - footer) return { x: r.x, y: r.y - (height - SCREEN.h), w: r.w, h: r.h, zone: 'ftr' }
    return { x: r.x, y: r.y - layer.scroll, w: r.w, h: r.h, zone: 'mid' }
  }

  /**
   * Troca a tela do celular. `mode`: cut, fade, tab, push (avança), pop (volta), sheet/unsheet (folha de baixo),
   * alert/unalert (alerta do sistema), modal/unmodal (tela cheia que sobe), wipe (a tela nova entra por cima,
   * aparecendo só até a altura `upTo`; wipeTo() mostra mais).
   * `scroll`: rolagem inicial (número, ou um seletor para deixar à vista).
   */
  screen(name, mode = 'cut', { scroll = null, clock = null, upTo = 0 } = {}) {
    const shot = this.shot(name)
    const old = this.top
    const t = this.t
    const d = TRANSITIONS[mode]
    if (d == null) throw new Error(`Transição desconhecida: ${mode}`)
    this.clear(t)
    const under = UNDER.has(mode) && old
    const node = this.node('shot', {
      img: shot.file,
      H: shot.height,
      header: shot.header,
      footer: shot.footer,
      panelTop: mode === 'sheet' ? shot.panelTop : null,
      z: under ? old.node.z - 5 : (this.z += 10),
    })
    const layer = { node, shot, name, scroll: 0 }
    const maxScroll = Math.max(0, shot.height - SCREEN.h)
    if (scroll == null) scroll = under ? (old.shot.under ?? 0) : 0
    if (typeof scroll === 'object') scroll = this.centerScroll(resolve(scroll, shot, name), layer)
    layer.scroll = clamp(scroll, 0, maxScroll)
    this.key(node, 's', t, layer.scroll)
    this.key(node, 'x', t, 0)
    this.key(node, 'y', t, 0)
    this.key(node, 'o', t, 1)
    this.key(node, 'sh', t, 0)

    if (old && d > 0) {
      const end = t + d
      if (mode === 'fade' || mode === 'tab' || mode === 'alert') this.tween(node, 'o', t, end, 0, 1, mode === 'alert' ? 'out' : 'io')
      if (mode === 'push') {
        this.tween(node, 'x', t, end, SCREEN.w, 0, 'out4')
        this.tween(old.node, 'x', t, end, 0, -96, 'out4')
        this.tween(old.node, 'sh', t, end, 0, 0.22, 'out')
      }
      if (mode === 'pop') {
        this.tween(node, 'x', t, end, -96, 0, 'out4')
        this.tween(node, 'sh', t, end, 0.22, 0, 'out')
        this.tween(old.node, 'x', t, end, 0, SCREEN.w, 'out4')
      }
      if (mode === 'sheet') this.tween(node, 'rv', t, end, 0, 1, 'out4')
      if (mode === 'unsheet') {
        old.node.panelTop ??= old.shot.panelTop
        this.tween(old.node, 'rv', t, end, 1, 0, 'in')
      }
      if (mode === 'unalert') this.tween(old.node, 'o', t, end, 1, 0, 'in')
      if (mode === 'modal') this.tween(node, 'y', t, end, SCREEN.h, 0, 'out4')
      if (mode === 'unmodal') this.tween(old.node, 'y', t, end, 0, SCREEN.h, 'in')
    }
    if (mode === 'sheet' && (!old || d === 0)) this.key(node, 'rv', t, 1)
    if (mode === 'wipe') {
      // a tela de baixo continua lá até a nova aparecer inteira
      this.key(node, 'cl', t, upTo)
      layer.below = old
    } else if (old) old.node.t1 = round(t + d)
    if (old?.below) old.below.node.t1 = round(t + d)
    this.top = layer
    this.clock(clock ?? shot.clock, t + d / 2)
    this.t = t + d
    return this
  }

  /** Numa tela que entrou com 'wipe': mostra até a altura `y` (a tela inteira quando `y` não é dado). */
  wipeTo(y = SCREEN.h, { d = 0.14 } = {}) {
    const layer = this.top
    this.tween(layer.node, 'cl', this.t, this.t + d, this.last(layer.node, 'cl'), y, 'out')
    if (y >= SCREEN.h && layer.below) {
      layer.below.node.t1 = round(this.t + d)
      layer.below = null
    }
    return this
  }

  /** Hora na barra de status: "HH:MM" ou o instante gravado no print. */
  clock(value, t = this.t) {
    const text = /^\d\d:\d\d$/.test(value)
      ? value
      : new Date(value).toLocaleTimeString('pt-BR', { timeZone: 'America/Bahia', hour: '2-digit', minute: '2-digit' })
    if (this.last(this.status, 'clock', null) !== text) this.key(this.status, 'clock', t, text)
    return this
  }

  /** Rolagem que deixa o retângulo no meio da área que rola. */
  centerScroll(r, layer = this.top) {
    const { header, footer, height } = layer.shot
    const cy = r.y + r.h / 2
    if (cy < header || cy > height - footer) return layer.scroll
    const top = header + 12
    const bottom = SCREEN.h - footer - 12
    const target = r.h > bottom - top ? r.y - top : cy - (top + bottom) / 2
    return clamp(target, 0, Math.max(0, height - SCREEN.h))
  }

  /**
   * Rola a tela até um ponto (número) ou até um elemento (seletor): no meio da área que rola ou, com `top`, com o
   * começo dele a essa altura da tela.
   */
  scrollTo(target, { d = null, ease = 'io', top = null } = {}) {
    const layer = this.top
    const wanted = typeof target === 'number' ? target : top != null ? this.find(target).y - top : this.centerScroll(this.find(target))
    const to = clamp(wanted, 0, this.extra())
    const distance = Math.abs(to - layer.scroll)
    if (distance < 1) return this
    this.clear(this.t)
    const duration = d ?? clamp(0.4 + distance / 1400, 0.45, 1.25)
    this.tween(layer.node, 's', this.t, this.t + duration, layer.scroll, to, ease)
    layer.scroll = to
    this.t += duration
    return this
  }

  /** Garante que o alvo está à vista (rola só se precisar) e devolve a posição dele na tela. */
  reveal(sel, margin = 16) {
    const layer = this.top
    const r = typeof sel.x === 'number' && !sel.k ? sel : this.find(sel)
    const { header, footer, height } = layer.shot
    const cy = r.y + r.h / 2
    if (cy >= header && cy <= height - footer) {
      const top = header + margin
      const bottom = SCREEN.h - footer - margin
      const y = r.y - layer.scroll
      if (y < top || y + r.h > bottom) this.scrollTo(this.centerScroll(r))
    }
    return this.toScreen(r)
  }

  // ---------- câmera do vídeo (aproximação) ----------
  /** Aproxima o vídeo de um alvo (seletor ou retângulo de tela); sem alvo, volta ao celular inteiro. */
  focus(sel = null, zoom = 1.3, { d = 0.7, at = this.t } = {}) {
    let k = REST.k
    let ox = REST.ox
    let oy = REST.oy
    if (sel) {
      const r = sel.zone ? sel : this.reveal(sel)
      k = REST.k * zoom
      ox = clamp(FOCUS.x - (r.x + r.w / 2) * k, FRAME.w - REST.ox - SCREEN.w * k, REST.ox)
      oy = clamp(FOCUS.y - (r.y + r.h / 2) * k, REST.oy + SCREEN.h * REST.k - SCREEN.h * k, REST.oy)
      at = Math.max(at, this.t - 0.0001)
    }
    if (Math.abs(k - this.cam.k) < 0.001 && Math.abs(ox - this.cam.ox) < 1 && Math.abs(oy - this.cam.oy) < 1) return this
    // um movimento de câmera por vez: se o anterior ainda não acabou, este começa quando ele terminar
    at = Math.max(at, this.camBusy)
    this.tween(this.stage, 'k', at, at + d, this.cam.k, k, 'io')
    this.tween(this.stage, 'ox', at, at + d, this.cam.ox, ox, 'io')
    this.tween(this.stage, 'oy', at, at + d, this.cam.oy, oy, 'io')
    this.cam = { k, ox, oy }
    this.camBusy = at + d
    return this
  }

  /** Ponto da tela do celular -> ponto do quadro do vídeo, com a aproximação atual. */
  toFrame(x, y) {
    return { x: this.cam.ox + x * this.cam.k, y: this.cam.oy + y * this.cam.k }
  }

  // ---------- destaques ----------
  anno(type, props) {
    const node = this.node(type, props)
    this.annos.push(node)
    return node
  }

  /** Apaga os destaques que estão na tela. */
  clear(t = this.t) {
    for (const node of this.annos) {
      if (node.t1 != null) continue
      const from = Math.max(t, node.t0 + 0.05)
      this.tween(node, 'o', from, from + 0.16, 1, 0, 'in')
      node.t1 = round(from + 0.16)
    }
    this.annos = []
    return this
  }

  /**
   * Quadro em volta de um alvo. `label`: etiqueta com seta curta; `pos`: top | bottom | left | right;
   * `dim`: escurece o resto da tela; `pad`: folga.
   */
  box(sel, { label = null, pos = 'auto', dim = false, pad = 5, n = null, radius = 12, arrow = 30 } = {}) {
    const s = this.reveal(sel)
    // com a folga, mas sem sair da tela do celular
    const x = Math.max(3, s.x - pad)
    const y = Math.max(3, s.y - pad)
    const r = { x, y, w: Math.min(SCREEN.w - 3, s.x + s.w + pad) - x, h: Math.min(SCREEN.h - 3, s.y + s.h + pad) - y }
    const t = this.t
    if (dim) {
      const veil = this.anno('dim', { rect: r, radius })
      this.tween(veil, 'o', t, t + 0.3, 0, 1, 'out')
    }
    const node = this.anno('box', { rect: r, radius })
    this.tween(node, 'o', t, t + 0.18, 0, 1, 'out')
    this.tween(node, 'sc', t, t + 0.34, 1.07, 1, 'out4')
    if (label) this.label(label, r, { pos, n, t: t + 0.12, arrow })
    return this
  }

  /** Tamanho aproximado de uma etiqueta: quem mede de verdade é o navegador; aqui serve para escolher o lugar. */
  labelSize(text, n = null) {
    const full = text.length * 10.1 + 31 + (n != null ? 32 : 0)
    return { width: Math.min(310, full), height: 20 + Math.ceil(full / 310) * 23 }
  }

  /** Cria a etiqueta e avisa se ela ficar para fora da área livre do vídeo. */
  place(text, { x, y, align, n = null, icon = null, t = this.t }) {
    const { width, height } = this.labelSize(text, n)
    const left = align === 'left' ? x : align === 'right' ? x - width : x - width / 2
    const top = align === 'top' ? y : align === 'bottom' ? y - height : y - height / 2
    const a = this.toFrame(left, top)
    const b = this.toFrame(left + width, top + height)
    if (a.x < SAFE.x0 || b.x > SAFE.x1 || a.y < SAFE.y0 || b.y > SAFE.y1) {
      this.warnings.push(`${t.toFixed(1)}s (${this.top?.name}): a etiqueta "${text}" passa da área livre do vídeo`)
    }
    const node = this.anno('label', { text, n, icon, x: round(x, 10), y: round(y, 10), align })
    this.tween(node, 'o', t, t + 0.2, 0, 1, 'out')
    this.tween(node, 'd', t, t + 0.32, 1, 0, 'out4')
    return node
  }

  /** Etiqueta presa a um retângulo de tela, com uma seta curta até ele. */
  label(text, r, { pos = 'auto', n = null, t = this.t, arrow = 30 } = {}) {
    const { width, height } = this.labelSize(text, n)
    if (pos === 'auto') pos = r.y - arrow - height > 44 ? 'top' : 'bottom'
    const cx = r.x + r.w / 2
    const cy = r.y + r.h / 2
    let anchor, from, to
    if (pos === 'top' || pos === 'bottom') {
      const lx = clamp(cx, 10 + width / 2, SCREEN.w - 10 - width / 2)
      const tx = clamp(lx, r.x + 18, r.x + r.w - 18)
      const edge = pos === 'top' ? r.y - 3 : r.y + r.h + 3
      const ly = pos === 'top' ? edge - arrow : edge + arrow
      anchor = { x: lx, y: ly, align: pos === 'top' ? 'bottom' : 'top' }
      from = { x: lx, y: ly }
      to = { x: tx, y: edge }
    } else {
      const edge = pos === 'left' ? r.x - 3 : r.x + r.w + 3
      const lx = pos === 'left' ? edge - arrow : edge + arrow
      anchor = { x: lx, y: cy, align: pos === 'left' ? 'right' : 'left' }
      from = { x: lx, y: cy }
      to = { x: edge, y: cy }
    }
    this.arrow(from, to, { t: t + 0.08, bend: 0.12 })
    this.place(text, { ...anchor, n, t })
    return this
  }

  /** Seta curva de um ponto a outro (pontos da tela do celular). */
  arrow(from, to, { t = this.t, bend = 0.2, d = 0.34 } = {}) {
    const dx = to.x - from.x
    const dy = to.y - from.y
    const length = Math.hypot(dx, dy) || 1
    const node = this.anno('arrow', {
      ax: round(from.x, 10),
      ay: round(from.y, 10),
      bx: round(to.x, 10),
      by: round(to.y, 10),
      cx: round((from.x + to.x) / 2 - (dy / length) * length * bend, 10),
      cy: round((from.y + to.y) / 2 + (dx / length) * length * bend, 10),
    })
    this.tween(node, 'o', t, t + 0.1, 0, 1, 'out')
    this.tween(node, 'dr', t, t + d, 0, 1, 'out')
    return this
  }

  /**
   * Seta grande apontando para um alvo, vinda de um lado, com etiqueta opcional na ponta de trás.
   * `from`: left | right | top | bottom, ou [dx, dy] a partir do alvo. `at`: em que altura do lado a ponta encosta
   * (0 a 1). `inset`: quanto a ponta entra no alvo (para textos que não ocupam a largura toda do bloco).
   */
  point(sel, { from = 'right', len = 78, label = null, n = null, bend = 0.22, at = 0.5, inset = 0 } = {}) {
    const r = this.reveal(sel)
    const t = this.t
    const dir = Array.isArray(from) ? from : { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }[from]
    const norm = Math.hypot(dir[0], dir[1])
    const ux = dir[0] / norm
    const uy = dir[1] / norm
    // ponta: na borda do alvo virada para o lado de onde a seta vem
    const cx = r.x + r.w * (ux === 0 ? at : 0.5)
    const cy = r.y + r.h * (uy === 0 ? at : 0.5)
    const reach = Math.min(ux !== 0 ? r.w / 2 / Math.abs(ux) : Infinity, uy !== 0 ? r.h / 2 / Math.abs(uy) : Infinity)
    const head = { x: cx + ux * (reach + 6 - inset), y: cy + uy * (reach + 6 - inset) }
    const tail = { x: head.x + ux * len, y: head.y + uy * len }
    this.arrow(tail, head, { t: label ? t + 0.08 : t, bend })
    if (label) {
      const align = Math.abs(ux) > Math.abs(uy) ? (ux > 0 ? 'left' : 'right') : uy > 0 ? 'top' : 'bottom'
      this.place(label, { x: tail.x + ux * 2, y: tail.y + uy * 2, align, n, t })
    }
    return this
  }

  /** Etiqueta solta num ponto da tela (sem seta). */
  note(text, x, y, { align = 'bottom', n = null, icon = null } = {}) {
    this.place(text, { x, y, align, n, icon })
    return this
  }

  /** Toque do dedo num alvo. */
  tap(sel, { wait = 0.32 } = {}) {
    const r = this.reveal(sel)
    const node = this.node('tap', { x: round(r.x + r.w / 2, 10), y: round(r.y + r.h / 2, 10) })
    this.tween(node, 'p', this.t, this.t + 0.55, 0, 1, 'lin')
    node.t1 = round(this.t + 0.55)
    this.t += wait
    return this
  }

  /** Toque que abre folha ou alerta: antes, acerta a rolagem para a mesma do print seguinte (a troca não dá salto). */
  tapInto(sel, name, mode, options = {}) {
    const next = this.shot(name)
    if (next.under != null && Math.abs(next.under - this.top.scroll) > 1) {
      const r = this.find(sel)
      const y = r.y - next.under
      const { header, footer, height } = this.top.shot
      const fixed = r.y + r.h / 2 < header || r.y + r.h / 2 > height - footer
      if (fixed || (y > header && y + r.h < SCREEN.h - footer)) this.scrollTo(next.under)
    }
    this.tap(sel)
    return this.screen(name, mode, options)
  }

  /**
   * Câmera do celular (simulada): mostra o visor com a foto, dispara e volta para o app já na tela seguinte.
   * `photo`: arquivo em out/photos; `then`: print que aparece depois da foto.
   */
  camera(photo, then, { scroll = null, hold = 0.75, note = 'Câmera do celular' } = {}) {
    const t = this.t
    this.clear(t)
    const node = this.node('camera', { photo: `${photo}.jpg`, note })
    this.tween(node, 'o', t, t + 0.26, 0, 1, 'out')
    this.tween(node, 'zm', t, t + 0.26 + hold, 1.06, 1, 'out')
    const shoot = t + 0.26 + hold
    this.tween(node, 'pr', shoot - 0.12, shoot, 0, 1, 'out')
    this.tween(node, 'pr', shoot, shoot + 0.18, 1, 0, 'out')
    this.tween(node, 'fl', shoot, shoot + 0.07, 0, 1, 'out')
    this.tween(node, 'fl', shoot + 0.07, shoot + 0.36, 1, 0, 'out')
    const tap = this.node('tap', { x: SCREEN.w / 2, y: 792, light: true })
    tap.t0 = round(shoot - 0.2)
    this.tween(tap, 'p', shoot - 0.2, shoot + 0.35, 0, 1, 'lin')
    tap.t1 = round(shoot + 0.35)
    // a tela de baixo troca escondida atrás da câmera
    this.t = shoot + 0.3
    this.screen(then, 'cut', { scroll })
    const out = shoot + 0.62
    this.tween(node, 'o', out, out + 0.28, 1, 0, 'in')
    node.t1 = round(out + 0.28)
    this.t = out + 0.28
    return this
  }

  /** Passagem de tempo: uma faixa no meio da tela ("30 minutos depois") e o relógio do celular avança. */
  lapse(text, clock) {
    const t = this.t
    this.clear(t)
    const node = this.node('lapse', { text })
    this.tween(node, 'o', t, t + 0.25, 0, 1, 'out')
    this.tween(node, 'd', t, t + 0.4, 1, 0, 'out4')
    if (clock) this.clock(clock, t + 0.6)
    this.tween(node, 'o', t + 1.25, t + 1.5, 1, 0, 'in')
    node.t1 = round(t + 1.5)
    this.t = t + 1.5
    return this
  }

  // ---------- falas ----------
  /**
   * Uma fala da narração e o que acontece na tela enquanto ela toca. Dentro de `fn`, `at('palavra')` leva o tempo
   * para o instante em que a palavra é dita (ou `at(2.5)`, segundos desde o começo da fala).
   */
  beat(lineId, fn, { lead = 0.25, tail = 0.5, keep = false } = {}) {
    const line = this.narration[lineId]
    if (!line) throw new Error(`Fala não encontrada: ${lineId}`)
    const base = this.t + lead
    const duration = line.duration / TEMPO
    this.audio.push({ file: line.file, start: round(base) })
    this.caption(line, base)
    const lower = line.text.toLowerCase()
    const api = {
      /** Vai para o instante da palavra/trecho (ou segundos). Nunca volta no tempo. */
      at: (cue, nth = 0) => {
        let offset = cue
        if (typeof cue === 'string') {
          let index = -1
          for (let i = 0; i <= nth; i++) index = lower.indexOf(cue.toLowerCase(), index + 1)
          if (index < 0) throw new Error(`Fala ${lineId}: não tem o trecho "${cue}"`)
          offset = line.starts[index] / TEMPO
        }
        this.t = Math.max(this.t, base + offset)
        return api
      },
      /** Instante em que a fala termina. */
      end: () => {
        this.t = Math.max(this.t, base + duration)
        return api
      },
    }
    fn?.(api)
    const end = Math.max(base + duration + tail, this.t + 0.4)
    if (!keep) this.clear(end - 0.12)
    this.beats.push({ id: lineId, start: round(base), speech: round(base + duration), end: round(end) })
    this.t = end
    return this
  }

  /** Legendas da fala, em blocos de até duas linhas, no tempo em que são ditas. */
  caption(line, base) {
    const text = line.text
    const chunks = []
    let start = 0
    const LIMIT = 74
    while (start < text.length) {
      let end = text.length
      if (end - start > LIMIT) {
        const window = text.slice(start, start + LIMIT + 1)
        // de preferência depois de pontuação; senão, no último espaço
        const marks = [...window.matchAll(/[.!?;:,] /g)].map((m) => m.index + 1).filter((i) => i > 26)
        const cut = marks.length ? marks[marks.length - 1] : window.lastIndexOf(' ')
        end = start + cut
      }
      chunks.push({ from: start, to: end })
      start = end
      while (text[start] === ' ') start++
    }
    chunks.forEach((chunk, i) => {
      const t0 = base + line.starts[chunk.from] / TEMPO
      const next = chunks[i + 1]
      const t1 = next ? base + line.starts[next.from] / TEMPO : base + line.duration / TEMPO + 0.25
      this.captions.push({ t0: round(t0 - (i === 0 ? 0.05 : 0)), t1: round(t1), text: text.slice(chunk.from, chunk.to).trim() })
    })
  }

  // ---------- capítulos, abertura e fecho ----------
  /**
   * Começo de capítulo. Com cartão (o normal), ele cobre o celular por um instante e `swap` roda com a tela coberta
   * (troca de tela sem transição). `card: false` só muda o título da barra de cima.
   */
  chapter(id, swap, { card = true } = {}) {
    const titled = this.chapterInfo.filter((c) => c.title)
    const index = titled.findIndex((c) => c.id === id)
    if (index < 0) throw new Error(`Capítulo sem título: ${id}`)
    const t = this.t
    this.clear(t)
    // com cartão, a aproximação se desfaz escondida atrás dele (junto com a troca de tela); sem cartão, à vista
    if (card) this.focus(null, 1, { d: 0.04, at: t + CARD.swap })
    else this.focus(null, 1, { d: 0.5, at: t })
    if (this.chapters.length) this.chapters[this.chapters.length - 1].end = round(t)
    const entry = { id, n: index + 1, title: titled[index].title, start: round(t), hud: round(t + (card ? CARD.swap : 0)), end: null }
    this.chapters.push(entry)
    if (!card) {
      swap?.()
      return this
    }
    const node = this.node('chapter', { n: entry.n, title: entry.title })
    node.t1 = round(t + CARD.total)
    this.t = t + CARD.swap
    swap?.()
    this.t = t + CARD.total
    return this
  }

  /**
   * Abertura: cartão de título durante a primeira fala (a lista de capítulos entra no trecho `listCue`); no fim, o
   * celular sobe com a primeira tela.
   */
  intro(lineId, firstShot, { listCue }) {
    const line = this.narration[lineId]
    const duration = line.duration / TEMPO
    const t = this.t
    const base = t + 0.9
    this.audio.push({ file: line.file, start: round(base) })
    this.caption(line, base)
    const end = base + duration + 0.35
    const cue = line.text.toLowerCase().indexOf(listCue.toLowerCase())
    if (cue < 0) throw new Error(`Abertura: a fala não tem o trecho "${listCue}"`)
    const card = this.node('intro', { cover: this.cover, titles: this.chapterInfo.filter((c) => c.title).map((c) => c.title), listAt: round(base + line.starts[cue] / TEMPO - t) })
    card.t1 = round(end + 0.7)
    this.key(card, 'out', t, 0)
    this.tween(card, 'out', end, end + 0.7, 0, 1, 'io')
    this.t = end
    this.screen(firstShot, 'cut')
    this.tween(this.stage, 'o', end, end + 0.3, 0, 1, 'out')
    this.tween(this.stage, 'rise', end, end + 0.75, 1, 0, 'out4')
    this.tween(this.hud, 'o', end + 0.15, end + 0.6, 0, 1, 'out')
    this.t = end + 0.75
    return this
  }

  /** Fecho: cartão de resumo, com um item para cada trecho da fala. */
  outro(lineId, items) {
    const line = this.narration[lineId]
    const duration = line.duration / TEMPO
    const t = this.t
    this.clear(t)
    this.focus(null, 1, { d: 0.5, at: t })
    if (this.chapters.length) this.chapters[this.chapters.length - 1].end = round(t)
    const base = t + 0.9
    this.audio.push({ file: line.file, start: round(base) })
    this.caption(line, base)
    const lower = line.text.toLowerCase()
    const card = this.node('outro', {
      items: items.map((item) => {
        const index = lower.indexOf(item.cue.toLowerCase())
        if (index < 0) throw new Error(`Fecho: a fala não tem o trecho "${item.cue}"`)
        return { text: item.text, at: round(base + line.starts[index] / TEMPO - t) }
      }),
      byeAt: round(base + line.starts[lower.indexOf('bom trabalho')] / TEMPO - t),
    })
    this.tween(this.hud, 'o', t, t + 0.4, 1, 0, 'in')
    this.tween(this.stage, 'o', t + 0.2, t + 0.6, 1, 0, 'in')
    this.t = base + duration + 2.2
    card.t1 = round(this.t)
    return this
  }

  /** Linha do tempo pronta para a página de composição. */
  compile() {
    const duration = round(this.t)
    if (this.top) this.top.node.t1 ??= duration
    for (const node of this.nodes) node.t1 ??= duration
    if (this.chapters.length) this.chapters[this.chapters.length - 1].end ??= duration
    return { frame: FRAME, screen: SCREEN, rest: REST, tempo: TEMPO, duration, chapters: this.chapters, captions: this.captions, audio: this.audio, nodes: this.nodes }
  }
}
