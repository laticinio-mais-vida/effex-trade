import { useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated'
import { Segmented } from '@/components/ui'
import { PhotoAuditScreen } from '@/features/audit/PhotoAuditScreen'
import { VendorAuditScreen } from '@/features/audit/VendorAuditScreen'
import { entradaFade } from '@/lib/motion'
import { colors, space } from '@/lib/theme'

type Section = 'avaliar' | 'vendedores'
const SECTIONS: Section[] = ['avaliar', 'vendedores']
const secaoValida = (s: string | undefined): s is Section => !!s && (SECTIONS as string[]).includes(s)

/**
 * Aba Fotos do supervisor: avaliar as fotos e conferir as auditorias dos vendedores (as contestações ficam na aba
 * Gestão). O seletor fica logo abaixo do topo marinho; trocar de parte é como trocar de aba: nada desliza, a parte nova
 * só entra em fade curto. Ao abrir a tela, nada anima.
 */
export default function SupervisorFotos() {
  // ?secao=vendedores abre direto numa das partes (ex.: tocar num vendedor na Equipe)
  const { secao } = useLocalSearchParams<{ secao?: string }>()
  const [section, setSection] = useState<Section>(() => (secaoValida(secao) ? secao : 'avaliar'))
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
            { value: 'avaliar', label: 'Avaliar' },
            { value: 'vendedores', label: 'Vendedores' },
          ]}
        />
      </View>
      {/* A parte que sai some seca (as saídas dos cards de dentro não seguram a tela antiga por cima da nova) */}
      <LayoutAnimationConfig skipEntering>
        <LayoutAnimationConfig key={section} skipExiting>
          <Animated.View entering={entradaFade} style={estilos.parte}>
            {section === 'avaliar' ? <PhotoAuditScreen /> : <VendorAuditScreen />}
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
