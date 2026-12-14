import Ionicons from '@expo/vector-icons/Ionicons'
import { StyleSheet, Text, View } from 'react-native'
import Animated, { type CSSTransitionProperties } from 'react-native-reanimated'
import { Pressavel } from '@/components/ui'
import { entradaRotulo, saidaRotulo, transicaoPasso, useMovimento } from '@/lib/motion'
import { borders, colors, motion, radius, sizes, space, tabular, type } from '@/lib/theme'

type Item = { id: string; title: string; subtitle?: string | null }

// Borda do cliente que mudou de lugar e fundo da seta que trava no começo ou no fim: só cor (vale com movimento reduzido)
const transicaoBorda: CSSTransitionProperties = { transitionProperty: 'borderColor', transitionDuration: motion.duracao.padrao, transitionTimingFunction: 'ease' }
const transicaoFundo: CSSTransitionProperties = { transitionProperty: 'backgroundColor', transitionDuration: motion.duracao.rapida, transitionTimingFunction: 'ease' }

/**
 * Lista com as setas subir e descer para propor uma nova ordem. O cliente que mudou de lugar fica com a borda marinho.
 *
 * Movimento (plano 2A.4, item 5): os dois cartões trocam de lugar deslizando (200 ms, curva movimento) e o número de
 * cada um troca em fade enquanto ele anda. Com movimento reduzido, a troca é seca e fica só o fade do número.
 */
export function ReorderList({ items, order, onChange, original }: { items: Item[]; order: string[]; onChange: (order: string[]) => void; original: string[] }) {
  const { reduzido } = useMovimento()
  const byId = new Map(items.map((i) => [i.id, i]))
  const move = (index: number, delta: number) => {
    const next = [...order]
    const target = index + delta
    if (target < 0 || target >= next.length) return
    ;[next[index], next[target]] = [next[target]!, next[index]!]
    onChange(next)
  }
  return (
    <View style={estilos.lista}>
      {order.map((id, index) => {
        const item = byId.get(id)
        if (!item) return null
        const moved = original[index] !== id
        const n = index + 1
        return (
          // Fora: desliza até o lugar novo. Dentro: a borda que muda de cor.
          <Animated.View key={id} layout={reduzido ? undefined : transicaoPasso}>
            <Animated.View style={[estilos.item, moved && estilos.itemMovido, transicaoBorda]}>
              <View style={estilos.numero}>
                <Animated.View key={n} entering={entradaRotulo} exiting={saidaRotulo} style={estilos.numeroCamada}>
                  <Text style={estilos.numeroTexto}>{n}</Text>
                </Animated.View>
              </View>
              <View style={estilos.textos}>
                <Text style={type.tituloAtividade}>{item.title}</Text>
                {item.subtitle ? <Text style={type.secundario}>{item.subtitle}</Text> : null}
              </View>
              <View style={estilos.setas}>
                <Seta icone="arrow-up" rotulo={`Subir ${item.title}`} disabled={index === 0} onPress={() => move(index, -1)} />
                <Seta icone="arrow-down" rotulo={`Descer ${item.title}`} disabled={index === order.length - 1} onPress={() => move(index, 1)} />
              </View>
            </Animated.View>
          </Animated.View>
        )
      })}
    </View>
  )
}

/** Seta de 48 dp de toque com o quadrado de 36 no meio (o mesmo das ações da caixa de ferramentas). */
function Seta({ icone, rotulo, onPress, disabled }: { icone: 'arrow-up' | 'arrow-down'; rotulo: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressavel
      accessibilityRole="button"
      accessibilityLabel={rotulo}
      accessibilityState={{ disabled: !!disabled }}
      onPress={disabled ? undefined : onPress}
      ativo={!disabled}
      style={estilos.setaToque}
    >
      <Animated.View style={[estilos.seta, disabled && estilos.setaTravada, transicaoFundo]}>
        <Ionicons name={icone} size={sizes.iconeComTexto} color={disabled ? colors.desabilitadoTexto : colors.marinho} />
      </Animated.View>
    </Pressavel>
  )
}

const estilos = StyleSheet.create({
  lista: { gap: space.sm },
  // O card padrão, mais baixo; a borda de 2 do cliente que mudou de lugar encolhe o padding na mesma medida
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.superficie,
    borderRadius: radius.cartaoAtividade,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    paddingVertical: space.sm,
    paddingLeft: space.md + space.xs / 2,
    paddingRight: space.xs,
  },
  itemMovido: {
    borderWidth: borders.campo,
    borderColor: colors.marinho,
    paddingVertical: space.sm - (borders.campo - borders.fina),
    paddingLeft: space.md + space.xs / 2 - (borders.campo - borders.fina),
    paddingRight: space.xs - (borders.campo - borders.fina),
  },
  // Número em círculo (o mesmo do Meu dia); o antigo e o novo se sobrepõem no fade
  numero: {
    width: space.xxl,
    height: space.xxl,
    borderRadius: space.xxl / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.neutroSuave,
  },
  numeroCamada: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  numeroTexto: { ...type.textoForte, ...tabular, color: colors.neutro },
  textos: { flex: 1, flexShrink: 1, gap: space.xs / 2 },
  setas: { flexDirection: 'row' },
  setaToque: { width: sizes.toque, height: sizes.toque, alignItems: 'center', justifyContent: 'center' },
  seta: {
    width: sizes.iconeAcao,
    height: sizes.iconeAcao,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.acaoNeutra,
  },
  setaTravada: { backgroundColor: colors.desabilitadoFundo },
})
