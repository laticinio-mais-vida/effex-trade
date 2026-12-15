import { useEffect, useMemo } from 'react'
import { api, isConnectionError } from '../api'
import { shouldTryServer } from './net'
import { enqueue, flushOutbox, hasPending, newId, onOutboxDrained, useOutbox, type OutboxOp } from './outbox'

/**
 * Decisões do supervisor (e avaliação de foto do vendedor) sem internet. Com conexão a decisão vai na hora, como sempre.
 * Sem ela, fica na fila de envio e a tela recebe `queued: true`: o item aparece como "aguardando envio" até a conexão
 * voltar. Aqui não há regra repetida no celular: o servidor confere a decisão quando ela chega, e a que não valer mais
 * (pedido já decidido por outra pessoa, pedido de outro dia) aparece em Envios pendentes, com o motivo.
 */

export type DecisionResult<T> = { queued: false; data: T } | { queued: true }

export const QUEUED_NOTICE = 'Sem internet: ficou guardado no celular e será enviado sozinho quando a conexão voltar.'

const isDecision = (op: OutboxOp) => !op.path.startsWith('/promotor/')

/**
 * `refs`: os itens da tela a que a decisão se refere (ex.: `request:<id>`), para a tela mostrar neles que há uma decisão
 * esperando envio.
 */
export async function sendDecision<T>(path: string, opts: { method?: string; body?: unknown }, meta: { label: string; refs: string[] }): Promise<DecisionResult<T>> {
  const id = newId()
  const method = opts.method ?? 'POST'
  // Com decisões já na fila, esta entra atrás delas: a ordem em que foram tomadas é a ordem em que chegam
  if (!(await hasPending(isDecision)) && (await shouldTryServer())) {
    try {
      return { queued: false, data: await api<T>(path, { method, body: opts.body, opId: id, timeoutMs: 15_000 }) }
    } catch (e) {
      if (!isConnectionError(e)) throw e
    }
  }
  await enqueue({ id, method, path, body: opts.body, label: meta.label, ref: meta.refs.join(' ') })
  void flushOutbox()
  return { queued: true }
}

/** Itens com decisão guardada no celular, ainda não enviada. */
export function usePendingRefs() {
  const { ops } = useOutbox()
  return useMemo(() => new Set(ops.filter((op) => op.status === 'pending' && op.ref).flatMap((op) => op.ref!.split(' '))), [ops])
}

/** Recarrega a tela quando a fila de envio esvazia (as decisões chegaram ao servidor). */
export function useReloadWhenSent(reload: () => void) {
  useEffect(() => onOutboxDrained(reload), [reload])
}
