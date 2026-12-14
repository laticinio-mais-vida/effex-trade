import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Alert, FlatList, Keyboard, RefreshControl, StyleSheet, Text, View } from 'react-native'
import { LayoutAnimationConfig, type CSSAnimationProperties } from 'react-native-reanimated'
import { Banner, Button, CartaoItem, DecisionPair, EmptyState, LinkAcao, PhotoThumb, Segmented } from '@/components/ui'
import { CabecalhoFoto, CaixaMotivo, CartaoAuditoria, ConteudoPainel } from '@/features/audit/PhotoAuditScreen'
import { PhotoViewer, useViewerTyping, ViewerFooter, ViewerInfo } from '@/features/PhotoViewer'
import { api, errorMessage } from '@/lib/api'
import { emitBadgesChanged } from '@/lib/events'
import { formatDate, formatDateTime, formatTime, MIN_JUSTIFICATION, photoTypeLabels, roleLabels } from '@/lib/format'
import { sentir, useCascataLista } from '@/lib/motion'
import { colors, sizes, space, tabular, type, type TomStatus } from '@/lib/theme'
import type { ContestStatus, Paged, SupervisorContest } from '@/lib/types'

type State = 'pendentes' | 'decididas' | 'todas'
const PAGE_SIZE = 20

/** Estado da contestação em texto: esperando em âmbar, aceita em verde (com ✓), negada em vermelho. */
const estadoContestacao: Record<ContestStatus, { texto: string; tom: TomStatus }> = {
  PENDENTE: { texto: 'Aguardando decisão', tom: 'pendente' },
  ACEITA: { texto: 'Aceita', tom: 'feito' },
  NEGADA: { texto: 'Negada', tom: 'naoFeito' },
}

/** Supervisor decide as contestações dos promotores da equipe sobre fotos reprovadas. */
export function ContestScreen() {
  const [state, setState] = useState<State>('pendentes')
  const [items, setItems] = useState<SupervisorContest[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const requestId = useRef(0)
  // Primeira abertura na sessão: as primeiras linhas sobem uma a uma
  const entrada = useCascataLista('contestacoes', !loading)

  const load = useCallback(
    async (targetPage: number, mode: 'reset' | 'more' | 'refresh' | 'silent') => {
      const id = ++requestId.current
      if (mode === 'more') setLoadingMore(true)
      if (mode === 'refresh') setRefreshing(true)
      try {
        const params = new URLSearchParams({ state, page: String(targetPage), pageSize: String(PAGE_SIZE) })
        const res = await api<Paged<SupervisorContest>>(`/supervisor/contests?${params.toString()}`)
        if (id !== requestId.current) return
        setItems((prev) => (mode === 'more' ? [...prev, ...res.items.filter((c) => !prev.some((x) => x.id === c.id))] : res.items))
        setTotal(res.total)
        setPage(targetPage)
        setError(null)
      } catch (e) {
        if (id === requestId.current && mode !== 'silent') setError(errorMessage(e))
      } finally {
        if (id === requestId.current) {
          setLoading(false)
          setLoadingMore(false)
          setRefreshing(false)
        }
      }
    },
    [state],
  )

  useEffect(() => {
    setLoading(true)
    setItems([])
    void load(1, 'reset')
  }, [load])

  // Contestação nova chega enquanto o supervisor está em outra aba: atualiza ao voltar (sem fechar a foto aberta)
  useFocusEffect(
    useCallback(() => {
      if (!selected) void load(1, 'silent')
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load]),
  )

  const current = items.find((c) => c.id === selected) ?? null

  // Depois de decidir, a próxima contestação abre sozinha (em qualquer filtro)
  function onDecided(updated: SupervisorContest) {
    emitBadgesChanged()
    const index = items.findIndex((c) => c.id === updated.id)
    if (state === 'pendentes') {
      const rest = items.filter((c) => c.id !== updated.id)
      setItems(rest)
      setTotal((t) => Math.max(0, t - 1))
      setSelected(rest[index]?.id ?? rest[index - 1]?.id ?? null)
      if (!rest[index] && rest.length < total - 1) void load(page + 1, 'more')
    } else {
      setItems((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))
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
          { value: 'pendentes', label: 'Aguardando' },
          { value: 'decididas', label: 'Decididas' },
          { value: 'todas', label: 'Todas' },
        ]}
      />
      <Text style={[type.secundario, tabular]}>{total} contestação(ões)</Text>
      {error ? <Banner tone="danger" text={error} /> : null}
    </View>
  )

  return (
    <View style={estilos.tela}>
      <FlatList
        data={items}
        keyExtractor={(c) => c.id}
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
            <EmptyState icone="chatbubbles-outline" title={state === 'pendentes' ? 'Nenhuma contestação esperando' : 'Nenhuma contestação'} />
          )
        }
        ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.marinho} style={estilos.carregandoMais} /> : undefined}
        renderItem={({ item, index }) => <ContestRow contest={item} entrada={entrada(index)} onPress={() => setSelected(item.id)} />}
      />

      <PhotoViewer url={current?.photo.url ?? null} visible={!!current} onClose={() => setSelected(null)} slots>
        {current ? <DecidePanel key={current.id} contest={current} onDecided={onDecided} /> : null}
      </PhotoViewer>
    </View>
  )
}

function Separador() {
  return <View style={estilos.separador} />
}

/**
 * Contestação no card padrão: o ícone de conversa em âmbar, quem contestou, o cliente, a explicação do promotor, a
 * foto e, no rodapé, o estado e a ação. Linha de lista virtualizada: nada entra animando quando ela monta na rolagem
 * (a cascata da primeira abertura vem pela `entrada`, que é animação CSS).
 */
function ContestRow({ contest, entrada, onPress }: { contest: SupervisorContest; entrada: CSSAnimationProperties | null; onPress: () => void }) {
  const estado = estadoContestacao[contest.status]
  const pendente = contest.status === 'PENDENTE'
  return (
    <LayoutAnimationConfig skipEntering skipExiting>
      <CartaoItem
        entrada={entrada}
        icone="chatbubbles-outline"
        tomIcone="ambar"
        sobre={`${contest.promotor.name} · ${photoTypeLabels[contest.photo.type]} · ${formatDate(contest.visit.date)}`}
        titulo={contest.client.name}
        descricao={`"${contest.reason}"`}
        status={estado}
        acao={pendente ? <Button title="Decidir" icone="arrow-forward" iconeDepois small onPress={onPress} /> : <LinkAcao titulo="Ver foto" onPress={onPress} />}
        onPress={onPress}
        rotulo={`${contest.promotor.name}, ${contest.client.name}, ${estado.texto}`}
      >
        <PhotoThumb url={contest.photo.url} size={sizes.miniatura} onPress={onPress} />
      </CartaoItem>
    </LayoutAnimationConfig>
  )
}

function DecidePanel({ contest, onDecided }: { contest: SupervisorContest; onDecided: (c: SupervisorContest) => void }) {
  const [denying, setDenying] = useState(false)
  const [response, setResponse] = useState('')
  const [busy, setBusy] = useState<'ACEITA' | 'NEGADA' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const pending = contest.status === 'PENDENTE'

  // Escrevendo a resposta, a caixa vai para o alto do visualizador e o teclado abre abaixo dela
  useViewerTyping(denying)

  async function decide(decision: 'ACEITA' | 'NEGADA') {
    Keyboard.dismiss()
    setBusy(decision)
    setError(null)
    try {
      const updated = await api<SupervisorContest>(`/supervisor/contests/${contest.id}/decide`, {
        body: { decision, response: decision === 'NEGADA' ? response.trim() : undefined },
      })
      // A decisão vale: o retorno tátil no instante em que a API responde
      sentir.sucesso()
      setDenying(false)
      onDecided(updated)
    } catch (e) {
      sentir.erro()
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  function confirmAccept() {
    Alert.alert('Aceitar a contestação?', 'A foto passa a valer como aprovada. Se quem reprovou foi o vendedor, a auditoria dele fica como incorreta.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Aceitar', onPress: () => void decide('ACEITA') },
    ])
  }

  const stop = () => {
    Keyboard.dismiss()
    setDenying(false)
  }

  // Decidida: quem decidiu e quando, no rodapé do card da contestação
  const decisao = pending
    ? estadoContestacao.PENDENTE
    : {
        texto: `${contest.status === 'ACEITA' ? 'Aceita' : 'Negada'} por ${contest.decidedBy?.name ?? '—'} em ${formatDateTime(contest.decidedAt)}`,
        tom: estadoContestacao[contest.status].tom,
      }

  return (
    <>
      <ViewerInfo>
        <ConteudoPainel>
          {denying ? (
            <CaixaMotivo
              titulo="Por que a reprovação continua?"
              valor={response}
              onChange={setResponse}
              placeholder="Ex.: a foto não mostra os preços; tire de mais longe"
              dica={`Mínimo de ${MIN_JUSTIFICATION} caracteres. O promotor vê esta resposta.`}
              acao={{ titulo: 'Negar', variante: 'reject', loading: busy === 'NEGADA', onPress: () => void decide('NEGADA') }}
              onVoltar={stop}
            />
          ) : null}
          {error ? <Banner tone="danger" text={error} /> : null}
          <CabecalhoFoto
            titulo={contest.client.name}
            detalhe={`${photoTypeLabels[contest.photo.type]} · ${formatDate(contest.visit.date)} às ${formatTime(contest.photo.takenAt)} · ${contest.promotor.name}`}
          />
          {contest.audits.map((a) => (
            <CartaoAuditoria key={a.id} audit={a} titulo={`${a.auditor.name} (${roleLabels[a.auditor.role]})`} />
          ))}
          <CartaoItem
            icone="chatbubbles-outline"
            tomIcone="ambar"
            sobre={`Enviada em ${formatDateTime(contest.createdAt)}`}
            titulo={`Contestação de ${contest.promotor.name}`}
            descricao={`"${contest.reason}"`}
            status={decisao}
          >
            {!pending && contest.response ? <Text style={type.texto}>{contest.response}</Text> : null}
          </CartaoItem>
        </ConteudoPainel>
      </ViewerInfo>
      {pending && !denying ? (
        <ViewerFooter>
          <DecisionPair
            negative={{ title: 'Negar', onPress: () => setDenying(true), disabled: !!busy }}
            positive={{ title: 'Aceitar', onPress: confirmAccept, loading: busy === 'ACEITA' }}
          />
        </ViewerFooter>
      ) : null}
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
