import Ionicons from '@expo/vector-icons/Ionicons'
import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, FlatList, RefreshControl, StyleSheet, Text, View, type ViewStyle } from 'react-native'
import Animated, {
  LayoutAnimationConfig,
  type CSSAnimationProperties,
  type CSSTransitionProperties,
} from 'react-native-reanimated'
import { Banner, Button, CartaoItem, DecisionPair, EmptyState, PickerSheet, PromptSheet, Row, Segmented } from '@/components/ui'
import { FilterChip } from '@/features/audit/FilterChip'
import { api, errorMessage } from '@/lib/api'
import { emitBadgesChanged } from '@/lib/events'
import { formatDate, formatDateTime } from '@/lib/format'
import { entradaBarra, entradaCheck, entradaFade, entradaRotulo, saidaBarra, saidaFade, saidaRotulo, sentir, useCascataLista, useMovimento } from '@/lib/motion'
import { borders, colors, elevated, motion, radius, sizes, space, tabular, type, type TomStatus } from '@/lib/theme'
import type { JustificationItem, JustificationList } from '@/lib/types'

type State = 'pendentes' | 'aceitas' | 'recusadas' | 'todas'
type Timing = 'todas' | 'depois' | 'no-dia'
const ALL = '__todos__'
const PAGE_SIZES = ['25', '50', '100', '200']
const MONTH_NAMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

/** Os últimos 12 meses, do atual para trás. */
function recentMonths() {
  const now = new Date()
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    return { value, label: `${MONTH_NAMES[d.getMonth()]} de ${d.getFullYear()}` }
  })
}

// Barra Recusar/Aceitar da seleção (plano de motion, 2A.4, item 6): sobe 16 dp com fade em 200 ms e sai pelo mesmo
// lado em 150 ms, curva de saída (entradaBarra/saidaBarra do motion.tsx).

// Caixa de marcar do card: o fundo fica marinho em 120 ms (a mesma da CheckOption)
const transicaoSelecao: CSSTransitionProperties<ViewStyle> = {
  transitionProperty: ['backgroundColor', 'borderColor'],
  transitionDuration: motion.duracao.toque,
  transitionTimingFunction: 'ease',
}

/** Decisão no rodapé do card: aguardando em âmbar, aceita em verde (com ✓), recusada em vermelho. */
function estadoJustificativa(item: JustificationItem): { texto: string; tom: TomStatus } {
  if (!item.review) return { texto: 'Aguardando', tom: 'pendente' }
  return item.review.decision === 'ACEITA' ? { texto: 'Aceita', tom: 'feito' } : { texto: 'Recusada', tom: 'naoFeito' }
}

/**
 * Avaliação das justificativas dos promotores da equipe: o supervisor aceita (não desconta da aderência) ou recusa
 * (desconta), uma a uma ou várias de uma vez. O supervisor escolhe quantas ver por tela. O promotor não vê a decisão.
 */
export function JustificationScreen() {
  const { reduzido } = useMovimento()
  const [state, setState] = useState<State>('pendentes')
  const [month, setMonth] = useState(ALL)
  const [promotorId, setPromotorId] = useState(ALL)
  const [reasonId, setReasonId] = useState(ALL)
  const [timing, setTiming] = useState<Timing>('todas')
  const [pageSize, setPageSize] = useState('50')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<JustificationList | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [picker, setPicker] = useState<'month' | 'promotor' | 'reason' | 'size' | null>(null)
  const [deciding, setDeciding] = useState<'ACEITA' | 'RECUSADA' | null>(null)
  const requestId = useRef(0)
  const months = useMemo(recentMonths, [])
  // Primeira abertura na sessão: as primeiras linhas sobem uma a uma
  const entrada = useCascataLista('justificativas', !loading)

  const load = useCallback(
    async (mode: 'reset' | 'refresh' | 'silent') => {
      const id = ++requestId.current
      if (mode === 'refresh') setRefreshing(true)
      try {
        const params = new URLSearchParams({ state, page: String(page), pageSize })
        if (month !== ALL) params.set('month', month)
        if (promotorId !== ALL) params.set('promotorId', promotorId)
        if (reasonId !== ALL) params.set('reasonId', reasonId)
        if (timing !== 'todas') params.set('late', String(timing === 'depois'))
        const res = await api<JustificationList>(`/supervisor/justifications?${params.toString()}`)
        if (id !== requestId.current) return
        setData(res)
        setError(null)
        // Some da seleção o que saiu da tela (decidido por outro, por exemplo)
        setSelected((prev) => prev.filter((s) => res.items.some((i) => i.id === s)))
      } catch (e) {
        if (id === requestId.current && mode !== 'silent') setError(errorMessage(e))
      } finally {
        if (id === requestId.current) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [state, month, promotorId, reasonId, timing, pageSize, page],
  )

  useEffect(() => {
    setLoading(true)
    void load('reset')
  }, [load])

  // Justificativa nova chega enquanto o supervisor está em outra aba: atualiza ao voltar
  useFocusEffect(
    useCallback(() => {
      void load('silent')
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load]),
  )

  // Mudar um filtro volta à primeira página e limpa a seleção
  function change<T>(setter: (v: T) => void) {
    return (v: T) => {
      setter(v)
      setPage(1)
      setSelected([])
    }
  }

  const items = data?.items ?? []
  const total = data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / Number(pageSize)))
  const selectable = items.filter((i) => !i.locked)
  const allSelected = selectable.length > 0 && selectable.every((i) => selected.includes(i.id))

  function toggle(item: JustificationItem) {
    if (item.locked) return
    setSelected((prev) => (prev.includes(item.id) ? prev.filter((s) => s !== item.id) : [...prev, item.id]))
  }

  async function decide(decision: 'ACEITA' | 'RECUSADA', note: string) {
    try {
      const res = await api<{ decided: number }>('/supervisor/justifications/decide', { body: { visitIds: selected, decision, note: note || undefined } })
      // A decisão vale: o retorno tátil no instante em que a API responde, junto com o aviso
      sentir.sucesso()
      setDeciding(null)
      setSelected([])
      emitBadgesChanged()
      Alert.alert(decision === 'ACEITA' ? 'Aceitas' : 'Recusadas', `${res.decided} justificativa(s) ${decision === 'ACEITA' ? 'aceita(s)' : 'recusada(s)'}.`)
      await load('reset')
    } catch (e) {
      sentir.erro()
      setDeciding(null)
      Alert.alert('Não foi possível decidir', errorMessage(e))
      await load('reset')
    }
  }

  // Filtro sem escolha: o nome do filtro, curto, como nos filtros das fotos
  const monthLabel = month === ALL ? 'Mês' : (months.find((m) => m.value === month)?.label ?? month)
  const promotorLabel = promotorId === ALL ? 'Promotor' : (data?.promotores.find((p) => p.id === promotorId)?.name ?? 'Promotor')
  const reasonLabel = reasonId === ALL ? 'Motivo' : (data?.reasons.find((r) => r.id === reasonId)?.label ?? 'Motivo')

  const header = (
    <View style={estilos.cabecalho}>
      <Segmented
        value={state}
        onChange={change(setState)}
        options={[
          { value: 'pendentes', label: 'Pendentes' },
          { value: 'aceitas', label: 'Aceitas' },
          { value: 'recusadas', label: 'Recusadas' },
          { value: 'todas', label: 'Todas' },
        ]}
      />
      <Row>
        <FilterChip label={monthLabel} active={month !== ALL} onPress={() => setPicker('month')} />
        <FilterChip label={promotorLabel} active={promotorId !== ALL} onPress={() => setPicker('promotor')} />
        <FilterChip label={reasonLabel} active={reasonId !== ALL} onPress={() => setPicker('reason')} />
        <FilterChip label={`${pageSize} por tela`} onPress={() => setPicker('size')} />
      </Row>
      <Segmented
        value={timing}
        onChange={change(setTiming)}
        options={[
          { value: 'todas', label: 'Todas' },
          { value: 'depois', label: 'Depois do dia' },
          { value: 'no-dia', label: 'No próprio dia' },
        ]}
      />
      <Text style={[type.secundario, tabular]}>{total} justificativa(s). O promotor não vê a decisão.</Text>
      {selectable.length > 0 ? (
        <View style={estilos.selecionarTodas}>
          <Button
            variant="text"
            title={allSelected ? 'Desmarcar todas desta tela' : `Selecionar todas desta tela (${selectable.length})`}
            onPress={() => setSelected(allSelected ? [] : selectable.map((i) => i.id))}
          />
        </View>
      ) : null}
      {error ? <Banner tone="danger" text={error} /> : null}
    </View>
  )

  const footer =
    items.length > 0 && pages > 1 ? (
      <View style={estilos.paginas}>
        <Button variant="text" title="Anterior" disabled={page <= 1} onPress={() => change(setPage)(page - 1)} />
        <Text style={[type.secundario, tabular]}>
          Página {page} de {pages}
        </Text>
        <Button variant="text" title="Próxima" disabled={page >= pages} onPress={() => change(setPage)(page + 1)} />
      </View>
    ) : undefined

  return (
    <View style={estilos.tela}>
      <FlatList
        data={items}
        extraData={selected}
        keyExtractor={(i) => i.id}
        contentContainerStyle={estilos.lista}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        ItemSeparatorComponent={Separador}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} colors={[colors.marinho]} />}
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator color={colors.marinho} style={estilos.carregando} />
          ) : (
            <EmptyState icone="chatbubble-outline" title={state === 'pendentes' ? 'Nenhuma justificativa esperando' : 'Nenhuma justificativa'} />
          )
        }
        renderItem={({ item, index }) => (
          <JustificationRow item={item} checked={selected.includes(item.id)} entrada={entrada(index)} onPress={() => toggle(item)} />
        )}
      />

      {/* A barra sai animando quando a seleção acaba; quando a tela inteira sai (outra parte da Gestão), sai junto */}
      <LayoutAnimationConfig skipExiting>
        {selected.length > 0 ? (
          <Animated.View entering={reduzido ? entradaFade : entradaBarra} exiting={reduzido ? saidaFade : saidaBarra} style={estilos.barra}>
            <Text style={[type.rotulo, tabular]}>{selected.length} selecionada(s)</Text>
            <DecisionPair
              negative={{ title: 'Recusar', onPress: () => setDeciding('RECUSADA') }}
              positive={{ title: 'Aceitar', onPress: () => setDeciding('ACEITA') }}
            />
          </Animated.View>
        ) : null}
      </LayoutAnimationConfig>

      <PickerSheet
        visible={picker === 'month'}
        title="Mês da visita"
        value={month}
        options={[{ value: ALL, label: 'Todos os meses' }, ...months]}
        onSelect={change(setMonth)}
        onClose={() => setPicker(null)}
      />
      <PickerSheet
        visible={picker === 'promotor'}
        title="Promotor"
        value={promotorId}
        options={[{ value: ALL, label: 'Todos os promotores' }, ...(data?.promotores ?? []).map((p) => ({ value: p.id, label: p.name }))]}
        onSelect={change(setPromotorId)}
        onClose={() => setPicker(null)}
      />
      <PickerSheet
        visible={picker === 'reason'}
        title="Motivo"
        value={reasonId}
        options={[{ value: ALL, label: 'Todos os motivos' }, ...(data?.reasons ?? []).map((r) => ({ value: r.id, label: r.label }))]}
        onSelect={change(setReasonId)}
        onClose={() => setPicker(null)}
      />
      <PickerSheet
        visible={picker === 'size'}
        title="Quantas justificativas ver por tela"
        value={pageSize}
        options={PAGE_SIZES.map((n) => ({ value: n, label: `${n} por tela` }))}
        onSelect={change(setPageSize)}
        onClose={() => setPicker(null)}
      />
      <PromptSheet
        visible={!!deciding}
        title={deciding === 'ACEITA' ? `Aceitar ${selected.length} justificativa(s)` : `Recusar ${selected.length} justificativa(s)`}
        message={
          deciding === 'ACEITA'
            ? 'A justificativa vale e não desconta da aderência do promotor.'
            : 'A justificativa não vale e desconta da aderência do promotor.'
        }
        placeholder="Observação (opcional)"
        confirmLabel={deciding === 'ACEITA' ? 'Aceitar' : 'Recusar'}
        confirmVariant={deciding === 'ACEITA' ? 'approve' : 'reject'}
        onClose={() => setDeciding(null)}
        onConfirm={(note) => (deciding ? decide(deciding, note) : undefined)}
      />
    </View>
  )
}

function Separador() {
  return <View style={estilos.separador} />
}

/** Caixa de marcar no rodapé do card (o card inteiro marca e desmarca): fica marinho e o ✓ entra crescendo de leve. */
function CaixaSelecao({ marcada }: { marcada: boolean }) {
  const { reduzido } = useMovimento()
  return (
    <Animated.View style={[estilos.selecao, transicaoSelecao, marcada && estilos.selecaoMarcada]}>
      {marcada ? (
        <Animated.View entering={reduzido ? entradaRotulo : entradaCheck} exiting={saidaRotulo}>
          <Ionicons name="checkmark" size={sizes.iconeComTexto - space.xs / 2} color={colors.branco} />
        </Animated.View>
      ) : null}
    </Animated.View>
  )
}

/**
 * Justificativa no card padrão: o balão em âmbar (a cor de Justificado no app), promotor, cliente e dia em cima, o
 * motivo, o texto do promotor e, no rodapé, a decisão e a caixa de marcar (ou o cadeado, quando foi o administrador
 * quem decidiu). Linha de lista virtualizada: nada entra animando quando ela monta na rolagem; só o ✓ e a troca do
 * rodapé animam, quando mudam com o card na tela.
 */
function JustificationRow({
  item,
  checked,
  entrada,
  onPress,
}: {
  item: JustificationItem
  checked: boolean
  entrada: CSSAnimationProperties | null
  onPress: () => void
}) {
  const r = item.review
  const estado = estadoJustificativa(item)
  const titulo = item.reason?.label ?? 'Justificativa'
  const detalhes =
    item.late || r ? (
      <View style={estilos.detalhes}>
        {item.late ? (
          <Text style={[type.secundario, tabular]}>Depois do dia{item.justifiedAt ? ` (${formatDateTime(item.justifiedAt)})` : ''}</Text>
        ) : null}
        {r ? (
          <Text style={[type.secundario, tabular]}>
            Por {r.decidedBy.name}
            {r.decidedBy.role === 'ADMIN' ? ' (administrador, não pode ser mudada)' : ''} em {formatDateTime(r.decidedAt)}
            {r.note ? ` · ${r.note}` : ''}
          </Text>
        ) : null}
      </View>
    ) : null
  return (
    <LayoutAnimationConfig skipEntering skipExiting>
      <CartaoItem
        entrada={entrada}
        icone="chatbubble-outline"
        tomIcone="ambar"
        sobre={`${item.promotor.name} · ${item.client.name} · ${formatDate(item.date)}`}
        titulo={titulo}
        descricao={item.text ? `"${item.text}"` : null}
        status={estado}
        acao={
          item.locked ? (
            <Ionicons name="lock-closed-outline" size={sizes.iconeComTexto} color={colors.textoSecundario} accessibilityLabel="Decidida pelo administrador" />
          ) : (
            <CaixaSelecao marcada={checked} />
          )
        }
        onPress={item.locked ? undefined : onPress}
        rotulo={`${item.promotor.name}, ${item.client.name}, ${formatDate(item.date)}, ${titulo}, ${estado.texto}, ${checked ? 'selecionada' : 'não selecionada'}`}
      >
        {detalhes}
      </CartaoItem>
    </LayoutAnimationConfig>
  )
}

const estilos = StyleSheet.create({
  tela: { flex: 1, backgroundColor: colors.fundo },
  lista: { padding: space.lg, paddingBottom: space.xxl + space.sm },
  separador: { height: space.sm },
  cabecalho: { gap: space.md, marginBottom: space.md },
  carregando: { marginTop: space.xxl + space.sm },
  // O link encosta na margem da lista (o toque de 48 continua)
  selecionarTodas: { alignItems: 'flex-start', marginLeft: -space.xs, marginVertical: -space.sm },
  paginas: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: space.sm,
    marginTop: space.md,
  },
  detalhes: { gap: space.xs / 2 },
  // Caixa de marcar: a mesma da CheckOption
  selecao: {
    width: sizes.icone,
    height: sizes.icone,
    borderRadius: radius.sm,
    borderWidth: borders.campo,
    borderColor: colors.bordaCampo,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selecaoMarcada: { backgroundColor: colors.marinho, borderColor: colors.marinho },
  // Barra fixa da seleção: a mesma do Atendimento (branca, cantos de cima arredondados, sombra para cima)
  barra: {
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.md,
    backgroundColor: colors.superficie,
    borderTopLeftRadius: radius.folha,
    borderTopRightRadius: radius.folha,
    ...elevated,
  },
})
