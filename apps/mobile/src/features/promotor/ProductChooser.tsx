import { useEffect, useState } from 'react'
import { ActivityIndicator, FlatList, Modal, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Banner, BotaoTopo, Button, Field, Pressavel, TopoTela } from '@/components/ui'
import { errorMessage } from '@/lib/api'
import { useMovimento } from '@/lib/motion'
import { papi } from '@/lib/offline/promotor'
import { borders, colors, motion, radius, sizes, space, tabular, type } from '@/lib/theme'
import type { ProductOption } from '@/lib/types'

/**
 * Escolha de um produto do catálogo (foto de vencimento). O catálogo inteiro, e não só o mix: o produto vencendo pode ter
 * sido comprado há mais de 2 meses. Tela cheia com a busca no alto, como a dos produtos da foto de depois: no Android o
 * teclado cobre a parte de baixo das janelas, e numa folha inferior as opções ficariam atrás dele. Sem resultado na busca,
 * o promotor pode seguir com o nome que digitou.
 *
 * Visual: o topo marinho com o X, a busca no campo padrão e os produtos numa caixa branca, um por linha, com a linha fina
 * entre eles. A lista é virtualizada: as linhas não têm entrada animada.
 */
export function ProductChooser({
  visible,
  title,
  hint,
  onPick,
  onFreeText,
  onClose,
}: {
  visible: boolean
  title: string
  hint: string
  onPick: (product: ProductOption) => void
  onFreeText: (name: string) => void
  onClose: () => void
}) {
  const insets = useSafeAreaInsets()
  const { reduzido } = useMovimento()
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [items, setItems] = useState<ProductOption[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!visible) return
    setSearch('')
    setDebounced('')
  }, [visible])

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 300)
    return () => clearTimeout(t)
  }, [search])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    setLoading(true)
    papi<ProductOption[]>(`/promotor/products${debounced ? `?search=${encodeURIComponent(debounced)}` : ''}`)
      .then((list) => {
        if (!cancelled) {
          setItems(list)
          setError(null)
        }
      })
      .catch((e) => !cancelled && setError(errorMessage(e)))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [visible, debounced])

  return (
    // Com movimento reduzido, a tela aparece em fade em vez de subir
    <Modal visible={visible} animationType={reduzido ? 'fade' : 'slide'} onRequestClose={onClose}>
      <View style={estilos.tela}>
        <TopoTela titulo={title} direita={<BotaoTopo icone="close" rotulo="Cancelar" onPress={onClose} />} />
        <View style={estilos.busca}>
          <Text style={type.secundario}>{hint}</Text>
          <Field value={search} onChangeText={setSearch} placeholder="Buscar produto por nome ou código" autoCorrect={false} accessibilityLabel="Buscar produto" />
          {error ? <Banner tone="danger" text={error} /> : null}
        </View>
        <FlatList
          data={items}
          keyExtractor={(p) => p.id}
          contentContainerStyle={[estilos.lista, { paddingBottom: insets.bottom + space.lg }]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListEmptyComponent={
            loading ? (
              <ActivityIndicator color={colors.marinho} style={estilos.carregando} />
            ) : error ? undefined : debounced ? (
              <View style={estilos.vazio}>
                <Text style={[type.secundario, estilos.centro]}>Nenhum produto encontrado para "{debounced}". Tente outra parte do nome ou o código.</Text>
                <Button title={`Usar "${debounced}" mesmo assim`} onPress={() => onFreeText(debounced)} />
              </View>
            ) : (
              <Banner tone="warning" text="Nenhum produto cadastrado. Avise o supervisor: os produtos chegam do ERP, com a sincronização dos clientes." />
            )
          }
          renderItem={({ item, index }) => (
            <Pressavel
              onPress={() => onPick(item)}
              accessibilityRole="button"
              escala={motion.escala.cartao}
              style={[estilos.linha, index === 0 && estilos.primeira, index === items.length - 1 && estilos.ultima]}
            >
              <Text style={type.textoForte}>{item.name}</Text>
              <Text style={[type.secundario, tabular]}>{item.code}</Text>
            </Pressavel>
          )}
        />
      </View>
    </Modal>
  )
}

const estilos = StyleSheet.create({
  tela: { flex: 1, backgroundColor: colors.fundo },
  busca: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.sm },
  lista: { padding: space.lg },
  carregando: { marginTop: space.xl },
  vazio: { gap: space.md, marginTop: space.lg },
  centro: { textAlign: 'center' },
  // Linhas que formam uma caixa branca só: cada uma tem as laterais e a linha fina de cima; a primeira arredonda os
  // cantos de cima e a última fecha a caixa embaixo
  linha: {
    minHeight: sizes.linhaLista,
    justifyContent: 'center',
    gap: space.xs / 2,
    paddingHorizontal: space.md + space.xs / 2,
    paddingVertical: space.sm,
    backgroundColor: colors.superficie,
    borderColor: colors.divisoria,
    borderTopWidth: borders.fina,
    borderLeftWidth: borders.fina,
    borderRightWidth: borders.fina,
  },
  primeira: { borderTopLeftRadius: radius.cartaoAtividade, borderTopRightRadius: radius.cartaoAtividade },
  ultima: { borderBottomWidth: borders.fina, borderBottomLeftRadius: radius.cartaoAtividade, borderBottomRightRadius: radius.cartaoAtividade },
})
