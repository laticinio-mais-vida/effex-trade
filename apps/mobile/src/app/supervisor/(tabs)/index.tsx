import { useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated'
import { AbasSublinhadas, ToastHost, TopoMarca } from '@/components/ui'
import { ContestScreen } from '@/features/contests/ContestScreen'
import { JustificationScreen } from '@/features/justifications/JustificationScreen'
import { usePendentesGestao } from '@/features/supervisor/pendentesGestao'
import { RequestsScreen } from '@/features/supervisor/RequestsScreen'
import { TemposScreen } from '@/features/supervisor/TemposScreen'
import { entradaFade } from '@/lib/motion'
import { colors, space } from '@/lib/theme'

type Section = 'liberacoes' | 'justificativas' | 'contestacoes' | 'tempos'
const SECTIONS: Section[] = ['liberacoes', 'justificativas', 'contestacoes', 'tempos']
const secaoValida = (s: string | undefined): s is Section => !!s && (SECTIONS as string[]).includes(s)

/**
 * Aba Gestão do supervisor: o que ele decide no dia a dia (liberações e alertas, justificativas e contestações de
 * fotos) e os tempos da equipe fora da média, que antes tinham aba própria. Tem topo próprio (o título grande e a
 * etiqueta da marca) e, logo abaixo, as abas sublinhadas, que rolam de lado por serem quatro. Trocar de parte é como
 * trocar de aba: nada desliza, a parte nova só entra em fade curto. Ao abrir a tela, nada anima.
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
      <TopoMarca titulo="Gestão" subtitulo="Revisão de atendimentos" />
      <AbasSublinhadas
        value={section}
        onChange={setSection}
        options={[
          { value: 'liberacoes', label: 'Liberações', contador: pendentes?.liberacoes },
          { value: 'justificativas', label: 'Justificativas', contador: pendentes?.justificativas },
          { value: 'contestacoes', label: 'Contestações', contador: pendentes?.contestacoes },
          { value: 'tempos', label: 'Tempos', contador: pendentes?.tempos },
        ]}
      />
      {/* A parte que sai some seca (as saídas dos cards de dentro não seguram a tela antiga por cima da nova) */}
      <LayoutAnimationConfig skipEntering>
        <LayoutAnimationConfig key={section} skipExiting>
          <Animated.View entering={entradaFade} style={estilos.parte}>
            {section === 'liberacoes' ? (
              <RequestsScreen />
            ) : section === 'justificativas' ? (
              <JustificationScreen />
            ) : section === 'contestacoes' ? (
              <ContestScreen />
            ) : (
              <TemposScreen />
            )}
          </Animated.View>
        </LayoutAnimationConfig>
      </LayoutAnimationConfig>
      {/* Aviso rápido das decisões (justificativas e contestações) */}
      <ToastHost bottom={space.lg} />
    </View>
  )
}

const estilos = StyleSheet.create({
  tela: { flex: 1, backgroundColor: colors.fundo },
  parte: { flex: 1 },
})
