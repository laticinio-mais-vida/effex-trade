import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { Alert, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import Animated, { LayoutAnimationConfig, useAnimatedRef } from 'react-native-reanimated'
import Ionicons from '@expo/vector-icons/Ionicons'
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
  LinkAcao,
  ListaAcoes,
  ListaAgrupada,
  Muted,
  Pressavel,
  ProgressBar,
  Screen,
  Segmented,
  Sheet,
  styles,
  TopoMarca,
} from '@/components/ui'
import { ClientSearch } from '@/features/ClientSearch'
import { ReorderList } from '@/features/ReorderList'
import { LinhaVisita } from '@/features/supervisor/LinhaVisita'
import { MiniMapa } from '@/features/supervisor/RouteMap'
import { api, errorMessage } from '@/lib/api'
import { emitBadgesChanged } from '@/lib/events'
import { QUEUED_NOTICE, sendDecision } from '@/lib/offline/decisions'
import {
  addDays,
  DEFAULT_MODULES,
  formatDiaExtenso,
  formatLongDate,
  formatShortDay,
  formatTime,
  isDefaultStructure,
  MODULE_ORDER,
  moduleLabels,
  placeOf,
  structureLabel,
} from '@/lib/format'
import { cascata, entradaFade, entradaNumero, saidaFade, saidaNumero, transicaoPasso, useCascataLista, useMovimento } from '@/lib/motion'
import { borders, colors, motion, radius, sizes, space, tabular, type as typeScale } from '@/lib/theme'
import type { Client, Coord, PermissionTypeDef, ScheduledVisit, SupervisorDay, Visit, VisitModule } from '@/lib/types'
import { useQuery } from '@/lib/useQuery'

/**
 * Tipos que fazem sentido para a visita no estado atual. orderApplies: a ordem do roteiro vale hoje e o dia não foi
 * liberado. dayGeofenceWaived: a cerca já está liberada no dia inteiro.
 */
function applicableTypes(visit: Visit, types: PermissionTypeDef[], orderApplies: boolean, dayGeofenceWaived: boolean) {
  return types.filter((t) => {
    if (!t.needsVisit) return false
    if (t.type === 'CHECKIN_FORA_CERCA') {
      return (visit.status === 'PENDENTE' || visit.status === 'EM_ATENDIMENTO') && !visit.geofenceWaived && !visit.client.geofenceExempt && !dayGeofenceWaived
    }
    if (t.type === 'DISPENSA_FOTOS') return (visit.status === 'PENDENTE' || visit.status === 'EM_ATENDIMENTO') && !visit.photosWaived
    if (t.type === 'LIVRE_ORDEM_CLIENTE') {
      return orderApplies && visit.status === 'PENDENTE' && visit.origin !== 'EXTRA' && visit.origin !== 'PONTUAL' && !visit.routeOrderWaived
    }
    if (t.type === 'SUBSTITUIR_CLIENTE') return visit.status === 'PENDENTE'
    return visit.status === 'PENDENTE'
  })
}

const moduleHelp: Record<VisitModule, string> = {
  FOTOS: 'Fotos de antes e depois e confirmação de ruptura',
  ATIVIDADES: 'Atividade extra que você escreve abaixo (e as já cadastradas para o cliente)',
  ESTOQUE: 'Contagem feita fora do app: o promotor só confirma que fez',
}
const onlyActivities = (modules: VisitModule[]) => modules.length === 1 && modules[0] === 'ATIVIDADES'

/** Cliente que já está no dia de hoje (a API recusa incluí-lo de novo como visita pontual). */
const busyToday = (visits: Visit[], clientId: string) =>
  visits.some((v) => v.client.id === clientId && (v.status === 'PENDENTE' || v.status === 'EM_ATENDIMENTO' || v.status === 'CONCLUIDA'))

/**
 * O que muda de lugar quando um card de cima muda de altura (cabeçalhos e a lista de ações) acompanha em vez de pular.
 * Quando some, some seco, sem esperar a saída do contador do cabeçalho.
 */
function Lugar({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { reduzido } = useMovimento()
  return (
    <LayoutAnimationConfig skipExiting>
      <Animated.View layout={reduzido ? undefined : transicaoPasso} style={style}>
        {children}
      </Animated.View>
    </LayoutAnimationConfig>
  )
}

/** Card que sai da lista (visita pontual removida): sai seco, sem a saída do rodapé segurar o card na tela. */
function SaiSeco({ children }: { children: ReactNode }) {
  return <LayoutAnimationConfig skipExiting>{children}</LayoutAnimationConfig>
}

/**
 * Dia de um promotor da equipe, com liberação direta (sem pedido do promotor) e inclusão de visita pontual.
 *
 * Desenho do Codex: topo marinho com o nome, a data e o andamento do dia (o número grande, a barra e a legenda, como o
 * Meu dia do promotor); o atalho do trajeto com a miniatura do mapa; os clientes numa lista só (tocar abre as
 * liberações); as ações do dia numa lista no fim. Na primeira abertura da sessão, o resumo do topo entra em fade e a
 * lista sobe.
 */
export default function PromotorDia() {
  const router = useRouter()
  const { reduzido } = useMovimento()
  // nome: vem da Equipe, para o topo já abrir com o nome enquanto o dia carrega
  const { id, nome } = useLocalSearchParams<{ id: string; nome?: string }>()
  const query = useQuery(async () => {
    const [day, types] = await Promise.all([api<SupervisorDay>(`/supervisor/promotores/${id}/day`), api<PermissionTypeDef[]>('/supervisor/permission-types')])
    return { day, types }
  }, [id])
  const entrada = useCascataLista('supervisor-dia', !!query.data)
  const [visit, setVisit] = useState<Visit | null>(null)
  const [type, setType] = useState<PermissionTypeDef | null>(null)
  /** Cliente que entra no lugar da visita (liberação "Substituir cliente do roteiro") */
  const [substituto, setSubstituto] = useState<Client | null>(null)
  /** Cliente da visita pontual. Separado do substituto: um não pode montar o conteúdo da folha do outro */
  const [client, setClient] = useState<Client | null>(null)
  const [note, setNote] = useState('')
  const [reordering, setReordering] = useState(false)
  const [freeDay, setFreeDay] = useState(false)
  const [freeGeofence, setFreeGeofence] = useState(false)
  const [scheduling, setScheduling] = useState(false)
  const [scheduleDate, setScheduleDate] = useState('')
  const [modules, setModules] = useState<VisitModule[]>(DEFAULT_MODULES)
  const [activityTitle, setActivityTitle] = useState('')
  const [activityPhoto, setActivityPhoto] = useState(true)
  const [order, setOrder] = useState<string[]>([])
  /** Rolagem da folha de alterar a ordem: a lista de arrastar rola sozinha quando o cartão chega perto da borda */
  const rolagemOrdem = useAnimatedRef<Animated.ScrollView>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const titulo = query.data?.day.promotor.name ?? nome ?? 'Dia do promotor'
  const voltar = router.canGoBack() ? () => router.back() : undefined
  // Enquanto carrega (ou se falhar), o topo marinho já está lá, com o voltar
  const casca = (conteudo: ReactNode) => (
    <View style={estilos.casca}>
      <TopoMarca titulo={titulo} onVoltar={voltar} />
      <View style={estilos.corpo}>{conteudo}</View>
    </View>
  )
  if (query.loading && !query.data) return casca(<Carregando texto={`Buscando o roteiro de ${titulo.split(' ')[0]}…`} linhas={5} />)
  if (query.error && !query.data)
    return casca(
      <ErroCarregar title="Não foi possível abrir o roteiro" text="Confira sua conexão e tente carregar os clientes do dia novamente." onRetry={query.refresh} />,
    )
  const { day, types } = query.data!
  const pending = day.visits.filter((v) => v.status === 'PENDENTE')
  const done = day.visits.filter((v) => v.status === 'CONCLUIDA').length
  const justified = day.visits.filter((v) => v.status === 'JUSTIFICADA').length
  const inProgress = day.visits.filter((v) => v.status === 'EM_ATENDIMENTO').length
  const finished = done + justified
  const total = day.visits.length
  const dayOpen = !day.workDay?.closedAt && !day.workDay?.endedAt
  const orderApplies = !!day.routeOrderEnforced && !day.workDay?.routeOrderWaived && dayOpen
  const dayGeofenceWaived = !!day.workDay?.geofenceWaived
  const visitTypes = visit ? applicableTypes(visit, types, orderApplies, dayGeofenceWaived) : []
  // Atendimentos abertos fora da cerca, com o check-out esperando a liberação
  const awaitingGeofence = dayGeofenceWaived
    ? 0
    : day.visits.filter((v) => v.status === 'EM_ATENDIMENTO' && v.checkinOutsideGeofence && !v.geofenceWaived && !v.client.geofenceExempt).length
  const upcoming = (day.scheduled ?? []).filter((s) => s.date > day.date)
  /** Só clientes das cidades do supervisor e deste promotor */
  const searchClients = (search: string) =>
    api<Client[]>(`/supervisor/clients?promotorId=${encodeURIComponent(id)}${search ? `&search=${encodeURIComponent(search)}` : ''}`)
  // Hoje só entra enquanto o promotor não encerrou o roteiro
  const scheduleDates = Array.from({ length: (day.scheduleDaysAhead ?? 30) + 1 }, (_, i) => addDays(day.date, i)).filter((d) => d !== day.date || dayOpen)
  // Primeira abertura da sessão: o resumo do topo em fade (a tela já chega deslizando, então o fundo não anima)
  const entradaTopo = entrada(0) ? cascata(0, motion.cascata.topo, 0, reduzido) : null
  const jornada = [
    day.workDay?.startedAt ? `Jornada iniciada às ${formatTime(day.workDay.startedAt)}` : 'Jornada não iniciada',
    day.workDay?.endedAt ? `encerrada às ${formatTime(day.workDay.endedAt)}` : null,
  ]
    .filter(Boolean)
    .join(' · ')

  function openVisit(v: Visit) {
    setVisit(v)
    setType(null)
    setSubstituto(null)
    setNote('')
    setError(null)
  }

  function openScheduling() {
    setScheduleDate(scheduleDates[0] ?? '')
    setModules(DEFAULT_MODULES)
    setActivityTitle('')
    setActivityPhoto(true)
    setClient(null)
    setNote('')
    setError(null)
    setScheduling(true)
  }

  function closeAll() {
    setVisit(null)
    setReordering(false)
    setFreeDay(false)
    setFreeGeofence(false)
    setScheduling(false)
  }

  async function grant(payload: { type: string; visitId?: string; payload?: unknown }) {
    setBusy(true)
    setError(null)
    try {
      const res = await sendDecision(
        '/supervisor/permissions',
        { body: { promotorId: day.promotor.id, note: note.trim() || undefined, ...payload } },
        { label: `Liberação direta · ${day.promotor.name}`, refs: [] },
      )
      closeAll()
      emitBadgesChanged()
      await query.reload()
      if (res.queued) Alert.alert('Liberação guardada', `${QUEUED_NOTICE} O promotor só vê a liberação depois disso.`)
      else Alert.alert('Liberação concedida', 'O promotor já vê a mudança no app dele.')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  /** Liga ou desliga uma etapa; o atendimento precisa de pelo menos uma. */
  function toggleModule(m: VisitModule) {
    const next = MODULE_ORDER.filter((x) => (x === m ? !modules.includes(m) : modules.includes(x)))
    if (next.length > 0) setModules(next)
  }

  const activityReady = !onlyActivities(modules) || activityTitle.trim().length >= 3

  async function schedule() {
    if (!client) return
    setBusy(true)
    setError(null)
    try {
      const title = activityTitle.trim()
      const res = await sendDecision(
        `/supervisor/promotores/${day.promotor.id}/scheduled-visits`,
        {
          body: {
            clientId: client.id,
            date: scheduleDate,
            note: note.trim() || undefined,
            modules,
            activity: modules.includes('ATIVIDADES') && title ? { title, requiresPhoto: activityPhoto } : undefined,
          },
        },
        { label: `Visita pontual · ${client.name} · ${day.promotor.name}`, refs: [] },
      )
      closeAll()
      await query.reload()
      if (res.queued) Alert.alert('Visita pontual guardada', `${QUEUED_NOTICE} ${client.name} entra no roteiro do promotor depois disso.`)
      else
        Alert.alert(
          'Visita pontual incluída',
          scheduleDate === day.date
            ? `${client.name} entrou no fim do roteiro de hoje do promotor.`
            : `${client.name} vai aparecer no roteiro do promotor em ${formatLongDate(scheduleDate)}.`,
        )
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  function cancelScheduled(s: { id: string; clientName: string; date: string }) {
    Alert.alert('Remover visita pontual?', `${s.clientName} sai do roteiro do promotor ${s.date === day.date ? 'de hoje' : `em ${formatShortDay(s.date, day.date)}`}.`, [
      { text: 'Voltar', style: 'cancel' },
      {
        text: 'Remover',
        style: 'destructive',
        onPress: async () => {
          try {
            const res = await sendDecision(`/supervisor/scheduled-visits/${s.id}`, { method: 'DELETE' }, { label: `Visita pontual removida · ${s.clientName}`, refs: [] })
            closeAll()
            await query.reload()
            if (res.queued) Alert.alert('Remoção guardada', QUEUED_NOTICE)
          } catch (e) {
            Alert.alert('Não foi possível remover', errorMessage(e))
          }
        },
      },
    ])
  }

  const original = pending.map((v) => v.id)
  const orderChanged = order.some((vid, i) => vid !== original[i])

  // Ações do dia (as raras): as mesmas regras de quando eram botões no topo da tela
  const acoes: Parameters<typeof ListaAcoes>[0]['acoes'] = []
  if (pending.length >= 2) {
    acoes.push({
      titulo: 'Alterar ordem',
      icone: 'shuffle-outline',
      onPress: () => {
        setOrder(original)
        setNote('')
        setError(null)
        setReordering(true)
      },
    })
  }
  acoes.push({ titulo: 'Incluir visita pontual', icone: 'add', onPress: openScheduling })
  if (dayOpen && day.workDay && !dayGeofenceWaived && day.visits.length > 0) {
    acoes.push({
      titulo: 'Liberar a cerca eletrônica do dia',
      icone: 'location-outline',
      onPress: () => {
        setNote('')
        setError(null)
        setFreeGeofence(true)
      },
    })
  }
  if (orderApplies && pending.length >= 2) {
    acoes.push({
      titulo: 'Liberar o dia sem ordem do roteiro',
      icone: 'list-outline',
      onPress: () => {
        setNote('')
        setError(null)
        setFreeDay(true)
      },
    })
  }

  return (
    <Screen padded={false} refreshing={query.refreshing} onRefresh={query.refresh}>
      <TopoMarca titulo={titulo} subtitulo={formatDiaExtenso(day.date)} onVoltar={voltar}>
        <Animated.View style={[estilos.resumo, entradaTopo]}>
          <View style={estilos.contagem}>
            <Animated.Text key={finished} entering={reduzido ? entradaFade : entradaNumero} exiting={reduzido ? saidaFade : saidaNumero} style={typeScale.numeroTopo}>
              {finished}
            </Animated.Text>
            <Text style={[estilos.topoTexto, tabular]}>
              de {total} {total === 1 ? 'cliente concluído' : 'clientes concluídos'}
            </Text>
          </View>
          <ProgressBar sobreMarinho done={done} justified={justified} inProgress={inProgress} total={total} />
          <View style={estilos.legenda}>
            <ItemLegenda cor={colors.sobreMarinho.feito} texto={`${done} ${done === 1 ? 'feito' : 'feitos'}`} />
            {justified > 0 ? <ItemLegenda cor={colors.sobreMarinho.justificado} texto={`${justified} ${justified === 1 ? 'justificado' : 'justificados'}`} /> : null}
            {inProgress > 0 ? <ItemLegenda cor={colors.sobreMarinho.emAtendimento} texto={`${inProgress} em atendimento`} /> : null}
            <ItemLegenda cor={colors.sobreMarinho.aFazer} texto={`${pending.length} a fazer`} />
          </View>
          <Text style={[estilos.topoTexto, tabular]}>{jornada}</Text>
        </Animated.View>
      </TopoMarca>

      <View style={estilos.corpo}>
        {day.workDay?.routeOrderWaived ? <Banner tone="success" text="Ordem do roteiro liberada no dia inteiro." /> : null}
        {dayGeofenceWaived ? <Banner tone="success" text="Cerca eletrônica liberada no dia inteiro." /> : null}
        {awaitingGeofence > 0 ? (
          <Banner
            tone="danger"
            text={`${awaitingGeofence === 1 ? '1 atendimento aberto' : `${awaitingGeofence} atendimentos abertos`} fora da cerca, com o check-out esperando a sua liberação. Toque no cliente para liberar.`}
          />
        ) : null}

        {day.workDay?.startedAt ? (
          <Animated.View style={entrada(0)}>
            <AtalhoTrajeto
              pontos={day.visits.flatMap((v): Coord[] => (v.client.latitude != null && v.client.longitude != null ? [[v.client.latitude, v.client.longitude]] : []))}
              onPress={() => router.push(`/supervisor/trajeto/${day.promotor.id}?date=${day.date}&nome=${encodeURIComponent(day.promotor.name)}`)}
            />
          </Animated.View>
        ) : null}

        {day.visits.length === 0 ? (
          <EmptyState
            icone="calendar-outline"
            tomIcone="verde"
            title="Sem visitas programadas"
            text="Este promotor não tem clientes no roteiro deste dia."
            acao={<Button title="Incluir visita pontual" icone="add" small onPress={openScheduling} />}
          />
        ) : (
          <>
            <CabecalhoSecao
              semLinha
              titulo="Clientes do dia"
              acao={<Text style={[typeScale.secundario, tabular]}>{total === 1 ? '1 cliente' : `${total} clientes`}</Text>}
            />
            <Animated.View style={entrada(1)}>
              <ListaAgrupada>
                {day.visits.map((v) => (
                  <LinhaVisita key={v.id} visit={v} dayOpen={dayOpen} dayGeofenceWaived={dayGeofenceWaived} onPress={() => openVisit(v)} />
                ))}
              </ListaAgrupada>
            </Animated.View>
            <Text style={typeScale.secundario}>Toque num cliente para conceder uma liberação.</Text>
          </>
        )}

        <Lugar style={estilos.acoes}>
          <ListaAcoes acoes={acoes} />
        </Lugar>

        {upcoming.length > 0 ? (
          <Lugar>
            <CabecalhoSecao titulo="Visitas pontuais agendadas" contador={String(upcoming.length)} />
          </Lugar>
        ) : null}
        {upcoming.map((s) => (
          <SaiSeco key={s.id}>
            <UpcomingCard item={s} today={day.date} onRemove={() => cancelScheduled({ id: s.id, clientName: s.client.name, date: s.date })} />
          </SaiSeco>
        ))}
      </View>

      <Sheet visible={!!visit} title={visit ? `Liberar: ${visit.client.name}` : ''} onClose={closeAll}>
        {visit ? (
          <>
            {visit.origin === 'PONTUAL' && visit.scheduled && visit.status === 'PENDENTE' ? (
              <ListaAcoes
                acoes={[
                  {
                    titulo: 'Remover esta visita pontual',
                    perigo: true,
                    onPress: () => cancelScheduled({ id: visit.scheduled!.id, clientName: visit.client.name, date: visit.date }),
                  },
                ]}
              />
            ) : null}
            {visitTypes.length === 0 ? <Banner tone="info" text="Nenhuma liberação disponível para esta visita no estado atual." /> : null}
            {visitTypes.map((t) => (
              <Pressavel
                key={t.type}
                accessibilityRole="button"
                accessibilityState={{ selected: type?.type === t.type }}
                escala={motion.escala.cartao}
                onPress={() => setType(t)}
                style={[styles.option, type?.type === t.type && styles.optionActive]}
              >
                <Text style={styles.optionText}>{t.label}</Text>
                <Muted>{t.description}</Muted>
              </Pressavel>
            ))}
            {type?.type === 'SUBSTITUIR_CLIENTE' ? (
              <>
                <Text style={styles.label}>Cliente substituto</Text>
                {substituto ? <Banner tone="success" text={`Selecionado: ${substituto.name}`} /> : null}
                <ClientSearch fetcher={searchClients} onSelect={setSubstituto} selectedId={substituto?.id} />
              </>
            ) : null}
            {type ? (
              <>
                <Field label="Observação para o promotor" value={note} onChangeText={setNote} multiline placeholder="Opcional" />
                {error ? <Banner tone="danger" text={error} /> : null}
                <Button
                  title="Conceder liberação"
                  loading={busy}
                  disabled={type.type === 'SUBSTITUIR_CLIENTE' && !substituto}
                  onPress={() =>
                    grant({
                      type: type.type,
                      visitId: visit.id,
                      payload: type.type === 'SUBSTITUIR_CLIENTE' && substituto ? { clientId: substituto.id } : undefined,
                    })
                  }
                />
              </>
            ) : null}
          </>
        ) : null}
      </Sheet>

      <Sheet visible={reordering} title="Alterar ordem dos pendentes" onClose={closeAll} rolagemRef={rolagemOrdem}>
        <ReorderList
          items={pending.map((v) => ({ id: v.id, title: v.client.name, subtitle: placeOf(v.client) }))}
          order={order}
          onChange={setOrder}
          rolagem={rolagemOrdem}
        />
        <Field label="Observação para o promotor" value={note} onChangeText={setNote} multiline placeholder="Opcional" />
        {error ? <Banner tone="danger" text={error} /> : null}
        <Button title="Aplicar nova ordem" loading={busy} disabled={!orderChanged} onPress={() => grant({ type: 'ALTERAR_ORDEM', payload: { order } })} />
      </Sheet>

      <Sheet visible={freeDay} title="Dia sem ordem do roteiro" flutuante onClose={closeAll}>
        <Muted>{types.find((t) => t.type === 'LIVRE_ORDEM_DIA')?.description}</Muted>
        <Field label="Observação para o promotor" value={note} onChangeText={setNote} multiline placeholder="Opcional" />
        {error ? <Banner tone="danger" text={error} /> : null}
        <Button title="Conceder liberação" loading={busy} onPress={() => grant({ type: 'LIVRE_ORDEM_DIA' })} />
      </Sheet>

      <Sheet visible={freeGeofence} title="Liberar a cerca eletrônica do dia" flutuante onClose={closeAll}>
        <Muted>{types.find((t) => t.type === 'CERCA_LIVRE_DIA')?.description}</Muted>
        <Muted>Os pedidos de liberação de cerca deste promotor que estão aguardando ficam resolvidos junto.</Muted>
        <Field label="Observação para o promotor" value={note} onChangeText={setNote} multiline placeholder="Opcional" />
        {error ? <Banner tone="danger" text={error} /> : null}
        <Button title="Conceder liberação" loading={busy} onPress={() => grant({ type: 'CERCA_LIVRE_DIA' })} />
      </Sheet>

      <Sheet visible={scheduling} title="Visita pontual" onClose={closeAll}>
        <Muted>
          O cliente entra só no dia escolhido, fora do roteiro fixo: vai para o fim da lista do promotor e pode ser atendido a qualquer momento. Se não for
          atendido, o promotor precisa justificar.
        </Muted>
        <Text style={styles.label}>Dia</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
          {scheduleDates.map((d) => (
            <DateChip key={d} label={formatShortDay(d, day.date)} active={d === scheduleDate} onPress={() => setScheduleDate(d)} />
          ))}
        </ScrollView>
        <Text style={styles.label}>Cliente</Text>
        {client ? (
          <CartaoItem
            icone="storefront-outline"
            tomIcone="azul"
            titulo={client.name}
            descricao={client.city ? placeOf(client) : null}
            acao={<LinkAcao titulo="Trocar cliente" onPress={() => setClient(null)} />}
          />
        ) : (
          <ClientSearch
            fetcher={searchClients}
            onSelect={setClient}
            note={(c) => (scheduleDate === day.date && busyToday(day.visits, c.id) ? 'Já está no roteiro de hoje deste promotor' : null)}
          />
        )}
        {client ? (
          <>
            <Text style={styles.label}>Estrutura do atendimento</Text>
            {MODULE_ORDER.map((m) => (
              <CheckOption key={m} label={moduleLabels[m]} detail={moduleHelp[m]} checked={modules.includes(m)} onPress={() => toggleModule(m)} />
            ))}
            {modules.includes('ATIVIDADES') ? (
              <>
                <Field
                  label={onlyActivities(modules) ? 'Atividade para o promotor' : 'Atividade para o promotor (opcional)'}
                  value={activityTitle}
                  onChangeText={setActivityTitle}
                  placeholder="Ex.: Colocar as placas de preço da campanha"
                  hint="Obrigatória para o check-out e feita uma vez, só nesta visita."
                />
                <Segmented
                  options={[
                    { value: 'foto', label: 'Exige foto' },
                    { value: 'sem', label: 'Sem foto' },
                  ]}
                  value={activityPhoto ? 'foto' : 'sem'}
                  onChange={(v) => setActivityPhoto(v === 'foto')}
                />
              </>
            ) : null}
            <Field label="Recado para o promotor" value={note} onChangeText={setNote} multiline placeholder="Opcional: o que fazer neste cliente" />
            {!activityReady ? <Muted>Só com atividade extra, escreva a atividade que o promotor vai fazer.</Muted> : null}
            {error ? <Banner tone="danger" text={error} /> : null}
            <Button
              title={
                // Sem dia para escolher (o botão fica desativado): o título não pode tentar formatar uma data vazia
                !scheduleDate
                  ? 'Agendar visita pontual'
                  : scheduleDate === day.date
                    ? 'Incluir no roteiro de hoje'
                    : `Agendar para ${formatShortDay(scheduleDate, day.date).toLowerCase()}`
              }
              loading={busy}
              disabled={!scheduleDate || !activityReady}
              onPress={schedule}
            />
          </>
        ) : null}
      </Sheet>
    </Screen>
  )
}

/** Item da legenda do topo: o ponto na cor clara do status e o texto. */
/** Atalho do trajeto (desenho do Codex): a miniatura do mapa com os clientes do dia, o título e a seta. */
function AtalhoTrajeto({ pontos, onPress }: { pontos: Coord[]; onPress: () => void }) {
  return (
    <Pressavel onPress={onPress} accessibilityRole="button" escala={motion.escala.cartao} cores style={estilos.atalho}>
      <MiniMapa pontos={pontos} />
      <View style={estilos.atalhoTextos}>
        <Text style={typeScale.tituloAtividade}>Ver trajeto e km do dia</Text>
        <Text style={typeScale.secundario}>Mapa e distâncias por trecho</Text>
      </View>
      <Ionicons name="arrow-forward" size={sizes.iconeComTexto} color={colors.marinho} />
    </Pressavel>
  )
}

function ItemLegenda({ cor, texto }: { cor: string; texto: string }) {
  return (
    <View style={estilos.legendaItem}>
      <View style={[estilos.legendaPonto, { backgroundColor: cor }]} />
      <Text style={[estilos.topoTexto, tabular]}>{texto}</Text>
    </View>
  )
}

/** Dia da visita pontual: a escolhida com a borda marinho. */
function DateChip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressavel
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[estilos.chip, active && estilos.chipAtivo]}
    >
      <Text style={[typeScale.rotulo, { color: active ? colors.marinho : colors.textoSecundario }]}>{label}</Text>
    </Pressavel>
  )
}

/** Visita pontual de outro dia, no card padrão: o dia e quem incluiu em cima, o cliente, os detalhes e "Remover". */
function UpcomingCard({ item, today, onRemove }: { item: ScheduledVisit; today: string; onRemove: () => void }) {
  const temDetalhes = !isDefaultStructure(item.modules) || !!item.activity || !!item.note
  return (
    <CartaoItem
      icone="calendar-outline"
      tomIcone="azul"
      sobre={`${formatShortDay(item.date, today)} · por ${item.createdBy.name}`}
      titulo={item.client.name}
      descricao={item.client.city ? placeOf(item.client) : null}
      acao={<LinkAcao titulo="Remover" perigo onPress={onRemove} />}
    >
      {temDetalhes ? (
        <>
          {!isDefaultStructure(item.modules) ? <Text style={typeScale.secundario}>Estrutura: {structureLabel(item.modules)}</Text> : null}
          {item.activity ? <Text style={typeScale.secundario}>Atividade: {item.activity.title}</Text> : null}
          {item.note ? <Text style={typeScale.secundario}>Recado: {item.note}</Text> : null}
        </>
      ) : null}
    </CartaoItem>
  )
}

const estilos = StyleSheet.create({
  casca: { flex: 1, backgroundColor: colors.fundo },
  resumo: { gap: space.sm },
  topoTexto: { ...typeScale.secundario, color: colors.sobreMarinhoTexto },
  contagem: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: space.sm, marginTop: space.xs },
  legenda: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md, rowGap: space.xs },
  legendaItem: { flexDirection: 'row', alignItems: 'center', gap: space.xs + space.xs / 2 },
  legendaPonto: { width: space.sm, height: space.sm, borderRadius: space.xs },
  corpo: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.md },
  acoes: { marginTop: space.sm },
  atalho: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.sm + space.xs / 2,
    paddingRight: space.md + space.xs / 2,
    backgroundColor: colors.superficie,
    borderRadius: radius.cartaoAtividade,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
  },
  atalhoTextos: { flex: 1, gap: space.xs / 2 },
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
})
