import { Pressable, Text, View } from 'react-native'
import { styles } from '@/components/ui'
import { space } from '@/lib/theme'

/** Motivos de justificativa para escolher um (encerrar o roteiro e justificar dias anteriores). */
export function ReasonOptions({ reasons, value, onChange }: { reasons: { id: string; label: string }[]; value: string | null; onChange: (id: string) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
      {reasons.map((r) => (
        <Pressable
          key={r.id}
          accessibilityRole="radio"
          accessibilityState={{ selected: value === r.id }}
          onPress={() => onChange(r.id)}
          style={[styles.option, value === r.id && styles.optionActive]}
        >
          <Text style={styles.optionText}>{r.label}</Text>
        </Pressable>
      ))}
    </View>
  )
}
