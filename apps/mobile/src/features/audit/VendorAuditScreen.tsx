import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, Keyboard, RefreshControl, StyleSheet, Text, View } from 'react-native'
import { LayoutAnimationConfig } from 'react-native-reanimated'
import { Banner, Button, CartaoItem, DecisionPair, EmptyState, LinkAcao, PhotoThumb, PickerSheet, Row, Segmented } from '@/components/ui'
import { FilterChip } from '@/features/audit/FilterChip'
import { CabecalhoFoto, CaixaMotivo, ConteudoPainel } from '@/features/audit/PhotoAuditScreen'
import { PhotoViewer, useViewerTyping, ViewerFooter, ViewerInfo } from '@/features/PhotoViewer'
import { api, errorMessage } from '@/lib/api'
import { emitBadgesChanged } from '@/lib/events'
import { auditStatusInfo, formatDate, formatDateTime, formatTime, MIN_JUSTIFICATION, photoTypeLabels, reviewPendingInfo, reviewVerdictInfo } from '@/lib/format'
import { colors, sizes, space, tabular, type, type TomStatus } from '@/lib/theme'
import type { Paged, Team, VendorAudit } from '@/lib/types'

type State = 'pendentes' | 'conferidas' | 'todas'
const PAGE_SIZE = 20

/** Conferência no rodapé do card: "A conferir" em âmbar, "Correta" em verde, "Incorreta" em vermelho. */
function estadoConferencia(audit: VendorAudit): { texto: string; tom: TomStatus } {
  if (!audit.review) return { texto: reviewPendingInfo.label, tom: 'pendente' }
  return { texto: reviewVerdictInfo[audit.review.verdict].label, tom: audit.review.verdict === 'CORRETA' ? 'feito' : 'naoFeito' }
}

/** Supervisor confere as auditorias feitas pelos vendedores (correta / incorreta). */
export function VendorAuditScreen() {
  const [state, setState] = useState<State>('pendentes')
  const [vendedorId, setVendedorId] = useState<string | null>(null)
  const [vendedores, setVendedores] = useState<Team['vendedores']>([])
  const [picker, setPicker] = useState(false)
  const [items, setItems] = useState<VendorAudit[]>([])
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
        const params = new URLSearchParams({ state, page: String(targetPage), pageSize: String(PAGE_SIZE) })
        if (vendedorId) params.set('vendedorId', vendedorId)
        const res = await api<Paged<VendorAudit>>(`/supervisor/vendor-audits?${params.toString()}`)
        if (id !== requestId.current) return
        setItems((prev) => (mode === 'more' ? [...prev, ...res.items.filter((a) => !prev.some((x) => x.id === a.id))] : res.items))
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
    [state, vendedorId],
  )

  useEffect(() => {
    setLoading(true)
    setItems([])
    void load(1, 'reset')
  }, [load])

  useFocusEffect(
    useCallback(() => {
      api<Team>('/supervisor/team')
        .then((t) => setVendedores(t.vendedores))
        .catch(() => {})
    }, []),
  )

  const current = items.find((a) => a.id === selected) ?? null

  // Depois de conferir, a próxima abre sozinha (em qualquer filtro)
  function onReviewed(updated: VendorAudit) {
    emitBadgesChanged()
    const index = items.findIndex((a) => a.id === updated.id)
    if (state === 'pendentes') {
      const rest = items.filter((a) => a.id !== updated.id)
      setItems(rest)
      setTotal((t) => Math.max(0, t - 1))
      setSelected(rest[index]?.id ?? rest[index - 1]?.id ?? null)
      if (!rest[index] && rest.length < total - 1) void load(page + 1, 'more')
    } else {
      setItems((prev) => prev.map((a) => (a.id === updated.id ? updated : a)))
      setSelected(items[index + 1]?.id ?? null)
      if (!items[index + 1] && items.length < total) void load(page + 1, 'more')
    }
  }

  const header = (
    <View style={estilos.cabecalho}>
      <Segmented
        value={state}
        onChange={setState}
        options={[
          { value: 'pendentes', label: 'A conferir' },
          { value: 'conferidas', label: 'Conferidas' },
          { value: 'todas', label: 'Todas' },
        ]}
      />
      <Row>
        <FilterChip label={vendedores.find((v) => v.id === vendedorId)?.name ?? 'Vendedor'} active={!!vendedorId} onPress={() => setPicker(true)} />
      </Row>
      <Text style={[type.secundario, tabular]}>{total} auditoria(s) de vendedores · últimos 30 dias</Text>
      {error ? <Banner tone="danger" text={error} /> : null}
    </View>
  )

  return (
    <View style={estilos.tela}>
      <FlatList
        data={items}
        keyExtractor={(a) => a.id}
        contentContainerStyle={estilos.lista}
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
            <EmptyState icone="images-outline" title={state === 'pendentes' ? 'Tudo conferido' : 'Nenhuma auditoria encontrada'} />
          )
        }
        ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.marinho} style={estilos.carregandoMais} /> : undefined}
        renderItem={({ item }) => <AuditRow audit={item} onPress={() => setSelected(item.id)} />}
      />

      <PickerSheet
        visible={picker}
        title="Filtrar por vendedor"
        value={vendedorId ?? '__all'}
        options={[
          { value: '__all', label: 'Todos os vendedores' },
          ...vendedores.map((v) => ({ value: v.id, label: v.name, detail: v.pendingReviews > 0 ? `${v.pendingReviews} a conferir` : undefined })),
        ]}
        onSelect={(v) => setVendedorId(v === '__all' ? null : v)}
        onClose={() => setPicker(false)}
      />

      <PhotoViewer url={current?.photo.url ?? null} visible={!!current} onClose={() => setSelected(null)} slots>
        {current ? <ReviewPanel key={current.id} audit={current} onReviewed={onReviewed} /> : null}
      </PhotoViewer>
    </View>
  )
}

function Separador() {
  return <View style={estilos.separador} />
}

/**
 * Auditoria de um vendedor no card padrão: o cliente, o tipo e o dia em cima, o vendedor, o que ele decidiu, a foto e,
 * no rodapé, a conferência e a ação. Linha de lista virtualizada: nada entra animando quando ela monta na rolagem; só a
 * troca do rodapé anima, se a conferência mudar com o card na tela.
 */
function AuditRow({ audit, onPress }: { audit: VendorAudit; onPress: () => void }) {
  const decisao = `${auditStatusInfo[audit.status].label} pelo vendedor`
  const estado = estadoConferencia(audit)
  return (
    <LayoutAnimationConfig skipEntering skipExiting>
      <CartaoItem
        icone="camera-outline"
        tomIcone="azul"
        sobre={`${audit.client.name} · ${photoTypeLabels[audit.photo.type]} · ${formatDate(audit.visit.date)}`}
        titulo={audit.vendedor.name}
        descricao={audit.justification ? `${decisao}: "${audit.justification}"` : decisao}
        status={estado}
        acao={audit.review ? <LinkAcao titulo="Ver foto" onPress={onPress} /> : <Button title="Conferir" icone="arrow-forward" iconeDepois small onPress={onPress} />}
        onPress={onPress}
        rotulo={`${audit.vendedor.name}, ${audit.client.name}, ${decisao}, ${estado.texto}`}
      >
        <PhotoThumb url={audit.photo.url} size={sizes.miniatura} onPress={onPress} />
      </CartaoItem>
    </LayoutAnimationConfig>
  )
}

function ReviewPanel({ audit, onReviewed }: { audit: VendorAudit; onReviewed: (a: VendorAudit) => void }) {
  const [marking, setMarking] = useState(false)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState<'CORRETA' | 'INCORRETA' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const correct = audit.status === 'APROVADA' ? 'reprovada' : 'aprovada'

  async function submit(verdict: 'CORRETA' | 'INCORRETA') {
    Keyboard.dismiss()
    setBusy(verdict)
    setError(null)
    try {
      const updated = await api<VendorAudit>(`/supervisor/vendor-audits/${audit.id}/review`, {
        // A explicação é da conferência incorreta (é ela que vai no PDF do vendedor)
        body: { verdict, comment: verdict === 'INCORRETA' ? comment.trim() : undefined },
      })
      onReviewed(updated)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  // Escrevendo a justificativa, a caixa vai para o alto do visualizador e o teclado abre abaixo dela
  useViewerTyping(marking)
  const stopMarking = () => {
    Keyboard.dismiss()
    setMarking(false)
  }

  return (
    <>
      <ViewerInfo>
        <ConteudoPainel>
          {marking ? (
            <CaixaMotivo
              titulo="O que o vendedor errou?"
              valor={comment}
              onChange={setComment}
              dica={`A foto deveria ser ${correct}. Mínimo de ${MIN_JUSTIFICATION} caracteres. Vai no PDF de correções para o vendedor.`}
              acao={{ titulo: 'Marcar incorreta', variante: 'reject', loading: busy === 'INCORRETA', onPress: () => void submit('INCORRETA') }}
              onVoltar={stopMarking}
            />
          ) : null}
          {error ? <Banner tone="danger" text={error} /> : null}
          <CabecalhoFoto
            titulo={audit.client.name}
            detalhe={`${photoTypeLabels[audit.photo.type]} · visita ${formatDate(audit.visit.date)} às ${formatTime(audit.photo.takenAt)} · ${audit.promotor.name}`}
          />
          {audit.photo.products?.length ? (
            <Text style={type.secundario}>Produtos marcados pelo promotor: {audit.photo.products.map((p) => p.name).join(', ')}</Text>
          ) : null}
          <CartaoItem
            sobre={`Auditada em ${formatDateTime(audit.createdAt)}`}
            titulo={audit.vendedor.name}
            descricao={audit.justification ? `"${audit.justification}"` : null}
            status={{ texto: auditStatusInfo[audit.status].label, tom: audit.status === 'APROVADA' ? 'feito' : 'naoFeito' }}
          />
          {audit.review ? (
            <CartaoItem
              sobre={formatDateTime(audit.review.createdAt)}
              titulo="Sua conferência"
              descricao={audit.review.comment}
              status={{ texto: reviewVerdictInfo[audit.review.verdict].label, tom: audit.review.verdict === 'CORRETA' ? 'feito' : 'naoFeito' }}
            />
          ) : null}
        </ConteudoPainel>
      </ViewerInfo>
      {marking ? null : (
        <ViewerFooter>
          <DecisionPair
            negative={{ title: 'Incorreta', onPress: () => setMarking(true), disabled: !!busy }}
            positive={{ title: 'Correta', onPress: () => submit('CORRETA'), loading: busy === 'CORRETA' }}
          />
        </ViewerFooter>
      )}
    </>
  )
}

const estilos = StyleSheet.create({
  tela: { flex: 1, backgroundColor: colors.fundo },
  lista: { padding: space.lg, paddingBottom: space.xxl + space.sm },
  separador: { height: space.sm },
  cabecalho: { gap: space.md, marginBottom: space.md },
  carregando: { marginTop: space.xxl + space.sm },
  carregandoMais: { marginTop: space.md },
})
