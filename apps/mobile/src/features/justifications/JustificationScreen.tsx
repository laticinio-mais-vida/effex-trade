import Ionicons from '@expo/vector-icons/Ionicons'
import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, FlatList, RefreshControl, StyleSheet, Text, View, type ViewStyle } from 'react-native'
import Animated, { LayoutAnimationConfig, type CSSAnimationProperties, type CSSTransitionProperties } from 'react-native-reanimated'
import {
  Banner,
  BotaoContorno,
  Button,
  CampoEscolha,
  CartaoItem,
  DecisionPair,
  EmptyState,
  PickerSheet,
  Pressavel,
  PromptSheet,
  Segmented,
  Sheet,
  showToast,
  TextAction,
} from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { emitBadgesChanged } from '@/lib/events'
import { formatDate, formatDiaHora } from '@/lib/format'
import { entradaCheck, entradaRotulo, saidaRotulo, sentir, useCascataLista, useMovimento } from '@/lib/motion'
import { QUEUED_NOTICE, sendDecision, usePendingRefs, useReloadWhenSent } from '@/lib/offline/decisions'
import { borders, colors, coresStatus, elevated, motion, radius, sizes, space, tabular, type, type TomStatus } from '@/lib/theme'
import type { JustificationItem, JustificationList } from '@/lib/types'

type State = 'pendentes' | 'aceitas' | 'recusadas' | 'todas'
type Timing = 'todas' | 'depois' | 'no-dia'
type Filtros = { month: string; promotorId: string; reasonId: string; timing: Timing; pageSize: string }
const ALL = '__todos__'
const PAGE_SIZES = ['25', '50', '100', '200']
const SEM_FILTROS: Filtros = { month: ALL, promotorId: ALL, reasonId: ALL, timing: 'todas', pageSize: '50' }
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

/** "1 pendente", "3 pendentes" */
function plural(n: number, um: string, varios: string) {
  return `${n} ${n === 1 ? um : varios}`
}

/** A contagem que vira o título da lista, em cada estado */
const CONTAGEM: Record<State, [string, string]> = {
  pendentes: ['pendente', 'pendentes'],
  aceitas: ['aceita', 'aceitas'],
  recusadas: ['recusada', 'recusadas'],
  todas: ['justificativa', 'justificativas'],
}

/** Quantos filtros estão ligados (quantas ver por tela não conta) */
function filtrosLigados(f: Filtros) {
  return [f.month !== ALL, f.promotorId !== ALL, f.reasonId !== ALL, f.timing !== 'todas'].filter(Boolean).length
}

// Caixa de marcar do card: o fundo fica marinho em 120 ms (a mesma da CheckOption)
const transicaoSelecao: CSSTransitionProperties<ViewStyle> = {
  transitionProperty: ['backgroundColor', 'borderColor'],
  transitionDuration: motion.duracao.toque,
  transitionTimingFunction: 'ease',
}

/** Decisão no rodapé do card: aguardando em âmbar, aceita em verde (com ✓), recusada em vermelho. */
function estadoJustificativa(item: JustificationItem, waiting = false): { texto: string; tom: TomStatus } {
  if (waiting) return { texto: 'Decisão aguardando envio', tom: 'neutro' }
  if (!item.review) return { texto: 'Aguardando', tom: 'pendente' }
  return item.review.decision === 'ACEITA' ? { texto: 'Aceita', tom: 'feito' } : { texto: 'Recusada', tom: 'naoFeito' }
}

/**
 * Avaliação das justificativas dos promotores da equipe: o supervisor aceita (não desconta da aderência) ou recusa
 * (desconta), uma a uma ou várias de uma vez. Em cima, o estado e a contagem; os filtros ficam numa folha. Tocar num
 * card liga o modo de seleção já com ele marcado; a barra de baixo decide os marcados. O promotor não vê a decisão.
 */
export function JustificationScreen() {
  const [state, setState] = useState<State>('pendentes')
  const [filtros, setFiltros] = useState<Filtros>(SEM_FILTROS)
  const [page, setPage] = useState(1)
  const [data, setData] = useState<JustificationList | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selecionando, setSelecionando] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [folhaFiltros, setFolhaFiltros] = useState(false)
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
        const params = new URLSearchParams({ state, page: String(page), pageSize: filtros.pageSize })
        if (filtros.month !== ALL) params.set('month', filtros.month)
        if (filtros.promotorId !== ALL) params.set('promotorId', filtros.promotorId)
        if (filtros.reasonId !== ALL) params.set('reasonId', filtros.reasonId)
        if (filtros.timing !== 'todas') params.set('late', String(filtros.timing === 'depois'))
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
    [state, filtros, page],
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

  const items = data?.items ?? []
  const total = data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / Number(filtros.pageSize)))
  // Decisão tomada sem internet: fica guardada no celular, e a justificativa não pode ser marcada de novo até o envio
  const waiting = usePendingRefs()
  const isWaiting = (i: JustificationItem) => waiting.has(`justification:${i.id}`)
  useReloadWhenSent(useCallback(() => void load('silent'), [load]))
  const selectable = items.filter((i) => !i.locked && !isWaiting(i))
  const allSelected = selectable.length > 0 && selectable.every((i) => selected.includes(i.id))
  const ligados = filtrosLigados(filtros)

  // Trocar o estado, os filtros ou a página volta à primeira página (menos a própria página) e limpa a seleção
  function trocarEstado(v: State) {
    setState(v)
    setPage(1)
    setSelected([])
  }
  function aplicar(f: Filtros) {
    setFiltros(f)
    setPage(1)
    setSelected([])
    setFolhaFiltros(false)
  }
  function irPara(p: number) {
    setPage(p)
    setSelected([])
  }

  /** Fora do modo de seleção, o toque liga o modo e já marca o card; dentro, marca e desmarca. */
  function tocar(item: JustificationItem) {
    if (item.locked || isWaiting(item)) return
    if (!selecionando) {
      setSelecionando(true)
      setSelected([item.id])
      return
    }
    setSelected((prev) => (prev.includes(item.id) ? prev.filter((s) => s !== item.id) : [...prev, item.id]))
  }

  function alternarModo() {
    if (selecionando) setSelected([])
    setSelecionando(!selecionando)
  }

  async function decide(decision: 'ACEITA' | 'RECUSADA', note: string) {
    try {
      const res = await sendDecision<{ decided: number }>(
        '/supervisor/justifications/decide',
        { body: { visitIds: selected, decision, note: note || undefined } },
        { label: `${selected.length} justificativa(s) ${decision === 'ACEITA' ? 'aceita(s)' : 'recusada(s)'}`, refs: selected.map((id) => `justification:${id}`) },
      )
      // A decisão vale: o retorno tátil no instante em que a API responde (ou em que ela fica guardada), junto com o aviso
      sentir.sucesso()
      setDeciding(null)
      setSelected([])
      setSelecionando(false)
      emitBadgesChanged()
      if (res.queued) showToast('Decisão guardada no celular', QUEUED_NOTICE)
      else
        showToast(
          decision === 'ACEITA'
            ? `${plural(res.data.decided, 'justificativa aceita', 'justificativas aceitas')}`
            : `${plural(res.data.decided, 'justificativa recusada', 'justificativas recusadas')}`,
        )
      await load('reset')
    } catch (e) {
      sentir.erro()
      setDeciding(null)
      Alert.alert('Não foi possível decidir', errorMessage(e))
      await load('reset')
    }
  }

  const [um, varios] = CONTAGEM[state]
  const header = (
    <View style={estilos.cabecalho}>
      <Segmented
        value={state}
        onChange={trocarEstado}
        options={[
          { value: 'pendentes', label: 'Pendentes' },
          { value: 'aceitas', label: 'Aceitas' },
          { value: 'recusadas', label: 'Recusadas' },
          { value: 'todas', label: 'Todas' },
        ]}
      />
      {/* A contagem como título e os dois botões; com a letra grande, os botões descem para a linha de baixo */}
      <View style={estilos.linhaTitulo}>
        <Text style={[type.tituloLista, estilos.titulo, loading && estilos.oculto]} accessibilityRole="header">
          {plural(total, um, varios)}
        </Text>
        <View style={estilos.botoes}>
          <BotaoContorno
            titulo={ligados > 0 ? `Filtros · ${ligados}` : 'Filtros'}
            rotulo={ligados > 0 ? `Filtros, ${plural(ligados, 'ligado', 'ligados')}` : 'Filtros'}
            icone="options-outline"
            ativo={ligados > 0}
            onPress={() => setFolhaFiltros(true)}
          />
          <BotaoContorno
            titulo={selecionando ? 'Cancelar' : 'Selecionar'}
            rotulo={selecionando ? 'Cancelar a seleção' : 'Selecionar justificativas'}
            ativo={selecionando}
            disabled={!selecionando && selectable.length === 0}
            onPress={alternarModo}
          />
        </View>
      </View>
      {selecionando && selectable.length > 0 ? (
        <Pressavel
          accessibilityRole="checkbox"
          accessibilityState={{ checked: allSelected ? true : selected.length > 0 ? 'mixed' : false }}
          escala={motion.escala.cartao}
          onPress={() => setSelected(allSelected ? [] : selectable.map((i) => i.id))}
          style={estilos.todas}
        >
          <CaixaMarcar estado={allSelected ? 'sim' : selected.length > 0 ? 'parcial' : 'nao'} />
          <Text style={[type.textoForte, tabular, estilos.encolhe]}>Selecionar todas desta tela ({selectable.length})</Text>
        </Pressavel>
      ) : null}
      {error ? <Banner tone="danger" text={error} /> : null}
    </View>
  )

  const footer =
    items.length > 0 && pages > 1 ? (
      <View style={estilos.paginas}>
        <Button variant="text" title="Anterior" disabled={page <= 1} onPress={() => irPara(page - 1)} />
        <Text style={[type.secundario, tabular]}>
          Página {page} de {pages}
        </Text>
        <Button variant="text" title="Próxima" disabled={page >= pages} onPress={() => irPara(page + 1)} />
      </View>
    ) : undefined

  return (
    <View style={estilos.tela}>
      <FlatList
        data={items}
        extraData={[selected, selecionando, state]}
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
          <JustificationRow
            item={item}
            checked={selected.includes(item.id)}
            selecionando={selecionando}
            waiting={isWaiting(item)}
            mostrarStatus={state !== 'pendentes' || isWaiting(item)}
            entrada={entrada(index)}
            onPress={() => tocar(item)}
          />
        )}
      />

      {/*
        Barra da seleção: entra em fade curto no lugar (160 ms) e sai mais rápido (100 ms), sem deslizar. Quando a tela
        inteira sai (outra parte da Gestão), sai junto, sem animar.
      */}
      <LayoutAnimationConfig skipExiting>
        {selected.length > 0 ? (
          <Animated.View entering={entradaRotulo} exiting={saidaRotulo} style={estilos.barra}>
            <Text style={[type.rotulo, tabular]}>{plural(selected.length, 'selecionada', 'selecionadas')}</Text>
            <DecisionPair
              negative={{ title: 'Recusar', onPress: () => setDeciding('RECUSADA') }}
              positive={{ title: 'Aceitar', onPress: () => setDeciding('ACEITA') }}
            />
          </Animated.View>
        ) : null}
      </LayoutAnimationConfig>

      <FolhaFiltros
        visible={folhaFiltros}
        filtros={filtros}
        months={months}
        promotores={data?.promotores ?? []}
        reasons={data?.reasons ?? []}
        onAplicar={aplicar}
        onClose={() => setFolhaFiltros(false)}
      />
      <PromptSheet
        visible={!!deciding}
        title={
          deciding === 'ACEITA'
            ? `Aceitar ${plural(selected.length, 'justificativa', 'justificativas')}`
            : `Recusar ${plural(selected.length, 'justificativa', 'justificativas')}`
        }
        message={
          deciding === 'ACEITA'
            ? 'Vale como justificada e não desconta da aderência do promotor. O promotor não vê a decisão.'
            : 'Não vale e desconta da aderência do promotor. O promotor não vê a decisão.'
        }
        placeholder="Observação (opcional)"
        confirmLabel={deciding === 'ACEITA' ? 'Confirmar aceite' : 'Confirmar recusa'}
        confirmVariant={deciding === 'ACEITA' ? 'primary' : 'reject'}
        onClose={() => setDeciding(null)}
        onConfirm={(note) => (deciding ? decide(deciding, note) : undefined)}
      />
    </View>
  )
}

/**
 * Folha "Filtros": mês, promotor e motivo (cada um abre a lista de opções), quando foi justificada e quantas ver por
 * tela. O que muda aqui só vale ao tocar Aplicar; "Limpar filtros" volta tudo para o padrão (menos o por tela).
 */
function FolhaFiltros({
  visible,
  filtros,
  months,
  promotores,
  reasons,
  onAplicar,
  onClose,
}: {
  visible: boolean
  filtros: Filtros
  months: { value: string; label: string }[]
  promotores: { id: string; name: string }[]
  reasons: { id: string; label: string }[]
  onAplicar: (f: Filtros) => void
  onClose: () => void
}) {
  const [rascunho, setRascunho] = useState(filtros)
  const [picker, setPicker] = useState<'month' | 'promotor' | 'reason' | null>(null)
  // Ao abrir, a folha começa dos filtros que estão valendo
  useEffect(() => {
    if (visible) setRascunho(filtros)
  }, [visible, filtros])
  const muda = (parte: Partial<Filtros>) => setRascunho((r) => ({ ...r, ...parte }))

  const mes = rascunho.month === ALL ? 'Todos os meses' : (months.find((m) => m.value === rascunho.month)?.label ?? rascunho.month)
  const promotor = rascunho.promotorId === ALL ? 'Todos os promotores' : (promotores.find((p) => p.id === rascunho.promotorId)?.name ?? 'Promotor')
  const motivo = rascunho.reasonId === ALL ? 'Todos os motivos' : (reasons.find((r) => r.id === rascunho.reasonId)?.label ?? 'Motivo')

  return (
    <Sheet visible={visible} title="Filtros" onClose={onClose} flutuante>
      <CampoEscolha rotulo="Mês" valor={mes} onPress={() => setPicker('month')} />
      <CampoEscolha rotulo="Promotor" valor={promotor} onPress={() => setPicker('promotor')} />
      <CampoEscolha rotulo="Motivo" valor={motivo} onPress={() => setPicker('reason')} />
      <View style={estilos.grupo}>
        <Text style={type.rotulo}>Quando foi justificada</Text>
        <Segmented
          value={rascunho.timing}
          onChange={(timing) => muda({ timing })}
          options={[
            { value: 'todas', label: 'Todas' },
            { value: 'depois', label: 'Depois do dia' },
            { value: 'no-dia', label: 'No próprio dia' },
          ]}
        />
      </View>
      <View style={estilos.grupo}>
        <Text style={type.rotulo}>Por tela</Text>
        <Segmented value={rascunho.pageSize} onChange={(pageSize) => muda({ pageSize })} options={PAGE_SIZES.map((n) => ({ value: n, label: n }))} />
      </View>
      <View style={estilos.folhaAcoes}>
        <TextAction title="Limpar filtros" onPress={() => muda({ month: ALL, promotorId: ALL, reasonId: ALL, timing: 'todas' })} />
        <Button title="Aplicar" onPress={() => onAplicar(rascunho)} style={estilos.aplicar} />
      </View>

      {/* As listas de opções abrem por cima da folha (dentro dela, para funcionar também no iOS) */}
      <PickerSheet
        visible={picker === 'month'}
        title="Mês da visita"
        value={rascunho.month}
        options={[{ value: ALL, label: 'Todos os meses' }, ...months]}
        onSelect={(month) => muda({ month })}
        onClose={() => setPicker(null)}
      />
      <PickerSheet
        visible={picker === 'promotor'}
        title="Promotor"
        value={rascunho.promotorId}
        options={[{ value: ALL, label: 'Todos os promotores' }, ...promotores.map((p) => ({ value: p.id, label: p.name }))]}
        onSelect={(promotorId) => muda({ promotorId })}
        onClose={() => setPicker(null)}
      />
      <PickerSheet
        visible={picker === 'reason'}
        title="Motivo"
        value={rascunho.reasonId}
        options={[{ value: ALL, label: 'Todos os motivos' }, ...reasons.map((r) => ({ value: r.id, label: r.label }))]}
        onSelect={(reasonId) => muda({ reasonId })}
        onClose={() => setPicker(null)}
      />
    </Sheet>
  )
}

function Separador() {
  return <View style={estilos.separador} />
}

/** Caixa de marcar: fica marinho e o ✓ (ou o traço, quando só parte está marcada) entra crescendo de leve. */
function CaixaMarcar({ estado }: { estado: 'nao' | 'parcial' | 'sim' }) {
  const { reduzido } = useMovimento()
  const on = estado !== 'nao'
  return (
    <Animated.View style={[estilos.caixa, transicaoSelecao, on && estilos.caixaMarcada]}>
      {on ? (
        <Animated.View key={estado} entering={reduzido ? entradaRotulo : entradaCheck} exiting={saidaRotulo}>
          <Ionicons name={estado === 'sim' ? 'checkmark' : 'remove'} size={sizes.iconeComTexto - space.xs / 2} color={colors.branco} />
        </Animated.View>
      ) : null}
    </Animated.View>
  )
}

/** Decisão em texto no rodapé: ✓ Aceita em verde, Recusada em vermelho, Aguardando em âmbar. */
function TextoEstado({ texto, tom }: { texto: string; tom: TomStatus }) {
  return (
    <View style={estilos.estado}>
      {tom === 'feito' ? <Ionicons name="checkmark" size={sizes.iconeComTexto} color={coresStatus.feito} /> : null}
      <Text style={[type.rotulo, { color: coresStatus[tom] }]}>{texto}</Text>
    </View>
  )
}

/**
 * Justificativa no card padrão: promotor e dia em cima, o motivo, o cliente e o texto do promotor; no rodapé, quando
 * foi justificada e, fora de Pendentes, a decisão (com quem decidiu embaixo). No modo de seleção, a caixa de marcar
 * fica no lugar do ícone (o cadeado, quando foi o administrador quem decidiu) e o card marcado fica com a borda
 * marinho. Linha de lista virtualizada: nada entra animando quando ela monta na rolagem; só o ✓ anima.
 */
function JustificationRow({
  item,
  checked,
  waiting,
  selecionando,
  mostrarStatus,
  entrada,
  onPress,
}: {
  item: JustificationItem
  checked: boolean
  /** Decisão tomada sem internet, guardada no celular: não pode ser marcada de novo até o envio */
  waiting: boolean
  selecionando: boolean
  mostrarStatus: boolean
  entrada: CSSAnimationProperties | null
  onPress: () => void
}) {
  const r = item.review
  const estado = estadoJustificativa(item, waiting)
  const titulo = item.reason?.label ?? 'Justificativa'
  const quando = item.late ? `Depois do dia${item.justifiedAt ? ` · ${formatDiaHora(item.justifiedAt)}` : ''}` : 'No próprio dia'
  const doAdministrador = item.locked || r?.decidedBy.role === 'ADMIN'
  const decisao = r
    ? `${doAdministrador ? 'Administrador' : r.decidedBy.name} em ${formatDiaHora(r.decidedAt)}${doAdministrador ? ', não pode ser mudada' : ''}${r.note ? ` · ${r.note}` : ''}`
    : null
  const inicio = selecionando ? (
    item.locked ? (
      <Ionicons name="lock-closed-outline" size={sizes.icone} color={colors.textoSecundario} accessibilityLabel="Decidida pelo administrador" />
    ) : waiting ? (
      <Ionicons name="time-outline" size={sizes.icone} color={colors.textoSecundario} accessibilityLabel="Decisão aguardando envio" />
    ) : (
      <CaixaMarcar estado={checked ? 'sim' : 'nao'} />
    )
  ) : null
  return (
    <LayoutAnimationConfig skipEntering skipExiting>
      <CartaoItem
        entrada={entrada}
        inicio={inicio}
        sobre={`${item.promotor.name} · ${formatDate(item.date)}`}
        titulo={titulo}
        subtitulo={item.client.name}
        descricao={item.text ? `"${item.text}"` : null}
        selecionado={checked}
        onPress={item.locked || waiting ? undefined : onPress}
        rotulo={`${item.promotor.name}, ${item.client.name}, ${formatDate(item.date)}, ${titulo}${mostrarStatus ? `, ${estado.texto}` : ''}${
          selecionando ? (checked ? ', selecionada' : ', não selecionada') : ''
        }`}
      >
        <View style={estilos.rodape}>
          <Text style={[type.secundario, tabular, estilos.encolhe]}>{quando}</Text>
          {mostrarStatus ? <TextoEstado {...estado} /> : null}
        </View>
        {decisao ? <Text style={[type.secundario, tabular]}>{decisao}</Text> : null}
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
  encolhe: { flexShrink: 1 },
  oculto: { opacity: 0 },
  // A contagem à esquerda e os botões à direita; quebra a linha se não couber
  linhaTitulo: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: space.sm, rowGap: space.sm },
  titulo: { flexGrow: 1, flexShrink: 1 },
  botoes: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  todas: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: sizes.toque },
  paginas: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: space.sm,
    marginTop: space.md,
  },
  rodape: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: space.sm, rowGap: space.xs },
  estado: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  // Caixa de marcar: a mesma da CheckOption
  caixa: {
    width: sizes.icone,
    height: sizes.icone,
    borderRadius: radius.sm,
    borderWidth: borders.campo,
    borderColor: colors.bordaCampo,
    backgroundColor: colors.superficie,
    alignItems: 'center',
    justifyContent: 'center',
  },
  caixaMarcada: { backgroundColor: colors.marinho, borderColor: colors.marinho },
  grupo: { gap: space.xs },
  // "Limpar filtros" à esquerda e Aplicar ocupando o resto
  folhaAcoes: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.xs },
  aplicar: { flex: 1 },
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
