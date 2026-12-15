import type { FastifyInstance } from 'fastify'
import { isUniqueViolation, prisma, Prisma } from '../db'
import { badRequest, conflict } from './errors'
import { isOfflineOp, opNow } from './moment'

/**
 * Envio repetido não duplica. O app manda cada ação com um identificador próprio (cabeçalho X-Op-Id) e, sem resposta
 * (queda de conexão), manda de novo quando a internet volta. Se a primeira tentativa tinha chegado, a ação não é
 * executada outra vez: o app recebe a resposta que foi guardada (tabela ClientOp).
 *
 * Só a resposta de sucesso é guardada. Ação recusada ou com erro não deixa registro: reenviada, é executada de novo.
 */

declare module 'fastify' {
  interface FastifyRequest {
    /** Ação com identificador do app que esta requisição está executando */
    clientOpId?: string
  }
}

const OP_ID = /^[A-Za-z0-9_-]{8,64}$/
/** Ação "em processamento" há mais que isto: a requisição anterior morreu no meio, e a nova assume. */
const STUCK_MS = 2 * 60_000
const KEEP_DAYS = 30

/**
 * Liga o controle nas rotas do plugin. Chamar logo depois do `requireRole`, antes de qualquer outra conferência: a
 * ação repetida precisa receber a resposta guardada, e não uma recusa por o estado já ter mudado.
 */
export function registerClientOps(app: FastifyInstance) {
  app.addHook('preHandler', async (req, reply) => {
    const header = req.headers['x-op-id']
    const id = Array.isArray(header) ? header[0] : header
    if (!id || req.method === 'GET' || req.method === 'HEAD') return
    if (!OP_ID.test(id)) throw badRequest('Identificador da ação inválido.')

    try {
      await prisma.clientOp.create({
        data: { id, userId: req.user.sub, method: req.method, path: req.url.slice(0, 300), occurredAt: isOfflineOp() ? opNow() : null },
      })
      req.clientOpId = id
      return
    } catch (error) {
      if (!isUniqueViolation(error)) throw error
    }

    const op = await prisma.clientOp.findUnique({ where: { id } })
    if (op && op.userId !== req.user.sub) throw conflict('Este identificador de ação já foi usado por outro usuário.')
    if (op?.status != null) {
      reply.header('X-Op-Replayed', '1')
      return reply.status(op.status).send(op.response ?? null)
    }
    if (op && Date.now() - op.receivedAt.getTime() > STUCK_MS) {
      const { count } = await prisma.clientOp.updateMany({ where: { id, status: null, receivedAt: op.receivedAt }, data: { receivedAt: new Date() } })
      if (count > 0) {
        req.clientOpId = id
        return
      }
    }
    throw conflict('Esta ação ainda está sendo processada. Tente de novo em instantes.', 'EM_PROCESSAMENTO')
  })

  app.addHook('onSend', async (req, reply, payload) => {
    const id = req.clientOpId
    if (!id) return payload
    req.clientOpId = undefined
    try {
      if (reply.statusCode >= 200 && reply.statusCode < 300) {
        const body = typeof payload === 'string' && payload ? (JSON.parse(payload) as Prisma.InputJsonValue | null) : null
        await prisma.clientOp.update({ where: { id }, data: { status: reply.statusCode, response: body ?? Prisma.JsonNull } })
      } else {
        await prisma.clientOp.deleteMany({ where: { id } })
      }
    } catch (error) {
      req.log.error(error, 'falha ao guardar o resultado da ação do app')
    }
    return payload
  })
}

/** Apaga os registros antigos (o app não reenvia uma ação depois de tanto tempo). */
export async function purgeClientOps(now = new Date()) {
  const { count } = await prisma.clientOp.deleteMany({ where: { receivedAt: { lt: new Date(now.getTime() - KEEP_DAYS * 86_400_000) } } })
  return count
}
