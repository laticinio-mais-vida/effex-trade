import { prisma, Prisma } from '../db'
import { todayIn, toDbDate } from '../lib/dates'
import { distanceMeters } from '../lib/geo'
import { travelLegs } from './reports'
import { legDistances, pathMeters, routingStatus, traceDistance, type LatLng, type TracePoint } from './routing'
import { getSettings } from './settings'

/**
 * Km percorrido (GPS): em cada trecho entre lojas (da saída de um atendimento até a abertura do seguinte, a mesma regra
 * do relatório), soma o caminho que o celular registrou, com os pontos encaixados nas ruas pelo servidor de rotas.
 * É calculado uma vez, alguns minutos depois que o dia é encerrado, e gravado na abertura que fecha o trecho
 * (VisitSession.gpsMeters): o relatório só lê, abre rápido e o número não muda depois.
 *
 * O km do dia não é este: é o caminho mais curto entre os clientes (km pela rota, services/reports.ts), para uma saída
 * no meio do expediente por coisa pessoal não virar km. O percorrido fica para comparar com a rota e mostrar os desvios.
 *
 * O almoço não conta: do início dele até a volta (a abertura ou a justificativa seguinte, ou o encerramento do dia), o
 * trecho fica sem km. Antes do encaixe saem os pontos de GPS falso, os imprecisos, o ponto que vai e volta rápido demais
 * (salto do GPS), as paradas (o promotor ficou minutos no mesmo lugar e o GPS desenhou um rabisco em volta, comum dentro
 * de loja) e os "pulos" com o promotor parado. Onde faltam pontos (mais de dois intervalos de envio sem nenhum: sem
 * sinal, celular desligado ou sem permissão), aquele pedaço é a rota estimada e fica somado à parte, em gpsEstimatedMeters.
 *
 * Com a casa do promotor marcada no cadastro, o mesmo cálculo grava no dia a ida da casa até o primeiro cliente e a volta
 * do último cliente até a casa, pela rota (o GPS só liga no primeiro check-in): WorkDay.homeToFirstMeters e lastToHomeMeters.
 */

/** Posição com margem de erro maior que esta não entra (GPS fraco, posição pela antena). */
const MAX_ACCURACY_M = 100
/** Parado, o GPS oscila em volta do mesmo lugar: ponto mais perto do anterior que isto (ou que a própria margem de erro) não entra no encaixe. */
const STILL_M = 50
/** 180 km/h: ponto que chega e sai acima disto é salto do GPS. */
const MAX_SPEED_MS = 50
/**
 * Parada: os pontos ficam a até STAY_RADIUS_M do primeiro (ou a margem de erro de cada um) por STAY_MIN_MS ou mais.
 * Dentro de prédio o GPS pula até uns 150 m sem o celular sair do lugar; andando de carro, ninguém fica 3 min nesse raio
 * (no trânsito parado, a parada seguinte começa onde esta termina e o caminho continua contando).
 */
const STAY_RADIUS_M = 150
const STAY_MIN_MS = 3 * 60_000
/** Na parada, o ponto que pula para fora do raio e volta para dentro em até este tempo também é oscilação. */
const STAY_EXCURSION_MS = 2 * 60_000
/** Folga depois do encerramento, para chegarem as posições que ficaram guardadas no celular. */
const SETTLE_MS = 5 * 60_000
/** Dia que deu erro inesperado só é tentado de novo depois disto. */
const RETRY_FAILED_MS = 60 * 60_000

const point = (latitude: number | null | undefined, longitude: number | null | undefined): LatLng | null =>
  latitude != null && longitude != null ? { latitude, longitude } : null
const meters = (a: LatLng, b: LatLng) => distanceMeters(a.latitude, a.longitude, b.latitude, b.longitude)
const seconds = (p: TracePoint) => Math.floor(p.at.getTime() / 1000)
const speed = (a: TracePoint, b: TracePoint) => meters(a, b) / Math.max(1, seconds(b) - seconds(a))

/**
 * Um ponto por segundo (o servidor de rotas exige horários crescentes). A saída e a chegada ficam sempre: a chegada
 * toma o lugar do ponto do mesmo segundo, ou fica um segundo depois da saída se o trecho inteiro coube num segundo.
 */
function oncePerSecond(points: TracePoint[]) {
  const out: TracePoint[] = []
  for (const [i, p] of points.entries()) {
    const last = out.at(-1)
    if (last && seconds(p) <= seconds(last)) {
      if (i < points.length - 1) continue
      if (out.length > 1) out[out.length - 1] = p
      else out.push({ ...p, at: new Date((seconds(last) + 1) * 1000) })
      continue
    }
    out.push(p)
  }
  return out
}

/** Tira o ponto que chega e sai rápido demais (vai e volta: salto do GPS). A saída e a chegada ficam sempre. */
function withoutSpikes(points: TracePoint[]) {
  const out: TracePoint[] = []
  for (const [i, p] of points.entries()) {
    const prev = out.at(-1)
    const next = points[i + 1]
    if (prev && next && speed(prev, p) > MAX_SPEED_MS && speed(p, next) > MAX_SPEED_MS) continue
    out.push(p)
  }
  return out
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/**
 * Junta cada parada num lugar só, para o rabisco do GPS em volta dele não virar km. O lugar é a saída, se a parada
 * começa o trecho; a chegada (o check-in, conferido pela cerca), se termina; senão, o meio dos pontos (mediana, que não
 * se deixa levar por um pulo). A saída e a chegada ficam sempre onde estão.
 */
function withoutStays(points: TracePoint[]) {
  const out: TracePoint[] = []
  const end = points.length - 1
  let i = 0
  while (i <= end) {
    const first = points[i]!
    let last = i
    for (let j = i + 1; j <= end; j++) {
      const p = points[j]!
      if (meters(first, p) <= Math.max(STAY_RADIUS_M, p.accuracy ?? 0)) last = j
      else if (p.at.getTime() - points[last]!.at.getTime() > STAY_EXCURSION_MS) break
    }
    if (points[last]!.at.getTime() - first.at.getTime() < STAY_MIN_MS) {
      out.push(first)
      i++
      continue
    }
    const stay = points.slice(i, last + 1)
    const place: LatLng =
      i === 0 ? first : last === end ? points[end]! : { latitude: median(stay.map((p) => p.latitude)), longitude: median(stay.map((p) => p.longitude)) }
    for (let j = i; j <= last; j++) out.push(j === 0 || j === end ? points[j]! : { ...points[j]!, latitude: place.latitude, longitude: place.longitude })
    i = last + 1
  }
  return out
}

/** Tira os pulos com o promotor parado: só entra o ponto que se afastou do último mais que a margem. As pontas ficam. */
function withoutStops(points: TracePoint[]) {
  const out: TracePoint[] = []
  for (const [i, p] of points.entries()) {
    const last = out.at(-1)
    if (last && i < points.length - 1 && meters(last, p) < Math.max(STILL_M, p.accuracy ?? 0)) continue
    out.push(p)
  }
  return out
}

/**
 * Separa o trajeto onde faltou GPS (mais de gapMs sem ponto): os pedaços com pontos, já sem os pulos com o promotor
 * parado, e as lacunas (o último ponto antes e o primeiro depois).
 */
function splitGaps(track: TracePoint[], gapMs: number) {
  const runs: TracePoint[][] = [[track[0]!]]
  const gaps: [TracePoint, TracePoint][] = []
  for (const [i, p] of track.entries()) {
    const prev = track[i - 1]
    if (!prev) continue
    if (p.at.getTime() - prev.at.getTime() > gapMs) {
      gaps.push([prev, p])
      runs.push([p])
    } else {
      runs.at(-1)!.push(p)
    }
  }
  return { runs: runs.map(withoutStops).filter((run) => run.length >= 2), gaps }
}

/**
 * Metros de um trecho: os pedaços com pontos vão encaixados nas ruas (sem servidor de rotas, em linha reta); as lacunas,
 * pela rota estimada entre o último ponto antes e o primeiro depois (somadas também em estimated). null: o servidor de
 * rotas caiu no meio.
 */
async function legMeters(track: TracePoint[], gapMs: number, withRoutes: boolean) {
  const { runs, gaps } = splitGaps(track, gapMs)
  const estimated = (await legDistances(gaps)).reduce((sum, d) => sum + d.meters, 0)
  let traced = 0
  let onRoads = true
  for (const kept of runs) {
    // Não saiu do lugar (uma parada, ou o almoço aberto na própria loja): não há o que encaixar nas ruas
    const straight = pathMeters(kept)
    if (!withRoutes || straight < STILL_M) {
      traced += straight
      continue
    }
    const matched = await traceDistance(kept)
    if (!matched) return null
    traced += matched.meters
    onRoads &&= matched.onRoads
  }
  return { meters: traced + estimated, estimated, onRoads }
}

/** Pedaço de um trecho que conta: de quando até quando, e onde começa e termina (se a posição é conhecida). */
type Piece = { from: Date; to: Date; first: LatLng | null; last: LatLng | null }
type Lunch = { from: Date; to: Date | null; at: LatLng | null }

/**
 * Tira o almoço de um trecho. O pedaço antes dele termina onde o almoço foi aberto; o depois (a volta foi uma
 * justificativa, e o promotor seguiu para o próximo cliente) começa no primeiro ponto depois da volta. null: o trecho
 * não cruza o almoço.
 */
function outsideLunch(leg: Piece, lunch: Lunch | null): Piece[] | null {
  if (!lunch || lunch.from >= leg.to || (lunch.to && lunch.to <= leg.from)) return null
  return [
    ...(lunch.from > leg.from ? [{ ...leg, to: lunch.from, last: lunch.at }] : []),
    ...(lunch.to && lunch.to < leg.to ? [{ ...leg, from: lunch.to, first: null }] : []),
  ]
}

const gpsDayInclude = {
  promotor: { select: { id: true, name: true, addressLat: true, addressLng: true } },
  visits: {
    where: { status: { not: 'CANCELADA' } },
    orderBy: { position: 'asc' },
    include: { client: { select: { name: true, latitude: true, longitude: true } }, sessions: { orderBy: { checkinAt: 'asc' } } },
  },
} satisfies Prisma.WorkDayInclude

type GpsDay = Prisma.WorkDayGetPayload<{ include: typeof gpsDayInclude }>

/**
 * Primeiro e último atendimento do dia, para a ida e a volta de casa: a abertura com o primeiro check-in e a que saiu por
 * último (check-out, ou o check-in se ficou sem saída). O ponto é o do cliente, que é o mesmo todo dia; sem ele, onde
 * foi o check-in (ou o check-out). null: nenhum atendimento aberto no dia.
 */
export function dayEnds(day: GpsDay) {
  const sessions = day.visits.flatMap((v) => v.sessions.map((s) => ({ ...s, visit: v })))
  if (sessions.length === 0) return null
  const leftAt = (s: (typeof sessions)[number]) => s.checkoutAt ?? s.checkinAt
  const first = sessions.reduce((a, b) => (b.checkinAt < a.checkinAt ? b : a))
  const last = sessions.reduce((a, b) => (leftAt(b) > leftAt(a) ? b : a))
  const end = (s: (typeof sessions)[number], at: Date, fallback: LatLng | null) => ({
    visitId: s.visitId,
    position: s.visit.position,
    name: s.visit.client.name,
    at,
    point: point(s.visit.client.latitude, s.visit.client.longitude) ?? fallback,
  })
  return {
    first: end(first, first.checkinAt, point(first.checkinLat, first.checkinLng)),
    last: end(last, leftAt(last), point(last.checkoutLat, last.checkoutLng) ?? point(last.checkinLat, last.checkinLng)),
  }
}

/** Ida da casa até o primeiro cliente e volta do último até a casa, pela rota. null: sem casa marcada ou sem atendimento. */
async function homeLegs(day: GpsDay) {
  const home = point(day.promotor.addressLat, day.promotor.addressLng)
  const ends = dayEnds(day)
  if (!home || !ends?.first.point || !ends.last.point) return null
  const [toFirst, toHome] = await legDistances([
    [home, ends.first.point],
    [ends.last.point, home],
  ])
  return { home, toFirstMeters: toFirst!.meters, toHomeMeters: toHome!.meters }
}

/**
 * Os trechos do dia prontos para a conta: em cada um, os pedaços fora do almoço com os pontos já limpos (sem GPS falso,
 * impreciso, saltos e paradas). crossesLunch: o trecho cruzou o almoço (ganha o km mesmo sem pedaço nenhum, zero).
 */
async function dayTracks(day: GpsDay) {
  const sessions = day.visits.flatMap((v) => v.sessions.map((s) => ({ ...s, client: v.client, position: v.position, status: v.status })))
  const legs = travelLegs(sessions)
  if (legs.length === 0) return { gapMs: 0, legs: [] }
  const { trackingIntervalMinutes } = await getSettings(day.promotorId)
  const gapMs = (2 * trackingIntervalMinutes + 1) * 60_000
  const pings = await prisma.locationPing.findMany({
    where: { promotorId: day.promotorId, mocked: false, recordedAt: { gt: legs[0]!.start, lt: legs.at(-1)!.to.checkinAt } },
    orderBy: { recordedAt: 'asc' },
    select: { latitude: true, longitude: true, accuracy: true, recordedAt: true },
  })
  const usable = pings.filter((p) => p.accuracy == null || p.accuracy <= MAX_ACCURACY_M)
  const lunch: Lunch | null = day.lunchStartedAt ? { from: day.lunchStartedAt, to: day.lunchEndedAt, at: point(day.lunchLat, day.lunchLng) } : null

  return {
    gapMs,
    legs: legs.map(({ from, to, start }) => {
      // Saída: onde foi o check-out (ou o check-in, se a abertura ficou sem saída); chegada: onde foi o check-in
      const exit = point(from.checkoutLat, from.checkoutLng) ?? point(from.checkinLat, from.checkinLng) ?? point(from.client.latitude, from.client.longitude)
      const arrival = point(to.checkinLat, to.checkinLng) ?? point(to.client.latitude, to.client.longitude)
      const whole: Piece = { from: start, to: to.checkinAt, first: exit, last: arrival }
      const cut = outsideLunch(whole, lunch)
      const tracks = (cut ?? [whole])
        .map((piece) => {
          const inside: TracePoint[] = usable
            .filter((p) => p.recordedAt > piece.from && p.recordedAt < piece.to)
            .map((p) => ({ latitude: p.latitude, longitude: p.longitude, accuracy: p.accuracy, at: p.recordedAt }))
          const points = [...(piece.first ? [{ ...piece.first, at: piece.from }] : []), ...inside, ...(piece.last ? [{ ...piece.last, at: piece.to }] : [])]
          return withoutStays(withoutSpikes(oncePerSecond(points)))
        })
        .filter((track) => track.length >= 2)
      return { from, to, start, crossesLunch: !!cut, tracks }
    }),
  }
}

/**
 * Calcula e grava o km percorrido de uma jornada. 'adiado': o servidor de rotas está fora do ar (ou caiu no meio da
 * conta), e o dia fica para a próxima rodada. Sem servidor configurado, a conta é em linha reta, mas só fora de produção
 * (no computador, para testar): em produção o dia espera o servidor, para o número gravado não sair pior do que deveria.
 */
export async function computeDayGpsKm(workDayId: string): Promise<'gravado' | 'adiado' | 'calculado_antes'> {
  const status = routingStatus()
  if (status.enabled ? status.down : process.env.NODE_ENV === 'production') return 'adiado'

  const day = await prisma.workDay.findUniqueOrThrow({ where: { id: workDayId }, include: gpsDayInclude })
  if (day.gpsKmAt) return 'calculado_antes'
  const { gapMs, legs } = await dayTracks(day)

  const results: { sessionId: string; meters: number; estimated: number }[] = []
  let onRoads = true
  for (const { to, crossesLunch, tracks } of legs) {
    let total = 0
    let estimated = 0
    for (const track of tracks) {
      const leg = await legMeters(track, gapMs, status.enabled)
      if (!leg) return 'adiado'
      onRoads &&= leg.onRoads
      total += leg.meters
      estimated += leg.estimated
    }
    // O trecho que cruzou o almoço sempre ganha o número, nem que seja zero
    if (tracks.length > 0 || crossesLunch) results.push({ sessionId: to.id, meters: total, estimated })
  }
  // Ida e volta de casa: com a casa que o cadastro tem agora (dias calculados antes de ela ser marcada ficam sem)
  const home = await homeLegs(day)

  // O servidor de rotas caiu no meio da conta: pedaços teriam saído em linha reta sem aviso. Não grava, tenta depois.
  if (routingStatus().failures !== status.failures) return 'adiado'
  const mode = results.length === 0 ? null : !status.enabled ? 'linha_reta' : onRoads ? 'ruas' : 'misto'
  const saved = await prisma.$transaction(async (tx) => {
    // Só grava quem pegou o dia ainda sem cálculo (duas contas ao mesmo tempo não se sobrepõem)
    const { count } = await tx.workDay.updateMany({
      where: { id: day.id, gpsKmAt: null },
      data: {
        gpsKmAt: new Date(),
        gpsKmMode: mode,
        homeLat: home?.home.latitude ?? null,
        homeLng: home?.home.longitude ?? null,
        homeToFirstMeters: home?.toFirstMeters ?? null,
        lastToHomeMeters: home?.toHomeMeters ?? null,
      },
    })
    if (count === 0) return false
    for (const r of results) await tx.visitSession.update({ where: { id: r.sessionId }, data: { gpsMeters: r.meters, gpsEstimatedMeters: r.estimated } })
    return true
  })
  return saved ? 'gravado' : 'calculado_antes'
}

/**
 * O trajeto de um dia como ele entra na conta do km, para a tela de quilometragem desenhar: em cada trecho, os pedaços
 * com pontos (runs, já limpos) e as lacunas sem GPS (gaps, que viram rota estimada). Segue as regras de agora, mesmo
 * num dia que foi calculado antes delas mudarem.
 */
export async function traceDay(workDayId: string) {
  const day = await prisma.workDay.findUniqueOrThrow({ where: { id: workDayId }, include: gpsDayInclude })
  const { gapMs, legs } = await dayTracks(day)
  return {
    day,
    legs: legs.map(({ tracks, ...leg }) => {
      const split = tracks.map((track) => splitGaps(track, gapMs))
      return { ...leg, runs: split.flatMap((s) => s.runs), gaps: split.flatMap((s) => s.gaps) }
    }),
  }
}

let running = false
const failedAt = new Map<string, number>()

/**
 * Calcula as jornadas que ainda não têm o km percorrido: encerradas há pelo menos 5 min, ou de datas passadas que
 * ficaram abertas (o promotor esqueceu de encerrar). Roda a cada 5 min (server.ts), um dia por vez; para na primeira
 * jornada adiada (servidor de rotas fora do ar). Retorna quantas jornadas gravou.
 */
export async function computePendingGpsKm(now = new Date()) {
  if (running) return 0
  running = true
  let saved = 0
  try {
    const days = await prisma.workDay.findMany({
      where: {
        gpsKmAt: null,
        startedAt: { not: null },
        OR: [{ closedAt: { lte: new Date(now.getTime() - SETTLE_MS) } }, { date: { lt: toDbDate(todayIn(undefined, now)) } }],
      },
      select: { id: true },
      orderBy: { date: 'asc' },
    })
    for (const { id } of days) {
      if (now.getTime() - (failedAt.get(id) ?? 0) < RETRY_FAILED_MS) continue
      try {
        const result = await computeDayGpsKm(id)
        if (result === 'adiado') break
        if (result === 'gravado') saved++
      } catch (error) {
        failedAt.set(id, now.getTime())
        console.warn(`[km-gps] não foi possível calcular a jornada ${id}:`, error instanceof Error ? error.message : error)
      }
    }
  } finally {
    running = false
  }
  return saved
}
