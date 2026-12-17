import Ionicons from '@expo/vector-icons/Ionicons'
import { Image } from 'expo-image'
import { useMemo, useState } from 'react'
import { Linking, Pressable, StyleSheet, Text, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native'
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated'
import { Pressavel } from '@/components/ui'
import { entradaFade, saidaFade } from '@/lib/motion'
import { borders, colors, fonts, motion, radius, sizes, space, type } from '@/lib/theme'
import type { Coord, KmDay } from '@/lib/types'

/**
 * Mapa do trajeto de um dia (desenho do Codex), feito só com componentes do app (sem biblioteca nativa de mapa, para
 * chegar pela atualização automática, sem APK novo): os azulejos do OpenStreetMap (os mesmos do painel) por baixo e,
 * por cima, só o que o GPS registrou, em azul. Onde faltou sinal não há linha: um círculo vazado marca onde o traço
 * parou e onde voltou. Os clientes são pinos marinho com o número da ordem. É uma imagem parada: enquadra o dia
 * inteiro ou o trecho destacado; a troca entre os dois é um fade (sem zoom animado).
 */

const TILE = 256
const MIN_ZOOM = 3
/** Mesmo limite do painel ao enquadrar */
const MAX_ZOOM = 17
/** Folga entre o trajeto e a borda do mapa (dp) */
const PAD = 32
/** Distância máxima (dp) do toque até um trecho para destacá-lo */
const TOUCH = 24
/** Pontos mais perto que isto (dp) do anterior não são desenhados: na escala do mapa não aparecem e só pesariam a tela */
const MIN_STEP = 2.5
const LINE = 3
const LINE_ON = 5
/** Círculo vazado onde o GPS parou ou voltou */
const FALHA = 10
const TILE_URL = (z: number, x: number, y: number) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`
/** O OpenStreetMap pede que o app se identifique */
const TILE_HEADERS = { 'User-Agent': 'EFFEX-Trade/1.0 (app do supervisor)' }

/** Ids da ida e da volta de casa no destaque (os trechos entre clientes usam o id da abertura) */
export const HOME_OUT = 'casa-ida'
export const HOME_BACK = 'casa-volta'

/** Pino de cliente: o id da visita, a ordem no roteiro e onde fica */
export type PinoMapa = { id: string; position: number; coord: Coord }

/** O que a faixa de baixo do mapa diz: a legenda do traço, ou por que não há traço; 'roteiro': só os clientes do roteiro fixo, sem GPS */
export type LegendaMapa = 'gps' | 'semGps' | 'carregando' | 'indisponivel' | 'roteiro'

type Pt = { x: number; y: number }
/** Um pedaço do caminho do GPS, já projetado (de 0 a 1 no mundo) */
type Path = { id: string; points: Pt[] }

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

/** Web Mercator: posição no mundo de 0 a 1 (a projeção dos azulejos). */
function project([lat, lng]: Coord): Pt {
  const s = Math.sin((clamp(lat, -85, 85) * Math.PI) / 180)
  return { x: (lng + 180) / 360, y: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) }
}

/** Mistura a cor com branco (traços e pinos apagados quando um trecho está destacado: cor cheia, sem transparência sobreposta). */
function fade(hex: string, amount: number) {
  const n = parseInt(hex.slice(1), 16)
  const mix = (c: number) => Math.round(c + (255 - c) * amount)
  return `rgb(${mix((n >> 16) & 255)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`
}

type Viewport = { zoom: number; cx: number; cy: number }

/** Zoom e centro que fazem os pontos caberem no mapa. Sem pontos: Salvador. */
function fit(points: Pt[], width: number, height: number, pad = PAD, maxZoom = MAX_ZOOM): Viewport {
  if (points.length === 0) {
    const c = project([-12.97, -38.48])
    return { zoom: 11, cx: c.x, cy: c.y }
  }
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const zx = maxX > minX ? Math.log2((width - 2 * pad) / ((maxX - minX) * TILE)) : maxZoom
  const zy = maxY > minY ? Math.log2((height - 2 * pad) / ((maxY - minY) * TILE)) : maxZoom
  return { zoom: clamp(Math.min(zx, zy), MIN_ZOOM, maxZoom), cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 }
}

/** Azulejos que cobrem a área, já na posição da tela. */
function tilesOf(viewport: Viewport, width: number, height: number) {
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
  return { tiles, tileSize, toScreen }
}

/** Distância do ponto ao segmento (dp). */
function distanceToSegment(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  const t = len2 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1) : 0
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

/** Traço reto entre dois pontos da tela: uma faixa girada (pontas arredondadas que cobrem as emendas). */
function Stroke({ a, b, width, color }: { a: Pt; b: Pt; width: number; color: string }) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy) + width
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

/** Azulejos do OpenStreetMap, sem toque */
function Azulejos({ tiles, tileSize }: { tiles: { key: string; uri: string; left: number; top: number }[]; tileSize: number }) {
  return (
    <>
      {tiles.map((t) => (
        <Image
          key={t.key}
          source={{ uri: t.uri, headers: TILE_HEADERS }}
          cachePolicy="disk"
          transition={0}
          style={{ position: 'absolute', left: t.left, top: t.top, width: tileSize + 0.5, height: tileSize + 0.5 }}
        />
      ))}
    </>
  )
}

/**
 * Mapa do trajeto, na largura toda da tela. `pinos`: os clientes do dia (vêm do trajeto ou, enquanto ele carrega ou se
 * falhar, do roteiro do promotor). `data`: o trajeto, com o caminho do GPS. `legenda`: o que a faixa de baixo diz.
 */
export function RouteMap({
  pinos,
  data,
  legId = null,
  onPickLeg,
  legenda,
}: {
  pinos: PinoMapa[]
  data?: KmDay | null
  legId?: string | null
  onPickLeg?: (id: string | null) => void
  legenda: LegendaMapa
}) {
  const [width, setWidth] = useState(0)
  const height = Math.round(width * sizes.alturaMapa)
  const paths = useMemo<Path[]>(
    () => (data ? data.legs.flatMap((leg) => leg.runs.filter((r) => r.length > 0).map((run) => ({ id: leg.id, points: run.map(project) }))) : []),
    [data],
  )
  // Onde o GPS parou e voltou (as pontas dos pedaços sem sinal)
  const falhas = useMemo(() => (data ? data.legs.flatMap((leg) => leg.gaps.flatMap((g) => g.map((c) => ({ id: leg.id, at: project(c) })))) : []), [data])
  const homeAt = useMemo(() => (data?.home?.point ? project(data.home.point) : null), [data])
  const pinosAt = useMemo(() => pinos.map((p) => ({ ...p, at: project(p.coord) })), [pinos])

  // Quem participa do trecho destacado: os dois clientes (ou o cliente e a casa)
  const destaque = useMemo(() => {
    if (!legId || !data) return null
    if (legId === HOME_OUT || legId === HOME_BACK) {
      const fim = legId === HOME_OUT ? data.home?.first : data.home?.last
      return { visitas: new Set(fim ? [fim.visitId] : []), casa: true }
    }
    const leg = data.legs.find((l) => l.id === legId)
    return leg ? { visitas: new Set([leg.from.visitId, leg.to.visitId]), casa: false } : null
  }, [legId, data])

  // Enquadra o trecho destacado (o caminho dele e os dois pontos) ou o dia inteiro: caminho, clientes e casa
  const viewport = useMemo(() => {
    if (!width) return null
    if (destaque) {
      const pts = [
        ...paths.filter((p) => p.id === legId).flatMap((p) => p.points),
        ...falhas.filter((f) => f.id === legId).map((f) => f.at),
        ...pinosAt.filter((p) => destaque.visitas.has(p.id)).map((p) => p.at),
        ...(destaque.casa && homeAt ? [homeAt] : []),
      ]
      if (pts.length) return fit(pts, width, height)
    }
    return fit([...paths.flatMap((p) => p.points), ...pinosAt.map((p) => p.at), ...(homeAt ? [homeAt] : [])], width, height)
  }, [width, height, paths, falhas, pinosAt, homeAt, destaque, legId])

  // Tudo em coordenadas da tela: azulejos, traços e o que serve para achar o trecho tocado
  const drawing = useMemo(() => {
    if (!viewport) return null
    const { tiles, tileSize, toScreen } = tilesOf(viewport, width, height)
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
    if (!drawing || !onPickLeg) return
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

  const apagado = fade(colors.km.gps, 0.62)
  const pinoApagado = fade(colors.marinho, 0.6)
  const corDe = (id: string) => (!legId || id === legId ? colors.km.gps : apagado)
  // Apagados primeiro, o destacado por cima
  const ordered = drawing ? [...drawing.lines].sort((a, b) => Number(a.id === legId) - Number(b.id === legId)) : []
  const chave = legId ?? 'dia'

  return (
    <View>
      <View onLayout={onLayout} style={[estilos.mapa, { height: height || 300 }]}>
        {/* Dia inteiro ⇄ trecho: o enquadramento novo entra em fade por cima do antigo (ao abrir, nada anima) */}
        <LayoutAnimationConfig skipEntering>
          <Animated.View key={chave} entering={entradaFade} exiting={saidaFade} style={StyleSheet.absoluteFill}>
            {drawing ? (
              <Pressable
                onPress={onPress}
                disabled={!onPickLeg || paths.length === 0}
                style={estilos.preenche}
                accessibilityRole="image"
                accessibilityLabel={legId ? 'Mapa do trecho destacado' : 'Mapa do trajeto do dia'}
                accessibilityHint={onPickLeg && paths.length ? 'Toque num trecho do caminho para destacá-lo' : undefined}
              >
                <View pointerEvents="none" style={estilos.preenche}>
                  <Azulejos tiles={drawing.tiles} tileSize={drawing.tileSize} />
                  {ordered.flatMap((line, i) => {
                    const w = line.id === legId ? LINE_ON : LINE
                    const cor = corDe(line.id)
                    return line.segments.filter(([a, b]) => drawing.visible(a, b)).map(([a, b], j) => <Stroke key={`${i}-${j}`} a={a} b={b} width={w} color={cor} />)
                  })}
                  {falhas.map((f, i) => {
                    const at = drawing.toScreen(f.at)
                    return <View key={`f${i}`} style={[estilos.falha, { left: at.x - FALHA / 2, top: at.y - FALHA / 2, borderColor: corDe(f.id) }]} />
                  })}
                  {homeAt ? <PinoCasa at={drawing.toScreen(homeAt)} apagado={!!destaque && !destaque.casa} cor={pinoApagado} /> : null}
                  {pinosAt.map((p) => {
                    const at = drawing.toScreen(p.at)
                    const fora = !!destaque && !destaque.visitas.has(p.id)
                    return (
                      <View
                        key={p.id}
                        style={[
                          estilos.pino,
                          { left: at.x - sizes.pinoMapa / 2, top: at.y - sizes.pinoMapa / 2, backgroundColor: fora ? pinoApagado : colors.marinho },
                        ]}
                      >
                        <Text allowFontScaling={false} style={estilos.pinoNumero}>
                          {p.position}
                        </Text>
                      </View>
                    )
                  })}
                </View>
              </Pressable>
            ) : null}
          </Animated.View>
        </LayoutAnimationConfig>
        {legId && onPickLeg ? (
          <Pressavel onPress={() => onPickLeg(null)} accessibilityRole="button" hitSlop={space.xs} escala={motion.escala.cartao} style={estilos.verDia}>
            <Ionicons name="scan-outline" size={sizes.iconePasso} color={colors.marinho} />
            <Text style={type.rotulo}>Ver dia inteiro</Text>
          </Pressavel>
        ) : null}
        <Pressable
          onPress={() => void Linking.openURL('https://www.openstreetmap.org/copyright')}
          accessibilityRole="link"
          accessibilityLabel="Dados do mapa: © colaboradores do OpenStreetMap"
          hitSlop={space.sm}
          style={estilos.osm}
        >
          <Text allowFontScaling={false} style={estilos.osmTexto}>
            © OpenStreetMap
          </Text>
        </Pressable>
      </View>
      <FaixaLegenda legenda={legenda} casa={!!homeAt} />
    </View>
  )
}

function PinoCasa({ at, apagado, cor }: { at: Pt; apagado: boolean; cor: string }) {
  const size = sizes.pinoMapa
  return (
    <View style={[estilos.pino, { left: at.x - size / 2, top: at.y - size / 2, backgroundColor: apagado ? cor : colors.km.casa }]}>
      <Ionicons name="home" size={13} color={colors.branco} />
    </View>
  )
}

/** Faixa de baixo do mapa: a legenda (traço do GPS, clientes) ou por que o traço não aparece. */
function FaixaLegenda({ legenda, casa }: { legenda: LegendaMapa; casa: boolean }) {
  const motivo =
    legenda === 'semGps'
      ? { icone: 'navigate-outline' as const, texto: 'Sem traçado GPS' }
      : legenda === 'carregando'
        ? { icone: 'time-outline' as const, texto: 'Carregando GPS…' }
        : legenda === 'indisponivel'
          ? { icone: 'cloud-offline-outline' as const, texto: 'GPS indisponível' }
          : null
  if (legenda === 'roteiro') {
    return (
      <View style={estilos.legenda}>
        <View style={estilos.legendaItem}>
          <View style={estilos.amostraPino} />
          <Text style={type.secundario}>Clientes, com o número da ordem do roteiro</Text>
        </View>
      </View>
    )
  }
  return (
    <View style={estilos.legenda}>
      {motivo ? (
        <View style={estilos.legendaItem}>
          <Ionicons name={motivo.icone} size={sizes.iconePasso} color={colors.textoSecundario} />
          <Text style={type.secundario}>{motivo.texto}</Text>
        </View>
      ) : (
        <View style={estilos.legendaItem}>
          <View style={estilos.amostraLinha} />
          <Text style={type.secundario}>Trajeto GPS</Text>
        </View>
      )}
      <View style={estilos.legendaItem}>
        <View style={estilos.amostraPino} />
        <Text style={type.secundario}>Clientes</Text>
      </View>
      {casa ? (
        <View style={estilos.legendaItem}>
          <View style={[estilos.amostraPino, { backgroundColor: colors.km.casa }]} />
          <Text style={type.secundario}>Casa</Text>
        </View>
      ) : null}
    </View>
  )
}

/**
 * Miniatura do mapa (o atalho do trajeto no Dia do promotor): os clientes do dia como pontos marinho, ligados na ordem
 * por uma linha fina e clara (é a ordem das visitas, não o caminho do GPS).
 */
export function MiniMapa({ pontos }: { pontos: Coord[] }) {
  const lado = sizes.miniMapa
  const desenho = useMemo(() => {
    const pts = pontos.map(project)
    const vp = fit(pts, lado, lado, 14, 15)
    const { tiles, tileSize, toScreen } = tilesOf(vp, lado, lado)
    return { tiles, tileSize, pts: pts.map(toScreen) }
  }, [pontos, lado])
  const linha = fade(colors.marinho, 0.45)
  return (
    <View style={estilos.mini} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <Azulejos tiles={desenho.tiles} tileSize={desenho.tileSize} />
      {desenho.pts.slice(1).map((p, i) => (
        <Stroke key={`l${i}`} a={desenho.pts[i]!} b={p} width={2} color={linha} />
      ))}
      {desenho.pts.map((p, i) => (
        <View key={`p${i}`} style={[estilos.miniPonto, { left: p.x - 5, top: p.y - 5 }]} />
      ))}
    </View>
  )
}

const estilos = StyleSheet.create({
  mapa: { overflow: 'hidden', backgroundColor: colors.neutroSuave },
  preenche: { flex: 1 },
  pino: {
    position: 'absolute',
    width: sizes.pinoMapa,
    height: sizes.pinoMapa,
    borderRadius: sizes.pinoMapa / 2,
    borderWidth: 2,
    borderColor: colors.branco,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinoNumero: { fontFamily: fonts.bold, fontSize: 12, lineHeight: 15, color: colors.branco },
  falha: { position: 'absolute', width: FALHA, height: FALHA, borderRadius: FALHA / 2, borderWidth: 2, backgroundColor: colors.branco },
  verDia: {
    position: 'absolute',
    top: space.md,
    left: space.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs + 2,
    minHeight: 40,
    paddingHorizontal: space.md,
    borderRadius: 20,
    backgroundColor: colors.superficie,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
  },
  osm: { position: 'absolute', right: 0, bottom: 0, backgroundColor: 'rgba(255, 255, 255, 0.85)', paddingHorizontal: space.xs, borderTopLeftRadius: radius.sm },
  osmTexto: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 14, color: colors.textoSecundario },
  legenda: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.lg,
    rowGap: space.xs,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm + space.xs / 2,
    backgroundColor: colors.superficie,
    borderBottomWidth: borders.fina,
    borderBottomColor: colors.divisoria,
  },
  legendaItem: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  amostraLinha: { width: 22, height: LINE, borderRadius: LINE / 2, backgroundColor: colors.km.gps },
  amostraPino: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.marinho },
  mini: { width: sizes.miniMapa, height: sizes.miniMapa, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.neutroSuave },
  miniPonto: { position: 'absolute', width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: colors.branco, backgroundColor: colors.marinho },
})
