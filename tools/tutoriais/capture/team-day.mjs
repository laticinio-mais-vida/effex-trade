/**
 * O dia da equipe no tutorial do supervisor: o que cada promotor e o vendedor fazem, hora a hora, pela API de teste
 * (veja bot.mjs), enquanto o celular gravado é o do supervisor.
 *
 * O dia foi montado para o supervisor ter o que decidir em cada tela:
 * - João: deslocamento longo justificado, loja fechada, check-in fora da cerca (pedido automático) e, à tarde, outro
 *   deslocamento longo, sem justificativa;
 * - Ana: pedido de dispensa de fotos, foto de depois ruim, contestação de uma foto reprovada pelo vendedor e, à
 *   tarde, celular sem sinal;
 * - Lucas: justificativas de dias anteriores, atendimento curto demais, contestação, pedido de mudança de ordem e
 *   almoço acima do limite;
 * - Carlos (vendedor): reprova e aprova fotos, que o supervisor confere.
 *
 * As decisões do supervisor (aprovar, negar, aceitar) não estão aqui: quem toma é o roteiro de captura, na tela.
 */
import { createBot } from './bot.mjs'
import { apiAs, sql } from './kit.mjs'

/** Produtos que não aparecem em cada foto de depois (a ruptura que o promotor registra). Veja photos/make-photos.mjs. */
const MISSING = { depois: ['Manteiga'], 'depois-3': ['Iogurte Natural'], 'depois-5': ['Requeijão'] }

export const TEXTS = {
  late: 'Passei mal e fui ao médico. Avisei a supervisão por telefone.',
  travel: 'Trânsito parado por causa de um acidente na avenida.',
  closed: 'Loja fechada para balanço. Reabre amanhã, às 8h.',
  noPhotos: 'A loja está em inventário e a gerência não deixa fotografar as prateleiras hoje.',
  reorder: 'O Mercadinho Cabula fecha para o almoço e só reabre às 14h. Quero atender os outros dois antes.',
  auditMissing: 'Faltou o requeijão na gôndola.',
  contestMissing: 'O requeijão está em falta na loja. Registrei a ruptura no atendimento.',
  auditClose: 'Foto tirada muito de perto: não mostra a gôndola inteira.',
  contestClose: 'A gôndola é grande e não coube inteira na foto.',
  auditWrong: 'Faltam produtos na prateleira de baixo.',
}

/**
 * Prepara o dia. `at(hora)` vira o instante do dia gravado. Devolve os promotores, as visitas de cada um e
 * `runUntil(hora)`, que faz acontecer, em ordem, tudo o que está marcado até aquela hora.
 */
export async function createTeamDay({ day, at }) {
  const joao = await createBot('promotor1', { at })
  const ana = await createBot('promotor2', { at })
  const lucas = await createBot('promotor3', { at })
  const carlos = await createBot('vendedor1', { at })
  const supervisor = await apiAs('supervisor')
  const J = (await joao.day()).visits
  const A = (await ana.day()).visits
  const L = (await lucas.day()).visits

  // Os dados de demonstração nascem com um pedido de liberação pendente da Ana, de antes de o dia começar: sai, para
  // os pedidos do vídeo serem só os que os promotores fazem ao longo deste dia.
  sql(`delete from "PermissionRequest" where status = 'PENDENTE'`)

  const entries = []
  const plan = (time, run) => entries.push({ time, run, order: entries.length })
  let done = 0

  /** Atendimento completo, em passos: fachada, antes, depois (produtos e ruptura), atividades e check-out. */
  function visit(bot, v, { open, antes, depois, checkout, facade, before = 'antes-2', after = 'depois-2', meters, onCheckout }) {
    plan(open, (t) => bot.checkin(v, t, { facade, meters }))
    plan(antes, (t) => bot.photo(v, t, 'ANTES', before))
    plan(depois, async (t) => {
      await bot.after(v, t, after, { missing: MISSING[after] ?? [] })
      await bot.required(v, t)
    })
    plan(checkout, async (t) => {
      const result = await bot.checkout(v, t)
      onCheckout?.(result)
    })
  }

  /** Foto de depois de hoje de um cliente, do jeito que o vendedor a vê na fila dele. */
  async function photoOf(clientName) {
    const { items } = await carlos.call('/audit/photos?status=todas&pageSize=100')
    const photo = items.find((p) => p.client.name === clientName && p.type === 'DEPOIS' && p.visit.date.slice(0, 10) === day)
    if (!photo) throw new Error(`Foto de depois de hoje não encontrada: ${clientName}`)
    return photo
  }
  const audit = (time, clientName, status, justification) =>
    plan(time, async (t) => {
      await carlos.clock(t)
      await carlos.call(`/audit/photos/${(await photoOf(clientName)).id}`, { status, justification })
    })
  const contest = (time, bot, clientName, reason) =>
    plan(time, async (t) => {
      await bot.clock(t)
      const item = (await bot.call('/promotor/rejected')).items.find((i) => i.client.name === clientName && i.canContest)
      if (!item) throw new Error(`${bot.login}: foto reprovada de ${clientName} não encontrada para contestar`)
      await bot.call(`/promotor/photos/${item.id}/contest`, { reason })
    })

  // ---------- antes de o dia começar ----------
  // As contestações antigas dos dados de demonstração (o conteúdo delas é sorteado a cada carga) são decididas antes:
  // a fila do vídeo fica só com as contestações de hoje, que têm foto e motivo conhecidos.
  plan('07:35', async (t) => {
    await carlos.clock(t)
    const { items } = await supervisor('/supervisor/contests?state=pendentes&pageSize=50')
    for (const [i, item] of items.entries()) {
      const accept = i % 2 === 0
      await supervisor(`/supervisor/contests/${item.id}/decide`, { decision: accept ? 'ACEITA' : 'NEGADA', response: accept ? undefined : 'Reprovação mantida: a foto precisa mostrar a gôndola inteira.' })
    }
  })
  // Lucas abre o app e encontra a trava: clientes de dias anteriores sem atendimento e sem justificativa. Os dados de
  // demonstração ligam a trava só a partir de hoje; aqui ela vale desde sábado, pelo tempo de ele justificar.
  plan('07:40', async (t) => {
    await lucas.clock(t)
    const lock = `key = 'justificationLockFrom'`
    const before = sql(`select value from "Setting" where ${lock}`)
    sql(`update "Setting" set value = '"2026-12-05"' where ${lock}`)
    try {
      const late = await lucas.call('/promotor/late-justifications')
      const reason = late.reasons.find((r) => r.label === 'Problema de saúde')
      const visits = late.days.flatMap((d) => d.visits)
      if (!visits.length) throw new Error('Lucas não tem clientes de dias anteriores para justificar')
      await lucas.call('/promotor/late-justifications', { justifications: visits.map((v) => ({ visitId: v.id, reasonId: reason.id, text: TEXTS.late })) })
    } finally {
      sql(`update "Setting" set value = '${before}' where ${lock}`)
    }
  })

  // ---------- manhã ----------
  visit(joao, J[0], { open: '08:02', antes: '08:04', depois: '08:36', checkout: '08:52', facade: 'fachada-1', before: 'antes', after: 'depois' })
  visit(ana, A[0], { open: '08:05', antes: '08:07', depois: '08:40', checkout: '08:47', facade: 'fachada-2', after: 'depois-6' })
  // Lucas: nove minutos na primeira loja (tempo curto demais)
  visit(lucas, L[0], { open: '08:10', antes: '08:12', depois: '08:16', checkout: '08:19', facade: 'fachada-3', after: 'depois-5' })
  visit(lucas, L[1], { open: '08:44', antes: '08:46', depois: '09:18', checkout: '09:26', facade: 'fachada-4', after: 'depois-3' })
  visit(ana, A[1], { open: '09:10', antes: '09:12', depois: '09:40', checkout: '09:52', facade: 'fachada-5', after: 'depois-2' })
  visit(lucas, L[2], { open: '09:50', antes: '09:52', depois: '10:22', checkout: '10:31', facade: 'fachada-6', after: 'depois-4' })
  // O vendedor reprova duas fotos, e os promotores contestam
  audit('09:30', L[0].client.name, 'REPROVADA', TEXTS.auditMissing)
  contest('09:45', lucas, L[0].client.name, TEXTS.contestMissing)
  audit('09:50', A[0].client.name, 'REPROVADA', TEXTS.auditClose)
  contest('10:05', ana, A[0].client.name, TEXTS.contestClose)
  // João: mais de uma hora até o segundo cliente. O app avisa no check-out, e ele justifica
  visit(joao, J[1], {
    open: '09:58', antes: '10:00', depois: '10:28', checkout: '10:38', facade: 'fachada-2', after: 'depois-3',
    onCheckout: (result) => {
      const flag = result.timing?.flags?.[0]
      if (!flag) throw new Error('O check-out do João no segundo cliente não gerou o aviso de tempo')
      plan('10:39', async (t) => {
        await joao.clock(t)
        await joao.call(`/promotor/time-flags/${flag.id}/justify`, { text: TEXTS.travel })
      })
    },
  })
  plan('10:48', (t) => ana.checkin(A[2], t, { facade: 'fachada-7' }))
  plan('10:55', (t) => joao.justify(J[2], t, 'Loja fechada', TEXTS.closed))
  plan('11:04', (t) => ana.request(t, { type: 'DISPENSA_FOTOS', visit: A[2], reason: TEXTS.noPhotos }))
  plan('11:07', (t) => joao.ping(t, J[3].client, 900))
  plan('11:08', (t) => lucas.request(t, { type: 'ALTERAR_ORDEM', payload: { order: [L[4].id, L[5].id, L[3].id] }, reason: TEXTS.reorder }))
  plan('11:08', (t) => ana.ping(t, A[2].client))
  plan('11:09', (t) => lucas.ping(t, L[2].client, 120))

  // ---------- o pedido que chega com o supervisor no app ----------
  // João abre o atendimento a 320 m da loja: o pedido de liberação da cerca sai sozinho, e o check-out fica travado
  plan('11:15', (t) => joao.checkin(J[3], t, { facade: 'fachada-4', meters: 320 }))
  plan('11:17', (t) => joao.photo(J[3], t, 'ANTES', 'antes-2'))

  // ---------- fim da manhã e começo da tarde ----------
  plan('11:32', (t) => ana.photo(A[2], t, 'ANTES', 'antes'))
  // Lucas sai para o almoço e não volta: o alerta aparece para o supervisor duas horas depois
  plan('11:35', (t) => lucas.lunch(t, L[2].client))
  plan('11:46', async (t) => {
    await joao.after(J[3], t, 'depois-5', { missing: MISSING['depois-5'] })
    await joao.required(J[3], t)
  })
  plan('11:53', (t) => joao.checkout(J[3], t))
  plan('12:02', (t) => joao.lunch(t, J[3].client))
  // Ana: quase duas horas na terceira loja, e a foto de depois com a gôndola ainda desarrumada
  plan('12:20', async (t) => {
    await ana.after(A[2], t, 'depois-ruim')
    await ana.required(A[2], t)
  })
  visit(joao, J[4], { open: '12:36', antes: '12:38', depois: '12:52', checkout: '12:58', facade: 'fachada-5', after: 'depois-2' })
  plan('12:38', (t) => ana.checkout(A[2], t))
  plan('12:45', (t) => ana.lunch(t, A[2].client))
  // O vendedor avalia mais duas fotos: reprova uma que está certa e aprova outra
  audit('13:02', A[1].client.name, 'REPROVADA', TEXTS.auditWrong)
  audit('13:06', J[0].client.name, 'APROVADA')
  plan('13:30', (t) => ana.checkin(A[3], t, { facade: 'fachada-1' }))
  plan('13:33', (t) => ana.photo(A[3], t, 'ANTES', 'antes-2'))
  plan('13:34', (t) => joao.ping(t, J[5].client, 1500))
  plan('13:35', (t) => lucas.ping(t, L[2].client, 300))
  // último sinal da Ana: daqui em diante o celular dela para de mandar a localização
  plan('13:36', (t) => ana.ping(t, A[3].client))

  // ---------- tarde ----------
  // João: uma hora de deslocamento até o último cliente (o aviso de tempo nasce no check-out, às 14:20)
  plan('13:58', (t) => joao.checkin(J[5], t, { facade: 'fachada-6' }))
  plan('14:00', (t) => joao.photo(J[5], t, 'ANTES', 'antes-2'))
  plan('14:06', (t) => lucas.ping(t, L[2].client, 300))
  plan('14:08', (t) => joao.ping(t, J[5].client))
  plan('14:17', async (t) => {
    await joao.after(J[5], t, 'depois-4')
    await joao.required(J[5], t)
  })
  plan('14:19', (t) => lucas.ping(t, L[2].client, 300))
  plan('14:20', (t) => joao.checkout(J[5], t))
  plan('14:20', (t) => joao.ping(t, J[5].client))

  /** Faz acontecer, em ordem de hora, tudo o que está marcado até `time` e ainda não aconteceu. */
  async function runUntil(time) {
    for (;;) {
      const next = entries.filter((e) => !e.ran && e.time <= time).sort((a, b) => a.time.localeCompare(b.time) || a.order - b.order)[0]
      if (!next) return done
      next.ran = true
      try {
        await next.run(next.time)
      } catch (error) {
        throw new Error(`Dia da equipe, ${next.time}: ${error.message}`)
      }
      done++
    }
  }

  return { joao, ana, lucas, carlos, supervisor, J, A, L, runUntil, pending: () => entries.filter((e) => !e.ran).map((e) => e.time) }
}
