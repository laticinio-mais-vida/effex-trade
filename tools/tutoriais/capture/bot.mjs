/**
 * Promotor "de bastidor": faz pela API de teste o que o promotor faria no app dele (abrir atendimento com a foto da
 * fachada, fotos de antes e de depois, ruptura, atividades, check-out, almoço, pedidos e justificativas).
 *
 * Os tutoriais do supervisor e do vendedor usam isto para o dia da equipe acontecer enquanto o celular gravado é o
 * de outra pessoa: são as mesmas rotas que o app do promotor chama, com as mesmas regras (cerca eletrônica, ordem do
 * roteiro, passos do atendimento). Cada ação acerta antes o relógio da API, para o dia ter os horários de um dia de
 * trabalho.
 */
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, setApiClock } from './harness.mjs'
import { API } from './kit.mjs'

const photoFile = (name) => path.join(ROOT, 'out', 'photos', `${name}.jpg`)

/** Posição do GPS a alguns metros do cliente (longe, para o exemplo da cerca eletrônica). */
export const near = (client, meters = 18) => ({ latitude: client.latitude + meters / 111_320, longitude: client.longitude, accuracy: 6 })

async function parseResponse(res, what) {
  const text = await res.text()
  if (!res.ok) throw new Error(`${what}: ${res.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text) : null
}

/**
 * Entra como um usuário e devolve as ações dele. `at(hora)` vira o instante do dia gravado ("08:02" -> ISO).
 * As ações de promotor recebem a visita (um item de `day().visits`) e a hora em que acontecem.
 */
export async function createBot(login, { at, password = '123456' }) {
  const session = await parseResponse(
    await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login, password }) }),
    `Login de ${login}`,
  )
  const auth = { Authorization: `Bearer ${session.token}` }
  const call = async (route, body, method = body === undefined ? 'GET' : 'POST') =>
    parseResponse(
      await fetch(`${API}${route}`, { method, headers: { ...auth, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) }),
      `${login} ${route}`,
    )
  /** Envio de foto: os campos de texto primeiro, o arquivo por último (como o app manda). */
  const upload = async (route, fields, photo) => {
    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) if (value != null) form.append(key, typeof value === 'string' ? value : JSON.stringify(value))
    form.append('file', new Blob([fs.readFileSync(photoFile(photo))], { type: 'image/jpeg' }), `${photo}.jpg`)
    return parseResponse(await fetch(`${API}${route}`, { method: 'POST', headers: auth, body: form }), `${login} ${route}`)
  }
  const now = async (time) => {
    const iso = at(time)
    await setApiClock(iso)
    return iso
  }
  const position = (loc) => ({ latitude: String(loc.latitude), longitude: String(loc.longitude), accuracy: String(loc.accuracy ?? 6) })

  const bot = {
    login,
    user: session.user,
    call,
    /** Acerta o relógio da API para a hora de uma ação feita direto com `call`. */
    clock: now,
    day: () => call('/promotor/day'),

    /** Abre o atendimento (check-in com a foto da fachada). `meters`: distância até a loja. */
    async checkin(visit, time, { facade = 'fachada-1', meters = 18 } = {}) {
      const iso = await now(time)
      return upload(`/promotor/visits/${visit.id}/checkin`, { ...position(near(visit.client, meters)), takenAt: iso }, facade)
    },

    /** Foto do atendimento. `type`: ANTES, DEPOIS (com `productIds`), VENCIMENTO, ATIVIDADE_EXTRA (com `taskId`). */
    async photo(visit, time, type, photo, extra = {}) {
      const iso = await now(time)
      return upload(`/promotor/visits/${visit.id}/photos`, { type, ...position(near(visit.client)), takenAt: iso, ...extra }, photo)
    },

    /** Foto de depois marcando os produtos do mix do cliente (todos, menos os de `missing`) e a ruptura confirmada. */
    async after(visit, time, photo, { missing = [] } = {}) {
      const products = await call(`/promotor/products?visitId=${visit.id}`)
      const productIds = products.filter((p) => !missing.some((name) => p.name.includes(name))).map((p) => p.id)
      await bot.photo(visit, time, 'DEPOIS', photo, { productIds })
      const rupture = await call(`/promotor/visits/${visit.id}/rupture`)
      await call(`/promotor/visits/${visit.id}/rupture/confirm`, { productIds: rupture.missing.map((p) => p.id) })
    },

    /** Conclui o que ainda trava o check-out: atividades obrigatórias (com foto ou com resposta) e contagem de estoque. */
    async required(visit, time, { taskPhoto = 'ponta', answer = 'Combinado com o gerente da loja.' } = {}) {
      await now(time)
      const detail = await call(`/promotor/visits/${visit.id}`)
      for (const task of detail.tasks.filter((t) => t.required && !t.done)) {
        if (task.requiresPhoto) await bot.photo(visit, time, 'ATIVIDADE_EXTRA', taskPhoto, { taskId: task.id })
        else await call(`/promotor/visits/${visit.id}/tasks/${task.id}/complete`, { notes: answer })
      }
      if (detail.progress.missing.includes('ESTOQUE')) await call(`/promotor/visits/${visit.id}/stock-count/confirm`, {})
    },

    /** Check-out. Devolve os desvios de tempo que o app mostraria ao promotor (`timing.flags`). */
    async checkout(visit, time) {
      await now(time)
      const loc = near(visit.client)
      return call(`/promotor/visits/${visit.id}/checkout`, { latitude: loc.latitude, longitude: loc.longitude, accuracy: loc.accuracy })
    },

    /** Atendimento inteiro: fachada, antes, depois (com produtos e ruptura), atividades obrigatórias e check-out. */
    async visit(visit, { open, antes, depois, checkout, facade, before = 'antes-2', after = 'depois-2', missing = [], meters }) {
      const opened = await bot.checkin(visit, open, { facade, meters })
      await bot.photo(visit, antes, 'ANTES', before)
      await bot.after(visit, depois, after, { missing })
      await bot.required(visit, depois)
      const closed = await bot.checkout(visit, checkout)
      return { opened, closed }
    },

    async lunch(time, client) {
      await now(time)
      const loc = near(client, 40)
      return call('/promotor/lunch/start', { latitude: loc.latitude, longitude: loc.longitude, accuracy: loc.accuracy })
    },

    /** Justifica o cliente que não vai ser atendido. `reason`: rótulo do motivo (ex.: "Loja fechada"). */
    async justify(visit, time, reason, text) {
      await now(time)
      const reasons = (await bot.day()).reasons
      const found = reasons.find((r) => r.label === reason)
      if (!found) throw new Error(`Motivo de justificativa não encontrado: ${reason}`)
      const loc = near(visit.client)
      return call(`/promotor/visits/${visit.id}/justify`, { reasonId: found.id, text, latitude: loc.latitude, longitude: loc.longitude })
    },

    /** Pedido de liberação ao supervisor. */
    async request(time, { type, visit = null, payload, reason, meters = 18 }) {
      await now(time)
      const loc = visit ? near(visit.client, meters) : null
      return call('/promotor/requests', { type, visitId: visit?.id, payload, reason, ...(loc ? { latitude: loc.latitude, longitude: loc.longitude } : {}) })
    },

    /** Posição enviada pelo rastreamento (no aparelho, o app manda sozinho a cada poucos minutos). */
    async ping(time, client, meters = 25) {
      const iso = await now(time)
      const loc = near(client, meters)
      return call('/tracking/pings', { pings: [{ latitude: loc.latitude, longitude: loc.longitude, accuracy: 8, battery: 0.6, recordedAt: iso }] })
    },
  }
  return bot
}
