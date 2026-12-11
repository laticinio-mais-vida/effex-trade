import Ionicons from '@expo/vector-icons/Ionicons'
import { StyleSheet, View, type ColorValue } from 'react-native'
import { colors, sizes } from '@/lib/theme'

type IconName = keyof typeof Ionicons.glyphMap

/**
 * Ícone de aba: contorno no estado normal; na aba ativa, preenchido (o nome sem "-outline") e com uma pílula atrás.
 * A troca é na hora: abas são vizinhas, não animam.
 */
export function tabIcon(name: IconName) {
  const filled = name.replace(/-outline$/, '') as IconName
  const active: IconName = filled in Ionicons.glyphMap ? filled : name
  return function TabBarIcon({ color, focused }: { color: ColorValue; focused: boolean; size: number }) {
    return (
      <View style={[estilos.pilula, focused && estilos.pilulaAtiva]}>
        <Ionicons name={focused ? active : name} color={color as string} size={sizes.icone} />
      </View>
    )
  }
}

/** Contador da aba: some no zero e vira "99+" acima de 99. */
export function tabBadge(n: number): number | string | undefined {
  if (n <= 0) return undefined
  return n > 99 ? '99+' : n
}

const estilos = StyleSheet.create({
  // Mais larga que a caixa do ícone (31 dp): fica centrada e passa um pouco para os lados, sem mexer no rótulo
  pilula: {
    width: sizes.pilulaAba.largura,
    height: sizes.pilulaAba.altura,
    borderRadius: sizes.pilulaAba.altura / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pilulaAtiva: { backgroundColor: colors.abaAtiva },
})
