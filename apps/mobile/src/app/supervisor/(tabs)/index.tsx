import { useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { Segmented } from '@/components/ui'
import { ContestScreen } from '@/features/contests/ContestScreen'
import { JustificationScreen } from '@/features/justifications/JustificationScreen'
import { RequestsScreen } from '@/features/supervisor/RequestsScreen'
import { colors, space } from '@/lib/theme'

type Section = 'liberacoes' | 'justificativas' | 'contestacoes'
const SECTIONS: Section[] = ['liberacoes', 'justificativas', 'contestacoes']

/** Aba Gestão do supervisor: o que ele decide no dia a dia (liberações e alertas, justificativas e contestações de fotos). */
export default function Gestao() {
  // ?secao=justificativas abre direto numa das partes
  const { secao } = useLocalSearchParams<{ secao?: string }>()
  const [section, setSection] = useState<Section>('liberacoes')
  useEffect(() => {
    if (secao && (SECTIONS as string[]).includes(secao)) setSection(secao as Section)
  }, [secao])

  return (
    <View style={{ flex: 1, backgroundColor: colors.fundo }}>
      <View style={{ paddingHorizontal: space.lg, paddingTop: space.md }}>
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
      {section === 'liberacoes' ? <RequestsScreen /> : section === 'justificativas' ? <JustificationScreen /> : <ContestScreen />}
    </View>
  )
}
