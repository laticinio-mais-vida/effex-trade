import { AsyncLocalStorage } from 'node:async_hooks'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { todayIn } from './dates'
import { conflict } from './errors'

/**
 * Momento da ação do promotor. Com internet é agora. A ação feita sem internet fica guardada no celular e chega depois,
 * com o horário em que aconteceu no cabeçalho X-Occurred-At: os serviços do promotor usam esse horário (opNow, opToday)
 * no lugar de `new Date()` e `todayIn()`, para o check-in das 9h reenviado às 18h (ou no dia seguinte) entrar como das 9h.
 *
 * O horário vem do relógio do celular e vale como está; só não pode ser futuro (vira o do recebimento) nem mais antigo
 * que OFFLINE_WINDOW_DAYS.
 *
 * Na ação offline (isOfflineOp) o servidor também não repete as regras que o app já conferiu com o roteiro que tinha
 * baixado (ordem, sequência de fotos, tempo mínimo, mix): o que foi feito em campo é gravado. Ver services/visits.ts.
 */

type Moment = { at: Date }

const storage = new AsyncLocalStorage<Moment>()

/** Até quantos dias depois uma ação feita offline ainda é aceita. */
export const OFFLINE_WINDOW_DAYS = 7

/** Horário da ação: o do celular, na ação feita offline; agora, nas demais. */
export function opNow() {
  const moment = storage.getStore()
  return moment ? new Date(moment.at) : new Date()
}

/** Dia (AAAA-MM-DD, no fuso da operação) em que a ação aconteceu. */
export function opToday() {
  return todayIn(undefined, opNow())
}

/** A ação foi feita sem internet e está sendo reenviada pelo app. */
export function isOfflineOp() {
  return storage.getStore() !== undefined
}

/** Roda `fn` como uma ação feita em `at` (testes e scripts). */
export function runAt<T>(at: Date, fn: () => T): T {
  return storage.run({ at }, fn)
}

/**
 * Hook onRequest das rotas do promotor: lê o X-Occurred-At e deixa o momento disponível até o fim da requisição.
 * No formato de callback de propósito: o resto da requisição roda dentro de `storage.run`.
 */
export function momentHook(req: FastifyRequest, _reply: FastifyReply, done: (error?: Error) => void) {
  const header = req.headers['x-occurred-at']
  const value = Array.isArray(header) ? header[0] : header
  if (!value || req.method === 'GET' || req.method === 'HEAD') return done()
  const at = new Date(value)
  if (Number.isNaN(at.getTime())) return done()
  const now = Date.now()
  if (now - at.getTime() > OFFLINE_WINDOW_DAYS * 86_400_000) {
    return done(conflict(`Este registro foi feito há mais de ${OFFLINE_WINDOW_DAYS} dias e não pode mais ser enviado.`, 'FORA_DO_PRAZO'))
  }
  storage.run({ at: new Date(Math.min(at.getTime(), now)) }, done)
}
