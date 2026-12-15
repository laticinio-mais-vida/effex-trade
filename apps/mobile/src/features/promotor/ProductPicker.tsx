import { Image } from 'expo-image'
import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, FlatList, Modal, StyleSheet, Text, View } from 'react-native'
import { Banner, BarraFixa, BotaoTopo, Button, CheckOption, Field, TopoTela } from '@/components/ui'
import { errorMessage } from '@/lib/api'
import { useMovimento } from '@/lib/motion'
import { papi } from '@/lib/offline/promotor'
import { colors, radius, sizes, space, tabular, type } from '@/lib/theme'
import type { ProductOption } from '@/lib/types'

/**
 * Seleção dos produtos que aparecem numa foto de depois. A lista traz só os produtos que o
 * cliente compra (mix); sem mix cadastrado, a API devolve o catálogo inteiro e o app avisa.
 *
 * Tela cheia (a busca fica acima do teclado): o topo marinho com o X, a foto e a busca no campo padrão, os produtos na
 * seleção padrão do app (caixa de marcar) e, embaixo, a barra branca com quantos estão marcados e o botão. A lista é
 * virtualizada: as linhas não têm entrada animada; marcar e desmarcar só troca a caixa.
 */
export function ProductPicker({
  visible,
  visitId,
  title,
  initialSelected = [],
  previewUri,
  required,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  visible: boolean
  visitId: string
  title: string
  initialSelected?: string[]
  previewUri?: string | null
  required: boolean
  confirmLabel: string
  onConfirm: (productIds: string[]) => Promise<void>
  onClose: () => void
}) {
  const { reduzido } = useMovimento()
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [items, setItems] = useState<ProductOption[]>([])
  // Começa carregando: na primeira abertura a lista vazia não pode passar por catálogo vazio antes da busca sair
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  // Definido pela lista sem busca: nenhum produto do mix = cliente sem mix cadastrado
  const [noMix, setNoMix] = useState(false)

  useEffect(() => {
    if (!visible) return
    setSearch('')
    setDebounced('')
    setSelected(new Set(initialSelected))
    setNoMix(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 300)
    return () => clearTimeout(t)
  }, [search])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    setLoading(true)
    papi<ProductOption[]>(`/promotor/products?visitId=${encodeURIComponent(visitId)}${debounced ? `&search=${encodeURIComponent(debounced)}` : ''}`)
      .then((list) => {
        if (!cancelled) {
          setItems(list)
          setError(null)
          if (!debounced) setNoMix(list.length > 0 && list.every((p) => !p.inMix))
        }
      })
      .catch((e) => !cancelled && setError(errorMessage(e)))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [visible, visitId, debounced])

  const mixCount = useMemo(() => items.filter((p) => p.inMix).length, [items])

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const marcados = selected.size === 0 ? 'Nenhum produto marcado' : selected.size === 1 ? '1 produto marcado' : `${selected.size} produtos marcados`

  return (
    // Com movimento reduzido, a tela aparece em fade em vez de subir
    <Modal visible={visible} animationType={reduzido ? 'fade' : 'slide'} onRequestClose={onClose}>
      <View style={estilos.tela}>
        <TopoTela titulo={title} direita={<BotaoTopo icone="close" rotulo="Cancelar" onPress={onClose} />} />
        <View style={estilos.busca}>
          <View style={estilos.foto}>
            {previewUri ? <Image source={{ uri: previewUri }} style={estilos.miniatura} contentFit="cover" /> : null}
            <Text style={[type.secundario, estilos.encolhe]}>Marque todos os produtos que aparecem nesta foto.</Text>
          </View>
          <Field value={search} onChangeText={setSearch} placeholder="Buscar produto por nome, código ou marca" autoCorrect={false} accessibilityLabel="Buscar produto" />
          {noMix ? <Banner tone="warning" text="Este cliente está sem mix (compras dos últimos 2 meses no ERP): mostrando todos os produtos." /> : null}
          {error ? <Banner tone="danger" text={error} /> : null}
        </View>
        <FlatList
          data={items}
          keyExtractor={(p) => p.id}
          contentContainerStyle={estilos.lista}
          keyboardShouldPersistTaps="handled"
          // No Android o Modal não encolhe com o teclado, que cobre o botão de enviar: rolar a lista fecha o teclado
          keyboardDismissMode="on-drag"
          ListHeaderComponent={
            !debounced && !noMix && mixCount > 0 ? <Text style={[type.sobretitulo, tabular, estilos.cabecalho]}>{mixCount} produtos que este cliente compra</Text> : undefined
          }
          ListEmptyComponent={
            loading ? (
              <ActivityIndicator color={colors.marinho} style={estilos.carregando} />
            ) : error ? undefined : debounced ? (
              <Text style={[type.secundario, estilos.vazio]}>Nenhum produto encontrado para "{debounced}". Tente outra parte do nome ou o código.</Text>
            ) : (
              // Catálogo vazio: não há o que marcar, e com a sequência obrigatória a foto de depois não sai
              <Banner
                tone="warning"
                text={`Nenhum produto cadastrado para marcar. Avise o supervisor: os produtos chegam do ERP, com a sincronização dos clientes.${required ? ' Enquanto isso, cancele e use "Não consigo fazer as fotos: pedir dispensa", no fim da tela do atendimento.' : ''}`}
              />
            )
          }
          renderItem={({ item }) => (
            <CheckOption label={item.name} detail={`${item.code}${item.brand ? ` · ${item.brand}` : ''}`} checked={selected.has(item.id)} onPress={() => toggle(item.id)} />
          )}
        />
        {/* Barra de baixo: quantos estão marcados e o botão (o que falta aparece embaixo dele) */}
        <BarraFixa comTeclado linha={<Text style={[type.rotulo, tabular]}>{marcados}</Text>}>
          <Button
            title={confirmLabel}
            disabled={required && selected.size === 0}
            missing="Marque ao menos um produto"
            loading={busy}
            onPress={async () => {
              setBusy(true)
              try {
                await onConfirm([...selected])
              } finally {
                setBusy(false)
              }
            }}
          />
        </BarraFixa>
      </View>
    </Modal>
  )
}

const estilos = StyleSheet.create({
  tela: { flex: 1, backgroundColor: colors.fundo },
  busca: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.sm },
  foto: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  miniatura: { width: sizes.miniatura, height: sizes.miniatura, borderRadius: radius.sm, backgroundColor: colors.neutroSuave },
  encolhe: { flex: 1, flexShrink: 1 },
  lista: { padding: space.lg, gap: space.sm },
  cabecalho: { marginBottom: space.xs },
  carregando: { marginTop: space.xl },
  vazio: { textAlign: 'center', marginTop: space.xl },
})
