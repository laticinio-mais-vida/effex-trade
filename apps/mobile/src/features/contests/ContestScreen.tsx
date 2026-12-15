import Ionicons from '@expo/vector-icons/Ionicons'
import { Image } from 'expo-image'
import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, Keyboard, RefreshControl, StyleSheet, Text, View } from 'react-native'
import Animated, { LayoutAnimationConfig, type CSSAnimationProperties } from 'react-native-reanimated'
import {
  Banner,
  BotaoContorno,
  Button,
  CampoEscolha,
  CartaoItem,
  DecisionPair,
  EmptyState,
  Field,
  PickerSheet,
  Pressavel,
  Segmented,
  Sheet,
  showToast,
  TextAction,
} from '@/components/ui'
import { MOTIVO_FOTO, PhotoViewer, type EstadoFoto } from '@/features/PhotoViewer'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { resolveUrl } from '@/lib/config'
import { emitBadgesChanged } from '@/lib/events'
import { formatDate, formatDiaHora, formatDiaMes, MIN_JUSTIFICATION, photoTypeLabels, roleLabels } from '@/lib/format'
import { entradaFade, sentir, useCascataLista } from '@/lib/motion'
import { sendDecision, usePendingRefs, useReloadWhenSent } from '@/lib/offline/decisions'
import { colors, motion, radius, sizes, space, tabular, tonsIcone, type, type TomStatus } from '@/lib/theme'
import type { Paged, SupervisorContest, Team } from '@/lib/types'

type State = 'pendentes' | 'decididas' | 'todas'
const PAGE_SIZE = 20
const ALL = '__todos__'

/** "1 pendente", "3 pendentes" */
function plural(n: number, um: string, varios: string) {
  return `${n} ${n === 1 ? um : varios}`
}

/** A contagem que vira o título da lista, em cada estado */
const CONTAGEM: Record<State, [string, string]> = {
  pendentes: ['pendente', 'pendentes'],
  decididas: ['decidida', 'decididas'],
  todas: ['contestação', 'contestações'],
}

/**
 * Supervisor decide as contestações dos promotores da equipe sobre fotos reprovadas. Cada card abre a folha "Decidir
 * contestação"; a foto enviada abre no visualizador, só para ver. Decidida, o card muda no lugar e vem o aviso rápido.
 */
export function ContestScreen() {
  const [state, setState] = useState<State>('pendentes')
  const [promotorId, setPromotorId] = useState<string | null>(null)
  const [promotores, setPromotores] = useState<{ id: string; name: string }[]>([])
  const [folhaFiltros, setFolhaFiltros] = useState(false)
  const [items, setItems] = useState<SupervisorContest[]>([])
  const [total, setTotal] = useState(0)
  // Decididas aqui com a aba Pendentes aberta: continuam na lista (mudam no lugar), mas saem da contagem
  const [decididasAqui, setDecididasAqui] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A contestação da folha fica guardada como abriu, para a folha não mudar enquanto fecha
  const [decidindo, setDecidindo] = useState<SupervisorContest | null>(null)
  const [folhaAberta, setFolhaAberta] = useState(false)
  // Cada abertura começa do zero (sem o "negar" nem o texto de uma abertura anterior)
  const [aberturas, setAberturas] = useState(0)
  // A foto fica guardada enquanto o visualizador fecha em fade
  const [foto, setFoto] = useState<string | null>(null)
  const [fotoAberta, setFotoAberta] = useState(false)
  const requestId = useRef(0)
  // Primeira abertura na sessão: as primeiras linhas sobem uma a uma
  const entrada = useCascataLista('contestacoes', !loading)
  // Decisão tomada sem internet: fica guardada no celular. A que o servidor ainda devolve como pendente sai da lista
  // "Pendentes" até o envio; a decidida agora continua no lugar, já com a decisão (como as decididas com internet)
  const waiting = usePendingRefs()

  const load = useCallback(
    async (targetPage: number, mode: 'reset' | 'more' | 'refresh' | 'silent') => {
      const id = ++requestId.current
      if (mode === 'more') setLoadingMore(true)
      if (mode === 'refresh') setRefreshing(true)
      try {
        const params = new URLSearchParams({ state, page: String(targetPage), pageSize: String(PAGE_SIZE) })
        if (promotorId) params.set('promotorId', promotorId)
        const res = await api<Paged<SupervisorContest>>(`/supervisor/contests?${params.toString()}`)
        if (id !== requestId.current) return
        setItems((prev) => (mode === 'more' ? [...prev, ...res.items.filter((c) => !prev.some((x) => x.id === c.id))] : res.items))
        if (mode !== 'more') setDecididasAqui(0)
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
    [state, promotorId],
  )

  useEffect(() => {
    setLoading(true)
    setItems([])
    void load(1, 'reset')
  }, [load])

  // Contestação nova chega enquanto o supervisor está em outra aba: atualiza ao voltar (sem mexer na folha aberta).
  // Os promotores da equipe são as opções do filtro.
  useFocusEffect(
    useCallback(() => {
      if (!folhaAberta) void load(1, 'silent')
      api<Team>('/supervisor/team')
        .then((t) => setPromotores(t.promotores.map((p) => ({ id: p.id, name: p.name }))))
        .catch(() => {})
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load]),
  )

  function abrirDecidir(c: SupervisorContest) {
    setDecidindo(c)
    setAberturas((n) => n + 1)
    setFolhaAberta(true)
  }

  function verFoto(url: string) {
    setFoto(url)
    setFotoAberta(true)
  }

  // Decidida: a folha fecha, o card muda no lugar e vem o aviso
  function onDecided(updated: SupervisorContest) {
    setFolhaAberta(false)
    setItems((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))
    if (state === 'pendentes') setDecididasAqui((n) => n + 1)
    emitBadgesChanged()
    showToast(updated.status === 'ACEITA' ? 'Contestação aceita' : 'Contestação negada', updated.client.name)
  }

  const shown = state === 'pendentes' ? items.filter((c) => !(c.status === 'PENDENTE' && waiting.has(`contest:${c.id}`))) : items
  useReloadWhenSent(useCallback(() => void load(1, 'refresh'), [load]))

  const [um, varios] = CONTAGEM[state]
  const contagem = Math.max(0, total - decididasAqui)
  const header = (
    <View style={estilos.cabecalho}>
      <Segmented
        value={state}
        onChange={setState}
        options={[
          { value: 'pendentes', label: 'Pendentes' },
          { value: 'decididas', label: 'Decididas' },
          { value: 'todas', label: 'Todas' },
        ]}
      />
      <View style={estilos.linhaTitulo}>
        <Text style={[type.tituloLista, estilos.titulo, loading && estilos.oculto]} accessibilityRole="header">
          {plural(contagem, um, varios)}
        </Text>
        <BotaoContorno
          titulo={promotorId ? 'Filtros · 1' : 'Filtros'}
          rotulo={promotorId ? 'Filtros, 1 ligado' : 'Filtros'}
          icone="options-outline"
          ativo={!!promotorId}
          onPress={() => setFolhaFiltros(true)}
        />
      </View>
      {error ? <Banner tone="danger" text={error} /> : null}
    </View>
  )

  return (
    <View style={estilos.tela}>
      <FlatList
        data={shown}
        extraData={state}
        keyExtractor={(c) => c.id}
        contentContainerStyle={estilos.lista}
        ListHeaderComponent={header}
        ItemSeparatorComponent={Separador}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(1, 'refresh')} colors={[colors.marinho]} />}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (!loadingMore && !loading && items.length - decididasAqui < total) void load(page + 1, 'more')
        }}
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator color={colors.marinho} style={estilos.carregando} />
          ) : (
            <EmptyState icone="chatbubbles-outline" title={state === 'pendentes' ? 'Nenhuma contestação esperando' : 'Nenhuma contestação'} />
          )
        }
        ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.marinho} style={estilos.carregandoMais} /> : undefined}
        renderItem={({ item, index }) => (
          <ContestRow
            contest={item}
            mostrarAguardando={state === 'todas'}
            entrada={entrada(index)}
            onDecidir={() => abrirDecidir(item)}
            onVerFoto={() => verFoto(item.photo.url)}
          />
        )}
      />

      <FolhaFiltros
        visible={folhaFiltros}
        promotorId={promotorId}
        promotores={promotores}
        onAplicar={(id) => {
          setPromotorId(id)
          setFolhaFiltros(false)
        }}
        onClose={() => setFolhaFiltros(false)}
      />
      {decidindo ? (
        <FolhaDecidir key={aberturas} contest={decidindo} visible={folhaAberta} onClose={() => setFolhaAberta(false)} onDecided={onDecided} />
      ) : null}
      <PhotoViewer url={foto} visible={fotoAberta} onClose={() => setFotoAberta(false)} />
    </View>
  )
}

function Separador() {
  return <View style={estilos.separador} />
}

/** Link "Ver foto enviada", com o ícone de imagem e 48 de toque. */
function LinkFoto({ onPress }: { onPress: () => void }) {
  return (
    <Pressavel onPress={onPress} accessibilityRole="button" style={estilos.linkFoto}>
      <Ionicons name="image-outline" size={sizes.iconeComTexto} color={colors.marinho} />
      <Text style={type.acaoTexto}>Ver foto enviada</Text>
    </Pressavel>
  )
}

/**
 * Contestação no card padrão: a câmera em azul, quem contestou, o tipo e o dia em cima, o cliente, o texto do promotor
 * e o link da foto; negada, a resposta ao promotor. No rodapé, pendente: "Decidir" (e "Aguardando decisão" na aba
 * Todas); decidida: quem decidiu e quando. Linha de lista virtualizada: nada entra animando quando ela monta na
 * rolagem; quando a decisão sai, o rodapé troca no lugar.
 */
function ContestRow({
  contest,
  mostrarAguardando,
  entrada,
  onDecidir,
  onVerFoto,
}: {
  contest: SupervisorContest
  mostrarAguardando: boolean
  entrada: CSSAnimationProperties | null
  onDecidir: () => void
  onVerFoto: () => void
}) {
  const pendente = contest.status === 'PENDENTE'
  const quem = contest.decidedBy?.name ?? '—'
  const status: { texto: string; tom: TomStatus } | null = pendente
    ? mostrarAguardando
      ? { texto: 'Aguardando decisão', tom: 'pendente' }
      : null
    : contest.status === 'ACEITA'
      ? { texto: `Aceita por ${quem} em ${formatDiaMes(contest.decidedAt)}`, tom: 'feito' }
      : { texto: `Negada por ${quem} em ${formatDiaMes(contest.decidedAt)}`, tom: 'naoFeito' }
  return (
    <LayoutAnimationConfig skipEntering skipExiting>
      <CartaoItem
        entrada={entrada}
        icone="camera-outline"
        tomIcone="azul"
        sobre={`${contest.promotor.name} · ${photoTypeLabels[contest.photo.type]} · ${formatDate(contest.visit.date)}`}
        titulo={contest.client.name}
        descricao={`"${contest.reason}"`}
        extra={
          <>
            <LinkFoto onPress={onVerFoto} />
            {contest.status === 'NEGADA' && contest.response ? (
              <View style={estilos.resposta}>
                <Text style={type.sobretitulo}>Resposta ao promotor</Text>
                <Text style={type.texto}>{contest.response}</Text>
              </View>
            ) : null}
          </>
        }
        status={status}
        acao={pendente ? <Button title="Decidir" icone="arrow-forward" iconeDepois small onPress={onDecidir} /> : null}
        onPress={pendente ? onDecidir : undefined}
        rotulo={`${contest.promotor.name}, ${contest.client.name}, ${status?.texto ?? 'aguardando decisão'}`}
      />
    </LayoutAnimationConfig>
  )
}

/** Folha "Filtros" das contestações: só o promotor. Vale ao tocar Aplicar. */
function FolhaFiltros({
  visible,
  promotorId,
  promotores,
  onAplicar,
  onClose,
}: {
  visible: boolean
  promotorId: string | null
  promotores: { id: string; name: string }[]
  onAplicar: (id: string | null) => void
  onClose: () => void
}) {
  const [rascunho, setRascunho] = useState(promotorId)
  const [picker, setPicker] = useState(false)
  // Ao abrir, a folha começa do filtro que está valendo
  useEffect(() => {
    if (visible) setRascunho(promotorId)
  }, [visible, promotorId])
  const nome = rascunho ? (promotores.find((p) => p.id === rascunho)?.name ?? 'Promotor') : 'Todos os promotores'
  return (
    <Sheet visible={visible} title="Filtros" onClose={onClose} flutuante>
      <CampoEscolha rotulo="Promotor" valor={nome} onPress={() => setPicker(true)} />
      <View style={estilos.folhaAcoes}>
        <TextAction title="Limpar filtros" onPress={() => setRascunho(null)} />
        <Button title="Aplicar" onPress={() => onAplicar(rascunho)} style={estilos.botaoCheio} />
      </View>
      {/* A lista de opções abre por cima da folha (dentro dela, para funcionar também no iOS) */}
      <PickerSheet
        visible={picker}
        title="Promotor"
        value={rascunho ?? ALL}
        options={[{ value: ALL, label: 'Todos os promotores' }, ...promotores.map((p) => ({ value: p.id, label: p.name }))]}
        onSelect={(v) => setRascunho(v === ALL ? null : v)}
        onClose={() => setPicker(false)}
      />
    </Sheet>
  )
}

/**
 * Miniatura da foto na folha de decidir: o toque amplia. Se a foto não carregar, aparece o ícone de recarregar e o
 * toque tenta de novo. Avisa o estado para a folha bloquear a decisão.
 */
function MiniaturaFoto({ url, onEstado, onAmpliar }: { url: string; onEstado: (e: EstadoFoto) => void; onAmpliar: () => void }) {
  const [tentativa, setTentativa] = useState(0)
  const [erro, setErro] = useState(false)
  return (
    <Pressavel
      accessibilityRole="imagebutton"
      accessibilityLabel={erro ? 'A foto não carregou. Tentar de novo' : 'Ampliar a foto'}
      escala={motion.escala.cartao}
      onPress={
        erro
          ? () => {
              setErro(false)
              onEstado('carregando')
              setTentativa((t) => t + 1)
            }
          : onAmpliar
      }
      style={estilos.miniatura}
    >
      <Image
        key={tentativa}
        source={{ uri: resolveUrl(url) }}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        transition={motion.duracao.rapida}
        onLoad={() => onEstado('ok')}
        onError={() => {
          setErro(true)
          onEstado('erro')
        }}
      />
      {erro ? (
        <View style={estilos.miniaturaErro}>
          <Ionicons name="refresh" size={sizes.icone} color={colors.textoSecundario} />
        </View>
      ) : null}
    </Pressavel>
  )
}

/**
 * Folha "Decidir contestação": a foto (o toque amplia), quem reprovou e por quê, o que o promotor contestou, o que
 * acontece se aceitar e o par Negar/Aceitar. Aceitar decide direto (a folha já é a confirmação). Negar troca a folha
 * para "Negar contestação", com a resposta ao promotor; escrevendo, a folha fica acima do teclado.
 */
function FolhaDecidir({
  contest,
  visible,
  onClose,
  onDecided,
}: {
  contest: SupervisorContest
  visible: boolean
  onClose: () => void
  onDecided: (c: SupervisorContest) => void
}) {
  const { user } = useAuth()
  const [negando, setNegando] = useState(false)
  const [response, setResponse] = useState('')
  const [busy, setBusy] = useState<'ACEITA' | 'NEGADA' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [foto, setFoto] = useState<EstadoFoto>('carregando')
  const [ampliada, setAmpliada] = useState(false)
  const tipo = photoTypeLabels[contest.photo.type]
  const reprovacoes = contest.audits.filter((a) => a.status === 'REPROVADA')
  const vendedorReprovou = reprovacoes.some((a) => a.auditor.role === 'VENDEDOR')
  const curto = response.trim().length < MIN_JUSTIFICATION

  async function decide(decision: 'ACEITA' | 'NEGADA') {
    Keyboard.dismiss()
    setBusy(decision)
    setError(null)
    try {
      const answer = decision === 'NEGADA' ? response.trim() : undefined
      const res = await sendDecision<SupervisorContest>(
        `/supervisor/contests/${contest.id}/decide`,
        { body: { decision, response: answer } },
        { label: `Contestação ${decision === 'ACEITA' ? 'aceita' : 'negada'} · ${contest.promotor.name}`, refs: [`contest:${contest.id}`] },
      )
      // A decisão vale: o retorno tátil no instante em que a API responde (ou em que ela fica guardada no celular)
      sentir.sucesso()
      // Sem internet a decisão ficou na fila: a tela segue como se já tivesse sido gravada
      const decided = { status: decision, response: answer ?? null, decidedAt: new Date().toISOString(), decidedBy: { id: user?.id ?? '', name: user?.name ?? '' } }
      onDecided(res.queued ? { ...contest, ...decided } : res.data)
    } catch (e) {
      sentir.erro()
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  function voltar() {
    Keyboard.dismiss()
    setError(null)
    setNegando(false)
  }

  return (
    <Sheet visible={visible} title={negando ? 'Negar contestação' : 'Decidir contestação'} onClose={onClose} flutuante>
      {/* Trocar entre decidir e negar: o conteúdo novo entra em fade, a folha fica onde está */}
      {negando ? (
        <Animated.View key="negar" entering={entradaFade} style={estilos.conteudo}>
          <Text style={[type.secundario, tabular]}>{`${contest.client.name} · ${tipo} · ${contest.promotor.name}`}</Text>
          <Field
            label="Por que a reprovação continua?"
            value={response}
            onChangeText={setResponse}
            multiline
            autoFocus
            placeholder="Ex.: a foto não mostra os preços; tire de mais longe"
            hint={`Mínimo de ${MIN_JUSTIFICATION} caracteres. O promotor vê esta resposta.`}
          />
          {error ? <Banner tone="danger" text={error} /> : null}
          <View style={estilos.acoes}>
            <Button variant="text" title="Voltar" onPress={voltar} />
            <Button
              title="Negar contestação"
              variant="reject"
              onPress={() => void decide('NEGADA')}
              loading={busy === 'NEGADA'}
              disabled={curto}
              missing={`Escreva pelo menos ${MIN_JUSTIFICATION} caracteres`}
              style={estilos.botaoCheio}
            />
          </View>
        </Animated.View>
      ) : (
        <Animated.View key="decidir" entering={entradaFade} style={estilos.conteudo}>
          <View style={estilos.linhaFoto}>
            <MiniaturaFoto url={contest.photo.url} onEstado={setFoto} onAmpliar={() => setAmpliada(true)} />
            <View style={estilos.linhaFotoTextos}>
              <Text style={type.tituloAtividade}>{contest.client.name}</Text>
              <Text style={[type.secundario, tabular]}>{`${tipo} · ${formatDiaHora(contest.photo.takenAt)} · ${contest.promotor.name}`}</Text>
            </View>
          </View>
          {reprovacoes.map((a) => (
            <View key={a.id} style={[estilos.caixa, estilos.caixaReprovada]}>
              <Text style={[type.rotulo, estilos.textoReprovada]}>{`Reprovada por ${a.auditor.name} (${roleLabels[a.auditor.role]})`}</Text>
              {a.justification ? <Text style={type.texto}>{`"${a.justification}"`}</Text> : null}
            </View>
          ))}
          <View style={[estilos.caixa, estilos.caixaContestacao]}>
            <Text style={type.rotulo}>{`Contestação de ${contest.promotor.name}`}</Text>
            <Text style={type.texto}>{`"${contest.reason}"`}</Text>
          </View>
          <Text style={type.secundario}>
            {vendedorReprovou
              ? 'Se aceitar, a foto passa a valer como aprovada e a auditoria do vendedor fica como incorreta.'
              : 'Se aceitar, a foto passa a valer como aprovada.'}
          </Text>
          {error ? <Banner tone="danger" text={error} /> : null}
          <DecisionPair
            negative={{ title: 'Negar', onPress: () => setNegando(true), disabled: !!busy }}
            positive={{ title: 'Aceitar', onPress: () => void decide('ACEITA'), loading: busy === 'ACEITA' }}
            motivo={foto === 'erro' ? MOTIVO_FOTO : null}
          />
        </Animated.View>
      )}
      {/* A foto ampliada abre por cima da folha (dentro dela, para funcionar também no iOS) */}
      <PhotoViewer url={contest.photo.url} visible={ampliada} onClose={() => setAmpliada(false)} />
    </Sheet>
  )
}

const estilos = StyleSheet.create({
  tela: { flex: 1, backgroundColor: colors.fundo },
  lista: { padding: space.lg, paddingBottom: space.xxl + space.sm },
  separador: { height: space.sm },
  cabecalho: { gap: space.md, marginBottom: space.md },
  carregando: { marginTop: space.xxl + space.sm },
  carregandoMais: { marginTop: space.md },
  oculto: { opacity: 0 },
  // A contagem à esquerda e o botão à direita; quebra a linha se não couber
  linhaTitulo: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: space.sm, rowGap: space.sm },
  titulo: { flexGrow: 1, flexShrink: 1 },
  // O link encosta no texto de cima (o toque de 48 continua)
  linkFoto: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: space.xs + space.xs / 2, minHeight: sizes.toque, marginVertical: -space.sm },
  resposta: { gap: space.xs / 2, backgroundColor: colors.listaAcoes, borderRadius: radius.md, padding: space.md },
  folhaAcoes: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.xs },
  botaoCheio: { flex: 1 },
  conteudo: { gap: space.md },
  linhaFoto: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  linhaFotoTextos: { flex: 1, gap: space.xs / 2 },
  miniatura: {
    width: sizes.miniaturaFolha,
    height: sizes.miniaturaFolha,
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: colors.neutroSuave,
  },
  miniaturaErro: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  caixa: { gap: space.xs, borderRadius: radius.md, padding: space.md },
  caixaReprovada: { backgroundColor: colors.naoFeitoSuave },
  textoReprovada: { color: colors.naoFeito },
  caixaContestacao: { backgroundColor: tonsIcone.azul.fundo },
  // "Voltar" à esquerda e o botão cheio ocupando o resto; o aviso do que falta fica embaixo só do botão
  acoes: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
})
