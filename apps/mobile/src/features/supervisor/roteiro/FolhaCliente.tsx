import { useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { Banner, Button, CheckOption, LinkAcao, ListaAcoes, Muted, styles, TextAction } from '@/components/ui'
import { errorMessage } from '@/lib/api'
import { formatShortDay, placeOf } from '@/lib/format'
import { distanceMeters, formatMeters } from '@/lib/geo'
import { getPreciseLocation, type CurrentLocation } from '@/lib/location'
import { nextVisits, WEEK_ORDER, weekdayName, weekdayOf } from '@/lib/routeFrequency'
import { space, type as typeScale } from '@/lib/theme'
import type { Frequency, RouteClient, RouteWeek, VisitModule } from '@/lib/types'
import { AtividadesCliente, NovaAtividade } from './AtividadesCliente'
import {
  DateChip,
  DiasComFrequencia,
  doDia,
  EstruturaCampos,
  FrequenciaCampos,
  frequencyProblem,
  listNames,
  sameFrequency,
  Todo,
  todo,
  trocarDia,
  WEEKLY,
  type DiasFrequencia,
} from './campos'

/** O que a folha do cliente mostra: a edição (como o painel ao tocar na frequência), os dias, tirar, a localização ou a atividade nova. */
export type ModoFolha = 'editar' | 'dias' | 'tirar' | 'local' | 'atividade'

/** Título da folha em cada modo. */
export function tituloFolha(cliente: RouteClient, modo: ModoFolha) {
  if (modo === 'dias') return `Dias de ${cliente.name}`
  if (modo === 'tirar') return `Tirar ${cliente.name} do roteiro`
  if (modo === 'local') return 'Ajustar a localização'
  if (modo === 'atividade') return 'Nova atividade'
  return cliente.name
}

/** Precisão do GPS (m) acima da qual o ponto pegado no celular merece um aviso antes de gravar. */
const PRECISAO_BOA = 50

/**
 * Folha de um cliente do roteiro fixo, num dia da semana, com o que o painel oferece em Roteiros: os dias da semana em
 * que ele está (mudar dias, com a frequência de cada um), a frequência e a estrutura neste dia, as atividades extras,
 * tirar do roteiro (só numa data, deste dia ou de todos os dias) e ajustar a localização (no app, pelo GPS do celular,
 * no lugar do pino arrastado no mapa). Cada mudança grava na hora (`salvar`, `pular`, `ajustarLocal`) e fecha a folha.
 */
export function FolhaCliente({
  cliente,
  modo,
  onModo,
  weekday,
  hoje,
  dados,
  promotor,
  raio,
  salvar,
  pular,
  ajustarLocal,
  onAviso,
  onFechar,
  semHoje,
}: {
  cliente: RouteClient
  modo: ModoFolha
  onModo: (m: ModoFolha) => void
  weekday: number
  hoje: string
  dados: RouteWeek
  promotor: { id: string; name: string }
  /** Raio da cerca do check-in deste promotor (m) */
  raio: number
  salvar: (dias: number[], muda: (d: RouteWeek) => RouteWeek, oQue?: string) => Promise<void>
  pular: (date: string) => Promise<void>
  ajustarLocal: (ponto: { latitude: number; longitude: number }) => Promise<void>
  onAviso: (texto: string) => void
  onFechar: () => void
  /** Hoje não dá para tirar só hoje (já atendido, em atendimento ou o promotor encerrou o dia): "Só em um dia" começa amanhã */
  semHoje?: boolean
}) {
  const [frequencia, setFrequencia] = useState<Frequency>(cliente.frequency)
  const [modulos, setModulos] = useState<VisitModule[]>(cliente.modules)
  // Dias em que ele está e a frequência de cada um, como estão gravados
  const iniciais: DiasFrequencia = Object.fromEntries(
    WEEK_ORDER.flatMap((d) => {
      const c = dados.weekdays.find((w) => w.weekday === d)?.clients.find((x) => x.id === cliente.id)
      return c ? [[d, c.frequency]] : []
    }),
  )
  const diasDele = WEEK_ORDER.filter((d) => iniciais[d])
  const outros = diasDele.filter((d) => d !== weekday)
  const [dias, setDias] = useState<DiasFrequencia>(iniciais)
  const puladas = new Set(dados.skips.filter((s) => s.clientId === cliente.id).map((s) => s.date))
  // Próximas datas dele neste dia (hoje, se cair hoje), sem as já puladas
  const datas = nextVisits(weekday, cliente.frequency, hoje, 9 + puladas.size)
    .filter((d) => !puladas.has(d) && !(semHoje && d === hoje))
    .slice(0, 8)
  const [escolha, setEscolha] = useState<'data' | 'dia' | 'todos'>(datas.length > 0 ? 'data' : 'dia')
  const [data, setData] = useState(datas[0] ?? '')
  const [ponto, setPonto] = useState<CurrentLocation | null>(null)
  const [buscando, setBuscando] = useState(false)
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const quando = (d: string) => (d === hoje ? 'hoje' : `em ${formatShortDay(d, hoje)}`)

  function irPara(m: ModoFolha) {
    setErro(null)
    onModo(m)
  }

  /** Grava e fecha; com erro, a folha fica aberta com o motivo. */
  async function gravar(acao: () => Promise<void>) {
    setBusy(true)
    setErro(null)
    try {
      await acao()
      onFechar()
    } catch (e) {
      setErro(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  // ---------- Frequência e estrutura neste dia ----------
  const editou = !sameFrequency(cliente.frequency, frequencia) || cliente.modules.join() !== modulos.join()
  const problema = frequencyProblem(frequencia)
  const salvarEdicao = () =>
    gravar(() =>
      salvar(
        [weekday],
        (d) => trocarDia(d, weekday, (w) => ({ ...w, clients: w.clients.map((x) => (x.id === cliente.id ? { ...x, frequency: frequencia, modules: modulos } : x)) })),
        `${cliente.name}: ${todo(weekday)} salvo`,
      ),
    )

  // ---------- Dias da semana ----------
  const marcados = WEEK_ORDER.filter((d) => dias[d])
  const incompleto = marcados.some((d) => frequencyProblem(dias[d]!))
  const mudouDias = WEEK_ORDER.some((d) => {
    const a = iniciais[d]
    const b = dias[d]
    return !a || !b ? a !== b : !sameFrequency(a, b)
  })
  const alternarDia = (d: number) =>
    setDias(({ [d]: atual, ...resto }) => (atual ? resto : { ...resto, [d]: iniciais[d] ?? WEEKLY }))
  /** Tira dos dias desmarcados, põe no fim dos marcados (com a mesma estrutura, cerca e ordem ligadas) e troca a frequência dos que mudaram. */
  function aplicarDias() {
    const mudados = WEEK_ORDER.filter((d) => {
      const a = iniciais[d]
      const b = dias[d]
      return !a || !b ? a !== b : !sameFrequency(a, b)
    })
    const novos = mudados.filter((d) => dias[d] && !iniciais[d])
    const saem = mudados.filter((d) => !dias[d])
    const oQue = [
      novos.length ? `${cliente.name} entrou em ${listNames(novos.map(todo))}` : null,
      saem.length ? `${novos.length ? 'saiu' : `${cliente.name} saiu`} de ${listNames(saem.map(todo))}` : null,
      !novos.length && !saem.length ? `Frequência de ${cliente.name} mudada` : null,
    ]
      .filter(Boolean)
      .join(' e ')
    void gravar(() =>
      salvar(
        mudados,
        (d) =>
          mudados.reduce(
            (acc, dia) =>
              trocarDia(acc, dia, (w) => {
                const f = dias[dia]
                const atual = w.clients.find((x) => x.id === cliente.id)
                if (atual && !f) return { ...w, clients: w.clients.filter((x) => x.id !== cliente.id) }
                if (!atual && f) return { ...w, clients: [...w.clients, { ...cliente, frequency: f, geofence: true, routeOrder: true }] }
                return { ...w, clients: w.clients.map((x) => (x.id === cliente.id && f ? { ...x, frequency: f } : x)) }
              }),
            d,
          ),
        oQue,
      ),
    )
  }

  // ---------- Tirar do roteiro ----------
  function tirar() {
    if (escolha === 'data') {
      if (data) void gravar(() => pular(data))
      return
    }
    const deOnde = escolha === 'dia' ? [weekday] : diasDele
    void gravar(() =>
      salvar(
        deOnde,
        (d) => deOnde.reduce((acc, dia) => trocarDia(acc, dia, (w) => ({ ...w, clients: w.clients.filter((x) => x.id !== cliente.id) })), d),
        escolha === 'dia' && outros.length > 0 ? `${cliente.name} saiu ${doDia(weekday)}` : `${cliente.name} saiu do roteiro do promotor`,
      ),
    )
  }
  const rotuloTirar =
    escolha === 'data' ? (!data ? 'Tirar' : data === hoje ? 'Tirar só hoje' : `Tirar só em ${formatShortDay(data, hoje)}`) : escolha === 'dia' ? `Tirar ${doDia(weekday)}` : 'Tirar de todos os dias'

  // ---------- Localização ----------
  const distancia = ponto ? distanceMeters(cliente.latitude, cliente.longitude, ponto.latitude, ponto.longitude) : 0
  const doErp = cliente.erpId != null && cliente.locationSource !== 'PAINEL'
  async function pegarPonto() {
    setBuscando(true)
    setErro(null)
    try {
      const p = await getPreciseLocation()
      if (p.mocked) throw new Error('O celular está com localização simulada (GPS falso). Desligue o app de GPS falso e tente de novo.')
      setPonto(p)
    } catch (e) {
      setErro(errorMessage(e))
    } finally {
      setBuscando(false)
    }
  }

  if (modo === 'atividade') {
    return (
      <NovaAtividade
        cliente={cliente}
        promotor={promotor}
        hoje={hoje}
        onCriada={(titulo) => {
          onAviso(`Atividade "${titulo}" criada para ${cliente.name}.`)
          irPara('editar')
        }}
        onVoltar={() => irPara('editar')}
      />
    )
  }

  if (modo === 'dias') {
    return (
      <>
        <Muted>Em quais dias o promotor atende este cliente? Em dia novo, ele entra no fim da ordem, com a mesma estrutura de atendimento.</Muted>
        <DiasComFrequencia
          dias={dias}
          hoje={hoje}
          onAlternar={alternarDia}
          onFrequencia={(d, f) => setDias((prev) => ({ ...prev, [d]: f }))}
          nota={(d) => (iniciais[d] ? null : dias[d] ? 'Dia novo: entra no fim da ordem' : null)}
        />
        {marcados.length === 0 ? <Muted>Marque pelo menos um dia. Para tirar o cliente de todos os dias, use Tirar do roteiro.</Muted> : null}
        {erro ? <Banner tone="danger" text={erro} /> : null}
        <Button title="Aplicar" loading={busy} disabled={marcados.length === 0 || incompleto || !mudouDias} onPress={aplicarDias} />
        <TextAction title="Voltar" onPress={() => irPara('editar')} />
      </>
    )
  }

  if (modo === 'tirar') {
    return (
      <>
        <CheckOption
          radio
          label="Só em um dia"
          detail={datas.length > 0 ? 'Nas outras semanas ele continua no roteiro.' : 'Não há próximas datas dele neste dia.'}
          checked={escolha === 'data'}
          onPress={() => (datas.length > 0 ? setEscolha('data') : undefined)}
        />
        {escolha === 'data' && datas.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
            {datas.map((d) => (
              <DateChip key={d} label={formatShortDay(d, hoje)} active={d === data} onPress={() => setData(d)} />
            ))}
          </ScrollView>
        ) : null}
        <CheckOption
          radio
          label={`${Todo(weekday)}, em todas as semanas`}
          detail={outros.length > 0 ? `Continua em ${listNames(outros.map((d) => weekdayName[d]!))}.` : 'É o único dia dele no roteiro: ele sai do roteiro do promotor.'}
          checked={escolha === 'dia'}
          onPress={() => setEscolha('dia')}
        />
        {outros.length > 0 ? (
          <CheckOption
            radio
            label="De todos os dias"
            detail={`Sai do roteiro do promotor: ${listNames(diasDele.map((d) => weekdayName[d]!))}.`}
            checked={escolha === 'todos'}
            onPress={() => setEscolha('todos')}
          />
        ) : null}
        {escolha === 'data' && data === hoje ? (
          <Muted>Se o promotor ainda não atendeu nem justificou este cliente hoje, ele sai do app na hora.</Muted>
        ) : null}
        {escolha !== 'data' && (escolha === 'dia' ? weekday === weekdayOf(hoje) : diasDele.includes(weekdayOf(hoje))) ? (
          <Muted>No roteiro de hoje, ele sai se ainda estiver por atender; já atendido, justificado ou em atendimento, fica como está.</Muted>
        ) : null}
        {erro ? <Banner tone="danger" text={erro} /> : null}
        <Button title={rotuloTirar} variant="danger" loading={busy} disabled={escolha === 'data' && !data} onPress={tirar} />
        <View style={estilos.linha}>
          <Muted style={{ flex: 1 }}>Quer só trocar os dias ou a frequência?</Muted>
          <LinkAcao titulo="Mudar os dias" onPress={() => irPara('dias')} />
        </View>
        <TextAction title="Voltar" onPress={() => irPara('editar')} />
      </>
    )
  }

  if (modo === 'local') {
    return (
      <>
        <Muted>
          Vá até a porta da loja e use a localização do celular. A cerca do check-in ({raio} m) passa a valer no ponto novo na hora, também nos
          atendimentos de hoje e para todos os promotores que atendem este cliente.
        </Muted>
        {doErp ? <Muted>A localização deste cliente veio do ERP. Corrigida aqui, passa a valer a sua, e a sincronização com o ERP não a muda mais.</Muted> : null}
        {ponto ? (
          <>
            <Banner
              tone={ponto.accuracy != null && ponto.accuracy > PRECISAO_BOA ? 'warning' : 'info'}
              text={`Ponto novo a ${formatMeters(distancia)} de onde ${cliente.name} estava${ponto.accuracy != null ? `, com precisão de ${Math.round(ponto.accuracy)} m` : ''}.${
                ponto.accuracy != null && ponto.accuracy > PRECISAO_BOA ? ' A precisão está baixa: vá para um lugar aberto e pegue de novo.' : ''
              }`}
            />
            {erro ? <Banner tone="danger" text={erro} /> : null}
            <Button title="Confirmar localização" loading={busy} disabled={distancia < 1} onPress={() => void gravar(() => ajustarLocal(ponto))} />
            <TextAction title="Pegar de novo" onPress={() => void pegarPonto()} />
          </>
        ) : (
          <>
            {erro ? <Banner tone="danger" text={erro} /> : null}
            <Button title="Usar a localização do celular" icone="locate-outline" loading={buscando} onPress={() => void pegarPonto()} />
          </>
        )}
        <TextAction title="Voltar" onPress={() => irPara('editar')} />
      </>
    )
  }

  return (
    <>
      <Muted>
        {[cliente.city ? placeOf(cliente) : null, cliente.active === false ? (cliente.erpId != null ? 'Inativo no ERP' : 'Cliente inativo') : null]
          .filter(Boolean)
          .join(' · ')}
      </Muted>
      {cliente.outsideArea ? <Banner tone="danger" text="Fora das cidades do promotor: tire do roteiro ou inclua a cidade no cadastro do promotor." /> : null}
      <View style={estilos.linha}>
        <View style={{ flex: 1, gap: space.xs / 2 }}>
          <Text style={styles.label}>Dias da semana</Text>
          <Text style={typeScale.secundario}>{listNames(diasDele.map((d) => weekdayName[d]!))}</Text>
        </View>
        <LinkAcao titulo="Mudar dias" onPress={() => irPara('dias')} />
      </View>
      <FrequenciaCampos weekday={weekday} hoje={hoje} value={frequencia} onChange={setFrequencia} />
      <EstruturaCampos value={modulos} onChange={setModulos} />
      {modulos.includes('ATIVIDADES') ? <AtividadesCliente clientId={cliente.id} promotorId={promotor.id} hoje={hoje} onNova={() => irPara('atividade')} /> : null}
      {erro ? <Banner tone="danger" text={erro} /> : null}
      <Button title={`Salvar ${todo(weekday)}`} loading={busy} disabled={!editou || !!problema} onPress={() => void salvarEdicao()} />
      <ListaAcoes
        acoes={[
          { titulo: 'Ajustar a localização', detalhe: 'Pelo GPS do celular, na porta da loja', icone: 'locate-outline', onPress: () => irPara('local') },
          {
            titulo: 'Tirar do roteiro',
            detalhe: datas.length > 0 ? `Só ${quando(datas[0]!)}, ${doDia(weekday)} ou de todos os dias` : `${Todo(weekday)} ou de todos os dias`,
            icone: 'close-circle-outline',
            perigo: true,
            onPress: () => irPara('tirar'),
          },
        ]}
      />
    </>
  )
}

const estilos = StyleSheet.create({
  linha: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
})
