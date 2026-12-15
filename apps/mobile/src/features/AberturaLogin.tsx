import { memo, type ReactNode } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated'
import Svg, { Path, Rect } from 'react-native-svg'
import { effex, etiqueta, trade, type Caixa, type Retangulo } from '@/components/marca'
import {
  deslocamentoCaixa,
  deslocamentoFolha,
  estadoEtiqueta,
  estadoLetraEffex,
  estadoLetraTrade,
  opacidadeSubtitulo,
  verdeTrade,
  verdeX,
  type Cena,
  type Estado,
} from '@/features/aberturaCena'
import { colors, fonts } from '@/lib/theme'

// Abertura do login (plano de motion, Fase 2A.1): o desenho. Conta a história do vídeo aprovado: a etiqueta da imagem
// fixa do Android cresce, as caixas chegam às prateleiras e empurram as letras (EFFEX salta para cima, Trade cai e
// fica verde), a marca vai para o canto de cima e a folha do login sobe. As contas ficam em aberturaCena.ts.

export { FIM, montarCena, type Cena } from '@/features/aberturaCena'

type Props = { t: SharedValue<number>; cena: Cena }

function transform(e: Estado) {
  'worklet'
  return [{ translateX: e.tx }, { translateY: e.ty }, { rotate: `${e.giro}deg` }, { scale: e.escala }]
}

/** A marca animada: etiqueta com as caixas, as letras e o subtítulo. Não recebe toque. */
export const MarcaAnimada = memo(function MarcaAnimada({ t, cena }: Props) {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {/* Para o leitor de tela, a marca é um título só */}
      <View
        accessible
        accessibilityRole="header"
        accessibilityLabel="EFFEX Trade"
        style={{ position: 'absolute', left: cena.margem, right: cena.margem, top: cena.subtitulo - 70 * cena.k, height: 60 * cena.k }}
      />
      <EtiquetaAnimada t={t} cena={cena} />
      {effex.letras.map((l, i) => (
        <LetraEffex key={i} t={t} cena={cena} indice={i} caixa={l.caixa}>
          <Path d={l.d} fill={colors.fundo} />
        </LetraEffex>
      ))}
      <LetraEffex t={t} cena={cena} indice={4} caixa={effex.x.caixa} verde={<Path d={effex.x.diagonal} fill={colors.verdeMarca} />}>
        <Path d={effex.x.traco} fill={colors.fundo} />
        <Path d={effex.x.diagonal} fill={colors.fundo} />
      </LetraEffex>
      {trade.letras.map((_, i) => (
        <LetraTrade key={i} t={t} cena={cena} indice={i} />
      ))}
      <Subtitulo t={t} cena={cena} />
    </View>
  )
})

function EtiquetaAnimada({ t, cena }: Props) {
  const c = cena.etiqueta
  const estilo = useAnimatedStyle(() => ({ transform: transform(estadoEtiqueta(t.get(), c)) }))
  const u = c.largura / etiqueta.caixa.w
  const { x, y, w, h } = etiqueta.caixa
  return (
    <Animated.View style={[estilos.peca, { width: c.largura, height: c.alturaBase }, estilo]}>
      <Svg width={c.largura} height={c.alturaBase} viewBox={`${x} ${y} ${w} ${h}`}>
        <Path d={etiqueta.corpo} fill={colors.verdeMarca} fillRule="evenodd" />
        {etiqueta.prateleiras.map((r, i) => (
          <Rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} rx={r.r} fill={colors.marinho} />
        ))}
      </Svg>
      {etiqueta.caixas.map((r, i) => (
        <CaixaAnimada key={i} t={t} r={r} u={u} indice={i} />
      ))}
    </Animated.View>
  )
}

/** Caixa marinho: fora da etiqueta ela some no fundo, que tem a mesma cor. */
function CaixaAnimada({ t, r, u, indice }: { t: SharedValue<number>; r: Retangulo; u: number; indice: number }) {
  const estilo = useAnimatedStyle(() => ({ transform: [{ translateX: deslocamentoCaixa(t.get(), indice) * u }] }))
  return (
    <Animated.View
      style={[
        {
          position: 'absolute',
          left: (r.x - etiqueta.caixa.x) * u,
          top: (r.y - etiqueta.caixa.y) * u,
          width: r.w * u,
          height: r.h * u,
          borderRadius: r.r * u,
          backgroundColor: colors.marinho,
        },
        estilo,
      ]}
    />
  )
}

/** Desenho da letra, em creme, com a versão verde por cima (que aparece quando a letra sai da etiqueta). */
function Letra({ caixa, base, estilo, estiloVerde, verde, children }: {
  caixa: Caixa
  base: number
  estilo: object
  estiloVerde: object
  verde?: ReactNode
  children: ReactNode
}) {
  const w = caixa.w * base
  const h = caixa.h * base
  const viewBox = `${caixa.x} ${caixa.y} ${caixa.w} ${caixa.h}`
  return (
    <Animated.View style={[estilos.peca, { width: w, height: h }, estilo]}>
      <Svg width={w} height={h} viewBox={viewBox}>
        {children}
      </Svg>
      {verde ? (
        <Animated.View style={[StyleSheet.absoluteFill, estiloVerde]}>
          <Svg width={w} height={h} viewBox={viewBox}>
            {verde}
          </Svg>
        </Animated.View>
      ) : null}
    </Animated.View>
  )
}

function LetraEffex({ t, cena, indice, caixa, verde, children }: Props & { indice: number; caixa: Caixa; verde?: ReactNode; children: ReactNode }) {
  const estilo = useAnimatedStyle(() => ({ transform: transform(estadoLetraEffex(t.get(), cena, indice, caixa)) }))
  const estiloVerde = useAnimatedStyle(() => ({ opacity: verdeX(t.get()) }))
  return (
    <Letra caixa={caixa} base={cena.effex.base} estilo={estilo} estiloVerde={estiloVerde} verde={verde}>
      {children}
    </Letra>
  )
}

function LetraTrade({ t, cena, indice }: Props & { indice: number }) {
  const { d, pena, caixa } = trade.letras[indice]
  const estilo = useAnimatedStyle(() => ({ transform: transform(estadoLetraTrade(t.get(), cena, indice, pena, caixa)) }))
  const estiloVerde = useAnimatedStyle(() => ({ opacity: verdeTrade(t.get(), indice) }))
  return (
    <Letra caixa={caixa} base={cena.trade.base} estilo={estilo} estiloVerde={estiloVerde} verde={<Path d={d} fill={colors.verdeMarca} />}>
      <Path d={d} fill={colors.fundo} />
    </Letra>
  )
}

function Subtitulo({ t, cena }: Props) {
  const estilo = useAnimatedStyle(() => ({ opacity: opacidadeSubtitulo(t.get()) }))
  return (
    <Animated.View style={[{ position: 'absolute', left: cena.margem, right: cena.margem, top: cena.subtitulo }, estilo]}>
      <Text style={estilos.subtitulo} maxFontSizeMultiplier={1.3}>
        Promotoria de vendas
      </Text>
    </Animated.View>
  )
}

/** A folha do login: fora da tela até a marca chegar ao canto; depois sobe. */
export function useEstiloFolha(t: SharedValue<number>, cena: Cena | null) {
  return useAnimatedStyle(() => ({ transform: [{ translateY: cena ? deslocamentoFolha(t.get(), cena) : 0 }] }))
}

const estilos = StyleSheet.create({
  /** Toda peça parte do canto de cima e é levada ao lugar pelo transform */
  peca: { position: 'absolute', left: 0, top: 0 },
  subtitulo: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 20, color: colors.sobreMarinhoTexto },
})
