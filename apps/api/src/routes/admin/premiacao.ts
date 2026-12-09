import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { requireRole } from '../../auth'
import { parse, zId } from '../../lib/validate'
import { justifyLateForPromotor, lateJustificationsOf, lateJustificationsOverview, MAX_JUSTIFY_FOR_PROMOTOR } from '../../services/late-justifications'
import { closeMonth, defaultPremiacaoConfig, getPremiacaoConfig, premiacaoConfigSchema, premiacaoOfMonth, reopenMonth, savePremiacaoConfig, zMonthParam } from '../../services/premiacao'
import { premiacaoWorkbook } from '../../services/premiacao-xlsx'

/**
 * Premiação dos promotores: só o administrador vê, edita as faixas, fecha e reabre o mês. Também aqui (só admin):
 * justificar pelo promotor os clientes que travam o app dele.
 */
export async function adminPremiacaoRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireRole('ADMIN'))

  const monthQuery = z.object({ month: zMonthParam })

  /** Números do mês (ao vivo se aberto, a foto gravada se fechado). */
  app.get('/premiacao', async (req) => premiacaoOfMonth(parse(monthQuery, req.query).month))

  app.get('/premiacao/config', async () => ({ config: await getPremiacaoConfig(), defaults: defaultPremiacaoConfig }))

  app.put('/premiacao/config', async (req) => ({ config: await savePremiacaoConfig(parse(premiacaoConfigSchema, req.body)) }))

  app.post('/premiacao/close', async (req) => {
    const { month } = parse(monthQuery, req.body)
    await closeMonth(month, req.user.sub)
    return premiacaoOfMonth(month)
  })

  app.post('/premiacao/reopen', async (req) => {
    const { month } = parse(monthQuery, req.body)
    await reopenMonth(month, req.user.sub)
    return premiacaoOfMonth(month)
  })

  /** Planilha do mês (adendo: o trabalho é feito no painel). */
  app.get('/premiacao/export', async (req, reply) => {
    const { month } = parse(monthQuery, req.query)
    const data = await premiacaoOfMonth(month)
    const buffer = await premiacaoWorkbook(data)
    const name = `Premiacao_${month.slice(5)}-${month.slice(0, 4)}_${data.status === 'FECHADO' ? 'FECHADO' : 'ANDAMENTO'}.xlsx`
    return reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="${name}"`)
      .send(buffer)
  })

  // ---------------- Justificar pelo promotor (página Justificativas) ----------------
  // Promotor que ficou sem celular, por exemplo: o administrador justifica os clientes que travam o app dele, de uma
  // vez, e a justificativa já entra como Aceita (services/late-justifications.ts).

  /** Promotores com clientes de dias anteriores sem justificativa (app travado). */
  app.get('/late-justifications', async () => lateJustificationsOverview())

  /** Clientes a justificar de um promotor, por dia, com os motivos e o tamanho mínimo do texto. */
  app.get('/late-justifications/:promotorId', async (req) => lateJustificationsOf(parse(z.object({ promotorId: zId }), req.params).promotorId))

  app.post('/late-justifications', async (req) => {
    const body = parse(
      z.object({
        promotorId: zId,
        visitIds: z.array(zId).min(1).max(MAX_JUSTIFY_FOR_PROMOTOR),
        reasonId: zId,
        text: z.string().max(2000),
      }),
      req.body,
    )
    return justifyLateForPromotor(req.user.sub, body)
  })
}
