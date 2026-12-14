import { useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated'
import { Segmented } from '@/components/ui'
import { ContestScreen } from '@/features/contests/ContestScreen'
import { JustificationScreen } from '@/features/justifications/JustificationScreen'
import { RequestsScreen } from '@/features/supervisor/RequestsScreen'
import { entradaFade } from '@/lib/motion'
import { colors, space } from '@/lib/theme'

type Section = 'liberacoes' | 'justificativas' | 'contestacoes'
const SECTIONS: Section[] = ['liberacoes', 'justificativas', 'contestacoes']
const secaoValida = (s: string | undefined): s is Section => !!s && (SECTIONS as string[]).includes(s)

/**
 * Aba Gestão do supervisor: o que ele decide no dia a dia (liberações e alertas, justificativas e contestações de
 * fotos). O seletor fica logo abaixo do topo marinho; trocar de parte é como trocar de aba: nada desliza, a parte nova
 * só entra em fade curto. Ao abrir a tela, nada anima.
 */
export default function Gestao() {
  // ?secao=justificativas abre direto numa das partes (já na primeira pintura, para não trocar em fade ao abrir)
  const { secao } = useLocalSearchParams<{ secao?: string }>()
  const [section, setSection] = useState<Section>(() => (secaoValida(secao) ? secao : 'liberacoes'))
  useEffect(() => {
    if (secaoValida(secao)) setSection(secao)
  }, [secao])

  return (
    <View style={estilos.tela}>
      <View style={estilos.seletor}>
        <Segmented
          value={section}
          onChange={setSection}
          options={[
            { value: 'liberacoes', label: 'Liberações' },
            { value: 'justificativas', label: 'Justificativas' },
            { value: 'contestacoes', label: 'Contestações' },
          ]}
        />
      </View>
      {/* A parte que sai some seca (as saídas dos cards de dentro não seguram a tela antiga por cima da nova) */}
      <LayoutAnimationConfig skipEntering>
        <LayoutAnimationConfig key={section} skipExiting>
          <Animated.View entering={entradaFade} style={estilos.parte}>
            {section === 'liberacoes' ? <RequestsScreen /> : section === 'justificativas' ? <JustificationScreen /> : <ContestScreen />}
          </Animated.View>
        </LayoutAnimationConfig>
      </LayoutAnimationConfig>
    </View>
  )
}

const estilos = StyleSheet.create({
  tela: { flex: 1, backgroundColor: colors.fundo },
  seletor: { paddingHorizontal: space.lg, paddingTop: space.lg },
  parte: { flex: 1 },
})
