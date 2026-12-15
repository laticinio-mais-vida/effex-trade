import { useEffect, useState } from 'react'
import { ActivityIndicator, FlatList, Modal, Pressable, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Banner, Button, Muted, styles, TextAction } from '@/components/ui'
import { errorMessage } from '@/lib/api'
import { papi } from '@/lib/offline/promotor'
import { colors, space } from '@/lib/theme'
import type { ProductOption } from '@/lib/types'

/**
 * Escolha de um produto do catálogo (foto de vencimento). O catálogo inteiro, e não só o mix: o produto vencendo pode ter
 * sido comprado há mais de 2 meses. Tela cheia com a busca no alto, como a dos produtos da foto de depois: no Android o
 * teclado cobre a parte de baixo das janelas, e numa folha inferior as opções ficariam atrás dele. Sem resultado na busca,
 * o promotor pode seguir com o nome que digitou.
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
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.fundo, paddingTop: insets.top }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: space.lg, paddingBottom: space.sm }}>
          <Text style={styles.sectionTitle}>{title}</Text>
          <TextAction title="Cancelar" onPress={onClose} />
        </View>
        <View style={{ paddingHorizontal: space.lg, gap: space.sm }}>
          <Muted>{hint}</Muted>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Buscar produto por nome ou código"
            placeholderTextColor={colors.bordaCampo}
            style={styles.input}
            autoCorrect={false}
          />
          {error ? <Banner tone="danger" text={error} /> : null}
        </View>
        <FlatList
          data={items}
          keyExtractor={(p) => p.id}
          contentContainerStyle={{ padding: space.lg, paddingBottom: insets.bottom + space.lg, gap: space.sm }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListEmptyComponent={
            loading ? (
              <ActivityIndicator color={colors.marinho} style={{ marginTop: space.xl }} />
            ) : error ? undefined : debounced ? (
              <View style={{ gap: space.md, marginTop: space.lg }}>
                <Muted style={{ textAlign: 'center' }}>Nenhum produto encontrado para "{debounced}". Tente outra parte do nome ou o código.</Muted>
                <Button title={`Usar "${debounced}" mesmo assim`} variant="secondary" onPress={() => onFreeText(debounced)} />
              </View>
            ) : (
              <Banner tone="warning" text="Nenhum produto cadastrado. Avise o supervisor: os produtos chegam do ERP, com a sincronização dos clientes." />
            )
          }
          renderItem={({ item }) => (
            <Pressable onPress={() => onPick(item)} style={styles.option} accessibilityRole="button">
              <Text style={styles.optionText}>{item.name}</Text>
              <Muted>{item.code}</Muted>
            </Pressable>
          )}
        />
      </View>
    </Modal>
  )
}
