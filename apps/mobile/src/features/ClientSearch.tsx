import { useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import Animated, { type CSSTransitionProperties } from 'react-native-reanimated'
import { Field, Muted, Pressavel, styles } from '@/components/ui'
import { errorMessage } from '@/lib/api'
import { placeOf } from '@/lib/format'
import { colors, motion, space, type } from '@/lib/theme'
import type { Client } from '@/lib/types'

// Lista esmaecendo enquanto a busca nova carrega (só opacidade: vale com movimento reduzido)
const transicaoBusca: CSSTransitionProperties = { transitionProperty: 'opacity', transitionDuration: motion.duracao.rapida, transitionTimingFunction: 'ease' }
/** Opacidade da lista antiga enquanto a nova busca carrega: a mesma da foto que ainda está enviando no Atendimento */
const CARREGANDO = motion.opacidadeOcupado

/**
 * Busca de clientes com atraso de digitação. Cada resultado é uma opção tocável (a mesma das folhas de escolha): o
 * escolhido fica com a borda marinho. Enquanto busca, a lista que já está na tela esmaece no lugar (nada pula); o
 * indicador só aparece quando ainda não há lista.
 */
export function ClientSearch({
  fetcher,
  onSelect,
  selectedId,
  selectedIds,
  note,
}: {
  fetcher: (search: string) => Promise<Client[]>
  onSelect: (client: Client) => void
  selectedId?: string | null
  /** Vários marcados (incluir vários clientes de uma vez): tocar de novo desmarca, quem chama decide */
  selectedIds?: string[]
  note?: (client: Client) => string | null
}) {
  const [search, setSearch] = useState('')
  const [results, setResults] = useState<Client[]>([])
  // Começa carregando: a primeira busca sai depois do atraso, e até lá não cabe o "Nenhum cliente encontrado"
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(async () => {
      setLoading(true)
      try {
        const list = await fetcher(search.trim())
        if (!cancelled) {
          setResults(list)
          setError(null)
        }
      } catch (e) {
        if (!cancelled) setError(errorMessage(e))
      } finally {
        if (!cancelled) setLoading(false)
      }
    }, 350)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search])

  return (
    <View style={estilos.busca}>
      <Field
        value={search}
        onChangeText={setSearch}
        placeholder="Nome ou cidade do cliente"
        accessibilityLabel="Buscar cliente"
        autoCorrect={false}
        returnKeyType="search"
      />
      {loading && results.length === 0 ? <ActivityIndicator color={colors.marinho} style={estilos.carregando} /> : null}
      {error ? <Text style={styles.errorSmall}>{error}</Text> : null}
      {!loading && results.length === 0 && !error ? <Muted>Nenhum cliente encontrado.</Muted> : null}
      {results.length > 0 ? (
        <Animated.View style={[estilos.resultados, transicaoBusca, { opacity: loading ? CARREGANDO : 1 }]}>
          {results.map((c) => {
            const extra = note?.(c)
            const escolhido = selectedId === c.id || !!selectedIds?.includes(c.id)
            return (
              <Pressavel
                key={c.id}
                accessibilityRole="button"
                accessibilityState={{ selected: escolhido }}
                escala={motion.escala.cartao}
                onPress={() => onSelect(c)}
                style={[styles.option, escolhido && styles.optionActive]}
              >
                <Text style={type.tituloAtividade}>{c.name}</Text>
                {c.city ? <Text style={type.secundario}>{placeOf(c)}</Text> : null}
                {extra ? <Text style={[type.rotulo, { color: colors.aviso }]}>{extra}</Text> : null}
              </Pressavel>
            )
          })}
        </Animated.View>
      ) : null}
    </View>
  )
}

const estilos = StyleSheet.create({
  busca: { gap: space.sm },
  carregando: { paddingVertical: space.sm },
  resultados: { gap: space.sm },
})
