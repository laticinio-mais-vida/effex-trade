import { prisma } from '../db'
import { localDayRange, toDbDate } from '../lib/dates'
import { notFound } from '../lib/errors'
import { traceDay } from './gps-km'
import { legDistances, type LatLng } from './routing'

type Coord = [number, number]

const coord = (p: LatLng): Coord => [p.latitude, p.longitude]
const pointOf = (c: { latitude: number | null; longitude: number | null }): LatLng | null =>
  c.latitude != null && c.longitude != null ? { latitude: c.latitude, longitude: c.longitude } : null

/**
 * Um dia na tela de quilometragem do painel. Por trecho (da saída de um cliente até a chegada no seguinte): o km pela
 * rota entre os dois clientes, o km percorrido (GPS) gravado e o caminho que entrou na conta (os pontos já limpos, como
 * em services/gps-km.ts). Vêm junto os pontos brutos do celular no dia, para o gestor ver o que foi descontado.
 */
export async function kmDay(promotorId: string, date: string) {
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

  return {
    date,
    promotor: day.promotor,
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
        const a = pointOf(from.client)
        const b = pointOf(to.client)
        const route = a && b ? (await legDistances([[a, b]]))[0]! : null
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
