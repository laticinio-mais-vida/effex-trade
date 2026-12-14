import Ionicons from '@expo/vector-icons/Ionicons'
import { StyleSheet, type TextStyle } from 'react-native'
import Animated, { type CSSTransitionProperties } from 'react-native-reanimated'
import { Pressavel } from '@/components/ui'
import { borders, colors, motion, radius, sizes, space, type } from '@/lib/theme'

// O rótulo troca de cor junto com o fundo e a borda (160 ms, ease), como o texto do seletor
const transicaoTexto: CSSTransitionProperties<TextStyle> = {
  transitionProperty: 'color',
  transitionDuration: motion.duracao.rapida,
  transitionTimingFunction: 'ease',
}

/**
 * Filtro que abre uma lista, no desenho do seletor (Segmented): sem filtro, fundo cinza claro e texto cinza; com filtro
 * aplicado, fica como a opção escolhida do seletor (fundo branco, borda e texto marinho). Fundo, borda e texto trocam de
 * cor em 160 ms e o toque encolhe um pouco (com movimento reduzido, só a cor). 48 dp de toque.
 */
export function FilterChip({ label, active, onPress }: { label: string; active?: boolean; onPress: () => void }) {
  const cor = active ? colors.marinho : colors.textoSecundario
  return (
    <Pressavel accessibilityRole="button" accessibilityState={{ selected: !!active }} onPress={onPress} cores style={[estilos.chip, active && estilos.chipAtivo]}>
      <Animated.Text style={[type.rotulo, estilos.rotulo, transicaoTexto, { color: cor }]}>{label}</Animated.Text>
      <Ionicons name="chevron-down" size={sizes.iconeComTexto - space.xs} color={cor} />
    </Pressavel>
  )
}

const estilos = StyleSheet.create({
  // A borda existe também sem filtro (transparente), para o conteúdo não pular quando ela aparece
  chip: {
    minHeight: sizes.toque,
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: borders.campo,
    borderColor: 'transparent',
    backgroundColor: colors.neutroSuave,
  },
  chipAtivo: { backgroundColor: colors.superficie, borderColor: colors.marinho },
  rotulo: { flexShrink: 1 },
})
