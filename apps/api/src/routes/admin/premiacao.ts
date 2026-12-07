import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { requireRole } from '../../auth'
import { parse } from '../../lib/validate'
import { closeMonth, defaultPremiacaoConfig, getPremiacaoConfig, premiacaoConfigSchema, premiacaoOfMonth, reopenMonth, savePremiacaoConfig, zMonthParam } from '../../services/premiacao'
import { premiacaoWorkbook } from '../../services/premiacao-xlsx'

/** Premiação dos promotores: só o administrador vê, edita as faixas, fecha e reabre o mês. */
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
}
