import Ionicons from '@expo/vector-icons/Ionicons'
import { useRouter } from 'expo-router'
import { useRef, useState, type ReactNode } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import Animated, { useAnimatedRef } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  Banner,
  Button,
  CabecalhoSecao,
  Carregando,
  CartaoItem,
  EmptyState,
  ErroCarregar,
  Interruptor,
  LinkAcao,
  ListaAcoes,
  ListaAgrupada,
  Muted,
  Pressavel,
  Screen,
  Sheet,
  showToast,
  ToastHost,
  TopoMarca,
} from '@/components/ui'
import { ReorderList } from '@/features/ReorderList'
import { RouteMap } from '@/features/supervisor/RouteMap'
import { api, errorMessage } from '@/lib/api'
import { addDays, formatNumber, formatShortDay, isDefaultStructure, placeOf, structureLabel, todayLocal, visitStatusInfo } from '@/lib/format'
import { frequencyLabel, nextVisits, upcomingWeekdays, WEEK_ORDER, weekdayName, weekdayOf, weekdayShort } from '@/lib/routeFrequency'
import { distanceMeters, pathMeters, suggestOrder } from '@/lib/routeOrder'
import { borders, colors, fonts, motion, radius, sizes, space, tabular, type as typeScale } from '@/lib/theme'
import type { Client, Coord, RouteClient, RouteDay, RouteDayRules, RouteDistances, RouteWeek, ScheduledVisit, TodayRouteUpdate } from '@/lib/types'
import { useQuery } from '@/lib/useQuery'
import { corpoDoDia, doDia, frequencyProblem, listNames, nasProximas, todo, trocarDia } from './roteiro/campos'
import { FolhaCliente, tituloFolha, type ModoFolha } from './roteiro/FolhaCliente'
import { IncluirClientes, type Agendamento, type ResultadoAgenda } from './roteiro/IncluirClientes'

const fmtKm = (meters: number) => `${formatNumber(meters / 1000, 1)} km`
const modoDistancia: Record<RouteDistances['source'], string> = { ruas: 'pelas ruas', linha_reta: 'em linha reta', misto: 'parte pelas ruas, parte em linha reta' }

/**
 * Escolha do dia no Dia do promotor, como as abas de Roteiros no painel: segunda a domingo, cada dia com quantos
 * clientes tem. O dia de hoje fica destacado (fundo verde claro e o selo "hoje") e abre o dia de hoje, com o andamento,
 * as liberações e as mudanças só de hoje; os outros abrem o roteiro fixo daquele dia da semana.
 */
export function SeletorDia({
  valor,
  onChange,
  hoje,
  totalHoje,
  porDia,
}: {
  /** Dia da semana mostrado (0 = domingo) */
  valor: number
  onChange: (d: number) => void
  /** Data de hoje (AAAA-MM-DD), para destacar o dia da semana de hoje */
  hoje: string
  /** Clientes no dia de hoje (no lugar do número do roteiro fixo, no dia de hoje) */
  totalHoje?: number | null
  /** Clientes do roteiro fixo em cada dia da semana (sem ele, os dias aparecem sem o número) */
  porDia?: Partial<Record<number, number>> | null
}) {
  const diaDeHoje = weekdayOf(hoje)
  const plural = (n: number) => (n === 1 ? '1 cliente' : `${n} clientes`)
  return (
    <View style={estilos.seletor} accessibilityRole="tablist">
      {WEEK_ORDER.map((d) => {
        const on = d === valor
        const ehHoje = d === diaDeHoje
        const numero = ehHoje && totalHoje != null ? totalHoje : porDia ? (porDia[d] ?? 0) : null
        return (
          <Pressable
            key={d}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${ehHoje ? `Hoje, ${weekdayName[d]}` : `Roteiro fixo de ${weekdayName[d]}`}${numero != null ? `, ${plural(numero)}` : ''}`}
            onPress={() => onChange(d)}
            style={[estilos.seletorItem, ehHoje && estilos.seletorHoje, on && estilos.seletorAtivo]}
          >
            <Text
              style={[estilos.seletorRotulo, ehHoje && estilos.seletorRotuloHoje, on && estilos.seletorRotuloAtivo]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
            >
              {weekdayShort[d]}
            </Text>
            <Text style={[estilos.seletorNumero, tabular]} numberOfLines={1}>
              {numero ?? ' '}
            </Text>
            {ehHoje ? (
              <View style={estilos.seloHoje}>
                <Text allowFontScaling={false} style={estilos.seloHojeTexto}>
                  hoje
                </Text>
              </View>
            ) : null}
          </Pressable>
        )
      })}
    </View>
  )
}

/**
 * Roteiro fixo de um dia da semana do promotor, com o que Roteiros oferece no painel: os botões do dia (cerca, ordem e
 * almoço automático); os clientes na ordem, com a frequência, a próxima visita, a estrutura, as datas em que estão fora
 * (com Desfazer), os botões de cerca e ordem e o ✕ de tirar do roteiro; tocar num cliente abre os dias da semana dele,
 * a frequência, a estrutura, as atividades extras, ajustar a localização e tirar do roteiro; incluir um ou vários
 * clientes (nos dias da semana ou só numa data); alterar a ordem, com a sugestão de menor deslocamento; o deslocamento
 * estimado e o mapa do dia; as visitas pontuais.
 *
 * Diferente do painel, não há "Salvar roteiro": cada mudança grava na hora (o mesmo PUT /admin/routes/:id, com os dias
 * inteiros) e, sendo o dia de hoje, já vale no app do promotor nos clientes ainda por atender. As gravações saem uma de
 * cada vez, na ordem dos toques.
 */
export function RoteiroSemana({
  promotorId,
  nome,
  weekday,
  onDia,
  onVerHoje,
  totalHoje,
}: {
  promotorId: string
  nome?: string
  weekday: number
  onDia: (d: number) => void
  /** No roteiro fixo do dia da semana de hoje: volta ao dia de hoje (andamento, liberações e as mudanças só de hoje) */
  onVerHoje?: () => void
  totalHoje?: number | null
}) {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const hoje = todayLocal()
  const query = useQuery(() => api<RouteWeek>(`/admin/routes/${promotorId}`), [promotorId])
  // Distâncias entre os clientes do dia (pelas ruas, quando o servidor tem rotas): só buscam de novo se mudar o conjunto
  const conjunto = [...new Set(query.data?.weekdays.find((w) => w.weekday === weekday)?.clients.map((c) => c.id) ?? [])].sort()
  const distancias = useQuery(
    () => (conjunto.length > 1 ? api<RouteDistances>('/admin/route-distances', { method: 'POST', body: { clientIds: conjunto } }) : Promise.resolve(null)),
    [conjunto.join()],
  )

  // Gravações em fila; enquanto houver alguma no ar, a tela mostra o que já mudou (atual) e só recarrega no fim
  const fila = useRef<Promise<unknown>>(Promise.resolve())
  const noAr = useRef(0)
  const atual = useRef<RouteWeek | null>(null)
  if (noAr.current === 0) atual.current = query.data
  /** Botões gravando agora (a chave de cada um) */
  const [gravando, setGravando] = useState<string[]>([])
  const [aviso, setAviso] = useState<string | null>(null)

  /** Cliente com a folha aberta e o que ela mostra */
  const [folha, setFolha] = useState<{ cliente: RouteClient; modo: ModoFolha } | null>(null)
  const [incluindo, setIncluindo] = useState(false)
  const [ordenando, setOrdenando] = useState(false)
  const [ordem, setOrdem] = useState<string[]>([])
  const [sugestao, setSugestao] = useState<string | null>(null)
  /** Rolagem da folha de alterar a ordem: a lista de arrastar rola sozinha quando o cartão chega perto da borda */
  const rolagemOrdem = useAnimatedRef<Animated.ScrollView>()
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const titulo = query.data?.promotor.name ?? nome ?? 'Roteiro do promotor'
  const voltar = router.canGoBack() ? () => router.back() : undefined
  const porDia = query.data ? Object.fromEntries(query.data.weekdays.map((w) => [w.weekday, w.clients.length])) : null
  // O aviso do que foi salvo é do dia mostrado: trocando de dia, sai
  const trocarDeDia = (d: number) => {
    setAviso(null)
    onDia(d)
  }
  const seletor = <SeletorDia valor={weekday} onChange={trocarDeDia} hoje={hoje} totalHoje={totalHoje} porDia={porDia} />
  const casca = (conteudo: ReactNode, topo?: ReactNode) => (
    <Screen padded={false} refreshing={query.refreshing} onRefresh={query.refresh}>
      <TopoMarca titulo={titulo} subtitulo={`Roteiro fixo · ${todo(weekday)}`} onVoltar={voltar}>
        {topo}
      </TopoMarca>
      <View style={estilos.corpo}>
        {seletor}
        {onVerHoje ? (
          <ListaAcoes
            branca
            acoes={[{ titulo: 'Ver o dia de hoje', detalhe: 'Andamento, liberações e as mudanças só de hoje', icone: 'today-outline', onPress: onVerHoje }]}
          />
        ) : null}
        {conteudo}
      </View>
    </Screen>
  )
  if (query.loading && !query.data) return casca(<Carregando texto={`Buscando o roteiro de ${weekdayName[weekday]}…`} linhas={5} />)
  if (query.error && !query.data) {
    return casca(<ErroCarregar title="Não foi possível abrir o roteiro" text="Confira sua conexão e tente de novo." onRetry={query.refresh} />)
  }

  const data = query.data!
  const wd = data.weekdays.find((w) => w.weekday === weekday)!
  const clientes = wd.clients
  const ctx = data.rulesContext
  const ordemEmRegras = ctx.orderWeekdays.includes(weekday)
  const ordemNoDia = wd.rules.routeOrder && ordemEmRegras
  const tudoLigado = wd.rules.geofence && wd.rules.routeOrder && wd.rules.autoLunch
  const diaDeHoje = weekdayOf(hoje)
  const ehHoje = diaDeHoje === weekday
  const amanha = addDays(hoje, 1)
  const proxima = upcomingWeekdays(weekday, amanha, 1)[0]!
  const pontuais = data.scheduled.filter((s) => weekdayOf(s.date) === weekday)
  // Visitas pontuais em outros dias da semana: um atalho para cada data
  const outrasDatas = [...new Set(data.scheduled.filter((s) => weekdayOf(s.date) !== weekday).map((s) => s.date))]
  const foraDaArea = clientes.filter((c) => c.outsideArea)
  const ocupado = (chave: string) => gravando.includes(chave)
  /** "hoje", "amanhã" ou "em qui 24/12" */
  const quando = (date: string) => (date === hoje ? 'hoje' : date === amanha ? 'amanhã' : `em ${formatShortDay(date, hoje)}`)
  /** Datas puladas que aparecem neste dia: as que caem nele ou, no "de X em X dias", todas */
  const pulosDe = (c: RouteClient) => data.skips.filter((s) => s.clientId === c.id && (c.frequency.type === 'DIAS' || weekdayOf(s.date) === weekday))
  /** Só clientes das cidades de quem inclui e deste promotor */
  const buscarClientes = (search: string) =>
    api<Client[]>(`/supervisor/clients?promotorId=${encodeURIComponent(promotorId)}${search ? `&search=${encodeURIComponent(search)}` : ''}`)

  // Deslocamento do dia na ordem atual: pelas distâncias da API ou, enquanto elas não chegam, em linha reta
  const indice = new Map(distancias.data?.clientIds.map((cid, i) => [cid, i]) ?? [])
  const dist = (a: RouteClient, b: RouteClient) => {
    const i = indice.get(a.id)
    const j = indice.get(b.id)
    return i != null && j != null ? distancias.data!.meters[i]![j]! : distanceMeters(a, b)
  }
  const modo = modoDistancia[distancias.data?.source ?? 'linha_reta']
  const km = pathMeters(clientes, dist)

  /** Uma gravação de cada vez, na ordem; quando a última termina (com erro ou não), recarrega o que está gravado. */
  function enfileirar<T>(fazer: () => Promise<T>): Promise<T> {
    noAr.current += 1
    const vez = fila.current.then(fazer)
    fila.current = vez.catch(() => undefined)
    return vez.finally(() => {
      noAr.current -= 1
      if (noAr.current === 0) void query.reload()
    })
  }

  /** Grava os dias da semana informados como estão em `dados`. */
  const gravarDias = (dados: RouteWeek, dias: number[]) =>
    enfileirar(() =>
      api<{ today: TodayRouteUpdate | null }>(`/admin/routes/${promotorId}`, {
        method: 'PUT',
        body: { days: dados.weekdays.filter((w) => dias.includes(w.weekday)).map(corpoDoDia) },
      }),
    ).then((r) => r.today)

  /** O que dizer depois de gravar: o que mudou no app do promotor hoje ou a partir de quando vale. */
  function avisoDoSalvo(t: TodayRouteUpdate | null, dias: number[], oQue = 'Salvo') {
    const nomes = (l: { name: string }[]) => listNames(l.map((x) => x.name))
    const ficam =
      t && !t.closed && t.kept.length > 0 && dias.includes(diaDeHoje)
        ? ` Continuam hoje como estão (já atendidos, em atendimento ou visita pontual): ${nomes(t.kept)}.`
        : ''
    const hojeMudou = t && !t.closed
      ? [
          t.added.length ? `incluídos ${nomes(t.added)}` : null,
          t.removed.length ? `retirados ${nomes(t.removed)}` : null,
          t.changed.length ? `nova estrutura de atendimento em ${nomes(t.changed)}` : null,
          t.reordered ? 'os clientes por atender seguem a nova ordem' : null,
          t.dayRules ? 'cerca, ordem e almoço do dia atualizados' : null,
          t.rules.length ? `cerca ou ordem mudada em ${nomes(t.rules)}` : null,
        ].filter(Boolean)
      : []
    if (hojeMudou.length > 0) return `${oQue}. Hoje, no app do promotor: ${hojeMudou.join('; ')}.${ficam}`
    if (dias.length !== 1) return `${oQue}.${ficam}`
    const encerrado = t?.closed && dias[0] === diaDeHoje ? ' O promotor já encerrou o roteiro de hoje.' : ''
    const desde = upcomingWeekdays(dias[0]!, amanha, 1)[0]!
    return `${oQue}: vale a partir de ${formatShortDay(desde, hoje).toLowerCase()}.${encerrado}${ficam}`
  }

  /** Mudança feita numa folha: grava e mostra na lista; com erro, lança para a folha mostrar o motivo. */
  async function salvar(dias: number[], muda: (d: RouteWeek) => RouteWeek, oQue?: string) {
    const base = atual.current
    if (!base) throw new Error('O roteiro ainda está carregando. Tente de novo.')
    const dados = muda(base)
    const t = await gravarDias(dados, dias)
    atual.current = dados
    query.setData(dados)
    setAviso(avisoDoSalvo(t, dias, oQue))
    showToast('Roteiro salvo', oQue)
  }

  /** Botões (cerca, ordem, almoço): o botão já aparece mudado enquanto grava; com erro, a recarga devolve o gravado. */
  function mudarNaHora(chave: string, muda: (w: RouteDay) => RouteDay) {
    const base = atual.current
    if (!base) return
    const dados = trocarDia(base, weekday, muda)
    atual.current = dados
    query.setData(dados)
    setGravando((g) => [...g, chave])
    gravarDias(dados, [weekday])
      .then((t) => setAviso(avisoDoSalvo(t, [weekday])))
      .catch((e) => Alert.alert('Não foi possível salvar', errorMessage(e)))
      .finally(() => setGravando((g) => g.filter((x) => x !== chave)))
  }

  const mudarRegraDoDia = (mudanca: Partial<RouteDayRules>) => mudarNaHora(`dia-${Object.keys(mudanca)[0]}`, (w) => ({ ...w, rules: { ...w.rules, ...mudanca } }))
  const mudarRegraDoCliente = (c: RouteClient, mudanca: { geofence?: boolean; routeOrder?: boolean }) =>
    mudarNaHora(`${c.id}-${Object.keys(mudanca)[0]}`, (w) => ({ ...w, clients: w.clients.map((x) => (x.id === c.id ? { ...x, ...mudanca } : x)) }))

  /** Tira o cliente só numa data; nas outras semanas ele continua. */
  async function pular(c: RouteClient, date: string) {
    const res = await enfileirar(() => api<{ today: TodayRouteUpdate | null }>(`/admin/routes/${promotorId}/skips`, { method: 'POST', body: { clientId: c.id, date } }))
    const texto =
      date === hoje && res.today && !res.today.closed
        ? `${c.name} saiu do roteiro de hoje. Nas outras semanas continua.`
        : `${c.name} fica fora do roteiro ${quando(date)}. Nas outras semanas continua.`
    setAviso(texto)
    showToast('Roteiro salvo', texto)
  }

  function desfazerPulo(c: RouteClient, s: RouteWeek['skips'][number]) {
    enfileirar(() => api(`/admin/routes/${promotorId}/skips/${s.id}`, { method: 'DELETE' }))
      .then(() => setAviso(`${c.name} volta ao roteiro ${quando(s.date)}.`))
      .catch((e) => Alert.alert('Não foi possível desfazer', errorMessage(e)))
  }

  /** Grava só a localização do cliente (a mesma alteração do cadastro em Clientes), separada do roteiro. */
  async function ajustarLocal(c: RouteClient, ponto: { latitude: number; longitude: number }) {
    await enfileirar(() => api(`/admin/clients/${c.id}`, { method: 'PATCH', body: { latitude: ponto.latitude, longitude: ponto.longitude } }))
    const texto = `Localização de ${c.name} atualizada: a cerca do check-in já vale no ponto novo.`
    setAviso(texto)
    showToast('Localização salva', c.name)
  }

  /** Visita só numa data para cada cliente, um de cada vez: na data de hoje, cada um entra no fim da lista do promotor. */
  async function agendar(lista: Client[], input: Agendamento): Promise<ResultadoAgenda> {
    return enfileirar(async () => {
      const feitos: Client[] = []
      const falhas: ResultadoAgenda['falhas'] = []
      for (const client of lista) {
        try {
          await api(`/supervisor/promotores/${promotorId}/scheduled-visits`, { method: 'POST', body: { clientId: client.id, ...input } })
          feitos.push(client)
        } catch (e) {
          falhas.push({ client, message: errorMessage(e) })
        }
      }
      return { feitos, falhas }
    })
  }

  function removerPontual(s: ScheduledVisit) {
    Alert.alert('Remover visita pontual?', `${s.client.name} sai do roteiro do promotor ${quando(s.date)}.`, [
      { text: 'Voltar', style: 'cancel' },
      {
        text: 'Remover',
        style: 'destructive',
        onPress: () => {
          enfileirar(() => api(`/supervisor/scheduled-visits/${s.id}`, { method: 'DELETE' }))
            .then(() => setAviso(`Visita pontual de ${s.client.name} removida.`))
            .catch((e) => Alert.alert('Não foi possível remover', errorMessage(e)))
        },
      },
    ])
  }

  function abrirOrdem() {
    setOrdem(clientes.map((c) => c.id))
    setSugestao(null)
    setErro(null)
    setOrdenando(true)
  }

  /** Reordena pelo menor deslocamento, como "Usar sugestão de ordenação" no painel; a lista fica para ajustar e salvar. */
  function sugerir() {
    const lista = ordem.map((id) => clientes.find((c) => c.id === id)).filter((c): c is RouteClient => !!c)
    const antes = pathMeters(lista, dist)
    const nova = suggestOrder(lista, dist)
    const depois = pathMeters(nova, dist)
    // Empate ou ganho desprezível: mantém a ordem atual em vez de embaralhar à toa
    if (depois < antes - 1) {
      setOrdem(nova.map((c) => c.id))
      setSugestao(`Ordem sugerida: ${fmtKm(antes)} → ${fmtKm(depois)} (${fmtKm(antes - depois)} a menos, ${modo}). Ajuste se precisar e salve.`)
    } else setSugestao('A ordem atual já é a de menor deslocamento.')
  }

  async function salvarOrdem() {
    const w = atual.current?.weekdays.find((x) => x.weekday === weekday)
    if (!w || w.clients.length !== ordem.length || !ordem.every((id) => w.clients.some((c) => c.id === id))) {
      setErro('A lista mudou enquanto a folha estava aberta. Feche e abra de novo.')
      return
    }
    setBusy(true)
    setErro(null)
    try {
      await salvar([weekday], (d) => trocarDia(d, weekday, (x) => ({ ...x, clients: ordem.map((id) => x.clients.find((c) => c.id === id)!) })), `Nova ordem ${doDia(weekday)}`)
      setOrdenando(false)
    } catch (e) {
      setErro(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const acoes: Parameters<typeof ListaAcoes>[0]['acoes'] = [
    { titulo: 'Incluir clientes', detalhe: 'Nos dias da semana ou só numa data', icone: 'add', onPress: () => setIncluindo(true) },
  ]
  if (clientes.length >= 2) acoes.push({ titulo: 'Alterar ordem', detalhe: clientes.length >= 3 ? 'Com a sugestão de menor deslocamento' : null, icone: 'shuffle-outline', onPress: abrirOrdem })

  const resumo = (
    <View style={estilos.resumo}>
      <View style={estilos.contagem}>
        <Text style={typeScale.numeroTopo}>{clientes.length}</Text>
        <Text style={[estilos.topoTexto, tabular]}>{clientes.length === 1 ? 'cliente no roteiro fixo' : 'clientes no roteiro fixo'}</Text>
      </View>
      <Text style={[estilos.topoTexto, tabular]}>
        {ehHoje ? `Hoje é ${weekdayName[weekday]}` : `Próxima ${weekdayName[weekday]}: ${formatShortDay(proxima, hoje).toLowerCase()}`}
        {clientes.length > 1 ? ` · ${distancias.loading && !distancias.data ? '…' : fmtKm(km)} de deslocamento` : ''}
      </Text>
    </View>
  )

  return (
    <View style={estilos.tela}>
      {casca(
        <>
          <Text style={typeScale.secundario}>
            {ehHoje
              ? `Hoje é ${weekdayName[weekday]}: o que mudar aqui vale ${todo(weekday)} e já entra no roteiro de hoje, nos clientes ainda por atender.`
              : `O que mudar aqui vale ${todo(weekday)}, a partir de ${formatShortDay(proxima, hoje).toLowerCase()}.`}
          </Text>
          {aviso ? <Banner tone="success" text={aviso} /> : null}
          {foraDaArea.length > 0 ? (
            <Banner
              tone="danger"
              text={`Fora das cidades do promotor: ${listNames(foraDaArea.map((c) => c.name))}. Enquanto ${foraDaArea.length === 1 ? 'ele estiver' : 'eles estiverem'} neste dia, as mudanças nele não são salvas: tire do roteiro (✕) ou inclua a cidade no cadastro do promotor.`}
            />
          ) : null}

          {clientes.length > 0 || !tudoLigado ? (
            <View style={estilos.regras}>
              <Text style={typeScale.rotulo}>Cerca eletrônica, ordem e almoço: {todo(weekday)}</Text>
              <LinhaRegra
                icone="location-outline"
                titulo="Cerca eletrônica"
                texto={
                  wd.rules.geofence
                    ? `O promotor só faz o check-in e o check-out a até ${ctx.geofenceRadiusMeters} m do cliente.`
                    : 'Check-in e check-out de qualquer lugar, em todos os clientes do dia.'
                }
              >
                <Interruptor
                  ligado={wd.rules.geofence}
                  desabilitado={ocupado('dia-geofence')}
                  onChange={(v) => mudarRegraDoDia({ geofence: v })}
                  rotulo={`Cerca eletrônica ${todo(weekday)}`}
                />
              </LinhaRegra>
              <LinhaRegra
                icone="list-outline"
                titulo="Ordem de atendimento"
                texto={
                  !ordemEmRegras
                    ? 'Desligada em Regras neste dia da semana: o promotor atende na sequência que preferir.'
                    : ordemNoDia
                      ? 'O promotor atende os clientes na ordem do roteiro.'
                      : 'O promotor atende os clientes na sequência que preferir.'
                }
              >
                <Interruptor
                  ligado={ordemNoDia}
                  desabilitado={!ordemEmRegras || ocupado('dia-routeOrder')}
                  onChange={(v) => mudarRegraDoDia({ routeOrder: v })}
                  rotulo={`Ordem de atendimento ${todo(weekday)}`}
                />
              </LinhaRegra>
              <LinhaRegra
                icone="restaurant-outline"
                titulo="Almoço automático"
                texto={
                  ctx.autoLunchHour <= 0
                    ? 'Sem almoço automático em Regras.'
                    : wd.rules.autoLunch
                      ? `Depois das ${ctx.autoLunchHour}h, o almoço começa sozinho no check-out de quem ainda não fez a pausa.`
                      : 'O almoço não começa sozinho: o promotor inicia a pausa.'
                }
              >
                <Interruptor
                  ligado={wd.rules.autoLunch && ctx.autoLunchHour > 0}
                  desabilitado={ctx.autoLunchHour <= 0 || ocupado('dia-autoLunch')}
                  onChange={(v) => mudarRegraDoDia({ autoLunch: v })}
                  rotulo={`Almoço automático ${todo(weekday)}`}
                />
              </LinhaRegra>
            </View>
          ) : null}

          <CabecalhoSecao titulo="Clientes" total={clientes.length > 0 ? clientes.length : null} />
          {clientes.length > 1 ? (
            <Text style={[typeScale.secundario, tabular]}>
              Deslocamento estimado na ordem do roteiro: {distancias.loading && !distancias.data ? '…' : `${fmtKm(km)} ${modo}`}.
            </Text>
          ) : null}
          {clientes.length === 0 ? (
            <EmptyState
              compacto
              icone="calendar-outline"
              tomIcone="verde"
              title={`Nenhum cliente ${todo(weekday)}`}
              text="Use Incluir clientes, abaixo, para montar o roteiro deste dia ou agendar uma visita só numa data."
            />
          ) : (
            <ListaAgrupada>
              {clientes.map((c, i) => (
                <LinhaCliente
                  key={c.id}
                  cliente={c}
                  posicao={i + 1}
                  weekday={weekday}
                  hoje={hoje}
                  quando={quando}
                  pulos={pulosDe(c)}
                  onPress={() => setFolha({ cliente: c, modo: 'editar' })}
                  onTirar={() => setFolha({ cliente: c, modo: 'tirar' })}
                  onDesfazerPulo={(s) => desfazerPulo(c, s)}
                  cerca={{
                    ligado: c.geofence && wd.rules.geofence && !c.geofenceExempt,
                    desabilitado: !wd.rules.geofence || !!c.geofenceExempt || ocupado(`${c.id}-geofence`),
                    onChange: (v) => mudarRegraDoCliente(c, { geofence: v }),
                  }}
                  ordem={{
                    ligado: c.routeOrder && ordemNoDia,
                    desabilitado: !ordemNoDia || ocupado(`${c.id}-routeOrder`),
                    onChange: (v) => mudarRegraDoCliente(c, { routeOrder: v }),
                  }}
                />
              ))}
            </ListaAgrupada>
          )}
          {clientes.length > 0 ? (
            <Text style={typeScale.secundario}>
              Toque num cliente para mudar os dias da semana, a frequência, a estrutura, as atividades ou a localização; o ✕ tira do roteiro (só numa data,
              deste dia ou de todos os dias). Cerca desligada: check-in e check-out de qualquer lugar nele. Ordem desligada: atendido a qualquer momento.
            </Text>
          ) : null}

          <View style={estilos.acoes}>
            <ListaAcoes acoes={acoes} />
          </View>

          {clientes.length > 0 ? (
            <>
              <CabecalhoSecao titulo="Mapa" sobre={todo(weekday)} />
              <RouteMap pinos={clientes.map((c, i) => ({ id: c.id, position: i + 1, coord: [c.latitude, c.longitude] as Coord }))} legenda="roteiro" />
            </>
          ) : null}

          {pontuais.length > 0 ? <CabecalhoSecao titulo={`Visitas pontuais ${nasProximas(weekday)}`} contador={String(pontuais.length)} /> : null}
          {pontuais.length > 0 ? <Muted>Entram só na data, no fim da lista do promotor e fora da ordem do roteiro.</Muted> : null}
          {pontuais.map((s) => {
            // Atendimento já começou ou terminou: a API não deixa mais tirar
            const travada = !!s.visit && s.visit.status !== 'PENDENTE'
            return (
              <CartaoItem
                key={s.id}
                icone="calendar-outline"
                tomIcone="azul"
                sobre={`${formatShortDay(s.date, hoje)} · por ${s.createdBy.name}`}
                titulo={s.client.name}
                descricao={s.client.city ? placeOf(s.client) : null}
                acao={
                  travada ? (
                    <Text style={typeScale.secundario}>{visitStatusInfo[s.visit!.status].label}</Text>
                  ) : (
                    <LinkAcao titulo="Remover" perigo onPress={() => removerPontual(s)} />
                  )
                }
              >
                {!isDefaultStructure(s.modules) ? <Text style={typeScale.secundario}>Estrutura: {structureLabel(s.modules)}</Text> : null}
                {s.activity ? (
                  <Text style={typeScale.secundario}>
                    Atividade: {s.activity.title}
                    {s.activity.requiresPhoto ? ' (com foto)' : ''}
                  </Text>
                ) : null}
                {s.note ? <Text style={typeScale.secundario}>Recado: {s.note}</Text> : null}
              </CartaoItem>
            )
          })}
          {outrasDatas.length > 0 ? (
            <View style={estilos.outrasDatas}>
              <Text style={typeScale.secundario}>Visitas pontuais em outros dias:</Text>
              <View style={estilos.chips}>
                {outrasDatas.map((d) => {
                  const n = data.scheduled.filter((s) => s.date === d).length
                  return (
                    <Pressavel
                      key={d}
                      onPress={() => trocarDeDia(weekdayOf(d))}
                      accessibilityRole="button"
                      accessibilityLabel={`Ver ${weekdayName[weekdayOf(d)]}, onde aparece a visita pontual de ${formatShortDay(d, hoje)}`}
                      escala={motion.escala.cartao}
                      style={estilos.chipData}
                    >
                      <Text style={[typeScale.rotulo, tabular, { color: colors.marinho }]}>
                        {formatShortDay(d, hoje)} · {n === 1 ? '1 cliente' : `${n} clientes`}
                      </Text>
                    </Pressavel>
                  )
                })}
              </View>
            </View>
          ) : null}
        </>,
        resumo,
      )}

      <Sheet visible={!!folha} title={folha ? tituloFolha(folha.cliente, folha.modo) : ''} onClose={() => setFolha(null)}>
        {folha ? (
          <FolhaCliente
            key={folha.cliente.id}
            cliente={folha.cliente}
            modo={folha.modo}
            onModo={(m) => setFolha((f) => f && { ...f, modo: m })}
            weekday={weekday}
            hoje={hoje}
            dados={data}
            promotor={data.promotor}
            raio={ctx.geofenceRadiusMeters}
            salvar={salvar}
            pular={(date) => pular(folha.cliente, date)}
            ajustarLocal={(p) => ajustarLocal(folha.cliente, p)}
            onAviso={(t) => {
              setAviso(t)
              showToast('Pronto', t)
            }}
            onFechar={() => setFolha(null)}
          />
        ) : null}
      </Sheet>

      <Sheet visible={incluindo} title={`Incluir clientes · ${todo(weekday)}`} onClose={() => setIncluindo(false)}>
        {incluindo ? (
          <IncluirClientes
            weekday={weekday}
            hoje={hoje}
            dados={data}
            buscarClientes={buscarClientes}
            salvar={salvar}
            agendar={agendar}
            onAviso={(t) => {
              setAviso(t)
              showToast('Visita pontual', t)
            }}
            onIrParaDia={(d) => onDia(d)}
            onFechar={() => setIncluindo(false)}
          />
        ) : null}
      </Sheet>

      <Sheet visible={ordenando} title={`Ordem ${doDia(weekday)}`} onClose={() => setOrdenando(false)} rolagemRef={rolagemOrdem}>
        <Muted>Arraste os clientes para a ordem de atendimento. Vale {todo(weekday)}{ehHoje ? ' e já hoje, nos clientes ainda por atender' : ''}.</Muted>
        {clientes.length >= 3 ? (
          <Button
            title="Usar sugestão de ordenação"
            variant="secondary"
            icone="git-network-outline"
            loading={distancias.loading && !distancias.data}
            onPress={sugerir}
          />
        ) : null}
        {sugestao ? <Banner tone="success" text={sugestao} /> : null}
        <ReorderList
          items={clientes.map((c) => ({ id: c.id, title: c.name, subtitle: c.city ? placeOf(c) : null }))}
          order={ordem}
          onChange={setOrdem}
          rolagem={rolagemOrdem}
        />
        {erro ? <Banner tone="danger" text={erro} /> : null}
        <Button title="Salvar nova ordem" loading={busy} disabled={ordem.every((id, i) => id === clientes[i]?.id)} onPress={() => void salvarOrdem()} />
      </Sheet>

      <ToastHost bottom={insets.bottom + space.lg} />
    </View>
  )
}

/**
 * Cliente na lista do dia da semana: o número na ordem, o nome, a cidade e a frequência (tocar abre a folha dele) e o ✕
 * de tirar do roteiro, como no painel; embaixo, a próxima visita (fora do semanal), a estrutura, as datas em que está
 * fora (com Desfazer) e os botões de cerca e ordem, fora da área de toque do nome.
 */
function LinhaCliente({
  cliente: c,
  posicao,
  weekday,
  hoje,
  quando,
  pulos,
  onPress,
  onTirar,
  onDesfazerPulo,
  cerca,
  ordem,
}: {
  cliente: RouteClient
  posicao: number
  weekday: number
  hoje: string
  quando: (date: string) => string
  pulos: RouteWeek['skips']
  onPress: () => void
  onTirar: () => void
  onDesfazerPulo: (s: RouteWeek['skips'][number]) => void
  cerca: { ligado: boolean; desabilitado: boolean; onChange: (v: boolean) => void }
  ordem: { ligado: boolean; desabilitado: boolean; onChange: (v: boolean) => void }
}) {
  const puladas = new Set(pulos.map((s) => s.date))
  const proxima =
    c.frequency.type !== 'SEMANAL' && !frequencyProblem(c.frequency) ? nextVisits(weekday, c.frequency, hoje, puladas.size + 1).find((d) => !puladas.has(d)) : undefined
  const subtitulo = [c.city ? placeOf(c) : null, frequencyLabel(weekday, c.frequency)].filter(Boolean).join(' · ')
  return (
    <View>
      <View style={estilos.linhaTopo}>
        <Pressavel
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={`${posicao}. ${c.name}, ${subtitulo}. Toque para mudar os dias, a frequência ou a estrutura`}
          escala={motion.escala.cartao}
          cores
          style={estilos.linhaToque}
        >
          <View style={estilos.numero}>
            <Text allowFontScaling={false} style={[estilos.numeroTexto, tabular]}>
              {posicao}
            </Text>
          </View>
          <View style={estilos.linhaTextos}>
            <Text style={typeScale.textoForte}>{c.name}</Text>
            <Text style={[typeScale.secundario, tabular]}>{subtitulo}</Text>
          </View>
        </Pressavel>
        <Pressavel onPress={onTirar} accessibilityRole="button" accessibilityLabel={`Tirar ${c.name} do roteiro`} style={estilos.tirar}>
          <Ionicons name="close" size={sizes.iconeComTexto + 2} color={colors.naoFeito} />
        </Pressavel>
      </View>
      <View style={estilos.clienteExtra}>
        {c.outsideArea ? <Text style={[typeScale.secundario, { color: colors.naoFeito }]}>Fora das cidades do promotor</Text> : null}
        {c.active === false ? <Text style={typeScale.secundario}>{c.erpId != null ? 'Inativo no ERP' : 'Cliente inativo'}</Text> : null}
        {c.geofenceExempt ? <Text style={typeScale.secundario}>Dispensado da cerca no cadastro do cliente</Text> : null}
        {proxima ? <Text style={[typeScale.secundario, tabular]}>Próxima visita: {formatShortDay(proxima, hoje).toLowerCase()}</Text> : null}
        {!isDefaultStructure(c.modules) ? <Text style={typeScale.secundario}>Estrutura: {structureLabel(c.modules)}</Text> : null}
        {pulos.map((s) => (
          <View key={s.id} style={estilos.pulo}>
            <Text style={[typeScale.secundario, tabular, { color: colors.aviso, flexShrink: 1 }]}>Fora do roteiro {quando(s.date)}</Text>
            <LinkAcao titulo="Desfazer" onPress={() => onDesfazerPulo(s)} />
          </View>
        ))}
        {/* Sem os ícones dos botões do dia: assim os dois cabem lado a lado no celular de 360 dp */}
        <View style={estilos.botoes}>
          <View style={estilos.botao}>
            <Text style={typeScale.secundario}>Cerca</Text>
            <Interruptor pequeno ligado={cerca.ligado} desabilitado={cerca.desabilitado} onChange={cerca.onChange} rotulo={`Cerca eletrônica em ${c.name}, ${todo(weekday)}`} />
          </View>
          <View style={estilos.botao}>
            <Text style={typeScale.secundario}>Ordem</Text>
            <Interruptor pequeno ligado={ordem.ligado} desabilitado={ordem.desabilitado} onChange={ordem.onChange} rotulo={`Ordem de atendimento em ${c.name}, ${todo(weekday)}`} />
          </View>
        </View>
      </View>
    </View>
  )
}

/** Um botão do dia da semana: ícone, nome e o que ele faz agora, com o botão à direita. */
function LinhaRegra({ icone, titulo, texto, children }: { icone: keyof typeof Ionicons.glyphMap; titulo: string; texto: string; children: ReactNode }) {
  return (
    <View style={estilos.regra}>
      <Ionicons name={icone} size={sizes.iconeComTexto} color={colors.marinho} style={estilos.regraIcone} />
      <View style={estilos.regraTextos}>
        <Text style={typeScale.textoForte}>{titulo}</Text>
        <Text style={typeScale.secundario}>{texto}</Text>
      </View>
      {children}
    </View>
  )
}

const estilos = StyleSheet.create({
  tela: { flex: 1 },
  corpo: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.md },
  resumo: { gap: space.sm },
  topoTexto: { ...typeScale.secundario, color: colors.sobreMarinhoTexto },
  contagem: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: space.sm, marginTop: space.xs },
  acoes: { marginTop: space.sm },
  seletor: { flexDirection: 'row', backgroundColor: colors.neutroSuave, borderRadius: radius.md, padding: space.xs / 2, gap: space.xs / 2 },
  seletorItem: {
    flex: 1,
    minHeight: sizes.toque + space.md,
    paddingVertical: space.xs,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md - space.xs / 2,
    borderWidth: borders.campo,
    borderColor: 'transparent',
    paddingHorizontal: 1,
  },
  // O dia de hoje: fundo verde claro e o selo "hoje"; escolhido, fica com a borda marinho como os outros
  seletorHoje: { backgroundColor: colors.feitoSuave },
  seletorAtivo: { backgroundColor: colors.superficie, borderColor: colors.marinho },
  seletorRotulo: { ...typeScale.selo, color: colors.textoSecundario },
  seletorRotuloHoje: { color: colors.feito },
  seletorRotuloAtivo: { color: colors.marinho },
  seletorNumero: { ...typeScale.secundario, fontSize: 12, lineHeight: 16 },
  seloHoje: { marginTop: 2, paddingHorizontal: space.xs, borderRadius: radius.sm, backgroundColor: colors.feito },
  seloHojeTexto: { fontFamily: fonts.bold, fontSize: 10, lineHeight: 14, color: colors.branco },
  regras: {
    gap: space.md,
    padding: space.md + space.xs,
    borderRadius: radius.md,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    backgroundColor: colors.listaAcoes,
  },
  regra: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  regraIcone: { alignSelf: 'flex-start', marginTop: 1 },
  regraTextos: { flex: 1, gap: space.xs / 2 },
  linhaTopo: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.superficie },
  linhaToque: {
    flex: 1,
    minHeight: sizes.linhaAgrupada,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingLeft: space.md + space.xs / 2,
    paddingRight: space.xs,
    paddingVertical: space.sm + space.xs / 2,
    backgroundColor: colors.superficie,
  },
  linhaTextos: { flex: 1, flexShrink: 1, gap: space.xs / 2 },
  tirar: { width: sizes.toque, height: sizes.toque, alignItems: 'center', justifyContent: 'center', marginRight: space.xs },
  numero: {
    width: sizes.pontoPasso,
    height: sizes.pontoPasso,
    borderRadius: sizes.pontoPasso / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.neutroSuave,
  },
  numeroTexto: { fontFamily: fonts.bold, fontSize: 13, lineHeight: 16, color: colors.texto },
  // Alinhado com o nome: a margem da linha (14) + o círculo (28) + o espaço até o texto (12)
  clienteExtra: {
    gap: space.xs,
    paddingLeft: space.md + space.xs / 2 + sizes.pontoPasso + space.md,
    paddingRight: space.md + space.xs / 2,
    paddingBottom: space.sm + space.xs / 2,
    marginTop: -space.xs,
    backgroundColor: colors.superficie,
  },
  pulo: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  botoes: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.lg, rowGap: space.xs },
  botao: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  outrasDatas: { gap: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chipData: {
    minHeight: sizes.toque - space.sm,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: borders.campo,
    borderColor: colors.bordaCampo,
    backgroundColor: colors.superficie,
  },
})
