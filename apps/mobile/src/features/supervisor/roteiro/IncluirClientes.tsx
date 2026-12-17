import Ionicons from '@expo/vector-icons/Ionicons'
import { useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { Banner, Button, Field, LinkAcao, Muted, Pressavel, Segmented, styles } from '@/components/ui'
import { ClientSearch } from '@/features/ClientSearch'
import { errorMessage } from '@/lib/api'
import { addDays, DEFAULT_MODULES, formatShortDay } from '@/lib/format'
import { fallsOn, WEEK_ORDER, weekdayOf, weekdayShort } from '@/lib/routeFrequency'
import { borders, colors, radius, sizes, space, type as typeScale } from '@/lib/theme'
import type { Client, RouteWeek, VisitModule } from '@/lib/types'
import { QUEUED_NOTICE } from '@/lib/offline/decisions'
import { areaNome, DateChip, DiasComFrequencia, EstruturaCampos, frequencyProblem, listNames, onlyActivities, todo, trocarDia, WEEKLY, type DiasFrequencia } from './campos'
import type { Agendamento, ResultadoAgenda } from './useRoteiroFixo'

/**
 * "Incluir cliente", o mesmo em todos os dias do Dia do promotor (como "Adicionar clientes" no painel). No topo, a
 * escolha: só em um dia (visita pontual, fora do roteiro fixo, no fim da lista do promotor; a data já vem no dia
 * mostrado) ou recorrente (entra no roteiro fixo, no fim da ordem de cada dia da semana marcado, com a frequência de cada
 * um; o dia mostrado já vem marcado como semanal). Dá para marcar um ou vários clientes na busca.
 */
export function IncluirClientes({
  weekday,
  hoje,
  dados,
  buscarClientes,
  salvar,
  agendar,
  onAviso,
  onIrParaDia,
  onFechar,
  semHoje,
  modoInicial = 'semana',
}: {
  weekday: number
  hoje: string
  dados: RouteWeek
  buscarClientes: (search: string) => Promise<Client[]>
  salvar: (dias: number[], muda: (d: RouteWeek) => RouteWeek, oQue?: string) => Promise<void>
  agendar: (clientes: Client[], input: Agendamento) => Promise<ResultadoAgenda>
  onAviso: (texto: string) => void
  onIrParaDia: (d: number) => void
  onFechar: () => void
  /** O promotor já encerrou o roteiro de hoje: a visita só numa data começa amanhã */
  semHoje?: boolean
  /** Como a folha abre: só em um dia (o dia de hoje) ou recorrente (os outros dias, que são o roteiro fixo) */
  modoInicial?: 'data' | 'semana'
}) {
  const [selecionados, setSelecionados] = useState<Client[]>([])
  const [buscando, setBuscando] = useState(true)
  const [modo, setModo] = useState<'semana' | 'data'>(modoInicial)
  const [dias, setDias] = useState<DiasFrequencia>({ [weekday]: WEEKLY })
  const [modulos, setModulos] = useState<VisitModule[]>(DEFAULT_MODULES)
  const datas = Array.from({ length: (dados.scheduleDaysAhead ?? 30) + 1 }, (_, i) => addDays(hoje, i)).filter((d) => !semHoje || d !== hoje)
  const [data, setData] = useState(() => datas.find((d) => weekdayOf(d) === weekday) ?? datas[0] ?? '')
  const [recado, setRecado] = useState('')
  const [atividade, setAtividade] = useState('')
  const [foto, setFoto] = useState(true)
  const [falhas, setFalhas] = useState<ResultadoAgenda['falhas']>([])
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const n = selecionados.length
  const nomes = (lista: Client[]) => listNames(lista.map((c) => c.name))
  const noDia = (d: number, clientId: string) => !!dados.weekdays.find((w) => w.weekday === d)?.clients.some((c) => c.id === clientId)
  const diasDo = (clientId: string) => WEEK_ORDER.filter((d) => noDia(d, clientId))
  const jaNoDia = (d: number) => selecionados.filter((c) => noDia(d, c.id)).length
  const areas = dados.promotor.areas ?? []

  function alternar(c: Client) {
    setErro(null)
    setFalhas([])
    setSelecionados((lista) => (lista.some((x) => x.id === c.id) ? lista.filter((x) => x.id !== c.id) : [...lista, c]))
  }
  function tirarDaSelecao(c: Client) {
    const resto = selecionados.filter((x) => x.id !== c.id)
    setSelecionados(resto)
    if (resto.length === 0) setBuscando(true)
  }

  // ---------- Nos dias da semana ----------
  // Dias marcados em que entra pelo menos um dos clientes (quem já está no dia não se repete)
  const diasComEntrada = WEEK_ORDER.filter((d) => dias[d] && selecionados.some((c) => !noDia(d, c.id)))
  const incompleto = WEEK_ORDER.some((d) => dias[d] && frequencyProblem(dias[d]!))
  async function adicionar() {
    setBusy(true)
    setErro(null)
    try {
      const entram = diasComEntrada
      await salvar(
        entram,
        (d) =>
          entram.reduce(
            (acc, dia) =>
              trocarDia(acc, dia, (w) => ({
                ...w,
                clients: [
                  ...w.clients,
                  ...selecionados
                    .filter((c) => !w.clients.some((x) => x.id === c.id))
                    .map((c) => ({ ...c, frequency: dias[dia]!, modules: modulos, geofence: true, routeOrder: true })),
                ],
              })),
            d,
          ),
        `${nomes(selecionados)} ${n === 1 ? 'entrou' : 'entraram'} no roteiro de ${listNames(entram.map(todo))}`,
      )
      onFechar()
    } catch (e) {
      setErro(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  // ---------- Só em uma data ----------
  const puladoEm = (clientId: string, date: string) => dados.skips.some((s) => s.clientId === clientId && s.date === date)
  // Pela regra da API: na data, o cliente já cai no roteiro fixo (e não foi tirado só dela) ou já tem visita pontual
  const noRoteiro = selecionados.filter(
    (c) => !puladoEm(c.id, data) && dados.weekdays.some((w) => w.clients.some((x) => x.id === c.id && fallsOn(w.weekday, x.frequency, data))),
  )
  const jaAgendados = selecionados.filter((c) => dados.scheduled.some((s) => s.date === data && s.client.id === c.id))
  const elegiveis = selecionados.filter((c) => !noRoteiro.includes(c) && !jaAgendados.includes(c))
  const comAtividade = modulos.includes('ATIVIDADES')
  const titulo = atividade.trim()
  // Só com atividade extra, a visita precisa de uma: sem ela o promotor iria ao cliente sem nada para fazer
  const erroAtividade =
    comAtividade && onlyActivities(modulos) && !titulo
      ? 'Só com atividade extra, escreva a atividade que o promotor vai fazer.'
      : comAtividade && titulo && titulo.length < 3
        ? 'Descreva a atividade com pelo menos 3 caracteres.'
        : null
  async function agendarData() {
    setBusy(true)
    setErro(null)
    try {
      const res = await agendar(elegiveis, {
        date: data,
        note: recado.trim() || undefined,
        modules: modulos,
        activity: comAtividade && titulo ? { title: titulo, requiresPhoto: foto } : undefined,
      })
      if (res.feitos.length > 0 || res.guardados.length > 0) {
        onAviso(
          [
            res.feitos.length === 0
              ? null
              : data === hoje
                ? `${nomes(res.feitos)} ${res.feitos.length === 1 ? 'entrou' : 'entraram'} hoje no fim da lista do promotor (visita pontual).`
                : `Visita pontual agendada para ${formatShortDay(data, hoje).toLowerCase()}: ${nomes(res.feitos)}.`,
            res.guardados.length > 0 ? `${QUEUED_NOTICE} Visita pontual de ${nomes(res.guardados)}.` : null,
          ]
            .filter(Boolean)
            .join(' '),
        )
        // Mostra o dia da semana da data, onde a visita pontual aparece
        if (weekdayOf(data) !== weekday) onIrParaDia(weekdayOf(data))
      }
      if (res.falhas.length === 0) onFechar()
      else {
        // Quem não entrou continua marcado, com o motivo
        setSelecionados(res.falhas.map((f) => f.client))
        setFalhas(res.falhas)
      }
    } catch (e) {
      setErro(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const chips =
    n > 0 ? (
      <View style={estilos.chips}>
        {selecionados.map((c) => (
          <Pressavel
            key={c.id}
            onPress={() => tirarDaSelecao(c)}
            accessibilityRole="button"
            accessibilityLabel={`Tirar ${c.name} da seleção`}
            style={estilos.chip}
          >
            <Text style={[typeScale.rotulo, { flexShrink: 1 }]} numberOfLines={1}>
              {c.name}
            </Text>
            <Ionicons name="close" size={sizes.iconePasso} color={colors.textoSecundario} />
          </Pressavel>
        ))}
      </View>
    ) : null

  // A escolha fica no topo da folha, antes e depois de marcar os clientes
  const escolha = (
    <>
      <Segmented<'data' | 'semana'>
        options={[
          { value: 'data', label: 'Só em um dia' },
          { value: 'semana', label: 'Recorrente' },
        ]}
        value={modo}
        onChange={(m) => {
          setModo(m)
          setErro(null)
        }}
      />
      <Muted>
        {modo === 'data'
          ? `Entra só no dia escolhido (${data ? formatShortDay(data, hoje).toLowerCase() : 'escolha abaixo'}), como visita pontual, fora do roteiro fixo.`
          : 'Entra no roteiro fixo e se repete nos dias da semana marcados, na frequência escolhida.'}
      </Muted>
    </>
  )

  if (buscando) {
    return (
      <>
        {escolha}
        {areas.length > 0 ? (
          <Muted>Só aparecem clientes das cidades do promotor ({listNames(areas.map(areaNome))}) com localização cadastrada. Marque um ou vários.</Muted>
        ) : (
          <Banner tone="warning" text="Este promotor não tem cidades cadastradas: inclua as cidades dele em Usuários, no painel, para montar o roteiro." />
        )}
        {chips}
        {n > 0 ? <Button title={n === 1 ? 'Continuar com 1 cliente' : `Continuar com ${n} clientes`} onPress={() => setBuscando(false)} /> : null}
        <ClientSearch
          fetcher={buscarClientes}
          onSelect={alternar}
          selectedIds={selecionados.map((c) => c.id)}
          note={(c) => {
            const d = diasDo(c.id)
            return d.length > 0 ? `Já está no roteiro: ${d.map((x) => weekdayShort[x]!.toLowerCase()).join(', ')}` : null
          }}
        />
      </>
    )
  }

  return (
    <>
      <View style={estilos.cabecalho}>
        <Text style={[styles.label, { flex: 1 }]}>{n === 1 ? '1 cliente marcado' : `${n} clientes marcados`}</Text>
        <LinkAcao titulo="Marcar mais" onPress={() => setBuscando(true)} />
      </View>
      {chips}
      {escolha}
      {modo === 'semana' ? (
        <>
          <Muted>Em quais dias? {n === 1 ? 'O cliente entra' : 'Os clientes entram'} no fim da ordem de cada dia, com a frequência escolhida.</Muted>
          <DiasComFrequencia
            dias={dias}
            hoje={hoje}
            onAlternar={(d) => setDias(({ [d]: atual, ...resto }) => (atual ? resto : { ...resto, [d]: WEEKLY }))}
            onFrequencia={(d, f) => setDias((prev) => ({ ...prev, [d]: f }))}
            bloqueado={(d) => jaNoDia(d) === n}
            nota={(d) => {
              const tem = jaNoDia(d)
              if (tem === 0) return null
              if (tem === n) return n === 1 ? 'Já está neste dia' : 'Todos já estão neste dia'
              return `${tem} de ${n} já ${tem === 1 ? 'está' : 'estão'} neste dia e não se repete${tem === 1 ? '' : 'm'}`
            }}
          />
          <EstruturaCampos value={modulos} onChange={setModulos} />
          {erro ? <Banner tone="danger" text={erro} /> : null}
          <Button
            title={diasComEntrada.length === 0 ? 'Adicionar' : `Adicionar ${n === 1 ? '' : `${n} clientes `}em ${diasComEntrada.length} ${diasComEntrada.length === 1 ? 'dia' : 'dias'}`}
            loading={busy}
            disabled={diasComEntrada.length === 0 || incompleto}
            missing={diasComEntrada.length === 0 ? 'Marque pelo menos um dia em que eles ainda não estão.' : incompleto ? 'Complete a frequência dos dias marcados.' : null}
            onPress={() => void adicionar()}
          />
        </>
      ) : (
        <>
          <Muted>
            {n === 1 ? 'O cliente entra' : 'Os clientes entram'} só nesta data, fora do roteiro fixo: no fim da lista do promotor, sem ordem de atendimento.
            Se não for atendido, o promotor precisa justificar.
          </Muted>
          <Text style={styles.label}>Data</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
            {datas.map((d) => (
              <DateChip key={d} label={formatShortDay(d, hoje)} active={d === data} onPress={() => setData(d)} />
            ))}
          </ScrollView>
          {data === hoje ? <Muted>Hoje: entra na hora no app do promotor, se ele ainda não encerrou o roteiro.</Muted> : null}
          {noRoteiro.length > 0 ? (
            <Muted>
              Já {noRoteiro.length === 1 ? 'está' : 'estão'} no roteiro fixo nesta data e não {noRoteiro.length === 1 ? 'entra' : 'entram'} de novo: {nomes(noRoteiro)}.
            </Muted>
          ) : null}
          {jaAgendados.length > 0 ? (
            <Muted>
              Já {jaAgendados.length === 1 ? 'tem' : 'têm'} visita pontual nesta data: {nomes(jaAgendados)}.
            </Muted>
          ) : null}
          <EstruturaCampos value={modulos} onChange={setModulos} pontual />
          {comAtividade ? (
            <>
              <Field
                label={onlyActivities(modulos) ? 'Atividade para o promotor' : 'Atividade para o promotor (opcional)'}
                value={atividade}
                onChangeText={setAtividade}
                maxLength={200}
                placeholder="Ex.: Colocar as placas de preço da campanha"
                hint={`Feita uma vez, só nesta visita, e obrigatória para o check-out${n > 1 ? '; vale para cada cliente marcado' : ''}.`}
                error={erroAtividade}
              />
              {titulo ? (
                <Segmented<'foto' | 'sem'>
                  options={[
                    { value: 'foto', label: 'Exige foto' },
                    { value: 'sem', label: 'Sem foto' },
                  ]}
                  value={foto ? 'foto' : 'sem'}
                  onChange={(v) => setFoto(v === 'foto')}
                />
              ) : null}
            </>
          ) : null}
          <Field label="Recado para o promotor" value={recado} onChangeText={setRecado} multiline maxLength={500} placeholder="Opcional: o que fazer neste cliente" />
          {falhas.length > 0 ? (
            <Banner
              tone="danger"
              text={`${falhas.length === 1 ? 'Não entrou' : 'Não entraram'}: ${falhas.map((f) => (f.message.includes(f.client.name) ? f.message : `${f.client.name}: ${f.message}`)).join(' ')}`}
            />
          ) : null}
          {erro ? <Banner tone="danger" text={erro} /> : null}
          <Button
            title={
              elegiveis.length === 0
                ? 'Agendar'
                : data === hoje
                  ? `Incluir ${elegiveis.length > 1 ? `${elegiveis.length} clientes ` : ''}hoje`
                  : `Agendar ${elegiveis.length > 1 ? `${elegiveis.length} clientes ` : ''}para ${formatShortDay(data, hoje).toLowerCase()}`
            }
            loading={busy}
            disabled={!data || elegiveis.length === 0 || !!erroAtividade}
            missing={elegiveis.length === 0 ? 'Nenhum dos clientes marcados pode entrar nesta data.' : null}
            onPress={() => void agendarData()}
          />
        </>
      )}
    </>
  )
}

const estilos = StyleSheet.create({
  cabecalho: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    maxWidth: '100%',
    minHeight: sizes.toque - space.sm,
    paddingLeft: space.md,
    paddingRight: space.sm,
    borderRadius: radius.md,
    borderWidth: borders.campo,
    borderColor: colors.marinho,
    backgroundColor: colors.superficie,
  },
})
