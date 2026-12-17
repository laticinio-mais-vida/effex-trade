import Ionicons from '@expo/vector-icons/Ionicons'
import { useRouter } from 'expo-router'
import { useRef, useState, type ReactNode } from 'react'
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import Animated, { useAnimatedRef } from 'react-native-reanimated'
import {
  Banner,
  Button,
  CabecalhoSecao,
  Carregando,
  CartaoItem,
  CheckOption,
  EmptyState,
  ErroCarregar,
  Field,
  Interruptor,
  LinhaAgrupada,
  LinkAcao,
  ListaAcoes,
  ListaAgrupada,
  Muted,
  Pressavel,
  Screen,
  Segmented,
  Sheet,
  styles,
  TextAction,
  TopoMarca,
} from '@/components/ui'
import { ClientSearch } from '@/features/ClientSearch'
import { ReorderList } from '@/features/ReorderList'
import { api, errorMessage } from '@/lib/api'
import { addDays, DEFAULT_MODULES, formatShortDay, isDefaultStructure, MODULE_ORDER, moduleLabels, placeOf, structureLabel, todayLocal } from '@/lib/format'
import {
  DAYS_INTERVAL,
  frequencyLabel,
  intervalError,
  nextVisits,
  upcomingWeekdays,
  WEEK_ORDER,
  weekdayName,
  weekdayOf,
  weekdayShort,
  weekOfMonthLabel,
  WEEKS_SKIPPED,
} from '@/lib/routeFrequency'
import { borders, colors, fonts, radius, sizes, space, tabular, type as typeScale } from '@/lib/theme'
import type { Client, Frequency, FrequencyType, RouteClient, RouteDay, RouteDayRules, RouteWeek, ScheduledVisit, TodayRouteUpdate, VisitModule } from '@/lib/types'
import { useQuery } from '@/lib/useQuery'

/** Dia escolhido no Dia do promotor: o de hoje (as visitas, com o andamento) ou um dia da semana do roteiro fixo (0 = domingo). */
export type DiaEscolhido = 'hoje' | number

/** "toda quarta", "todo sábado" */
const todo = (d: number) => `${d === 0 || d === 6 ? 'todo' : 'toda'} ${weekdayName[d]}`
const Todo = (d: number) => todo(d).charAt(0).toUpperCase() + todo(d).slice(1)
/** "nas próximas quartas", "nos próximos sábados" */
const nasProximas = (d: number) => `${d === 0 || d === 6 ? 'nos próximos' : 'nas próximas'} ${weekdayName[d]}s`
const listNames = (names: string[]) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`)
const WEEKLY: Frequency = { type: 'SEMANAL', interval: null, startDate: null }
const onlyActivities = (modules: VisitModule[]) => modules.length === 1 && modules[0] === 'ATIVIDADES'
const sameFrequency = (a: Frequency, b: Frequency) => a.type === b.type && a.interval === b.interval && a.startDate === b.startDate
/** No roteiro fixo não há atividade escrita na hora: valem as cadastradas para o cliente. */
const moduleHelp: Record<VisitModule, string> = {
  FOTOS: 'Fotos de antes e depois e confirmação de ruptura',
  ATIVIDADES: 'Atividades extras cadastradas para o cliente (no painel, em Atividades)',
  ESTOQUE: 'Contagem feita fora do app: o promotor só confirma que fez',
}

/** O que falta para a frequência valer, ou null. */
function frequencyProblem(f: Frequency) {
  if (f.type === 'SEMANAL') return null
  if (!f.startDate) return 'Escolha a primeira visita.'
  return intervalError(f.type, f.interval)
}

/** O dia como o PUT do roteiro espera: tudo o que cada cliente tem nele, para nada mudar sem querer. */
const corpoDoDia = (w: RouteDay) => ({
  weekday: w.weekday,
  rules: w.rules,
  items: w.clients.map((c) => ({ clientId: c.id, frequency: c.frequency, modules: c.modules, geofence: c.geofence, routeOrder: c.routeOrder })),
})

/** Troca um dia da semana nos dados da tela. */
const trocarDia = (d: RouteWeek, weekday: number, muda: (w: RouteDay) => RouteDay): RouteWeek => ({
  ...d,
  weekdays: d.weekdays.map((w) => (w.weekday === weekday ? muda(w) : w)),
})

/**
 * Escolha do dia no Dia do promotor, como as abas de Roteiros no painel: "Hoje" (as visitas do dia, com o andamento e
 * as liberações) e os dias da semana do roteiro fixo, cada um com quantos clientes tem. O dia da semana de hoje leva
 * um ponto embaixo.
 */
export function SeletorDia({
  valor,
  onChange,
  hoje,
  totalHoje,
  porDia,
}: {
  valor: DiaEscolhido
  onChange: (d: DiaEscolhido) => void
  /** Data de hoje (AAAA-MM-DD), para marcar o dia da semana de hoje */
  hoje: string
  /** Clientes no dia de hoje */
  totalHoje?: number | null
  /** Clientes do roteiro fixo em cada dia da semana (sem ele, os dias aparecem sem o número) */
  porDia?: Partial<Record<number, number>> | null
}) {
  const diaDeHoje = weekdayOf(hoje)
  const plural = (n: number) => (n === 1 ? '1 cliente' : `${n} clientes`)
  const opcoes: { valor: DiaEscolhido; rotulo: string; numero: number | null; leitor: string }[] = [
    { valor: 'hoje', rotulo: 'Hoje', numero: totalHoje ?? null, leitor: `Hoje${totalHoje != null ? `, ${plural(totalHoje)}` : ''}` },
    ...WEEK_ORDER.map((d) => {
      const numero = porDia ? (porDia[d] ?? 0) : null
      return {
        valor: d,
        rotulo: weekdayShort[d]!,
        numero,
        leitor: `Roteiro fixo de ${weekdayName[d]}${d === diaDeHoje ? ' (hoje)' : ''}${numero != null ? `, ${plural(numero)}` : ''}`,
      }
    }),
  ]
  return (
    <View style={estilos.seletor} accessibilityRole="tablist">
      {opcoes.map((o, i) => {
        const on = o.valor === valor
        return (
          <Pressable
            key={String(o.valor)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={o.leitor}
            onPress={() => onChange(o.valor)}
            style={[estilos.seletorItem, i === 0 && estilos.seletorHoje, on && estilos.seletorAtivo]}
          >
            <Text style={[estilos.seletorRotulo, on && estilos.seletorRotuloAtivo]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
              {o.rotulo}
            </Text>
            <Text style={[estilos.seletorNumero, tabular]} numberOfLines={1}>
              {o.numero ?? ' '}
            </Text>
            {o.valor === diaDeHoje ? <View style={estilos.seletorPonto} /> : null}
          </Pressable>
        )
      })}
    </View>
  )
}

/**
 * Roteiro fixo de um dia da semana do promotor, como em Roteiros no painel: os clientes na ordem, com a frequência, a
 * estrutura e os botões de cerca e ordem; os botões do dia (cerca, ordem e almoço automático); incluir cliente, mudar a
 * ordem, mudar a frequência, tirar só numa data, do dia ou de todos os dias. Cada mudança grava na hora (o mesmo
 * PUT /admin/routes/:id do painel, com o dia inteiro) e, sendo o dia de hoje, já vale no app do promotor nos clientes
 * ainda por atender. As gravações saem uma de cada vez, na ordem dos toques.
 */
export function RoteiroSemana({
  promotorId,
  nome,
  weekday,
  onDia,
  totalHoje,
}: {
  promotorId: string
  nome?: string
  weekday: number
  onDia: (d: DiaEscolhido) => void
  totalHoje?: number | null
}) {
  const router = useRouter()
  const hoje = todayLocal()
  const query = useQuery(() => api<RouteWeek>(`/admin/routes/${promotorId}`), [promotorId])

  // Gravações em fila; enquanto houver alguma no ar, a tela mostra o que já mudou (atual) e só recarrega no fim
  const fila = useRef<Promise<unknown>>(Promise.resolve())
  const noAr = useRef(0)
  const atual = useRef<RouteWeek | null>(null)
  if (noAr.current === 0) atual.current = query.data
  /** Botões gravando agora (a chave de cada um) */
  const [gravando, setGravando] = useState<string[]>([])
  const [aviso, setAviso] = useState<string | null>(null)

  /** Cliente com a folha aberta: o menu, a frequência e a estrutura, ou a data para tirar */
  const [cliente, setCliente] = useState<RouteClient | null>(null)
  const [modo, setModo] = useState<'menu' | 'editar' | 'pular'>('menu')
  const [frequencia, setFrequencia] = useState<Frequency>(WEEKLY)
  const [modulos, setModulos] = useState<VisitModule[]>(DEFAULT_MODULES)
  const [dataPulo, setDataPulo] = useState('')
  const [incluindo, setIncluindo] = useState(false)
  const [novo, setNovo] = useState<Client | null>(null)
  const [ordenando, setOrdenando] = useState(false)
  const [ordem, setOrdem] = useState<string[]>([])
  /** Rolagem da folha de alterar a ordem: a lista de arrastar rola sozinha quando o cartão chega perto da borda */
  const rolagemOrdem = useAnimatedRef<Animated.ScrollView>()
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const titulo = query.data?.promotor.name ?? nome ?? 'Roteiro do promotor'
  const voltar = router.canGoBack() ? () => router.back() : undefined
  const porDia = query.data ? Object.fromEntries(query.data.weekdays.map((w) => [w.weekday, w.clients.length])) : null
  // O aviso do que foi salvo é do dia mostrado: trocando de dia, sai
  const trocarDeDia = (d: DiaEscolhido) => {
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
  const foraDaArea = clientes.filter((c) => c.outsideArea)
  const ocupado = (chave: string) => gravando.includes(chave)
  /** "hoje", "amanhã" ou "em qui 24/12" */
  const quando = (date: string) => (date === hoje ? 'hoje' : date === amanha ? 'amanhã' : `em ${formatShortDay(date, hoje)}`)
  /** Dias da semana em que o cliente está no roteiro fixo */
  const diasDo = (clientId: string) => WEEK_ORDER.filter((d) => data.weekdays.find((w) => w.weekday === d)!.clients.some((c) => c.id === clientId))
  /** Datas puladas que aparecem neste dia: as que caem nele ou, no "de X em X dias", todas */
  const pulosDe = (c: RouteClient) => data.skips.filter((s) => s.clientId === c.id && (c.frequency.type === 'DIAS' || weekdayOf(s.date) === weekday))
  /** Só clientes das cidades de quem inclui e deste promotor */
  const buscarClientes = (search: string) =>
    api<Client[]>(`/supervisor/clients?promotorId=${encodeURIComponent(promotorId)}${search ? `&search=${encodeURIComponent(search)}` : ''}`)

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

  /** O que dizer depois de gravar: se já vale hoje no app do promotor ou a partir de quando. */
  function avisoDoSalvo(t: TodayRouteUpdate | null, dias: number[]) {
    const mudouHoje = !!t && !t.closed && (t.added.length + t.removed.length + t.changed.length + t.rules.length > 0 || t.reordered || t.dayRules)
    const ficam =
      t && !t.closed && t.kept.length > 0 && dias.includes(diaDeHoje)
        ? ` Continuam hoje como estão (já atendidos, em atendimento ou visita pontual): ${listNames(t.kept.map((k) => k.name))}.`
        : ''
    if (mudouHoje) return `Salvo: já vale hoje no app do promotor, nos clientes ainda por atender.${ficam}`
    if (dias.length !== 1) return `Salvo.${ficam}`
    const encerrado = t?.closed && dias[0] === diaDeHoje ? ' O promotor já encerrou o roteiro de hoje.' : ''
    const desde = upcomingWeekdays(dias[0]!, amanha, 1)[0]!
    return `Salvo: vale a partir de ${formatShortDay(desde, hoje).toLowerCase()}.${encerrado}${ficam}`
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

  function fecharTudo() {
    setCliente(null)
    setIncluindo(false)
    setOrdenando(false)
    setErro(null)
  }

  /** Mudança feita numa folha: grava, mostra na lista e fecha a folha; com erro, a folha fica aberta com o motivo. */
  async function salvarDaFolha(dias: number[], muda: (d: RouteWeek) => RouteWeek) {
    const base = atual.current
    if (!base) return
    const dados = muda(base)
    setBusy(true)
    setErro(null)
    try {
      const t = await gravarDias(dados, dias)
      atual.current = dados
      query.setData(dados)
      setAviso(avisoDoSalvo(t, dias))
      fecharTudo()
    } catch (e) {
      setErro(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  function abrirCliente(c: RouteClient) {
    setCliente(c)
    setModo('menu')
    setFrequencia(c.frequency)
    setModulos(c.modules)
    setErro(null)
  }

  function abrirInclusao() {
    setNovo(null)
    setFrequencia(WEEKLY)
    setModulos(DEFAULT_MODULES)
    setErro(null)
    setIncluindo(true)
  }

  function abrirOrdem() {
    setOrdem(clientes.map((c) => c.id))
    setErro(null)
    setOrdenando(true)
  }

  /** Liga ou desliga uma etapa; o atendimento precisa de pelo menos uma. */
  function toggleModule(m: VisitModule) {
    const next = MODULE_ORDER.filter((x) => (x === m ? !modulos.includes(m) : modulos.includes(x)))
    if (next.length > 0) setModulos(next)
  }

  function escolherNovo(c: Client) {
    if (diasDo(c.id).includes(weekday)) {
      setErro(`${c.name} já está no roteiro de ${todo(weekday)}.`)
      return
    }
    setErro(null)
    setNovo(c)
  }

  async function incluir() {
    if (!novo || frequencyProblem(frequencia)) return
    setBusy(true)
    setErro(null)
    try {
      const res = await enfileirar(() =>
        api<{ today: TodayRouteUpdate | null }>(`/supervisor/promotores/${promotorId}/route-items`, {
          method: 'POST',
          body: { clientId: novo.id, days: [{ weekday, frequency: frequencia }], modules: modulos },
        }),
      )
      const entrouHoje = !!res.today?.added.some((c) => c.id === novo.id)
      const primeira = nextVisits(weekday, frequencia, amanha, 1)[0]
      setAviso(
        `${novo.name} entrou no roteiro de ${todo(weekday)} (${frequencyLabel(weekday, frequencia).toLowerCase()}). ` +
          (entrouHoje ? 'Já entrou também no roteiro de hoje.' : primeira ? `Próxima visita: ${formatShortDay(primeira, hoje).toLowerCase()}.` : ''),
      )
      fecharTudo()
    } catch (e) {
      setErro(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  function salvarEdicao(c: RouteClient) {
    void salvarDaFolha([weekday], (d) =>
      trocarDia(d, weekday, (w) => ({ ...w, clients: w.clients.map((x) => (x.id === c.id ? { ...x, frequency: frequencia, modules: modulos } : x)) })),
    )
  }

  function salvarOrdem() {
    const base = atual.current
    const w = base?.weekdays.find((x) => x.weekday === weekday)
    if (!w || w.clients.length !== ordem.length || !ordem.every((id) => w.clients.some((c) => c.id === id))) {
      setErro('A lista mudou enquanto a folha estava aberta. Feche e abra de novo.')
      return
    }
    void salvarDaFolha([weekday], (d) => trocarDia(d, weekday, (x) => ({ ...x, clients: ordem.map((id) => x.clients.find((c) => c.id === id)!) })))
  }

  /** Tira o cliente de um ou mais dias da semana (confirmado antes). */
  function tirarDosDias(c: RouteClient, dias: number[]) {
    const outros = diasDo(c.id).filter((d) => !dias.includes(d))
    const titulo = dias.length === 1 ? `Tirar de ${todo(dias[0]!)}?` : 'Tirar de todos os dias?'
    const texto =
      outros.length > 0
        ? `${c.name} continua em ${listNames(outros.map((d) => weekdayName[d]!))}.`
        : `${c.name} sai do roteiro fixo do promotor. As datas em que ele estava fora também somem.`
    Alert.alert(titulo, texto, [
      { text: 'Voltar', style: 'cancel' },
      {
        text: 'Tirar',
        style: 'destructive',
        onPress: () => void salvarDaFolha(dias, (d) => dias.reduce((acc, dia) => trocarDia(acc, dia, (w) => ({ ...w, clients: w.clients.filter((x) => x.id !== c.id) })), d)),
      },
    ])
  }

  /** Tira o cliente só numa data; nas outras semanas ele continua. Grava na hora. */
  async function pular(c: RouteClient) {
    if (!dataPulo) return
    setBusy(true)
    setErro(null)
    try {
      const res = await enfileirar(() =>
        api<{ today: TodayRouteUpdate | null }>(`/admin/routes/${promotorId}/skips`, { method: 'POST', body: { clientId: c.id, date: dataPulo } }),
      )
      setAviso(
        dataPulo === hoje && res.today && !res.today.closed
          ? `${c.name} saiu do roteiro de hoje. Nas outras semanas continua.`
          : `${c.name} fica fora do roteiro ${quando(dataPulo)}. Nas outras semanas continua.`,
      )
      fecharTudo()
    } catch (e) {
      setErro(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  function desfazerPulo(c: RouteClient, s: RouteWeek['skips'][number]) {
    enfileirar(() => api(`/admin/routes/${promotorId}/skips/${s.id}`, { method: 'DELETE' }))
      .then(() => setAviso(`${c.name} volta ao roteiro ${quando(s.date)}.`))
      .catch((e) => Alert.alert('Não foi possível desfazer', errorMessage(e)))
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

  const acoes: Parameters<typeof ListaAcoes>[0]['acoes'] = [{ titulo: 'Incluir cliente', detalhe: `Entra no fim da ordem de ${todo(weekday)}`, icone: 'add', onPress: abrirInclusao }]
  if (clientes.length >= 2) acoes.push({ titulo: 'Alterar ordem', icone: 'shuffle-outline', onPress: abrirOrdem })

  // Folha do cliente: os dias dele, as datas em que dá para tirá-lo e o que mudou na edição
  const diasCliente = cliente ? diasDo(cliente.id) : []
  const outrosDias = diasCliente.filter((d) => d !== weekday)
  const puladasCliente = new Set(cliente ? data.skips.filter((s) => s.clientId === cliente.id).map((s) => s.date) : [])
  const datasPulo = cliente ? nextVisits(weekday, cliente.frequency, hoje, 8 + puladasCliente.size).filter((d) => !puladasCliente.has(d)).slice(0, 8) : []
  const edicaoMudou = !!cliente && (!sameFrequency(cliente.frequency, frequencia) || cliente.modules.join() !== modulos.join())
  const problemaFrequencia = frequencyProblem(frequencia)

  const resumo = (
    <View style={estilos.resumo}>
      <View style={estilos.contagem}>
        <Text style={typeScale.numeroTopo}>{clientes.length}</Text>
        <Text style={[estilos.topoTexto, tabular]}>{clientes.length === 1 ? 'cliente no roteiro fixo' : 'clientes no roteiro fixo'}</Text>
      </View>
      <Text style={[estilos.topoTexto, tabular]}>
        {ehHoje ? `Hoje é ${weekdayName[weekday]}` : `Próxima ${weekdayName[weekday]}: ${formatShortDay(proxima, hoje).toLowerCase()}`}
        {pontuais.length > 0 ? ` · ${pontuais.length === 1 ? '1 visita pontual' : `${pontuais.length} visitas pontuais`} agendada${pontuais.length === 1 ? '' : 's'}` : ''}
      </Text>
    </View>
  )

  return (
    <>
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
              text={`Fora das cidades do promotor: ${listNames(foraDaArea.map((c) => c.name))}. Enquanto ${foraDaArea.length === 1 ? 'ele estiver' : 'eles estiverem'} neste dia, as mudanças nele não são salvas: tire do dia ou inclua a cidade no cadastro do promotor.`}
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
          {clientes.length === 0 ? (
            <EmptyState
              compacto
              icone="calendar-outline"
              tomIcone="verde"
              title={`Nenhum cliente ${todo(weekday)}`}
              text="Use Incluir cliente, abaixo, para montar o roteiro deste dia."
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
                  onPress={() => abrirCliente(c)}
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
              Toque num cliente para mudar a frequência ou tirar do roteiro. Cerca desligada: check-in e check-out de qualquer lugar nele. Ordem
              desligada: ele é atendido a qualquer momento, sem travar os demais.
            </Text>
          ) : null}

          <View style={estilos.acoes}>
            <ListaAcoes acoes={acoes} />
          </View>

          {pontuais.length > 0 ? <CabecalhoSecao titulo={`Visitas pontuais ${nasProximas(weekday)}`} contador={String(pontuais.length)} /> : null}
          {pontuais.map((s) => (
            <CartaoItem
              key={s.id}
              icone="calendar-outline"
              tomIcone="azul"
              sobre={`${formatShortDay(s.date, hoje)} · por ${s.createdBy.name}`}
              titulo={s.client.name}
              descricao={s.client.city ? placeOf(s.client) : null}
              acao={!s.visit || s.visit.status === 'PENDENTE' ? <LinkAcao titulo="Remover" perigo onPress={() => removerPontual(s)} /> : null}
            >
              {!isDefaultStructure(s.modules) ? <Text style={typeScale.secundario}>Estrutura: {structureLabel(s.modules)}</Text> : null}
              {s.activity ? <Text style={typeScale.secundario}>Atividade: {s.activity.title}</Text> : null}
              {s.note ? <Text style={typeScale.secundario}>Recado: {s.note}</Text> : null}
            </CartaoItem>
          ))}
          {pontuais.length > 0 ? <Text style={typeScale.secundario}>Para agendar uma visita pontual, escolha Hoje no topo.</Text> : null}
        </>,
        resumo,
      )}

      <Sheet visible={!!cliente} title={cliente?.name ?? ''} onClose={fecharTudo}>
        {cliente && modo === 'menu' ? (
          <>
            <Muted>
              {[cliente.city ? placeOf(cliente) : null, `${Todo(weekday)}: ${frequencyLabel(weekday, cliente.frequency).toLowerCase()}`].filter(Boolean).join(' · ')}
            </Muted>
            {!isDefaultStructure(cliente.modules) ? <Muted>Estrutura: {structureLabel(cliente.modules)}</Muted> : null}
            {outrosDias.length > 0 ? <Muted>Também no roteiro de {listNames(outrosDias.map((d) => weekdayName[d]!))}.</Muted> : null}
            {cliente.outsideArea ? <Banner tone="danger" text="Fora das cidades do promotor: tire do dia ou inclua a cidade no cadastro do promotor." /> : null}
            {erro ? <Banner tone="danger" text={erro} /> : null}
            <ListaAcoes
              acoes={[
                { titulo: 'Mudar frequência e estrutura', icone: 'repeat-outline', onPress: () => setModo('editar') },
                {
                  titulo: 'Tirar só em um dia',
                  detalhe: datasPulo.length > 0 ? 'Nas outras semanas ele continua' : 'Não há próximas datas dele neste dia',
                  icone: 'calendar-clear-outline',
                  disabled: datasPulo.length === 0,
                  onPress: () => {
                    setDataPulo(datasPulo[0] ?? '')
                    setErro(null)
                    setModo('pular')
                  },
                },
                {
                  titulo: `Tirar de ${todo(weekday)}`,
                  detalhe: outrosDias.length > 0 ? `Continua em ${listNames(outrosDias.map((d) => weekdayName[d]!))}` : 'É o único dia dele: sai do roteiro do promotor',
                  icone: 'remove-circle-outline',
                  perigo: true,
                  disabled: busy,
                  onPress: () => tirarDosDias(cliente, [weekday]),
                },
                ...(outrosDias.length > 0
                  ? [{ titulo: 'Tirar de todos os dias', icone: 'close-circle-outline' as const, perigo: true, disabled: busy, onPress: () => tirarDosDias(cliente, diasCliente) }]
                  : []),
              ]}
            />
          </>
        ) : null}
        {cliente && modo === 'editar' ? (
          <>
            <FrequenciaCampos weekday={weekday} hoje={hoje} value={frequencia} onChange={setFrequencia} />
            <Text style={styles.label}>Estrutura do atendimento</Text>
            {MODULE_ORDER.map((m) => (
              <CheckOption key={m} label={moduleLabels[m]} detail={moduleHelp[m]} checked={modulos.includes(m)} onPress={() => toggleModule(m)} />
            ))}
            {onlyActivities(modulos) ? <Muted>Só com atividade extra, o cliente entra no dia apenas quando houver atividade cadastrada para ele.</Muted> : null}
            {erro ? <Banner tone="danger" text={erro} /> : null}
            <Button title="Salvar" loading={busy} disabled={!edicaoMudou || !!problemaFrequencia} onPress={() => salvarEdicao(cliente)} />
            <TextAction title="Voltar" onPress={() => setModo('menu')} />
          </>
        ) : null}
        {cliente && modo === 'pular' ? (
          <>
            <Muted>
              {cliente.name} fica fora do roteiro só na data escolhida; nas outras semanas continua. Grava na hora{datasPulo.includes(hoje) ? ' e, sendo hoje, já sai do app do promotor' : ''}.
            </Muted>
            <Text style={styles.label}>Data</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
              {datasPulo.map((d) => (
                <DateChip key={d} label={formatShortDay(d, hoje)} active={d === dataPulo} onPress={() => setDataPulo(d)} />
              ))}
            </ScrollView>
            {erro ? <Banner tone="danger" text={erro} /> : null}
            <Button
              title={!dataPulo ? 'Tirar' : dataPulo === hoje ? 'Tirar só hoje' : `Tirar só ${quando(dataPulo)}`}
              variant="danger"
              loading={busy}
              disabled={!dataPulo}
              onPress={() => void pular(cliente)}
            />
            <TextAction title="Voltar" onPress={() => setModo('menu')} />
          </>
        ) : null}
      </Sheet>

      <Sheet visible={incluindo} title={`Incluir em ${todo(weekday)}`} onClose={fecharTudo}>
        <Muted>O cliente entra no fim da ordem de {todo(weekday)}, com a frequência escolhida, até ser tirado do roteiro.</Muted>
        <Text style={styles.label}>Cliente</Text>
        {novo ? (
          <CartaoItem
            icone="storefront-outline"
            tomIcone="azul"
            titulo={novo.name}
            descricao={novo.city ? placeOf(novo) : null}
            acao={<LinkAcao titulo="Trocar cliente" onPress={() => setNovo(null)} />}
          />
        ) : (
          <>
            {erro ? <Banner tone="danger" text={erro} /> : null}
            <ClientSearch
              fetcher={buscarClientes}
              onSelect={escolherNovo}
              note={(c) => {
                const dias = diasDo(c.id)
                if (dias.includes(weekday)) return `Já está em ${todo(weekday)}`
                return dias.length > 0 ? `Já está no roteiro: ${dias.map((d) => weekdayShort[d]!.toLowerCase()).join(', ')}` : null
              }}
            />
          </>
        )}
        {novo ? (
          <>
            <FrequenciaCampos weekday={weekday} hoje={hoje} value={frequencia} onChange={setFrequencia} />
            <Text style={styles.label}>Estrutura do atendimento</Text>
            {MODULE_ORDER.map((m) => (
              <CheckOption key={m} label={moduleLabels[m]} detail={moduleHelp[m]} checked={modulos.includes(m)} onPress={() => toggleModule(m)} />
            ))}
            {onlyActivities(modulos) ? <Muted>Só com atividade extra, o cliente entra no dia apenas quando houver atividade cadastrada para ele.</Muted> : null}
            {erro ? <Banner tone="danger" text={erro} /> : null}
            <Button title={`Incluir em ${todo(weekday)}`} loading={busy} disabled={!!problemaFrequencia} onPress={() => void incluir()} />
          </>
        ) : null}
      </Sheet>

      <Sheet visible={ordenando} title={`Ordem de ${todo(weekday)}`} onClose={fecharTudo} rolagemRef={rolagemOrdem}>
        <Muted>Arraste os clientes para a ordem de atendimento. Vale {todo(weekday)}{ehHoje ? ' e já hoje, nos clientes ainda por atender' : ''}.</Muted>
        <ReorderList
          items={clientes.map((c) => ({ id: c.id, title: c.name, subtitle: c.city ? placeOf(c) : null }))}
          order={ordem}
          onChange={setOrdem}
          rolagem={rolagemOrdem}
        />
        {erro ? <Banner tone="danger" text={erro} /> : null}
        <Button
          title="Salvar nova ordem"
          loading={busy}
          disabled={ordem.every((id, i) => id === clientes[i]?.id)}
          onPress={salvarOrdem}
        />
      </Sheet>
    </>
  )
}

/**
 * Cliente na lista do dia da semana: o número na ordem, o nome, a cidade e a frequência (tocar abre a folha dele);
 * embaixo, a próxima visita (fora do semanal), a estrutura, as datas em que está fora (com Desfazer) e os botões de
 * cerca e ordem, fora da área de toque do nome.
 */
function LinhaCliente({
  cliente: c,
  posicao,
  weekday,
  hoje,
  quando,
  pulos,
  onPress,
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
      <LinhaAgrupada
        inicio={
          <View style={estilos.numero}>
            <Text allowFontScaling={false} style={[estilos.numeroTexto, tabular]}>
              {posicao}
            </Text>
          </View>
        }
        titulo={c.name}
        subtitulo={subtitulo}
        onPress={onPress}
        rotulo={`${posicao}. ${c.name}, ${subtitulo}. Toque para mudar ou tirar do roteiro`}
      />
      <View style={estilos.clienteExtra}>
        {c.outsideArea ? <Text style={[typeScale.secundario, { color: colors.naoFeito }]}>Fora das cidades do promotor</Text> : null}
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

/**
 * Frequência num dia da semana, como no painel: semanal, quinzenal, mensal ou outra (pulando X semanas ou de X em X
 * dias); fora do semanal, a primeira visita e as próximas datas.
 */
function FrequenciaCampos({ weekday, hoje, value, onChange }: { weekday: number; hoje: string; value: Frequency; onChange: (f: Frequency) => void }) {
  const outra = value.type === 'DIAS' || value.type === 'SEMANAS'
  const inicios = upcomingWeekdays(weekday, hoje)
  // A primeira visita já gravada (pode ter passado) continua entre as opções
  if (value.startDate && !inicios.includes(value.startDate)) inicios.unshift(value.startDate)
  const comTipo = (type: FrequencyType): Frequency => {
    if (type === 'SEMANAL') return WEEKLY
    const inicial = type === 'DIAS' ? DAYS_INTERVAL.initial : type === 'SEMANAS' ? WEEKS_SKIPPED.initial : null
    return { type, interval: value.type === type ? value.interval : inicial, startDate: value.startDate ?? inicios[0]! }
  }
  const problema = frequencyProblem(value)
  return (
    <>
      <Text style={styles.label}>Frequência</Text>
      <Segmented<'SEMANAL' | 'QUINZENAL' | 'MENSAL' | 'OUTRA'>
        options={[
          { value: 'SEMANAL', label: 'Semanal' },
          { value: 'QUINZENAL', label: 'Quinzenal' },
          { value: 'MENSAL', label: 'Mensal' },
          { value: 'OUTRA', label: 'Outra' },
        ]}
        value={outra ? 'OUTRA' : (value.type as 'SEMANAL' | 'QUINZENAL' | 'MENSAL')}
        onChange={(v) => onChange(comTipo(v === 'OUTRA' ? (outra ? value.type : 'SEMANAS') : v))}
      />
      {outra ? (
        <>
          <Segmented<'SEMANAS' | 'DIAS'>
            options={[
              { value: 'SEMANAS', label: 'Pulando semanas' },
              { value: 'DIAS', label: 'De X em X dias' },
            ]}
            value={value.type as 'SEMANAS' | 'DIAS'}
            onChange={(t) => onChange(comTipo(t))}
          />
          <Field
            label={value.type === 'DIAS' ? 'De quantos em quantos dias' : 'Quantas semanas pular entre as visitas'}
            value={value.interval == null ? '' : String(value.interval)}
            onChangeText={(t) => {
              const n = t.replace(/\D/g, '').slice(0, 2)
              onChange({ ...value, interval: n ? Number(n) : null })
            }}
            keyboardType="number-pad"
            maxLength={2}
            error={intervalError(value.type, value.interval)}
            hint={
              value.type === 'DIAS'
                ? 'Quando cair em outro dia da semana, o cliente entra no fim da lista daquele dia; no domingo, passa para a segunda.'
                : `Ex.: pulando ${WEEKS_SKIPPED.initial} semanas, o cliente é atendido uma semana sim e ${WEEKS_SKIPPED.initial} não.`
            }
          />
        </>
      ) : null}
      {value.type === 'SEMANAL' ? (
        <Muted>{Todo(weekday)}.</Muted>
      ) : (
        <>
          <Text style={styles.label}>Primeira visita</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
            {inicios.map((d) => (
              <DateChip key={d} label={formatShortDay(d, hoje)} active={d === value.startDate} onPress={() => onChange({ ...value, startDate: d })} />
            ))}
          </ScrollView>
          {problema ? null : (
            <Muted>
              {value.type === 'MENSAL' && value.startDate ? `Toda ${weekOfMonthLabel(weekday, value.startDate)}. ` : ''}
              Próximas visitas:{' '}
              {nextVisits(weekday, value, hoje)
                .map((x) => formatShortDay(x, hoje).toLowerCase())
                .join(', ')}
              .
            </Muted>
          )}
        </>
      )}
    </>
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

/** Data ou dia da semana para escolher (visita pontual, primeira visita, data para tirar): o escolhido com a borda marinho. */
export function DateChip({ label, active, disabled, onPress }: { label: string; active: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressavel
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      ativo={!disabled}
      onPress={onPress}
      style={[estilos.chip, active && estilos.chipAtivo, disabled && estilos.chipDesligado]}
    >
      <Text style={[typeScale.rotulo, { color: active ? colors.marinho : colors.textoSecundario }]}>{label}</Text>
    </Pressavel>
  )
}

const estilos = StyleSheet.create({
  corpo: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.md },
  resumo: { gap: space.sm },
  topoTexto: { ...typeScale.secundario, color: colors.sobreMarinhoTexto },
  contagem: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: space.sm, marginTop: space.xs },
  acoes: { marginTop: space.sm },
  seletor: { flexDirection: 'row', backgroundColor: colors.neutroSuave, borderRadius: radius.md, padding: space.xs / 2, gap: space.xs / 2 },
  seletorItem: {
    flex: 1,
    minHeight: sizes.toque + space.xs,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md - space.xs / 2,
    borderWidth: borders.campo,
    borderColor: 'transparent',
    paddingHorizontal: 1,
  },
  // "Hoje" um pouco mais largo e afastado dos dias da semana: é o dia com as visitas, não o roteiro fixo
  seletorHoje: { flex: 1.35, marginRight: space.xs },
  seletorAtivo: { backgroundColor: colors.superficie, borderColor: colors.marinho },
  seletorRotulo: { ...typeScale.selo, color: colors.textoSecundario },
  seletorRotuloAtivo: { color: colors.marinho },
  seletorNumero: { ...typeScale.secundario, fontSize: 12, lineHeight: 16 },
  seletorPonto: { position: 'absolute', bottom: 3, width: 4, height: 4, borderRadius: 2, backgroundColor: colors.marinho },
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
  },
  pulo: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  botoes: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.lg, rowGap: space.xs },
  botao: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  chip: {
    minHeight: sizes.toque,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: borders.campo,
    borderColor: colors.bordaCampo,
    backgroundColor: colors.superficie,
  },
  chipAtivo: { borderColor: colors.marinho },
  chipDesligado: { opacity: 0.4 },
})
