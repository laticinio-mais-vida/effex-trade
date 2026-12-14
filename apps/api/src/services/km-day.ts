import { prisma } from '../db'
import { localDayRange, toDbDate } from '../lib/dates'
import { notFound } from '../lib/errors'
import { dayEnds, traceDay } from './gps-km'
import { legPoints } from './reports'
import { legDistances, type LatLng } from './routing'

type Coord = [number, number]

const coord = (p: LatLng): Coord => [p.latitude, p.longitude]
const pointOf = (c: { latitude: number | null; longitude: number | null }): LatLng | null =>
  c.latitude != null && c.longitude != null ? { latitude: c.latitude, longitude: c.longitude } : null

/**
 * Um dia na tela de quilometragem do painel. Por trecho (da saída de um cliente até a chegada no seguinte): o km pela
 * rota entre os dois clientes (o caminho mais curto, que é o que conta no km do dia, as mesmas pontas do relatório), o
 * km percorrido (GPS) gravado e o caminho que o celular registrou (os pontos já limpos, como em services/gps-km.ts), para
 * comparar e achar os desvios. Vêm junto os pontos brutos do celular no dia, para o gestor ver o que foi descontado, e a
 * ida e volta de casa. Onde fica a casa só vai para o administrador (showHome); o supervisor vê só o km.
 */
export async function kmDay(promotorId: string, date: string, { showHome }: { showHome: boolean }) {
  const found = await prisma.workDay.findUnique({ where: { promotorId_date: { promotorId, date: toDbDate(date) } }, select: { id: true } })
  if (!found) throw notFound('Jornada')
  const { day, legs } = await traceDay(found.id)
  const { start, end } = localDayRange(date)
  const pings = await prisma.locationPing.findMany({
    where: { promotorId, recordedAt: { gte: start, lt: end } },
    orderBy: { recordedAt: 'asc' },
    select: { latitude: true, longitude: true, accuracy: true, mocked: true, recordedAt: true },
  })
  const calculated = !!day.gpsKmAt
  // Casa: a gravada no cálculo do dia; antes dele, a do cadastro, só para mostrar (o km sai no cálculo)
  const homePoint = calculated ? pointOf({ latitude: day.homeLat, longitude: day.homeLng }) : pointOf({ latitude: day.promotor.addressLat, longitude: day.promotor.addressLng })
  const ends = dayEnds(day)
  const km = (meters: number | null) => (calculated && meters != null ? meters / 1000 : null)
  const endOf = (e: NonNullable<typeof ends>['first']) => ({ visitId: e.visitId, position: e.position, name: e.name, at: e.at, point: e.point && showHome ? coord(e.point) : null })

  return {
    date,
    promotor: { id: day.promotor.id, name: day.promotor.name },
    /** Ida da casa até o primeiro cliente e volta do último até a casa (pela rota). null: sem casa marcada quando o dia foi calculado */
    home:
      homePoint && ends
        ? {
            point: showHome ? coord(homePoint) : null,
            toFirstKm: km(day.homeToFirstMeters),
            toHomeKm: km(day.lastToHomeMeters),
            first: endOf(ends.first),
            last: endOf(ends.last),
          }
        : null,
    /** Quando o km do dia foi gravado (vazio: ainda a calcular) e como os pontos foram ligados */
    calculatedAt: day.gpsKmAt,
    mode: day.gpsKmMode,
    closedAt: day.closedAt,
    lunch: day.lunchStartedAt ? { start: day.lunchStartedAt, end: day.lunchEndedAt, latitude: day.lunchLat, longitude: day.lunchLng } : null,
    visits: day.visits.map((v) => ({
      id: v.id,
      position: v.position,
      status: v.status,
      checkinAt: v.checkinAt,
      checkoutAt: v.checkoutAt,
      client: { name: v.client.name, latitude: v.client.latitude, longitude: v.client.longitude },
    })),
    legs: await Promise.all(
      legs.map(async ({ from, to, start: leftAt, crossesLunch, runs, gaps }) => {
        const ends = legPoints(from, to)
        const route = ends ? (await legDistances([ends]))[0]! : null
        return {
          id: to.id,
          from: { visitId: from.visitId, position: from.position, name: from.client.name },
          to: { visitId: to.visitId, position: to.position, name: to.client.name },
          start: leftAt,
          end: to.checkinAt,
          crossesLunch,
          routeKm: route ? route.meters / 1000 : null,
          routeSource: route?.source ?? null,
          gpsKm: calculated && to.gpsMeters != null ? to.gpsMeters / 1000 : null,
          gpsEstimatedKm: calculated && to.gpsMeters != null ? (to.gpsEstimatedMeters ?? 0) / 1000 : null,
          runs: runs.map((run) => run.map(coord)),
          gaps: gaps.map(([p, q]): [Coord, Coord] => [coord(p), coord(q)]),
        }
      }),
    ),
    pings: pings.map((p) => ({ latitude: p.latitude, longitude: p.longitude, accuracy: p.accuracy, mocked: p.mocked, at: p.recordedAt })),
  }
}
