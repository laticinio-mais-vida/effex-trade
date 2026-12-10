import { effex, etiqueta, naEtiqueta, trade, type Caixa } from '../components/marca'
import { curvaFn } from '../lib/curvas'

// Contas da abertura do login (plano de motion, Fase 2A.1): onde está cada peça em cada instante. O desenho fica em
// AberturaLogin.tsx. Este arquivo não importa nada do React Native, para rodar também fora do app (prévia no
// computador). As funções marcadas com 'worklet' rodam na thread da interface, a cada quadro.
//
// Um relógio só (t, em ms, de 0 a FIM) move todas as peças. Medidas tiradas do vídeo aprovado (tela de 376 dp) e
// escaladas pela largura da tela.

/** Largura da etiqueta na imagem fixa do Android (dp). Tem de ser igual ao imageWidth do app.json. */
export const ETIQUETA_FIXA = 160

/** Linha do tempo (ms). */
export const T = {
  /** A etiqueta cresce da imagem fixa até o tamanho do vídeo */
  cresce: [0, 400],
  /** Caixas: em cima (A, B, C) e embaixo (D, E, F), da esquerda para a direita */
  caixas: [
    [400, 1000],
    [560, 1040],
    [700, 1060],
    [460, 1060],
    [620, 1090],
    [760, 1100],
  ],
  /** Salto de cada letra do EFFEX e queda das do Trade (no máximo; terminam antes de "alinha") */
  salto: 400,
  queda: 420,
  /** A etiqueta encolhe e vai para o canto */
  encolhe: [1100, 1600],
  /** As letras vão para a linha final. Cada palavra anda inteira, então as letras não se cruzam */
  alinha: [1150, 1650],
  /** "Promotoria de vendas" aparece depois que o Trade já passou por ali */
  subtitulo: [1550, 1800],
  /** A folha do login sobe */
  folha: [1650, 2100],
} as const

/** Fim da abertura: os campos são liberados aqui. */
export const FIM = 2100

const mov = curvaFn('movimento')
const saida = curvaFn('saida')
const folha = curvaFn('folha')
const empurrao = curvaFn('empurrao')

function fase(t: number, inicio: number, fim: number) {
  'worklet'
  return Math.min(1, Math.max(0, (t - inicio) / (fim - inicio)))
}

function mistura(a: number, b: number, p: number) {
  'worklet'
  return a + (b - a) * p
}

type Pose = { cx: number; cy: number; w: number }
/** Onde fica a âncora de uma palavra (x, y em dp) e quantos dp vale uma unidade dela. */
type Palavra = { x: number; y: number; s: number }
/** Como uma peça é desenhada: deslocamento do canto (dp), giro (graus) e escala sobre o tamanho base. */
export type Estado = { tx: number; ty: number; giro: number; escala: number }

// Números soltos (e não os objetos da marca, que carregam os desenhos) para as funções da thread da interface
const ETIQUETA_LARGURA = etiqueta.caixa.w
const ETIQUETA_CENTRO_X = etiqueta.caixa.x + etiqueta.caixa.w / 2
const ETIQUETA_CENTRO_Y = etiqueta.caixa.y + etiqueta.caixa.h / 2
const EFFEX_ANCORA_X = effex.ancora.x
const EFFEX_ANCORA_Y = effex.ancora.y
const NE_X = naEtiqueta.effex.x
const NE_Y = naEtiqueta.effex.y
const NE_ESCALA = naEtiqueta.effex.escala
const NT_X = naEtiqueta.trade.x
const NT_Y = naEtiqueta.trade.y
const NT_ESCALA = naEtiqueta.trade.escala

// ---------- Caixas: de fora da etiqueta (x = 120, depois da borda) até a vaga na prateleira ----------

const SAIDA_CAIXA = 120
const VAGAS = etiqueta.caixas.map((c) => c.x)

/** Quanto a caixa ainda está à direita da vaga (unidades da etiqueta). Fora da etiqueta ela some no fundo marinho. */
export function deslocamentoCaixa(t: number, indice: number) {
  'worklet'
  const [a, b] = T.caixas[indice]
  return (SAIDA_CAIXA - VAGAS[indice]) * (1 - empurrao(fase(t, a, b)))
}

/** Quando a caixa encosta na letra (a borda esquerda da caixa chega à borda direita da letra). */
function quandoEncosta(direitaDaLetra: number, indiceCaixa: number) {
  const [a, b] = T.caixas[indiceCaixa]
  const alvo = (SAIDA_CAIXA - (direitaDaLetra - 1)) / (SAIDA_CAIXA - VAGAS[indiceCaixa])
  if (alvo <= 0) return a
  let baixo = 0
  let alto = 1
  for (let i = 0; i < 30; i++) {
    const meio = (baixo + alto) / 2
    if (empurrao(meio) < alvo) baixo = meio
    else alto = meio
  }
  return a + ((baixo + alto) / 2) * (b - a)
}

// Borda direita de cada letra sobre a etiqueta e o momento em que a caixa a empurra. Não dependem da tela.
const PAD = 2
const PAD_TRADE = 20
const direitaEffex = [
  ...effex.letras.map((l) => NE_X + (l.caixa.x + l.caixa.w - PAD - EFFEX_ANCORA_X) * NE_ESCALA),
  NE_X + effex.largura * NE_ESCALA,
]
const direitaTrade = trade.letras.map((l) => NT_X + (l.pena + l.caixa.x + l.caixa.w - PAD_TRADE) * NT_ESCALA)
/** E, F, F, E, X: quando cada letra sai da prateleira de cima (empurrada pela caixa A) */
export const EMPURRAO_EFFEX = direitaEffex.map((d) => quandoEncosta(d, 0))
/** T, r, a, d, e: quando cada letra cai da prateleira de baixo (empurrada pela caixa D) */
export const EMPURRAO_TRADE = direitaTrade.map((d) => quandoEncosta(d, 3))

/** Giro (graus) no meio do salto de cada letra do EFFEX; o X, que sai primeiro, gira mais. */
const GIRO_SALTO = [-6, 5, -5, 6, -10]
/** Como cada letra do Trade pousa embaixo da etiqueta: giro (graus) e desnível (dp na tela de 376) */
const GIRO_POUSO = [-6, 5, -4, 6, -5]
const DESNIVEL_POUSO = [3, -2, 3, -3, 2]

// ---------- Cena: posições em dp para esta tela ----------

export type Cena = ReturnType<typeof montarCena>

/**
 * Posições da abertura numa tela de W x H dp. H é a tela toda, de borda a borda (é nela que o Android centra a imagem
 * fixa); `topo` é a altura da barra de status.
 */
export function montarCena(W: number, H: number, topo: number) {
  const k = W / 376
  const prop = etiqueta.caixa.h / etiqueta.caixa.w
  const margem = Math.round(46 * k)
  const topoFinal = topo + 32
  const fixa: Pose = { cx: W / 2, cy: H / 2, w: ETIQUETA_FIXA }
  const grande: Pose = { cx: W / 2, cy: H * 0.4295, w: 283.5 * k }
  const pequena = 60.5 * k
  const final: Pose = { cx: margem + pequena / 2, cy: topoFinal + (pequena * prop) / 2, w: pequena }
  const uG = grande.w / ETIQUETA_LARGURA
  const altG = grande.w * prop
  // No fim, o EFFEX tem 27 dp de maiúscula (na tela de 376) e o Trade, a mesma altura
  const sF = 0.2607 * k
  const tF = (effex.altura * sF) / trade.altura
  const linhaBase = topoFinal + 61 * k + effex.altura * sF
  const sA = NE_ESCALA * uG
  const tA = NT_ESCALA * uG
  const tinta = trade.tinta.fim - trade.tinta.inicio
  const acima: Palavra = { x: W / 2 + 23 * k - (effex.largura * sA) / 2, y: grande.cy - altG / 2 - 12 * k, s: sA }
  const abaixo: Palavra = {
    x: W / 2 + 24 * k - (tinta * tA) / 2 - trade.tinta.inicio * tA,
    y: grande.cy + altG / 2 + 22 * k + trade.altura * tA,
    s: tA,
  }
  return {
    k,
    margem,
    altura: H,
    etiqueta: { fixa, grande, final, largura: grande.w, alturaBase: altG },
    effex: { base: sF, acima, final: { x: margem, y: linhaBase, s: sF } as Palavra },
    trade: { base: tF, abaixo, final: { x: margem + 134 * k - trade.tinta.inicio * tF, y: linhaBase, s: tF } as Palavra },
    /** Topo do subtítulo e da folha do login */
    subtitulo: topoFinal + 102 * k,
    folha: Math.round(topoFinal + 190 * k),
  }
}

function poseEtiqueta(t: number, c: Cena['etiqueta']): Pose {
  'worklet'
  if (t < T.encolhe[0]) {
    const p = mov(fase(t, T.cresce[0], T.cresce[1]))
    return { cx: mistura(c.fixa.cx, c.grande.cx, p), cy: mistura(c.fixa.cy, c.grande.cy, p), w: mistura(c.fixa.w, c.grande.w, p) }
  }
  const p = mov(fase(t, T.encolhe[0], T.encolhe[1]))
  return { cx: mistura(c.grande.cx, c.final.cx, p), cy: mistura(c.grande.cy, c.final.cy, p), w: mistura(c.grande.w, c.final.w, p) }
}

/** A etiqueta (com as prateleiras e as caixas), desenhada no tamanho grande. */
export function estadoEtiqueta(t: number, c: Cena['etiqueta']): Estado {
  'worklet'
  const pose = poseEtiqueta(t, c)
  return { tx: pose.cx - c.largura / 2, ty: pose.cy - c.alturaBase / 2, giro: 0, escala: pose.w / c.largura }
}

/** Palavra apoiada na etiqueta: segue a etiqueta enquanto ela cresce. */
function sobreEtiqueta(pose: Pose, ancoraX: number, ancoraY: number, escala: number): Palavra {
  'worklet'
  const u = pose.w / ETIQUETA_LARGURA
  return { x: pose.cx + (ancoraX - ETIQUETA_CENTRO_X) * u, y: pose.cy + (ancoraY - ETIQUETA_CENTRO_Y) * u, s: escala * u }
}

function entre(a: Palavra, b: Palavra, p: number): Palavra {
  'worklet'
  return { x: mistura(a.x, b.x, p), y: mistura(a.y, b.y, p), s: mistura(a.s, b.s, p) }
}

/** Peça desenhada no tamanho base (caixa x base), posicionada pelo centro. */
function posicionar(p: Palavra, ancoraX: number, ancoraY: number, caixa: Caixa, base: number, giro: number): Estado {
  'worklet'
  const cx = p.x + (caixa.x + caixa.w / 2 - ancoraX) * p.s
  const cy = p.y + (caixa.y + caixa.h / 2 - ancoraY) * p.s
  return { tx: cx - (caixa.w * base) / 2, ty: cy - (caixa.h * base) / 2, giro, escala: p.s / base }
}

/** E, F, F, E (0 a 3) e X (4): na prateleira, saltando para cima da etiqueta, e depois na linha final. */
export function estadoLetraEffex(t: number, c: Cena, indice: number, caixa: Caixa): Estado {
  'worklet'
  const empurrou = EMPURRAO_EFFEX[indice]
  let p: Palavra
  let giro = 0
  if (t < empurrou) {
    p = sobreEtiqueta(poseEtiqueta(t, c.etiqueta), NE_X, NE_Y, NE_ESCALA)
  } else if (t < T.alinha[0]) {
    const salto = Math.min(T.salto, T.alinha[0] - empurrou)
    const q = saida(fase(t, empurrou, empurrou + salto))
    p = entre(sobreEtiqueta(c.etiqueta.grande, NE_X, NE_Y, NE_ESCALA), c.effex.acima, q)
    giro = GIRO_SALTO[indice] * Math.sin(Math.PI * q)
  } else {
    p = entre(c.effex.acima, c.effex.final, mov(fase(t, T.alinha[0], T.alinha[1])))
  }
  return posicionar(p, EFFEX_ANCORA_X, EFFEX_ANCORA_Y, caixa, c.effex.base, giro)
}

/** A diagonal do X é creme sobre a etiqueta (verde no verde sumiria) e fica verde quando sai dela. */
export function verdeX(t: number) {
  'worklet'
  const empurrou = EMPURRAO_EFFEX[4]
  return fase(t, empurrou + 80, empurrou + 280)
}

/** T, r, a, d, e: na prateleira, caindo para baixo da etiqueta, e depois ao lado do EFFEX. */
export function estadoLetraTrade(t: number, c: Cena, indice: number, pena: number, caixa: Caixa): Estado {
  'worklet'
  const empurrou = EMPURRAO_TRADE[indice]
  const desnivel = DESNIVEL_POUSO[indice] * c.k
  let p: Palavra
  let giro = 0
  if (t < empurrou) {
    p = sobreEtiqueta(poseEtiqueta(t, c.etiqueta), NT_X, NT_Y, NT_ESCALA)
  } else if (t < T.alinha[0]) {
    const queda = Math.min(T.queda, T.alinha[0] - empurrou)
    const q = mov(fase(t, empurrou, empurrou + queda))
    const r = entre(sobreEtiqueta(c.etiqueta.grande, NT_X, NT_Y, NT_ESCALA), c.trade.abaixo, q)
    p = { x: r.x, y: r.y + desnivel * q, s: r.s }
    giro = GIRO_POUSO[indice] * q
  } else {
    const q = mov(fase(t, T.alinha[0], T.alinha[1]))
    const r = entre(c.trade.abaixo, c.trade.final, q)
    p = { x: r.x, y: r.y + desnivel * (1 - q), s: r.s }
    giro = GIRO_POUSO[indice] * (1 - q)
  }
  // A letra é desenhada a partir da própria pena: a âncora da palavra fica "pena" unidades à esquerda
  return posicionar(p, -pena, 0, caixa, c.trade.base, giro)
}

/** Creme sobre a etiqueta, verde depois que cai. */
export function verdeTrade(t: number, indice: number) {
  'worklet'
  const empurrou = EMPURRAO_TRADE[indice]
  return fase(t, empurrou + 120, empurrou + 320)
}

export function opacidadeSubtitulo(t: number) {
  'worklet'
  return saida(fase(t, T.subtitulo[0], T.subtitulo[1]))
}

/** A folha fica fora da tela até a marca chegar ao canto; depois sobe. */
export function deslocamentoFolha(t: number, c: Cena) {
  'worklet'
  return (c.altura - c.folha + 24) * (1 - folha(fase(t, T.folha[0], T.folha[1])))
}
