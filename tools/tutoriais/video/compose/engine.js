/*
 * Motor do vídeo: desenha um instante da linha do tempo (window.TIMELINE, escrita por video/plan.mjs).
 *
 * Não tem relógio nem animação própria: window.renderAt(t) recebe o tempo em segundos e deixa a página exatamente como
 * aquele quadro deve ser. Quem grava (video/render.mjs) chama quadro a quadro e fotografa; por isso o mesmo t dá
 * sempre a mesma imagem.
 *
 * A linha do tempo é uma lista de "nós" (um print, um quadro de destaque, uma seta...). Cada nó vive de t0 a t1 e tem
 * trilhas: listas de [tempo, valor, curva] que dizem quanto vale cada propriedade em cada instante.
 */
;(() => {
  'use strict'
  const TL = window.TIMELINE
  const SCREEN = TL.screen
  const TAU = Math.PI * 2

  const $ = (selector, root = document) => root.querySelector(selector)
  const make = (tag, className, parent, text) => {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text != null) node.textContent = text
    parent?.appendChild(node)
    return node
  }
  const svg = (tag, attrs = {}, parent) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value)
    parent?.appendChild(node)
    return node
  }

  // ---------- curvas ----------
  const clamp01 = (p) => Math.min(1, Math.max(0, p))
  const EASE = {
    lin: (p) => p,
    out: (p) => 1 - (1 - p) ** 3,
    out4: (p) => 1 - (1 - p) ** 4,
    in: (p) => p ** 2.4,
    io: (p) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2),
  }
  /** Chegada com um leve passar do ponto (para selos e marcas de "feito"). */
  const pop = (p) => 1 + 2.1 * (p - 1) ** 3 + 1.1 * (p - 1) ** 2
  /** Quanto de [a, b] já passou em t (0 a 1). */
  const span = (t, a, b) => clamp01((t - a) / (b - a))

  for (const node of TL.nodes) for (const track of Object.values(node.tracks)) track.sort((a, b) => a[0] - b[0])

  /** Valor de uma trilha no instante t. */
  function val(node, prop, t, fallback = 0) {
    const track = node.tracks[prop]
    if (!track || !track.length) return fallback
    let i = -1
    for (let j = 0; j < track.length && track[j][0] <= t; j++) i = j
    if (i < 0) return track[0][1]
    const [t0, v0] = track[i]
    const next = track[i + 1]
    if (!next || next[2] === 'step' || typeof v0 !== 'number') return v0
    return v0 + (next[1] - v0) * EASE[next[2]](clamp01((t - t0) / (next[0] - t0)))
  }

  const only = (type) => TL.nodes.find((node) => node.type === type)
  const stage = only('stage')
  const status = only('status')
  const hud = only('hud')
  const visual = TL.nodes.filter((node) => !['stage', 'status', 'hud'].includes(node.type))

  const dom = {
    stage: $('#stage'),
    layers: $('#layers'),
    inside: $('#inside'),
    cameras: $('#cameras'),
    touches: $('#touches'),
    outside: $('#outside'),
    arrows: $('#arrows'),
    cards: $('#cards'),
    covers: $('#covers'),
    clock: $('#status .clock'),
    status: $('#status'),
    gesture: $('#gesture'),
    hud: $('#hud .in'),
    hudChapter: $('#hud .chapter'),
    hudN: $('#hud .n'),
    hudTitle: $('#hud .title'),
    fill: $('#hud .fill'),
    ticks: $('#hud .ticks'),
    caption: $('#captions p'),
    blobs: [...document.querySelectorAll('#bg .blob')],
  }

  // ---------- marca (assinatura em negativo, sem o retângulo de fundo) ----------
  let logo = null
  async function loadLogo() {
    const text = await (await fetch('/brand/marca/effex-trade-assinatura-negativo.svg')).text()
    logo = document.importNode(new DOMParser().parseFromString(text, 'image/svg+xml').documentElement, true)
    logo.querySelector('rect')?.remove()
    logo.removeAttribute('role')
    logo.style.display = 'block'
    logo.style.width = '100%'
  }

  // ---------- como cada tipo de nó vira página ----------
  const BUILD = {
    /** Um print na tela do celular. Prints altos têm cabeçalho e rodapé fixos e o miolo rola. */
    shot(node) {
      const root = make('div', 'shot')
      root.style.zIndex = node.z
      const { H, header, footer, panelTop } = node
      const sheet = panelTop != null
      if (sheet) root.classList.add('sheet')
      const image = (parent) => {
        const img = make('img', null, parent)
        img.decoding = 'sync'
        img.style.height = `${H}px`
        img.src = `/tutorial/capture/${node.img}`
        return img
      }
      let back = null
      let dimmer = null
      if (sheet) {
        // acima da folha, o próprio print (a tela de trás já escurecida); atrás da folha, enquanto ela sobe, o véu
        back = make('div', 'back', root)
        back.style.height = `${panelTop + 16}px`
        image(back)
        dimmer = make('div', 'dimmer', root)
        dimmer.style.top = `${panelTop + 16}px`
      }
      const panel = make('div', 'panel', root)
      if (sheet) panel.style.clipPath = `inset(${panelTop}px 0 0 0 round 16px 16px 0 0)`
      let scroller = null
      if (H <= SCREEN.h + 0.5) {
        image(panel)
      } else {
        const mid = make('div', 'mid', panel)
        mid.style.top = `${header}px`
        mid.style.height = `${SCREEN.h - header - footer}px`
        scroller = image(mid)
        if (header > 0) {
          const top = make('div', 'hdr', panel)
          top.style.height = `${header}px`
          image(top)
        }
        if (footer > 0) {
          const bottom = make('div', 'ftr', panel)
          bottom.style.top = `${SCREEN.h - footer}px`
          bottom.style.height = `${footer}px`
          image(bottom).style.top = `${-(H - footer)}px`
        }
      }
      const shade = make('div', 'shade', root)
      return {
        root,
        parent: dom.layers,
        update(t) {
          root.style.transform = `translate(${val(node, 'x', t)}px, ${val(node, 'y', t)}px)`
          root.style.opacity = val(node, 'o', t, 1)
          // tela que entra "de cima para baixo" (wipe): só aparece até a altura da trilha `cl`
          if (node.tracks.cl) root.style.clipPath = `inset(0 0 ${Math.max(0, SCREEN.h - val(node, 'cl', t))}px 0)`
          shade.style.opacity = val(node, 'sh', t)
          if (scroller) scroller.style.transform = `translateY(${-(header + val(node, 's', t))}px)`
          if (sheet) {
            const reveal = val(node, 'rv', t, 1)
            back.style.opacity = reveal
            dimmer.style.opacity = reveal
            panel.style.transform = `translateY(${(1 - reveal) * (SCREEN.h - panelTop)}px)`
          }
        },
      }
    },

    /** Escurece a tela, menos o retângulo em destaque. */
    dim(node) {
      const root = make('div', 'dim')
      place(root, node.rect)
      root.style.borderRadius = `${node.radius}px`
      return { root, parent: dom.inside, update: (t) => (root.style.opacity = val(node, 'o', t, 1)) }
    },

    /** Quadro de destaque. */
    box(node) {
      const root = make('div', 'box')
      place(root, node.rect)
      root.style.borderRadius = `${node.radius}px`
      return {
        root,
        parent: dom.outside,
        update(t) {
          root.style.opacity = val(node, 'o', t, 1)
          root.style.transform = `scale(${val(node, 'sc', t, 1)})`
          // brilho que respira devagar: mantém o quadro "vivo" enquanto a narração fala dele
          const breath = 0.5 - 0.5 * Math.cos(((t - node.t0) / 1.9) * TAU)
          root.style.setProperty('--halo', `${3 + 3.5 * breath}px`)
          root.style.setProperty('--brilho', (0.34 - 0.14 * breath).toFixed(3))
        },
      }
    },

    /** Etiqueta. `align` diz qual lado dela encosta no ponto (x, y). */
    label(node) {
      const root = make('div', 'label')
      if (node.n != null) make('b', 'n', root, String(node.n))
      make('span', null, root, node.text)
      root.style.left = `${node.x}px`
      root.style.top = `${node.y}px`
      // [deslocamento x, y em % do tamanho; direção de onde ela chega]
      const [px, py, dx, dy] = { bottom: [-50, -100, 0, -1], top: [-50, 0, 0, 1], left: [0, -50, 1, 0], right: [-100, -50, -1, 0] }[node.align]
      root.style.transformOrigin = `${-px}% ${-py}%`
      return {
        root,
        parent: dom.outside,
        update(t) {
          const away = val(node, 'd', t)
          root.style.opacity = val(node, 'o', t, 1)
          root.style.transform = `translate(${px}%, ${py}%) translate(${dx * 9 * away}px, ${dy * 9 * away}px) scale(${1 - 0.07 * away})`
        },
      }
    },

    /** Seta curva de (ax, ay) a (bx, by), que se desenha da cauda para a ponta. */
    arrow(node) {
      const root = svg('g', { class: 'arrow' })
      const halo = svg('path', { class: 'halo' }, root)
      const line = svg('path', { class: 'line' }, root)
      const head = svg('path', { class: 'head' }, root)
      const A = [node.ax, node.ay]
      const C = [node.cx, node.cy]
      const B = [node.bx, node.by]
      const at = (u) => [(1 - u) ** 2 * A[0] + 2 * (1 - u) * u * C[0] + u * u * B[0], (1 - u) ** 2 * A[1] + 2 * (1 - u) * u * C[1] + u * u * B[1]]
      const tangent = (u) => [(1 - u) * (C[0] - A[0]) + u * (B[0] - C[0]), (1 - u) * (C[1] - A[1]) + u * (B[1] - C[1])]
      let length = 0
      for (let i = 0, before = A; i < 24; i++) {
        const now = at((i + 1) / 24)
        length += Math.hypot(now[0] - before[0], now[1] - before[1])
        before = now
      }
      const HEAD = 12.5
      // a linha para dentro da ponta, para não aparecer pelo bico
      const stop = Math.max(0.35, 1 - (HEAD * 0.72) / length)
      const f = (n) => n.toFixed(2)
      return {
        root,
        parent: dom.arrows,
        update(t) {
          const drawn = Math.max(0.03, val(node, 'dr', t, 1))
          root.style.opacity = val(node, 'o', t, 1)
          const end = drawn * stop
          const q = [A[0] + (C[0] - A[0]) * end, A[1] + (C[1] - A[1]) * end]
          const e = at(end)
          const d = `M${f(A[0])} ${f(A[1])} Q${f(q[0])} ${f(q[1])} ${f(e[0])} ${f(e[1])}`
          halo.setAttribute('d', d)
          line.setAttribute('d', d)
          const tip = at(drawn)
          const dir = tangent(drawn)
          const norm = Math.hypot(dir[0], dir[1]) || 1
          const ux = dir[0] / norm
          const uy = dir[1] / norm
          const size = Math.min(1, drawn * 2.5)
          const bx = tip[0] - ux * HEAD * size
          const by = tip[1] - uy * HEAD * size
          const half = 7 * size
          head.setAttribute('d', `M${f(tip[0])} ${f(tip[1])} L${f(bx - uy * half)} ${f(by + ux * half)} L${f(bx + uy * half)} ${f(by - ux * half)} Z`)
        },
      }
    },

    /** Toque do dedo: o círculo chega, aperta e solta uma onda. */
    tap(node) {
      const root = make('div', node.light ? 'tap light' : 'tap')
      root.style.left = `${node.x}px`
      root.style.top = `${node.y}px`
      const ring = make('i', 'ring', root)
      const dot = make('i', 'dot', root)
      return {
        root,
        parent: dom.touches,
        update(t) {
          const p = val(node, 'p', t)
          const arrive = EASE.out(span(p, 0, 0.28))
          const press = EASE.io(span(p, 0.28, 0.42))
          const release = EASE.out(span(p, 0.42, 0.64))
          dot.style.opacity = Math.min(1, arrive * 1.3) * (1 - span(p, 0.66, 1))
          dot.style.transform = `translate(-50%, -50%) scale(${1.45 - 0.45 * arrive - 0.2 * press + 0.2 * release})`
          const wave = EASE.out(span(p, 0.4, 1))
          ring.style.opacity = p < 0.4 ? 0 : 0.8 * (1 - wave)
          ring.style.transform = `translate(-50%, -50%) scale(${0.8 + 1.5 * wave})`
        },
      }
    },

    /** Câmera do celular (simulada): visor com a foto, botão de disparo e o clarão da captura. */
    camera(node) {
      const root = make('div', 'camera')
      root.innerHTML = `
        <div class="top">
          <svg width="24" height="24" viewBox="0 0 24 24"><path d="M13.5 2 5 13.5h5.5L9.5 22 19 9.8h-5.8z" fill="#fff"/></svg>
          <span class="note"></span>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M5.5 18.5l2.1-2.1M16.4 7.6l2.1-2.1" stroke-linecap="round"/></svg>
        </div>
        <div class="finder"><img alt="" /><i class="grid"></i></div>
        <div class="modes"><span>VÍDEO</span><b>FOTO</b><span>RETRATO</span></div>
        <div class="bar">
          <i class="thumb"></i>
          <i class="shutter"><b></b></i>
          <i class="flip"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12a7.5 7.5 0 0 1 13-5.1M19.5 12a7.5 7.5 0 0 1-13 5.1"/><path d="M17.8 3.2v3.9h-3.9M6.2 20.8v-3.9h3.9"/></svg></i>
        </div>
        <div class="flash"></div>`
      $('.note', root).textContent = node.note
      const img = $('.finder img', root)
      img.decoding = 'sync'
      img.src = `/out/photos/${node.photo}`
      const button = $('.shutter b', root)
      const flash = $('.flash', root)
      return {
        root,
        parent: dom.cameras,
        update(t) {
          root.style.opacity = val(node, 'o', t, 1)
          // o enquadramento "respira" como numa mão: aproxima e balança de leve
          const u = t - node.t0
          img.style.transform = `translate(${Math.sin(u * 2.3) * 1.5}px, ${Math.cos(u * 1.7) * 1.2}px) scale(${val(node, 'zm', t, 1) + 0.012})`
          button.style.transform = `scale(${1 - 0.18 * val(node, 'pr', t)})`
          flash.style.opacity = val(node, 'fl', t)
        },
      }
    },

    /** Passagem de tempo: véu e uma faixa com o relógio ("30 minutos depois"). */
    lapse(node) {
      const root = make('div', 'lapse')
      const pill = make('div', 'pill', root)
      pill.innerHTML = `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#ff6a1f" stroke-width="2.4" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 6.8V12l3.4 2.2"/></svg>`
      make('span', null, pill, node.text)
      return {
        root,
        parent: dom.inside,
        update(t) {
          const away = val(node, 'd', t)
          root.style.opacity = val(node, 'o', t, 1)
          pill.style.transform = `translateY(${14 * away}px) scale(${1 - 0.06 * away})`
        },
      }
    },

    /** Cartão de capítulo: cobre o celular, mostra o número e o título, e sai pelo outro lado. */
    chapter(node) {
      const root = make('div', 'chapter-card')
      const sweep = make('i', 'sweep', root)
      const paper = make('div', 'paper', root)
      const kicker = make('div', 'kicker', paper, `Parte ${node.n} de ${TL.chapters.length}`)
      const num = make('div', 'num', paper, String(node.n))
      const title = make('h2', null, paper, node.title)
      const rule = make('i', 'rule', paper)
      const W = TL.frame.w
      return {
        root,
        parent: dom.cards,
        update(t) {
          const u = t - node.t0
          const left = node.t1 - t
          // entra pela direita (a faixa verde na frente), sai pela esquerda (a verde por último)
          const sweepX = W * (1 - EASE.out4(span(u, 0, 0.36))) - W * EASE.in(1 - span(left, 0, 0.34))
          const paperX = W * (1 - EASE.out4(span(u, 0.08, 0.46))) - W * EASE.in(1 - span(left, 0.1, 0.44))
          sweep.style.transform = `translateX(${sweepX}px)`
          paper.style.transform = `translateX(${paperX}px)`
          const rise = (el, from, delay) => {
            const p = EASE.out(span(u, 0.3 + delay, 0.66 + delay))
            el.style.opacity = p
            el.style.transform = `translateY(${from * (1 - p)}px)`
          }
          rise(kicker, 26, 0)
          rise(num, 34, 0.06)
          rise(title, 40, 0.12)
          rule.style.transform = `scaleX(${EASE.out4(span(u, 0.5, 1.0))})`
        },
      }
    },

    /** Abertura: marca, título e a lista do que o vídeo mostra. No fim sobe e revela o celular. */
    intro(node) {
      const root = make('div', 'cover intro')
      make('i', 'glow', root)
      const mark = make('div', 'logo', root)
      mark.appendChild(logo.cloneNode(true))
      const title = make('h1', null, root, `${node.cover.title} `)
      make('em', null, title, node.cover.accent)
      const sub = make('div', 'sub', root, node.cover.sub)
      const list = make('div', 'list', root)
      // com mais de nove capítulos, as linhas da lista ficam mais juntas (veja .cover .list .item)
      list.style.setProperty('--n', node.titles.length)
      const head = make('div', 'head', list, 'Neste vídeo')
      const items = node.titles.map((text, i) => {
        const item = make('div', 'item', list)
        make('b', null, item, String(i + 1))
        make('span', null, item, text)
        return item
      })
      return {
        root,
        parent: dom.covers,
        update(t) {
          const u = t - node.t0
          root.style.transform = `translateY(${-val(node, 'out', t) * 1660}px)`
          // o título começa no meio do quadro e sobe para dar lugar à lista
          const lift = 350 * (1 - EASE.io(span(u, node.listAt - 0.45, node.listAt + 0.25)))
          for (const el of [mark, title, sub]) el.style.transform = `translateY(${lift}px)`
          const enter = (el, at, dx) => {
            const p = EASE.out(span(u, at, at + 0.36))
            el.style.opacity = p
            el.style.transform = `translateX(${dx * (1 - p)}px)`
          }
          enter(head, node.listAt, -24)
          items.forEach((item, i) => enter(item, node.listAt + 0.1 + i * 0.05, -34))
        },
      }
    },

    /** Fecho: o resumo, um item por vez no ritmo da fala, e a despedida. */
    outro(node) {
      const root = make('div', 'cover outro')
      make('i', 'glow', root)
      const mark = make('div', 'logo', root)
      mark.appendChild(logo.cloneNode(true))
      const title = make('h1', null, root)
      title.innerHTML = 'Para <em>resumir</em>'
      const checks = make('div', 'checks', root)
      const items = node.items.map((entry) => {
        const item = make('div', 'check', checks)
        const icon = make('i', null, item)
        icon.innerHTML = `<svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#061d39" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.6 4.6L19 7.6"/></svg>`
        const text = make('span', null, item, entry.text)
        return { item, icon, text, at: entry.at }
      })
      const bye = make('div', 'bye', root)
      bye.innerHTML = 'Bom <em>trabalho!</em>'
      return {
        root,
        parent: dom.covers,
        update(t) {
          const u = t - node.t0
          root.style.opacity = EASE.out(span(u, 0, 0.5))
          const head = EASE.out(span(u, 0.2, 0.75))
          for (const el of [mark, title]) {
            el.style.opacity = head
            el.style.transform = `translateY(${30 * (1 - head)}px)`
          }
          for (const { item, icon, at } of items) {
            const p = EASE.out(span(u, at, at + 0.4))
            item.style.opacity = p
            item.style.transform = `translateX(${44 * (1 - p)}px)`
            icon.style.transform = `scale(${0.4 + 0.6 * pop(span(u, at + 0.05, at + 0.45))})`
          }
          const last = EASE.out(span(u, node.byeAt, node.byeAt + 0.5))
          bye.style.opacity = last
          bye.style.transform = `translateY(${36 * (1 - last)}px) scale(${0.96 + 0.04 * last})`
          bye.style.transformOrigin = '0 50%'
        },
      }
    },
  }

  function place(el, rect) {
    el.style.left = `${rect.x}px`
    el.style.top = `${rect.y}px`
    el.style.width = `${rect.w}px`
    el.style.height = `${rect.h}px`
  }

  // ---------- nós em uso ----------
  const views = new Map()
  const errors = []
  function view(node) {
    let made = views.get(node.id)
    if (!made) {
      made = BUILD[node.type](node)
      made.node = node
      made.attached = false
      // só entra no quadro com as imagens prontas
      made.ready = Promise.all([...made.root.querySelectorAll('img')].map((img) => img.decode().catch(() => errors.push(`imagem não abriu: ${img.src}`))))
      views.set(node.id, made)
    }
    return made
  }

  for (const chapter of TL.chapters.slice(1)) make('i', null, dom.ticks).style.left = `${(chapter.start / TL.duration) * 100}%`

  let captionText = null
  let chapterShown = null

  function draw(t) {
    // fundo: três manchas de luz que passeiam devagar
    const drift = (el, x, y, ax, ay, px, py, phase) => (el.style.transform = `translate(${x + ax * Math.sin((t / px) * TAU + phase)}px, ${y + ay * Math.cos((t / py) * TAU + phase * 1.3)}px)`)
    drift(dom.blobs[0], 210, 560, 170, 230, 37, 29, 0.4)
    drift(dom.blobs[1], 900, 1240, 180, 210, 43, 31, 2.1)
    drift(dom.blobs[2], 780, 420, 150, 170, 53, 41, 4.0)

    // celular
    dom.stage.style.transform = `translate(${val(stage, 'ox', t)}px, ${val(stage, 'oy', t) + val(stage, 'rise', t) * 240}px) scale(${val(stage, 'k', t, 1)})`
    dom.stage.style.opacity = val(stage, 'o', t, 1)

    // nós
    let top = null
    let camera = false
    for (const made of [...views.values()]) {
      const node = made.node
      const on = node.t0 <= t && t < node.t1
      if (on && !made.attached) made.parent.appendChild(made.root)
      if (!on && made.attached) made.root.remove()
      made.attached = on
      if (!on) {
        if (node.t1 < t - 4 || node.t0 > t + 6) views.delete(node.id)
        continue
      }
      made.update(t)
      if (node.type === 'camera' && val(node, 'o', t, 1) > 0.5) camera = true
      if (node.type === 'shot' && val(node, 'o', t, 1) >= 0.5 && Math.abs(val(node, 'x', t)) < SCREEN.w / 2 && val(node, 'y', t) < SCREEN.h / 2 && (!top || node.z > top.z)) top = node
    }

    // barra de status e barrinha de gestos, na cor que contrasta com o que está por baixo
    dom.clock.textContent = val(status, 'clock', t, '')
    dom.status.dataset.tone = camera ? 'light' : (top?.tone?.top ?? 'dark')
    dom.gesture.dataset.tone = camera ? 'light' : (top?.tone?.bottom ?? 'dark')

    // barra de cima
    dom.hud.style.opacity = val(hud, 'o', t, 1)
    let chapter = null
    for (const entry of TL.chapters) if (entry.hud <= t) chapter = entry
    if (chapter !== chapterShown) {
      chapterShown = chapter
      dom.hudN.textContent = chapter ? chapter.n : ''
      dom.hudTitle.textContent = chapter ? chapter.title : ''
    }
    const fresh = chapter ? EASE.out(span(t, chapter.hud, chapter.hud + 0.34)) : 0
    dom.hudChapter.style.opacity = fresh
    dom.hudChapter.style.transform = `translateY(${12 * (1 - fresh)}px)`
    dom.fill.style.transform = `scaleX(${clamp01(t / TL.duration)})`

    // legenda
    const caption = TL.captions.find((entry) => entry.t0 <= t && t < entry.t1)
    if ((caption?.text ?? '') !== captionText) {
      captionText = caption?.text ?? ''
      dom.caption.textContent = captionText
    }
    if (caption) {
      const shown = EASE.out(span(t, caption.t0, caption.t0 + 0.12))
      dom.caption.style.opacity = shown
      dom.caption.style.transform = `translateY(${6 * (1 - shown)}px)`
    }
  }

  const fontsReady = Promise.all([
    ...['400', '600', '700', 'italic 700'].map((face) => document.fonts.load(`${face} 20px "Public Sans"`, 'Aáçõ')),
    document.fonts.load('500 14px Roboto', '0'),
  ])
  const ready = Promise.all([fontsReady, loadLogo(), $('#hud .mark').decode()])

  /** Deixa a página no instante t (segundos). Só resolve com as imagens daquele quadro prontas. */
  window.renderAt = async (t) => {
    await ready
    const needed = []
    for (const node of visual) {
      if (node.t0 <= t && t < node.t1) needed.push(view(node).ready)
      else if (node.t0 > t && node.t0 < t + 1.5) view(node) // já vai abrindo o que vem logo
    }
    await Promise.all(needed)
    draw(t)
    if (errors.length) throw new Error(errors.join('; '))
    return true
  }

  /** Conferência: legendas que passam de duas linhas (o roteiro precisa quebrar a fala em blocos menores). */
  window.checkCaptions = async () => {
    await ready
    const probe = dom.caption.cloneNode()
    probe.style.cssText = 'position:absolute;visibility:hidden;left:0;top:0;width:1080px'
    dom.caption.parentNode.appendChild(probe)
    const lineHeight = parseFloat(getComputedStyle(probe).lineHeight)
    const long = []
    for (const caption of TL.captions) {
      probe.textContent = caption.text
      const lines = Math.round((probe.getBoundingClientRect().height - 16) / lineHeight)
      if (lines > 2) long.push({ t: caption.t0, lines, text: caption.text })
    }
    probe.remove()
    return long
  }

  // aberto direto no navegador: ?t=12.5 mostra aquele instante; ?play toca do começo
  const params = new URLSearchParams(location.search)
  if (params.has('t')) window.renderAt(parseFloat(params.get('t')))
  if (params.has('play')) {
    const started = performance.now() - parseFloat(params.get('play') || '0') * 1000
    const tick = () => window.renderAt(Math.min(TL.duration - 0.001, (performance.now() - started) / 1000)).then(() => requestAnimationFrame(tick))
    tick()
  }
})()
