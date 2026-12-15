import { useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Path, Rect } from 'react-native-svg'
import { etiqueta } from '@/components/marca'
import { AbasSublinhadas, ToastHost } from '@/components/ui'
import { ContestScreen } from '@/features/contests/ContestScreen'
import { JustificationScreen } from '@/features/justifications/JustificationScreen'
import { usePendentesGestao } from '@/features/supervisor/pendentesGestao'
import { RequestsScreen } from '@/features/supervisor/RequestsScreen'
import { entradaFade } from '@/lib/motion'
import { colors, sizes, space, type } from '@/lib/theme'

type Section = 'liberacoes' | 'justificativas' | 'contestacoes'
const SECTIONS: Section[] = ['liberacoes', 'justificativas', 'contestacoes']
const secaoValida = (s: string | undefined): s is Section => !!s && (SECTIONS as string[]).includes(s)

/**
 * Aba Gestão do supervisor: o que ele decide no dia a dia (liberações e alertas, justificativas e contestações de
 * fotos). Tem topo próprio (o título grande e a etiqueta da marca) e, logo abaixo, as abas sublinhadas. Trocar de parte
 * é como trocar de aba: nada desliza, a parte nova só entra em fade curto. Ao abrir a tela, nada anima.
 */
export default function Gestao() {
  // ?secao=justificativas abre direto numa das partes (já na primeira pintura, para não trocar em fade ao abrir)
  const { secao } = useLocalSearchParams<{ secao?: string }>()
  const [section, setSection] = useState<Section>(() => (secaoValida(secao) ? secao : 'liberacoes'))
  useEffect(() => {
    if (secaoValida(secao)) setSection(secao)
  }, [secao])
  // O que espera o supervisor em cada parte (a mesma conta do contador da aba Gestão, lá embaixo)
  const pendentes = usePendentesGestao()

  return (
    <View style={estilos.tela}>
      <TopoGestao />
      <AbasSublinhadas
        value={section}
        onChange={setSection}
        options={[
          { value: 'liberacoes', label: 'Liberações', contador: pendentes?.liberacoes },
          { value: 'justificativas', label: 'Justificativas', contador: pendentes?.justificativas },
          { value: 'contestacoes', label: 'Contestações', contador: pendentes?.contestacoes },
        ]}
      />
      {/* A parte que sai some seca (as saídas dos cards de dentro não seguram a tela antiga por cima da nova) */}
      <LayoutAnimationConfig skipEntering>
        <LayoutAnimationConfig key={section} skipExiting>
          <Animated.View entering={entradaFade} style={estilos.parte}>
            {section === 'liberacoes' ? <RequestsScreen /> : section === 'justificativas' ? <JustificationScreen /> : <ContestScreen />}
          </Animated.View>
        </LayoutAnimationConfig>
      </LayoutAnimationConfig>
      {/* Aviso rápido das decisões (justificativas e contestações) */}
      <ToastHost bottom={space.lg} />
    </View>
  )
}

/**
 * Topo da Gestão: marinho, com o canto de baixo reto (as abas encostam nele), o título grande e reto, o subtítulo e, à
 * direita, a etiqueta da marca.
 */
function TopoGestao() {
  const insets = useSafeAreaInsets()
  return (
    <View style={[estilos.topo, { paddingTop: insets.top + space.md }]}>
      <View style={estilos.topoTextos}>
        <Text style={type.tituloTopo} accessibilityRole="header">
          Gestão
        </Text>
        <Text style={[type.secundario, estilos.subtitulo]}>Revisão de atendimentos</Text>
      </View>
      <EtiquetaMarca />
    </View>
  )
}

/** Etiqueta da marca (a mesma geometria da abertura do login): corpo verde com o furo, prateleiras e caixas em marinho. */
function EtiquetaMarca() {
  const { x, y, w, h } = etiqueta.caixa
  return (
    <Svg
      width={sizes.etiquetaMarca.largura}
      height={sizes.etiquetaMarca.altura}
      viewBox={`${x} ${y} ${w} ${h}`}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Path d={etiqueta.corpo} fill={colors.verdeMarca} fillRule="evenodd" />
      {etiqueta.prateleiras.map((r, i) => (
        <Rect key={`p${i}`} x={r.x} y={r.y} width={r.w} height={r.h} rx={r.r} fill={colors.marinho} />
      ))}
      {etiqueta.caixas.map((r, i) => (
        <Rect key={`c${i}`} x={r.x} y={r.y} width={r.w} height={r.h} rx={r.r} fill={colors.marinho} />
      ))}
    </Svg>
  )
}

const estilos = StyleSheet.create({
  tela: { flex: 1, backgroundColor: colors.fundo },
  topo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.marinho,
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
  },
  topoTextos: { flex: 1, flexShrink: 1, gap: space.xs / 2 },
  subtitulo: { color: colors.sobreMarinhoTexto },
  parte: { flex: 1 },
})
