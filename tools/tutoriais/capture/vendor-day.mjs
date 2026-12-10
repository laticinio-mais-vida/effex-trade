/**
 * Os bastidores do dia no tutorial do vendedor: os promotores atendem os clientes e mandam as fotos que o vendedor
 * avalia, um promotor contesta uma reprovação e o supervisor confere as avaliações. Tudo pela API de teste (veja
 * bot.mjs), enquanto o celular gravado é o do vendedor.
 *
 * O dia foi montado para o vendedor ter o que mostrar em cada tela:
 * - logo cedo, ele já avaliou as três primeiras fotos do dia (aprovou duas e reprovou uma). Isso acontece aqui, pela
 *   API, porque é de antes de a gravação começar;
 * - na fila, a foto mais recente está boa e a seguinte, ruim: é o que ele aprova e reprova na tela;
 * - uma das fotos aprovadas cedo foi tirada de perto demais: é a avaliação que ele corrige na tela;
 * - à tarde, chegam fotos novas, e o supervisor confere duas avaliações como corretas e aceita a contestação da foto
 *   reprovada cedo, que fica como incorreta.
 *
 * As avaliações que o vídeo mostra sendo feitas não estão aqui: quem faz é o roteiro de captura, na tela.
 */
import { createBot } from './bot.mjs'
import { setApiClock } from './harness.mjs'
import { apiAs } from './kit.mjs'
import { createSchedule } from './schedule.mjs'

export const TEXTS = {
  earlyReject: 'Faltou o requeijão na gôndola.',
  contest: 'O requeijão está em falta na loja. Registrei a ruptura no atendimento.',
}

/**
 * Prepara o dia. `at(hora)` vira o instante do dia gravado. Devolve as visitas de cada promotor e `runUntil(hora)`,
 * que faz acontecer, em ordem, tudo o que está marcado até aquela hora.
 */
export async function createVendorDay({ day, at }) {
  const joao = await createBot('promotor1', { at })
  const ana = await createBot('promotor2', { at })
  const lucas = await createBot('promotor3', { at })
  const carlos = await createBot('vendedor1', { at })
  const supervisor = await apiAs('supervisor')
  const J = (await joao.day()).visits
  const A = (await ana.day()).visits
  const L = (await lucas.day()).visits
  const { plan, visit, runUntil, pending } = createSchedule()
  const today = (item) => item.visit.date.slice(0, 10) === day

  /** O vendedor avalia, pela API, a foto de depois de hoje de um cliente. */
  const audit = (time, v, status, justification) =>
    plan(time, async (t) => {
      await carlos.clock(t)
      const { items } = await carlos.call('/audit/photos?status=pendentes&pageSize=100')
      const photo = items.find((p) => p.client.name === v.client.name && today(p))
      if (!photo) throw new Error(`Foto de depois de hoje não está na fila do vendedor: ${v.client.name}`)
      await carlos.call(`/audit/photos/${photo.id}`, { status, justification })
    })

  /** O promotor contesta a reprovação da foto de hoje de um cliente. */
  const contest = (time, bot, v, reason) =>
    plan(time, async (t) => {
      await bot.clock(t)
      const item = (await bot.call('/promotor/rejected')).items.find((i) => i.client.name === v.client.name && i.canContest)
      if (!item) throw new Error(`${bot.login}: foto reprovada de ${v.client.name} não encontrada para contestar`)
      await bot.call(`/promotor/photos/${item.id}/contest`, { reason })
    })

  /** O supervisor decide a contestação da foto de hoje de um cliente. */
  const decide = (time, v, decision, response) =>
    plan(time, async (t) => {
      await setApiClock(at(t))
      const { items } = await supervisor('/supervisor/contests?state=pendentes&pageSize=50')
      const item = items.find((c) => c.client.name === v.client.name && today(c))
      if (!item) throw new Error(`Contestação de hoje não encontrada: ${v.client.name}`)
      await supervisor(`/supervisor/contests/${item.id}/decide`, { decision, response })
    })

  /** O supervisor confere a avaliação que o vendedor fez da foto de hoje de um cliente. */
  const review = (time, v, verdict, comment) =>
    plan(time, async (t) => {
      await setApiClock(at(t))
      const { items } = await supervisor('/supervisor/vendor-audits?state=pendentes&pageSize=100')
      const item = items.find((a) => a.vendedor.id === carlos.user.id && a.client.name === v.client.name && today(a))
      if (!item) throw new Error(`Avaliação de hoje do vendedor não encontrada para conferir: ${v.client.name}`)
      await supervisor(`/supervisor/vendor-audits/${item.id}/review`, { verdict, comment })
    })

  // ---------- antes de a gravação começar ----------
  visit(joao, J[0], { open: '08:02', antes: '08:04', depois: '08:36', checkout: '08:52', facade: 'fachada-1', before: 'antes', after: 'depois' })
  // Ana: foto de depois tirada de perto demais
  visit(ana, A[0], { open: '08:05', antes: '08:07', depois: '08:40', checkout: '08:47', facade: 'fachada-8', after: 'depois-6' })
  // Lucas: o requeijão está em falta na loja, e ele registra a ruptura
  visit(lucas, L[0], { open: '08:10', antes: '08:12', depois: '08:30', checkout: '08:38', facade: 'fachada-11', after: 'depois-5' })
  visit(lucas, L[1], { open: '08:58', antes: '09:00', depois: '09:36', checkout: '09:44', facade: 'fachada-12', after: 'depois-3' })
  // O vendedor avalia as três fotos que já chegaram: aprova a que está de perto demais e reprova a da ruptura
  audit('09:05', J[0], 'APROVADA')
  audit('09:06', A[0], 'APROVADA')
  audit('09:08', L[0], 'REPROVADA', TEXTS.earlyReject)
  visit(ana, A[1], { open: '09:10', antes: '09:12', depois: '09:40', checkout: '09:52', facade: 'fachada-9', after: 'depois-4' })
  // As duas fotos do alto da fila quando a gravação começa: a do João (boa) e, logo abaixo, a do Lucas (ruim)
  visit(joao, J[1], { open: '09:50', antes: '09:52', depois: '10:28', checkout: '10:38', facade: 'fachada-2', after: 'depois-2' })
  visit(lucas, L[2], { open: '10:00', antes: '10:02', depois: '10:22', checkout: '10:30', facade: 'fachada-13', after: 'depois-ruim' })

  // ---------- depois da primeira parte da gravação ----------
  visit(ana, A[2], { open: '10:52', antes: '10:54', depois: '11:30', checkout: '11:40', facade: 'fachada-10', after: 'depois-8' })
  // Lucas contesta a reprovação da manhã, e o supervisor aceita: a avaliação do vendedor fica como incorreta
  contest('11:00', lucas, L[0], TEXTS.contest)
  visit(joao, J[2], { open: '11:05', antes: '11:07', depois: '11:46', checkout: '11:55', facade: 'fachada-3', after: 'depois-7' })
  decide('11:50', L[0], 'ACEITA')
  visit(joao, J[3], { open: '12:30', antes: '12:32', depois: '12:52', checkout: '13:00', facade: 'fachada-4', after: 'depois-9' })
  // O supervisor confere as duas avaliações que o vendedor fez na tela
  review('13:20', J[1], 'CORRETA')
  review('13:22', L[2], 'CORRETA')

  return { J, A, L, runUntil, pending }
}
