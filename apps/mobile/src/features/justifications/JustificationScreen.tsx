import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, Text, View } from 'react-native'
import { Badge, Banner, Button, Card, DecisionPair, EmptyState, Muted, PickerSheet, PromptSheet, Row, Segmented, styles } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { emitBadgesChanged } from '@/lib/events'
import { QUEUED_NOTICE, sendDecision, usePendingRefs, useReloadWhenSent } from '@/lib/offline/decisions'
import { formatDate, formatDateTime } from '@/lib/format'
import { borders, colors, radius, sizes, space } from '@/lib/theme'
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

/**
 * Avaliação das justificativas dos promotores da equipe: o supervisor aceita (não desconta da aderência) ou recusa
 * (desconta), uma a uma ou várias de uma vez. O supervisor escolhe quantas ver por tela. O promotor não vê a decisão.
 */
export function JustificationScreen() {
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
  // Decisão tomada sem internet: fica guardada no celular, e a justificativa não pode ser marcada de novo até o envio
  const waiting = usePendingRefs()
  const isWaiting = (i: JustificationItem) => waiting.has(`justification:${i.id}`)
  useReloadWhenSent(useCallback(() => void load('silent'), [load]))
  const selectable = items.filter((i) => !i.locked && !isWaiting(i))
  const allSelected = selectable.length > 0 && selectable.every((i) => selected.includes(i.id))

  function toggle(item: JustificationItem) {
    if (item.locked || isWaiting(item)) return
    setSelected((prev) => (prev.includes(item.id) ? prev.filter((s) => s !== item.id) : [...prev, item.id]))
  }

  async function decide(decision: 'ACEITA' | 'RECUSADA', note: string) {
    try {
      const res = await sendDecision<{ decided: number }>(
        '/supervisor/justifications/decide',
        { body: { visitIds: selected, decision, note: note || undefined } },
        { label: `${selected.length} justificativa(s) ${decision === 'ACEITA' ? 'aceita(s)' : 'recusada(s)'}`, refs: selected.map((id) => `justification:${id}`) },
      )
      setDeciding(null)
      setSelected([])
      emitBadgesChanged()
      if (res.queued) Alert.alert('Guardado', QUEUED_NOTICE)
      else Alert.alert(decision === 'ACEITA' ? 'Aceitas' : 'Recusadas', `${res.data.decided} justificativa(s) ${decision === 'ACEITA' ? 'aceita(s)' : 'recusada(s)'}.`)
      await load('reset')
    } catch (e) {
      setDeciding(null)
      Alert.alert('Não foi possível decidir', errorMessage(e))
      await load('reset')
    }
  }

  const monthLabel = month === ALL ? 'Todos os meses' : (months.find((m) => m.value === month)?.label ?? month)
  const promotorLabel = promotorId === ALL ? 'Todos os promotores' : (data?.promotores.find((p) => p.id === promotorId)?.name ?? 'Promotor')
  const reasonLabel = reasonId === ALL ? 'Todos os motivos' : (data?.reasons.find((r) => r.id === reasonId)?.label ?? 'Motivo')

  const header = (
    <View style={{ gap: space.md, marginBottom: space.md }}>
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
        <FilterButton label={monthLabel} onPress={() => setPicker('month')} />
        <FilterButton label={promotorLabel} onPress={() => setPicker('promotor')} />
        <FilterButton label={reasonLabel} onPress={() => setPicker('reason')} />
        <FilterButton label={`${pageSize} por tela`} onPress={() => setPicker('size')} />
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
      <Muted>
        {total} justificativa(s). Aceitar não desconta da aderência do promotor; recusar desconta. O promotor não vê a decisão.
      </Muted>
      {selectable.length > 0 ? (
        <Pressable accessibilityRole="button" onPress={() => setSelected(allSelected ? [] : selectable.map((i) => i.id))}>
          <Text style={[styles.text, { color: colors.marinho, fontWeight: '600' }]}>
            {allSelected ? 'Desmarcar todas desta tela' : `Selecionar todas desta tela (${selectable.length})`}
          </Text>
        </Pressable>
      ) : null}
      {error ? <Banner tone="danger" text={error} /> : null}
    </View>
  )

  const footer =
    items.length > 0 && pages > 1 ? (
      <Row style={{ justifyContent: 'space-between', marginTop: space.md }}>
        <Button title="Anterior" variant="secondary" disabled={page <= 1} onPress={() => change(setPage)(page - 1)} />
        <Muted>
          Página {page} de {pages}
        </Muted>
        <Button title="Próxima" variant="secondary" disabled={page >= pages} onPress={() => change(setPage)(page + 1)} />
      </Row>
    ) : undefined

  return (
    <View style={{ flex: 1, backgroundColor: colors.fundo }}>
      <FlatList
        data={items}
        extraData={selected}
        keyExtractor={(i) => i.id}
        contentContainerStyle={{ padding: space.lg, paddingBottom: space.xxl * 2 }}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        ItemSeparatorComponent={() => <View style={{ height: space.sm }} />}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} colors={[colors.marinho]} />}
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator color={colors.marinho} style={{ marginTop: space.xxl + space.sm }} />
          ) : (
            <EmptyState title={state === 'pendentes' ? 'Nenhuma justificativa esperando' : 'Nenhuma justificativa'} />
          )
        }
        renderItem={({ item }) => <JustificationRow item={item} checked={selected.includes(item.id)} waiting={isWaiting(item)} onPress={() => toggle(item)} />}
      />

      {selected.length > 0 ? (
        <View style={{ padding: space.md, gap: space.sm, backgroundColor: colors.branco, borderTopWidth: borders.campo, borderColor: colors.neutroSuave }}>
          <Muted>{selected.length} selecionada(s)</Muted>
          <DecisionPair
            negative={{ title: 'Recusar', onPress: () => setDeciding('RECUSADA') }}
            positive={{ title: 'Aceitar', onPress: () => setDeciding('ACEITA') }}
          />
        </View>
      ) : null}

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

function FilterButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.xs,
        paddingHorizontal: space.md,
        paddingVertical: space.sm,
        borderRadius: radius.sm,
        borderWidth: borders.campo,
        borderColor: colors.neutroSuave,
        backgroundColor: colors.branco,
      }}
    >
      <Text style={styles.text} numberOfLines={1}>
        {label}
      </Text>
      <Ionicons name="chevron-down" size={sizes.iconeComTexto - 4} color={colors.marinho} />
    </Pressable>
  )
}

function JustificationRow({ item, checked, waiting, onPress }: { item: JustificationItem; checked: boolean; waiting: boolean; onPress: () => void }) {
  const r = item.review
  return (
    <Card onPress={onPress} style={{ flexDirection: 'row', gap: space.md, padding: space.md, ...(checked ? { borderColor: colors.marinho, borderWidth: borders.campo } : {}) }}>
      <Ionicons
        name={item.locked ? 'lock-closed-outline' : waiting ? 'time-outline' : checked ? 'checkbox' : 'square-outline'}
        size={sizes.icone}
        color={item.locked ? colors.neutroSuave : colors.marinho}
      />
      <View style={{ flex: 1, gap: space.xs }}>
        <Text style={styles.sectionTitle} numberOfLines={1}>
          {item.promotor.name}
        </Text>
        <Muted numberOfLines={1}>
          {item.client.name} · {formatDate(item.date)}
        </Muted>
        {item.reason ? <Text style={styles.optionText}>{item.reason.label}</Text> : null}
        {item.text ? <Text style={styles.text}>"{item.text}"</Text> : null}
        <Row>
          {item.late ? <Badge label={`Depois do dia${item.justifiedAt ? ` (${formatDateTime(item.justifiedAt)})` : ''}`} tone="justificado" /> : null}
          {waiting ? (
            <Badge label="Decisão aguardando envio" tone="neutro" />
          ) : r ? (
            <Badge label={r.decision === 'ACEITA' ? 'Aceita' : 'Recusada'} tone={r.decision === 'ACEITA' ? 'feito' : 'naoFeito'} />
          ) : (
            <Badge label="Aguardando" tone="neutro" />
          )}
        </Row>
        {r ? (
          <Muted>
            Por {r.decidedBy.name}
            {r.decidedBy.role === 'ADMIN' ? ' (administrador, não pode ser mudada)' : ''} em {formatDateTime(r.decidedAt)}
            {r.note ? ` · ${r.note}` : ''}
          </Muted>
        ) : null}
      </View>
    </Card>
  )
}
