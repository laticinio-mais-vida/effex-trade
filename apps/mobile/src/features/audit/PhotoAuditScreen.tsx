import Ionicons from '@expo/vector-icons/Ionicons'
import { Image } from 'expo-image'
import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ActivityIndicator, FlatList, Keyboard, RefreshControl, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated'
import {
  Banner,
  Button,
  CartaoItem,
  CheckOption,
  DecisionPair,
  EmptyState,
  Field,
  MultiPickerSheet,
  Pressavel,
  Row,
  Segmented,
  Sheet,
  type ButtonVariant,
} from '@/components/ui'
import { FilterChip } from '@/features/audit/FilterChip'
import { MOTIVO_FOTO, PhotoViewer, useEstadoFoto, useViewerTyping, ViewerFooter, ViewerInfo } from '@/features/PhotoViewer'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { sendDecision, usePendingRefs, useReloadWhenSent } from '@/lib/offline/decisions'
import { resolveUrl } from '@/lib/config'
import { emitBadgesChanged } from '@/lib/events'
import { auditStatusInfo, formatDate, formatDateTime, formatTime, MIN_JUSTIFICATION, photoPendingInfo, photoTypeLabels, roleLabels, todayLocal } from '@/lib/format'
import { entradaFade } from '@/lib/motion'
import { borders, colors, coresStatus, fonts, motion, radius, sizes, space, tabular, type, type TomStatus } from '@/lib/theme'
import type { Audit, AuditPhoto, Paged, PhotoType, Product } from '@/lib/types'

type Status = 'pendentes' | 'auditadas' | 'todas'
type Month = 'atual' | 'anterior'
/** Sem mês marcado e sem período livre = padrão da API: todo o período para o vendedor, últimos 7 dias para o supervisor. */
type Period = { months: Month[]; custom: { from: string; to: string } | null }
type Filters = { clientIds: string[]; promotorIds: string[]; types: PhotoType[]; period: Period }

type FilterOptions = { clients: { id: string; name: string; city: string | null }[]; promotores: { id: string; name: string }[] }

const PAGE_SIZE = 20
const NO_FILTERS: Filters = { clientIds: [], promotorIds: [], types: [], period: { months: [], custom: null } }
/** Colunas da grade de fotos */
const COLUNAS = 2

/** Primeiro e último dia do mês de `today` deslocado de `offset` meses. */
function monthRange(today: string, offset: number) {
  const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + offset)
  const from = d.toISOString().slice(0, 10)
  d.setUTCMonth(d.getUTCMonth() + 1, 0)
  return { from, to: d.toISOString().slice(0, 10) }
}

/** Datas enviadas à API; null = padrão. Mês atual + anterior viram um só intervalo. */
function periodRange(period: Period, today: string) {
  if (period.custom) return period.custom
  if (!period.months.length) return null
  const atual = monthRange(today, 0)
  const anterior = monthRange(today, -1)
  return {
    from: period.months.includes('anterior') ? anterior.from : atual.from,
    to: period.months.includes('atual') ? atual.to : anterior.to,
  }
}

function periodLabel(period: Period) {
  if (period.custom) return `${formatDate(period.custom.from).slice(0, 5)} a ${formatDate(period.custom.to).slice(0, 5)}`
  if (period.months.length === 2) return 'Mês atual e anterior'
  if (period.months[0] === 'atual') return 'Mês atual'
  if (period.months[0] === 'anterior') return 'Mês anterior'
  return null
}

/** Rótulo do botão de filtro: o nome do único escolhido ou a quantidade. */
function chipLabel(selected: string[], nameOf: (id: string) => string | undefined, empty: string, plural: string) {
  if (selected.length === 0) return empty
  if (selected.length === 1) return nameOf(selected[0]!) ?? empty
  return `${selected.length} ${plural}`
}

/** Digitação com as barras automáticas: "01092026" -> "01/09/2026". */
function maskDate(text: string) {
  const digits = text.replace(/\D/g, '').slice(0, 8)
  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean).join('/')
}

/** DD/MM/AAAA -> AAAA-MM-DD, ou null se a data não existir. */
function parseDate(text: string) {
  const m = text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  if (!m) return null
  const iso = `${m[3]}-${m[2]}-${m[1]}`
  const d = new Date(`${iso}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null
}

/**
 * Auditoria de fotos: o vendedor audita fotos dos seus clientes; o supervisor, as da equipe
 * (e vê a decisão do vendedor em "Outras auditorias").
 *
 * As fotos ficam numa grade de cards brancos (a foto em cima, o texto embaixo e o estado da avaliação em texto
 * colorido). É uma lista longa e infinita: sem entrada nem cascata, só o toque em cada card.
 */
export function PhotoAuditScreen() {
  const { user } = useAuth()
  // A fila do vendedor é toda foto pendente da carteira; ele escolhe um período só se quiser
  const periodoPadrao = user?.role === 'VENDEDOR' ? 'Todo o período' : 'Últimos 7 dias'
  const { width } = useWindowDimensions()
  const [largura, setLargura] = useState(width)
  const [status, setStatus] = useState<Status>('pendentes')
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  const [options, setOptions] = useState<FilterOptions>({ clients: [], promotores: [] })
  const [picker, setPicker] = useState<'client' | 'promotor' | 'type' | 'period' | null>(null)
  const [items, setItems] = useState<AuditPhoto[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const requestId = useRef(0)

  const load = useCallback(
    async (targetPage: number, mode: 'reset' | 'more' | 'refresh') => {
      const id = ++requestId.current
      if (mode === 'more') setLoadingMore(true)
      if (mode === 'refresh') setRefreshing(true)
      try {
        const params = new URLSearchParams({ status, page: String(targetPage), pageSize: String(PAGE_SIZE) })
        if (filters.clientIds.length) params.set('clientId', filters.clientIds.join(','))
        if (filters.promotorIds.length) params.set('promotorId', filters.promotorIds.join(','))
        if (filters.types.length) params.set('type', filters.types.join(','))
        const dates = periodRange(filters.period, todayLocal())
        if (dates) {
          params.set('from', dates.from)
          params.set('to', dates.to)
        }
        const res = await api<Paged<AuditPhoto>>(`/audit/photos?${params.toString()}`)
        if (id !== requestId.current) return
        setItems((prev) => (mode === 'more' ? [...prev, ...res.items.filter((p) => !prev.some((x) => x.id === p.id))] : res.items))
        setTotal(res.total)
        setPage(targetPage)
        setError(null)
      } catch (e) {
        if (id === requestId.current) setError(errorMessage(e))
      } finally {
        if (id === requestId.current) {
          setLoading(false)
          setLoadingMore(false)
          setRefreshing(false)
        }
      }
    },
    [status, filters],
  )

  useEffect(() => {
    setLoading(true)
    setItems([])
    void load(1, 'reset')
  }, [load])

  const range = periodRange(filters.period, todayLocal())
  // a API amplia as opções até o início do período quando ele é mais antigo que o padrão
  const optionsFrom = range?.from
  useFocusEffect(
    useCallback(() => {
      api<FilterOptions>(`/audit/filters${optionsFrom ? `?from=${optionsFrom}` : ''}`)
        .then(setOptions)
        .catch(() => {})
    }, [optionsFrom]),
  )

  const current = items.find((p) => p.id === selected) ?? null
  // Avaliação feita sem internet: fica guardada no celular e a foto sai da lista de pendentes até o envio
  const waiting = usePendingRefs()
  const shown = status === 'pendentes' ? items.filter((p) => !waiting.has(`photo:${p.id}`)) : items
  useReloadWhenSent(useCallback(() => void load(1, 'refresh'), [load]))

  // Depois de decidir, a próxima foto abre sozinha (em qualquer filtro), como no painel
  function onAudited(updated: AuditPhoto) {
    emitBadgesChanged()
    const index = items.findIndex((p) => p.id === updated.id)
    if (status === 'pendentes') {
      // a decidida sai da fila; segue para a que ficou no lugar dela (ou a anterior, se era a última)
      const rest = items.filter((p) => p.id !== updated.id)
      setItems(rest)
      setTotal((t) => Math.max(0, t - 1))
      setSelected(rest[index]?.id ?? rest[index - 1]?.id ?? null)
      if (!rest[index] && rest.length < total - 1) void load(page + 1, 'more')
    } else {
      setItems((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
      setSelected(items[index + 1]?.id ?? null)
      if (!items[index + 1] && items.length < total) void load(page + 1, 'more')
    }
  }

  const clientLabel = chipLabel(filters.clientIds, (id) => options.clients.find((c) => c.id === id)?.name, 'Cliente', 'clientes')
  const promotorLabel = chipLabel(filters.promotorIds, (id) => options.promotores.find((p) => p.id === id)?.name, 'Promotor', 'promotores')
  const typeLabel = chipLabel(filters.types, (t) => photoTypeLabels[t as PhotoType], 'Tipo', 'tipos')
  // Largura de cada card: a da lista sem as margens, dividida pelas colunas (com o vão entre elas)
  const larguraCartao = Math.floor((largura - space.lg * 2 - space.sm * (COLUNAS - 1)) / COLUNAS)

  const header = (
    <View style={estilos.cabecalho}>
      <Segmented
        value={status}
        onChange={setStatus}
        options={[
          { value: 'pendentes', label: 'Pendentes' },
          { value: 'auditadas', label: 'Auditadas' },
          { value: 'todas', label: 'Todas' },
        ]}
      />
      <Row>
        <FilterChip label={periodLabel(filters.period) ?? 'Período'} active={!!range} onPress={() => setPicker('period')} />
        <FilterChip label={clientLabel} active={filters.clientIds.length > 0} onPress={() => setPicker('client')} />
        <FilterChip label={promotorLabel} active={filters.promotorIds.length > 0} onPress={() => setPicker('promotor')} />
        <FilterChip label={typeLabel} active={filters.types.length > 0} onPress={() => setPicker('type')} />
      </Row>
      <Text style={[type.secundario, tabular]}>
        {total} foto(s) · {range ? `${formatDate(range.from)} a ${formatDate(range.to)}` : periodoPadrao.toLowerCase()}
      </Text>
      {error ? <Banner tone="danger" text={error} /> : null}
    </View>
  )

  return (
    <View style={estilos.tela}>
      <FlatList
        data={shown}
        keyExtractor={(p) => p.id}
        numColumns={COLUNAS}
        onLayout={(e) => setLargura(e.nativeEvent.layout.width)}
        contentContainerStyle={estilos.lista}
        columnWrapperStyle={estilos.linhaGrade}
        ListHeaderComponent={header}
        ItemSeparatorComponent={Separador}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(1, 'refresh')} colors={[colors.marinho]} />}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (!loadingMore && !loading && items.length < total) void load(page + 1, 'more')
        }}
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator color={colors.marinho} style={estilos.carregando} />
          ) : (
            <EmptyState
              icone="images-outline"
              title={status === 'pendentes' ? 'Nenhuma foto para auditar' : 'Nenhuma foto encontrada'}
              text="Puxe para baixo para atualizar."
            />
          )
        }
        ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.marinho} style={estilos.carregandoMais} /> : undefined}
        renderItem={({ item }) => <CartaoFoto photo={item} largura={larguraCartao} onPress={() => setSelected(item.id)} />}
      />

      <PeriodSheet
        visible={picker === 'period'}
        period={filters.period}
        padrao={periodoPadrao}
        onChange={(period) => setFilters((f) => ({ ...f, period }))}
        onClose={() => setPicker(null)}
      />
      <MultiPickerSheet
        visible={picker === 'client'}
        title="Filtrar por cliente"
        allLabel="Todos os clientes"
        values={filters.clientIds}
        options={options.clients.map((c) => ({ value: c.id, label: c.name, detail: c.city ?? undefined }))}
        onChange={(clientIds) => setFilters((f) => ({ ...f, clientIds }))}
        onClose={() => setPicker(null)}
      />
      <MultiPickerSheet
        visible={picker === 'promotor'}
        title="Filtrar por promotor"
        allLabel="Todos os promotores"
        values={filters.promotorIds}
        options={options.promotores.map((p) => ({ value: p.id, label: p.name }))}
        onChange={(promotorIds) => setFilters((f) => ({ ...f, promotorIds }))}
        onClose={() => setPicker(null)}
      />
      <MultiPickerSheet
        visible={picker === 'type'}
        title="Filtrar por tipo de foto"
        allLabel="Todos os tipos"
        values={filters.types}
        options={(Object.entries(photoTypeLabels) as [PhotoType, string][]).map(([value, label]) => ({ value, label }))}
        onChange={(types) => setFilters((f) => ({ ...f, types }))}
        onClose={() => setPicker(null)}
      />

      <PhotoViewer url={current?.url ?? null} visible={!!current} onClose={() => setSelected(null)} slots>
        {current ? <AuditPanel key={current.id} photo={current} onAudited={onAudited} /> : null}
      </PhotoViewer>
    </View>
  )
}

function Separador() {
  return <View style={estilos.separador} />
}

/**
 * Período das fotos (folha flutuante): mês atual e mês anterior podem ser marcados juntos (os dois meses);
 * o período livre substitui os meses e só vale ao tocar em "Aplicar período". `padrao` é o nome do período sem filtro.
 */
function PeriodSheet({
  visible,
  period,
  padrao,
  onChange,
  onClose,
}: {
  visible: boolean
  period: Period
  padrao: string
  onChange: (p: Period) => void
  onClose: () => void
}) {
  const [custom, setCustom] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  useEffect(() => {
    if (!visible) return
    setCustom(!!period.custom)
    setFrom(period.custom ? formatDate(period.custom.from) : '')
    setTo(period.custom ? formatDate(period.custom.to) : '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  const today = todayLocal()
  const atual = monthRange(today, 0)
  const anterior = monthRange(today, -1)
  const fromIso = parseDate(from)
  const toIso = parseDate(to)
  const fromError = from.length === 10 && !fromIso ? 'Data inválida' : null
  const toError = to.length === 10 && !toIso ? 'Data inválida' : null
  const orderError = fromIso && toIso && fromIso > toIso ? 'A data inicial é depois da final.' : null

  function toggleMonth(month: Month) {
    const months = !custom && period.months.includes(month) ? period.months.filter((m) => m !== month) : [...(custom ? [] : period.months), month]
    setCustom(false)
    onChange({ months, custom: null })
  }

  function toggleCustom() {
    if (!custom) return setCustom(true)
    setCustom(false)
    if (period.custom) onChange({ months: [], custom: null })
  }

  return (
    <Sheet visible={visible} title="Filtrar por período" onClose={onClose} flutuante>
      <CheckOption
        label={padrao}
        detail="Padrão"
        checked={!custom && !period.custom && period.months.length === 0}
        onPress={() => {
          setCustom(false)
          onChange({ months: [], custom: null })
        }}
      />
      <CheckOption label="Mês atual" detail={`${formatDate(atual.from)} a ${formatDate(atual.to)}`} checked={!custom && period.months.includes('atual')} onPress={() => toggleMonth('atual')} />
      <CheckOption label="Mês anterior" detail={`${formatDate(anterior.from)} a ${formatDate(anterior.to)}`} checked={!custom && period.months.includes('anterior')} onPress={() => toggleMonth('anterior')} />
      <CheckOption label="Período livre" detail="Escolha a data de início e a de fim" checked={custom} onPress={toggleCustom} />
      {custom ? (
        <>
          <Row style={estilos.datas}>
            <View style={estilos.data}>
              <Field label="De" value={from} onChangeText={(t) => setFrom(maskDate(t))} placeholder="DD/MM/AAAA" keyboardType="number-pad" maxLength={10} error={fromError} />
            </View>
            <View style={estilos.data}>
              <Field label="Até" value={to} onChangeText={(t) => setTo(maskDate(t))} placeholder="DD/MM/AAAA" keyboardType="number-pad" maxLength={10} error={toError} />
            </View>
          </Row>
          {orderError ? <Banner tone="danger" text={orderError} /> : null}
          <Button
            title="Aplicar período"
            disabled={!fromIso || !toIso || !!orderError}
            onPress={() => {
              if (!fromIso || !toIso) return
              onChange({ months: [], custom: { from: fromIso, to: toIso } })
              onClose()
            }}
          />
        </>
      ) : null}
    </Sheet>
  )
}

/** Estado de uma auditoria em texto colorido: "Aprovada por você", "Reprovada por Ana". */
function estadoAuditoria(audit: Audit, quem: string): { texto: string; tom: TomStatus } {
  return { texto: `${auditStatusInfo[audit.status].label} por ${quem}`, tom: audit.status === 'APROVADA' ? 'feito' : 'naoFeito' }
}

/** Estado em texto colorido, com o ✓ antes quando é feito (o mesmo do rodapé do card padrão). */
function LinhaEstado({ texto, tom }: { texto: string; tom: TomStatus }) {
  return (
    <View style={estilos.estado}>
      {tom === 'feito' ? <Ionicons name="checkmark" size={sizes.iconeComTexto} color={colors.feito} /> : null}
      <Text style={[type.rotulo, estilos.encolhe, { color: coresStatus[tom] }]}>{texto}</Text>
    </View>
  )
}

/**
 * Card da grade: a foto em cima, o tipo e a hora, o cliente, o promotor e, no pé, o estado da sua avaliação (Pendente
 * em âmbar, Aprovada em verde, Reprovada em vermelho) e o de quem mais avaliou. Tocar abre a foto.
 */
function CartaoFoto({ photo, largura, onPress }: { photo: AuditPhoto; largura: number; onPress: () => void }) {
  const principal = photo.myAudit ? estadoAuditoria(photo.myAudit, 'você') : { texto: photoPendingInfo.label, tom: 'pendente' as const }
  const outros = photo.otherAudits.map((a) => ({ id: a.id, ...estadoAuditoria(a, a.auditor.name.split(' ')[0] || a.auditor.name) }))
  // Só dia e mês, porque o card é estreito (a data inteira aparece ao abrir a foto)
  const quando = `${formatDate(photo.visit.date).slice(0, 5)} ${formatTime(photo.takenAt)}`
  const rotulo = [photo.client.name, photoTypeLabels[photo.type], quando, photo.promotor.name, principal.texto, ...outros.map((o) => o.texto)].join(', ')
  return (
    <Pressavel accessibilityRole="button" accessibilityLabel={rotulo} onPress={onPress} escala={motion.escala.cartao} style={[estilos.cartaoFoto, { width: largura }]}>
      <Image source={{ uri: resolveUrl(photo.url) }} style={estilos.fotoGrade} contentFit="cover" transition={motion.duracao.rapida} />
      <View style={estilos.cartaoFotoTextos}>
        <Text style={[type.sobretitulo, tabular]}>
          {photoTypeLabels[photo.type]} · {quando}
        </Text>
        <Text style={type.tituloAtividade}>{photo.client.name}</Text>
        <Text style={type.secundario}>{photo.promotor.name}</Text>
        <View style={estilos.cartaoFotoPe}>
          <LinhaEstado texto={principal.texto} tom={principal.tom} />
          {outros.map((o) => (
            <LinhaEstado key={o.id} texto={o.texto} tom={o.tom} />
          ))}
        </View>
      </View>
    </Pressavel>
  )
}

// Peças do painel do visualizador de fotos, usadas também na conferência dos vendedores, nas contestações e nas
// recusadas do promotor.

/**
 * Conteúdo do painel de uma foto. O que já está lá quando a foto abre (ou quando passa para a próxima) não anima; só
 * o que surge depois (a caixa do motivo, um aviso de erro). Um bloco só, para o "não animar" valer também na saída.
 */
export function ConteudoPainel({ children }: { children: ReactNode }) {
  return (
    <LayoutAnimationConfig skipEntering skipExiting>
      <View style={estilos.painel}>{children}</View>
    </LayoutAnimationConfig>
  )
}

/** Topo do painel: o cliente (título de bloco) e a linha com o tipo, a data e quem tirou. */
export function CabecalhoFoto({ titulo, detalhe }: { titulo: string; detalhe: string }) {
  return (
    <View style={estilos.cabecalhoFoto}>
      <Text style={type.tituloBloco} accessibilityRole="header">
        {titulo}
      </Text>
      <Text style={[type.secundario, tabular]}>{detalhe}</Text>
    </View>
  )
}

/** Quantas etiquetas de produto aparecem antes do "+N produtos" */
const PRODUTOS_VISIVEIS = 3

/**
 * Produtos que o promotor marcou na foto, em etiquetas: as três primeiras e "+N produtos", que mostra o resto ali mesmo
 * (sem animar a altura).
 */
export function ProdutosMarcados({ produtos }: { produtos: Product[] }) {
  const [todos, setTodos] = useState(false)
  if (produtos.length === 0) return null
  const visiveis = todos ? produtos : produtos.slice(0, PRODUTOS_VISIVEIS)
  const resto = produtos.length - visiveis.length
  return (
    <View style={estilos.produtos}>
      <Text style={[type.sobretitulo, tabular]}>
        {produtos.length === 1 ? '1 produto marcado pelo promotor' : `${produtos.length} produtos marcados pelo promotor`}
      </Text>
      <View style={estilos.etiquetas}>
        {visiveis.map((p) => (
          <View key={p.id} style={estilos.etiqueta}>
            <Text style={type.etiqueta}>{p.name}</Text>
          </View>
        ))}
        {resto > 0 ? (
          <Pressavel
            accessibilityRole="button"
            accessibilityLabel={`Ver os outros ${resto} produtos`}
            onPress={() => setTodos(true)}
            hitSlop={space.md}
            style={estilos.etiqueta}
          >
            <Text style={[type.etiqueta, tabular, estilos.etiquetaMais]}>
              +{resto} {resto === 1 ? 'produto' : 'produtos'}
            </Text>
          </Pressavel>
        ) : null}
      </View>
    </View>
  )
}

/** Uma auditoria da foto no card padrão: quem e quando, a justificativa e, no rodapé, Aprovada ou Reprovada. */
export function CartaoAuditoria({ audit, titulo }: { audit: Audit; titulo: string }) {
  const r = audit.review
  return (
    <CartaoItem
      sobre={formatDateTime(audit.createdAt)}
      titulo={titulo}
      descricao={audit.justification ? `"${audit.justification}"` : null}
      status={{ texto: auditStatusInfo[audit.status].label, tom: audit.status === 'APROVADA' ? 'feito' : 'naoFeito' }}
    >
      {r ? (
        <Text style={type.secundario}>
          Conferida por {r.supervisor.name}: {r.verdict === 'CORRETA' ? 'correta' : 'incorreta'}
          {r.comment ? ` - ${r.comment}` : ''}
        </Text>
      ) : null}
    </CartaoItem>
  )
}

/**
 * Caixa de escrever o motivo (reprovar, marcar incorreta, negar, contestar), no desenho da folha flutuante: título
 * forte, o campo e, embaixo, "Voltar" em texto e o botão cheio. Sem o X da folha, porque o X do visualizador (fechar a
 * foto) fica logo acima. Fica no alto do painel do visualizador, e não numa folha por cima dele, porque no Android o
 * teclado cobriria a folha (o visualizador encolhe a foto para o teclado abrir embaixo da caixa; ver useViewerTyping).
 * Aparece em fade de 200 ms.
 */
export function CaixaMotivo({
  titulo,
  valor,
  onChange,
  placeholder,
  dica,
  acao,
  onVoltar,
}: {
  titulo: string
  valor: string
  onChange: (texto: string) => void
  placeholder?: string
  dica: string
  acao: { titulo: string; variante: ButtonVariant; loading: boolean; onPress: () => void }
  onVoltar: () => void
}) {
  const curto = valor.trim().length < MIN_JUSTIFICATION
  return (
    <Animated.View entering={entradaFade} style={estilos.caixa}>
      <Text style={type.tituloBloco} accessibilityRole="header">
        {titulo}
      </Text>
      <Field value={valor} onChangeText={onChange} multiline autoFocus placeholder={placeholder} hint={dica} accessibilityLabel={titulo} />
      <View style={estilos.caixaAcoes}>
        <Button variant="text" title="Voltar" onPress={onVoltar} />
        <Button
          title={acao.titulo}
          variant={acao.variante}
          onPress={acao.onPress}
          loading={acao.loading}
          disabled={curto}
          missing={`Escreva pelo menos ${MIN_JUSTIFICATION} caracteres`}
          style={estilos.caixaBotao}
        />
      </View>
    </Animated.View>
  )
}

function AuditPanel({ photo, onAudited }: { photo: AuditPhoto; onAudited: (p: AuditPhoto) => void }) {
  const { user } = useAuth()
  const [rejecting, setRejecting] = useState(false)
  const [justification, setJustification] = useState('')
  const [busy, setBusy] = useState<'APROVADA' | 'REPROVADA' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const locked = !!photo.myAudit?.review
  const meta = photo.meta ? Object.entries(photo.meta).map(([k, v]) => `${k}: ${v}`).join(' · ') : null
  // Sem a foto aberta, não dá para decidir
  const semFoto = useEstadoFoto() === 'erro'

  async function submit(statusValue: 'APROVADA' | 'REPROVADA') {
    Keyboard.dismiss()
    setBusy(statusValue)
    setError(null)
    try {
      const reason = statusValue === 'REPROVADA' ? justification.trim() : undefined
      const res = await sendDecision<AuditPhoto>(
        `/audit/photos/${photo.id}`,
        { body: { status: statusValue, justification: reason } },
        { label: `${statusValue === 'APROVADA' ? 'Aprovação' : 'Reprovação'} de foto · ${photo.client.name}`, refs: [`photo:${photo.id}`] },
      )
      // Sem internet a avaliação ficou na fila: a tela segue para a próxima foto como se já tivesse sido gravada
      const mine = { id: `fila-${photo.id}`, status: statusValue, justification: reason ?? null, createdAt: new Date().toISOString(), auditor: { id: user?.id ?? '', name: user?.name ?? '', role: user?.role ?? 'SUPERVISOR' }, review: null }
      onAudited(res.queued ? { ...photo, myAudit: mine } : res.data)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  // Escrevendo a justificativa, a caixa vai para o alto do visualizador e o teclado abre abaixo dela
  useViewerTyping(rejecting)
  const stopRejecting = () => {
    Keyboard.dismiss()
    setRejecting(false)
  }

  return (
    <>
      <ViewerInfo>
        <ConteudoPainel>
          {rejecting ? (
            <CaixaMotivo
              titulo="Por que a foto está reprovada?"
              valor={justification}
              onChange={setJustification}
              placeholder="Ex.: foto escura, gôndola desorganizada"
              dica={`Mínimo de ${MIN_JUSTIFICATION} caracteres`}
              acao={{ titulo: 'Reprovar', variante: 'reject', loading: busy === 'REPROVADA', onPress: () => void submit('REPROVADA') }}
              onVoltar={stopRejecting}
            />
          ) : null}
          {error ? <Banner tone="danger" text={error} /> : null}
          <CabecalhoFoto
            titulo={photo.client.name}
            detalhe={`${photoTypeLabels[photo.type]} · ${formatDate(photo.visit.date)} às ${formatTime(photo.takenAt)} · ${photo.promotor.name}`}
          />
          {meta ? <Text style={type.secundario}>{meta}</Text> : null}
          {photo.notes ? <Text style={type.texto}>{photo.notes}</Text> : null}
          {photo.products?.length ? <ProdutosMarcados produtos={photo.products} /> : null}
          {photo.otherAudits.map((a) => (
            <CartaoAuditoria key={a.id} audit={a} titulo={`${a.auditor.name} (${roleLabels[a.auditor.role] ?? a.auditor.role})`} />
          ))}
          {photo.myAudit ? <CartaoAuditoria audit={photo.myAudit} titulo="Sua auditoria" /> : null}
          {locked ? <Banner tone="info" text="Sua auditoria já foi conferida pelo supervisor e não pode mais ser alterada." /> : null}
        </ConteudoPainel>
      </ViewerInfo>
      {locked || rejecting ? null : (
        <ViewerFooter>
          <DecisionPair
            negative={{ title: 'Reprovar', onPress: () => setRejecting(true), disabled: !!busy }}
            positive={{ title: 'Aprovar', onPress: () => submit('APROVADA'), loading: busy === 'APROVADA' }}
            motivo={semFoto ? MOTIVO_FOTO : null}
          />
        </ViewerFooter>
      )}
    </>
  )
}

const estilos = StyleSheet.create({
  tela: { flex: 1, backgroundColor: colors.fundo },
  lista: { padding: space.lg, paddingBottom: space.xxl + space.sm },
  linhaGrade: { gap: space.sm },
  separador: { height: space.sm },
  cabecalho: { gap: space.md, marginBottom: space.md },
  carregando: { marginTop: space.xxl + space.sm },
  carregandoMais: { marginTop: space.md },
  datas: { alignItems: 'flex-start' },
  data: { flex: 1 },
  encolhe: { flexShrink: 1 },
  // Card da grade: branco, borda fina, a foto quadrada encostada nas bordas de cima
  cartaoFoto: {
    backgroundColor: colors.superficie,
    borderRadius: radius.cartaoAtividade,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    overflow: 'hidden',
  },
  fotoGrade: { width: '100%', aspectRatio: 1, backgroundColor: colors.neutroSuave },
  cartaoFotoTextos: { flex: 1, padding: space.md, gap: space.xs / 2 },
  // O estado fica no pé do card, depois de uma linha fina: na mesma altura nos dois cards de uma linha da grade
  cartaoFotoPe: {
    marginTop: 'auto',
    paddingTop: space.sm,
    borderTopWidth: borders.fina,
    borderTopColor: colors.divisoria,
    gap: space.xs / 2,
  },
  estado: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  painel: { gap: space.sm },
  produtos: { gap: space.xs + space.xs / 2 },
  etiquetas: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs + space.xs / 2 },
  // Etiqueta de produto: branca, borda fina, raio 8
  etiqueta: {
    maxWidth: '100%',
    backgroundColor: colors.superficie,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    borderRadius: radius.etiqueta,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
  },
  etiquetaMais: { fontFamily: fonts.semibold, color: colors.marinho },
  cabecalhoFoto: { gap: space.xs / 2 },
  // Caixa do motivo: a folha flutuante dentro do painel (sem sombra, porque não flutua sobre nada)
  caixa: {
    backgroundColor: colors.superficie,
    borderRadius: radius.folhaFlutuante,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    padding: space.lg,
    gap: space.sm,
  },
  // "Voltar" à esquerda e o botão cheio ocupando o resto; o aviso do que falta fica embaixo só do botão
  caixaAcoes: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  caixaBotao: { flex: 1 },
})
