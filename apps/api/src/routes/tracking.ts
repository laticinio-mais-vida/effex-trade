import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { requireRole } from '../auth'
import { prisma } from '../db'
import { toDbDate, todayIn } from '../lib/dates'
import { parse, zLat, zLng } from '../lib/validate'
import { resetGpsKm } from '../services/workdays'

export async function trackingRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireRole('PROMOTOR'))

  /** O app envia a posição a cada N minutos; pings acumulados offline chegam em lote. */
  app.post('/pings', async (req) => {
    const body = parse(
      z.object({
        pings: z
          .array(
            z.object({
              latitude: zLat,
              longitude: zLng,
              accuracy: z.number().nonnegative().optional(),
              mocked: z.boolean().optional(),
              battery: z.number().min(0).max(1).optional(),
              recordedAt: z.iso.datetime({ offset: true }),
            }),
          )
          .min(1)
          .max(500),
      }),
      req.body,
    )
    const now = Date.now()
    const valid = body.pings.filter((p) => new Date(p.recordedAt).getTime() <= now + 5 * 60_000)
    const { count } = await prisma.locationPing.createMany({
      data: valid.map((p) => ({ ...p, promotorId: req.user.sub, recordedAt: new Date(p.recordedAt), mocked: p.mocked ?? false })),
    })
    // Pontos que chegaram depois de o km do dia já ter sido calculado (celular sem internet): a conta é refeita com eles
    const dates = [...new Set(valid.map((p) => todayIn(undefined, new Date(p.recordedAt))))]
    const computed = await prisma.workDay.findMany({
      where: { promotorId: req.user.sub, date: { in: dates.map(toDbDate) }, gpsKmAt: { not: null } },
      select: { id: true, date: true, startedAt: true, endedAt: true, closedAt: true },
    })
    const late = computed.filter((wd) => {
      const from = wd.startedAt?.getTime() ?? 0
      const to = (wd.endedAt ?? wd.closedAt)?.getTime() ?? now
      return valid.some((p) => {
        const at = new Date(p.recordedAt).getTime()
        return at >= from && at <= to
      })
    })
    if (late.length > 0) await resetGpsKm(prisma, late.map((wd) => wd.id))
    return { received: count }
  })
}
