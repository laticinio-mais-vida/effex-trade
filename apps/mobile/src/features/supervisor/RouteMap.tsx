import Ionicons from '@expo/vector-icons/Ionicons'
import { Image } from 'expo-image'
import { useMemo, useState, type ReactNode } from 'react'
import { Linking, Pressable, Text, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native'
import { todayLocal, visitStatusFor } from '@/lib/format'
import { borders, colors, fonts, radius, space, type } from '@/lib/theme'
import type { Coord, KmDay } from '@/lib/types'

/**
 * Mapa do trajeto de um dia, desenhado só com componentes do app (sem biblioteca nativa de mapa, para chegar pela
 * atualização automática, sem APK novo): os azulejos do OpenStreetMap (os mesmos do painel) por baixo, e por cima o
 * caminho que o GPS registrou (o km conta a rota), os trechos sem GPS, a ida e volta de casa e os pinos. É uma imagem parada:
 * enquadra o dia inteiro ou o trecho destacado (tocar num trecho no mapa ou na lista).
 */

const TILE = 256
const MIN_ZOOM = 3
/** Mesmo limite do painel ao enquadrar */
const MAX_ZOOM = 17
/** Folga entre o trajeto e a borda do mapa (dp) */
const PAD = 28
/** Distância máxima (dp) do toque até um trecho para destacá-lo */
const TOUCH = 24
/** Pontos mais perto que isto (dp) do anterior não são desenhados: na escala do mapa não aparecem e só pesariam a tela */
const MIN_STEP = 2.5
const PIN = 24
const LINE = 3
const LINE_ON = 5
const TILE_URL = (z: number, x: number, y: number) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`
/** O OpenStreetMap pede que o app se identifique */
const TILE_HEADERS = { 'User-Agent': 'EFFEX-Trade/1.0 (app do supervisor)' }

/** Ids da ida e da volta de casa no destaque (os trechos entre clientes usam o id da abertura) */
export const HOME_OUT = 'casa-ida'
export const HOME_BACK = 'casa-volta'

type Pt = { x: number; y: number }
type Kind = 'run' | 'gap' | 'home'
/** Um pedaço de linha do trajeto, já projetado (de 0 a 1 no mundo) */
type Path = { id: string; kind: Kind; points: Pt[] }

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

/** Web Mercator: posição no mundo de 0 a 1 (a projeção dos azulejos). */
function project([lat, lng]: Coord): Pt {
  const s = Math.sin((clamp(lat, -85, 85) * Math.PI) / 180)
  return { x: (lng + 180) / 360, y: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) }
}

/** Mistura a cor com branco (trechos apagados quando outro está destacado: cor cheia, sem transparência sobreposta). */
function fade(hex: string, amount: number) {
  const n = parseInt(hex.slice(1), 16)
  const mix = (c: number) => Math.round(c + (255 - c) * amount)
  return `rgb(${mix((n >> 16) & 255)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`
}

type Viewport = { zoom: number; cx: number; cy: number }

/** Zoom e centro que fazem os pontos caberem no mapa. */
function fit(points: Pt[], width: number, height: number): Viewport {
  if (points.length === 0) {
    const c = project([-12.97, -38.48])
    return { zoom: 12, cx: c.x, cy: c.y }
  }
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const zx = maxX > minX ? Math.log2((width - 2 * PAD) / ((maxX - minX) * TILE)) : MAX_ZOOM
  const zy = maxY > minY ? Math.log2((height - 2 * PAD) / ((maxY - minY) * TILE)) : MAX_ZOOM
  return { zoom: clamp(Math.min(zx, zy), MIN_ZOOM, MAX_ZOOM), cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 }
}

/** Distância do ponto ao segmento (dp). */
function distanceToSegment(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  const t = len2 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1) : 0
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

function pathsOf(data: KmDay): Path[] {
  const paths: Path[] = []
  for (const leg of data.legs) {
    for (const run of leg.runs) if (run.length > 0) paths.push({ id: leg.id, kind: 'run', points: run.map(project) })
    for (const gap of leg.gaps) paths.push({ id: leg.id, kind: 'gap', points: gap.map(project) })
  }
  // Ida e volta de casa: linha pontilhada da casa até o cliente (o km é pela rota; o desenho só liga os dois pontos).
  // Onde fica a casa só vem para o administrador.
  const home = data.home
  if (home?.point) {
    if (home.first.point) paths.push({ id: HOME_OUT, kind: 'home', points: [project(home.point), project(home.first.point)] })
    if (home.last.point) paths.push({ id: HOME_BACK, kind: 'home', points: [project(home.last.point), project(home.point)] })
  }
  return paths
}

/** Traço reto entre dois pontos da tela: uma faixa girada (cap: pontas arredondadas que cobrem as emendas). */
function Stroke({ a, b, width, color, cap = true }: { a: Pt; b: Pt; width: number; color: string; cap?: boolean }) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy) + (cap ? width : 0)
  return (
    <View
      style={{
        position: 'absolute',
        left: (a.x + b.x) / 2 - len / 2,
        top: (a.y + b.y) / 2 - width / 2,
        width: len,
        height: width,
        borderRadius: width / 2,
        backgroundColor: color,
        transform: [{ rotate: `${Math.atan2(dy, dx)}rad` }],
      }}
    />
  )
}

/** Pedaços de um traço tracejado (dash e space em dp). */
function dashes(a: Pt, b: Pt, dash: number, space: number): [Pt, Pt][] {
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  if (len === 0) return []
  const ux = (b.x - a.x) / len
  const uy = (b.y - a.y) / len
  const out: [Pt, Pt][] = []
  for (let t = 0; t < len; t += dash + space) {
    const end = Math.min(t + dash, len)
    out.push([
      { x: a.x + ux * t, y: a.y + uy * t },
      { x: a.x + ux * end, y: a.y + uy * end },
    ])
  }
  return out
}

export function RouteMap({ data, legId, onPickLeg }: { data: KmDay; legId: string | null; onPickLeg: (id: string | null) => void }) {
  const [width, setWidth] = useState(0)
  const height = Math.round(width * 0.95)
  const paths = useMemo(() => pathsOf(data), [data])
  const located = useMemo(() => data.visits.filter((v) => v.client.latitude != null && v.client.longitude != null), [data])
  const homeAt = useMemo(() => (data.home?.point ? project(data.home.point) : null), [data])
  const lunchAt = data.lunch?.latitude != null && data.lunch.longitude != null ? project([data.lunch.latitude, data.lunch.longitude]) : null
  const dayOpen = data.date === todayLocal() && !data.closedAt

  // Enquadra o trecho destacado (se tiver pontos) ou o dia inteiro: caminho, clientes e casa
  const viewport = useMemo(() => {
    if (!width) return null
    const selected = legId ? paths.filter((p) => p.id === legId).flatMap((p) => p.points) : []
    const all = [
      ...paths.flatMap((p) => p.points),
      ...located.map((v) => project([v.client.latitude!, v.client.longitude!])),
      ...(homeAt ? [homeAt] : []),
    ]
    return fit(selected.length ? selected : all, width, height)
  }, [width, height, paths, located, homeAt, legId])

  // Tudo em coordenadas da tela: azulejos, traços e o que serve para achar o trecho tocado
  const drawing = useMemo(() => {
    if (!viewport) return null
    const scale = TILE * 2 ** viewport.zoom
    const ox = viewport.cx * scale - width / 2
    const oy = viewport.cy * scale - height / 2
    const toScreen = (p: Pt): Pt => ({ x: p.x * scale - ox, y: p.y * scale - oy })

    const tz = clamp(Math.round(viewport.zoom), 0, 19)
    const n = 2 ** tz
    const tileSize = TILE * 2 ** (viewport.zoom - tz)
    const tiles: { key: string; uri: string; left: number; top: number }[] = []
    for (let tx = Math.floor(ox / tileSize); tx <= Math.floor((ox + width) / tileSize); tx++) {
      for (let ty = Math.max(0, Math.floor(oy / tileSize)); ty <= Math.min(n - 1, Math.floor((oy + height) / tileSize)); ty++) {
        tiles.push({ key: `${tz}/${tx}/${ty}`, uri: TILE_URL(tz, ((tx % n) + n) % n, ty), left: tx * tileSize - ox, top: ty * tileSize - oy })
      }
    }

    const visible = (a: Pt, b: Pt) =>
      !(Math.max(a.x, b.x) < -LINE_ON || Math.min(a.x, b.x) > width + LINE_ON || Math.max(a.y, b.y) < -LINE_ON || Math.min(a.y, b.y) > height + LINE_ON)
    const lines = paths.map((path) => {
      const pts: Pt[] = []
      for (const p of path.points.map(toScreen)) {
        const last = pts[pts.length - 1]
        if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= MIN_STEP) pts.push(p)
      }
      const end = toScreen(path.points[path.points.length - 1]!)
      if (pts.length === 1 && path.points.length > 1) pts.push(end)
      else if (pts.length > 1) pts[pts.length - 1] = end
      const segments: [Pt, Pt][] = []
      for (let i = 1; i < pts.length; i++) segments.push([pts[i - 1]!, pts[i]!])
      return { ...path, segments }
    })
    return { tiles, tileSize, lines, toScreen, visible }
  }, [viewport, width, height, paths])

  function onLayout(e: LayoutChangeEvent) {
    const w = Math.round(e.nativeEvent.layout.width)
    if (w !== width) setWidth(w)
  }

  function onPress(e: GestureResponderEvent) {
    if (!drawing) return
    // Posição do toque no mapa (o conteúdo não recebe toque, então é relativa ao próprio mapa). No navegador
    // (pré-visualização) o evento é o do mouse, sem locationX: vale o offsetX
    const n = e.nativeEvent as GestureResponderEvent['nativeEvent'] & { offsetX?: number; offsetY?: number }
    const p = { x: n.locationX ?? n.offsetX ?? NaN, y: n.locationY ?? n.offsetY ?? NaN }
    let best: { id: string; d: number } | null = null
    for (const line of drawing.lines) {
      for (const [a, b] of line.segments) {
        const d = distanceToSegment(p, a, b)
        if (d <= TOUCH && (!best || d < best.d)) best = { id: line.id, d }
      }
    }
    if (best) onPickLeg(best.id === legId ? null : best.id)
  }

  const path = colors.marinho
  const focus = colors.emAtendimento
  const faded = fade(colors.marinho, 0.7)
  const colorOf = (id: string) => (id === legId ? focus : legId ? faded : path)
  // Apagados primeiro, o destacado por cima
  const ordered = drawing ? [...drawing.lines].sort((a, b) => Number(a.id === legId) - Number(b.id === legId)) : []

  return (
    <View style={{ gap: space.sm }}>
      <View onLayout={onLayout} style={{ height: height || 300, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.neutroSuave, borderWidth: borders.fina, borderColor: colors.divisoria }}>
        {drawing ? (
          <Pressable
            onPress={onPress}
            style={{ flex: 1 }}
            accessibilityRole="image"
            accessibilityLabel="Mapa do trajeto do dia"
            accessibilityHint="Toque num trecho do caminho para destacá-lo"
          >
            <View pointerEvents="none" style={{ flex: 1 }}>
              {drawing.tiles.map((t) => (
                <Image
                  key={t.key}
                  source={{ uri: t.uri, headers: TILE_HEADERS }}
                  cachePolicy="disk"
                  transition={0}
                  style={{ position: 'absolute', left: t.left, top: t.top, width: drawing.tileSize + 0.5, height: drawing.tileSize + 0.5 }}
                />
              ))}
              {ordered.flatMap((line, i) => {
                const color = colorOf(line.id)
                const on = line.id === legId
                const w = on ? LINE_ON : LINE
                if (line.kind === 'run') {
                  return line.segments.filter(([a, b]) => drawing.visible(a, b)).map(([a, b], j) => <Stroke key={`${i}-${j}`} a={a} b={b} width={w} color={color} />)
                }
                // Sem GPS: tracejado; ida e volta de casa: pontilhado
                const [dash, gap] = line.kind === 'gap' ? [7, 6] : [0.1, 7]
                return line.segments.flatMap(([a, b], j) =>
                  dashes(a, b, dash, gap)
                    .filter(([p, q]) => drawing.visible(p, q))
                    .map(([p, q], k) => <Stroke key={`${i}-${j}-${k}`} a={p} b={q} width={line.kind === 'gap' ? w - 1 : w} color={color} cap={line.kind === 'home'} />),
                )
              })}
              {homeAt ? <HomePin at={drawing.toScreen(homeAt)} /> : null}
              {lunchAt ? <LunchPin at={drawing.toScreen(lunchAt)} /> : null}
              {located.map((v) => {
                const at = drawing.toScreen(project([v.client.latitude!, v.client.longitude!]))
                const status = visitStatusFor(v.status, dayOpen)
                const justified = v.status === 'JUSTIFICADA'
                return (
                  <View
                    key={v.id}
                    style={{
                      position: 'absolute',
                      left: at.x - PIN / 2,
                      top: at.y - PIN / 2,
                      width: PIN,
                      height: PIN,
                      borderRadius: PIN / 2,
                      borderWidth: 2,
                      borderColor: colors.branco,
                      backgroundColor: justified ? colors.pinoJustificado : status.color,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Text allowFontScaling={false} style={{ fontFamily: fonts.bold, fontSize: 11, lineHeight: 14, color: justified ? colors.marinho : colors.branco }}>
                      {v.position}
                    </Text>
                  </View>
                )
              })}
            </View>
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => void Linking.openURL('https://www.openstreetmap.org/copyright')}
          accessibilityRole="link"
          style={{ position: 'absolute', right: 0, bottom: 0, backgroundColor: 'rgba(255, 255, 255, 0.85)', paddingHorizontal: space.xs, borderTopLeftRadius: radius.sm }}
        >
          <Text allowFontScaling={false} style={{ fontFamily: fonts.regular, fontSize: 10, lineHeight: 14, color: colors.textoSecundario }}>
            © OpenStreetMap
          </Text>
        </Pressable>
      </View>
      <Legend data={data} hasHomeLines={paths.some((p) => p.kind === 'home')} />
    </View>
  )
}

function HomePin({ at }: { at: Pt }) {
  const size = PIN + 2
  return (
    <View
      style={{
        position: 'absolute',
        left: at.x - size / 2,
        top: at.y - size / 2,
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 2,
        borderColor: colors.branco,
        backgroundColor: colors.marinho,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Ionicons name="home" size={13} color={colors.branco} />
    </View>
  )
}

/** Onde o almoço começou: selo pequeno ao lado do ponto (costuma ser na loja, e o pino dela continua visível) */
function LunchPin({ at }: { at: Pt }) {
  const size = 18
  return (
    <View
      style={{
        position: 'absolute',
        left: at.x + 6,
        top: at.y - 26,
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: borders.fina,
        borderColor: colors.marinho,
        backgroundColor: colors.superficie,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text allowFontScaling={false} style={{ fontFamily: fonts.bold, fontSize: 10, lineHeight: 12, color: colors.marinho }}>
        A
      </Text>
    </View>
  )
}

/** Amostra de linha da legenda: cheia, tracejada ou pontilhada. */
function LineSample({ kind }: { kind: Kind }) {
  if (kind === 'run') return <View style={{ width: 22, height: LINE, borderRadius: LINE / 2, backgroundColor: colors.marinho }} />
  const pieces = kind === 'gap' ? [0, 1] : [0, 1, 2]
  return (
    <View style={{ width: 22, flexDirection: 'row', justifyContent: 'space-between' }}>
      {pieces.map((i) => (
        <View key={i} style={{ width: kind === 'gap' ? 8 : LINE, height: kind === 'gap' ? LINE - 1 : LINE, borderRadius: LINE / 2, backgroundColor: colors.marinho }} />
      ))}
    </View>
  )
}

function LegendItem({ sample, label }: { sample: ReactNode; label: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
      <View style={{ width: 22, alignItems: 'center' }}>{sample}</View>
      <Text style={type.secundario}>{label}</Text>
    </View>
  )
}

function Legend({ data, hasHomeLines }: { data: KmDay; hasHomeLines: boolean }) {
  const lunch = data.lunch?.latitude != null && data.lunch.longitude != null
  return (
    <View style={{ gap: space.xs }}>
      <LegendItem sample={<LineSample kind="run" />} label="Caminho registrado pelo GPS" />
      <LegendItem sample={<LineSample kind="gap" />} label="Sem GPS: rota estimada" />
      {hasHomeLines ? <LegendItem sample={<LineSample kind="home" />} label="Ida e volta de casa (km pela rota)" /> : null}
      {lunch ? (
        <LegendItem
          sample={
            <View style={{ width: 16, height: 16, borderRadius: 8, borderWidth: borders.fina, borderColor: colors.marinho, alignItems: 'center', justifyContent: 'center' }}>
              <Text allowFontScaling={false} style={{ fontFamily: fonts.bold, fontSize: 9, lineHeight: 11, color: colors.marinho }}>
                A
              </Text>
            </View>
          }
          label="Onde o almoço começou"
        />
      ) : null}
      <Text style={type.secundario}>Número no pino = ordem no roteiro. Toque num trecho no mapa ou na lista para destacar.</Text>
    </View>
  )
}
