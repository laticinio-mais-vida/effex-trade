import { View } from 'react-native'
import { CheckOption } from '@/components/ui'
import { space } from '@/lib/theme'

/**
 * Motivos de justificativa para escolher um (encerrar o roteiro e justificar dias anteriores): um embaixo do outro, na
 * seleção padrão do app (caixa de marcar; o escolhido ganha a borda marinho).
 */
export function ReasonOptions({ reasons, value, onChange }: { reasons: { id: string; label: string }[]; value: string | null; onChange: (id: string) => void }) {
  return (
    <View accessibilityRole="radiogroup" style={{ gap: space.sm }}>
      {reasons.map((r) => (
        <CheckOption key={r.id} radio label={r.label} checked={value === r.id} onPress={() => onChange(r.id)} />
      ))}
    </View>
  )
}
