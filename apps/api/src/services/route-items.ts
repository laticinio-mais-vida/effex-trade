import type { z } from 'zod'
import type { AuthUser } from '../auth'
import { prisma, type VisitModule } from '../db'
import { todayIn } from '../lib/dates'
import { conflict, notFound } from '../lib/errors'
import { assertClientInArea, clientPoint } from './clients'
import { frequencyColumns, serializeFrequency, type zFrequency } from './route-frequency'
import { dayRuleFor, dayRulesOf, routeRulesContext, saveDayRules, type DayRules, type ItemRules } from './route-rules'
import { promotorScope } from './scope'
import { DEFAULT_MODULES } from './visit-structure'
import { lockPromotorDay, planRouteDay, syncTodayWithRoute } from './workdays'

const WEEKDAY_NAMES = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']
const listOf = (names: string[]) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`)

type AddInput = {
  promotorId: string
  clientId: string
  days: { weekday: number; frequency?: z.infer<typeof zFrequency> }[]
  modules?: VisitModule[]
}

/** Roteiro fixo do promotor: em que dias da semana cada cliente está e com que frequência (para o app do supervisor). */
export async function listRouteItems(promotorId: string) {
  const items = await prisma.routeItem.findMany({ where: { promotorId }, orderBy: [{ weekday: 'asc' }, { position: 'asc' }] })
  return items.map((i) => ({ clientId: i.clientId, weekday: i.weekday, frequency: serializeFrequency(i), modules: i.modules }))
}

/**
 * Inclui um cliente no roteiro fixo do promotor pelo app do supervisor: entra no fim da ordem de cada dia da semana
 * escolhido, com a frequência de cada dia e a estrutura de atendimento pedida. Vale as mesmas regras do roteiro salvo
 * no painel (cliente com localização, nas cidades do promotor; frequência validada por frequencyColumns), e o cliente
 * também precisa estar nas cidades de quem inclui. Se cair hoje, entra também no dia do promotor (syncTodayWithRoute).
 */
export async function addClientToRoute(user: AuthUser, input: AddInput) {
  const promotor = await prisma.user.findFirst({ where: { id: input.promotorId, active: true, ...promotorScope(user) }, select: { id: true, name: true, role: true } })
  if (!promotor) throw notFound('Promotor')
  // Inativo no ERP também pode: a loja pode comprar pelo CNPJ de outra da mesma rede
  const client = await prisma.client.findUnique({ where: { id: input.clientId } })
  if (!client) throw notFound('Cliente')
  await assertClientInArea({ id: user.sub, role: user.role }, client, 'você')
  await assertClientInArea(promotor, client)
  clientPoint(client)
  const modules = input.modules ?? DEFAULT_MODULES
  const columns = input.days.map((d) => ({ weekday: d.weekday, ...frequencyColumns(d.weekday, d.frequency, client.name) }))

  return prisma.$transaction(
    async (tx) => {
      await lockPromotorDay(tx, promotor.id)
      // Conferido depois da trava: o roteiro pode ter sido salvo no painel enquanto esta requisição esperava
      const already = await tx.routeItem.findMany({ where: { promotorId: promotor.id, clientId: client.id, weekday: { in: columns.map((c) => c.weekday) } }, select: { weekday: true } })
      if (already.length) {
        const days = [...new Set(already.map((a) => a.weekday))].sort().map((d) => WEEKDAY_NAMES[d]!)
        throw conflict(`${client.name} já está no roteiro de ${listOf(days)} deste promotor.`, 'CLIENTE_NO_ROTEIRO')
      }
      const before = await planRouteDay(tx, promotor.id, todayIn())
      for (const c of columns) {
        const last = await tx.routeItem.aggregate({ where: { promotorId: promotor.id, weekday: c.weekday }, _max: { position: true } })
        await tx.routeItem.create({ data: { promotorId: promotor.id, clientId: client.id, modules, position: (last._max.position ?? 0) + 1, ...c } })
      }
      const today = await syncTodayWithRoute(tx, promotor.id, before)
      return { client: { id: client.id, name: client.name }, weekdays: columns.map((c) => c.weekday), today }
    },
    { timeout: 30_000 },
  )
}

async function scopedPromotor(user: AuthUser, promotorId: string) {
  const promotor = await prisma.user.findFirst({ where: { id: promotorId, ...promotorScope(user) }, select: { id: true, name: true } })
  if (!promotor) throw notFound('Promotor')
  return promotor
}

/**
 * Roteiro fixo do promotor com os botões de cada dia da semana (cerca, ordem e tempo mínimo de almoço) e de cada cliente
 * do dia (cerca e ordem), para a tela de regras do roteiro no app do supervisor.
 */
export async function routeWithRules(user: AuthUser, promotorId: string) {
  const promotor = await scopedPromotor(user, promotorId)
  const [items, dayRules, rulesContext] = await Promise.all([
    prisma.routeItem.findMany({
      where: { promotorId },
      include: { client: { select: { id: true, name: true, city: true, state: true, geofenceExempt: true } } },
      orderBy: [{ weekday: 'asc' }, { position: 'asc' }],
    }),
    dayRulesOf(prisma, promotorId),
    routeRulesContext(promotorId),
  ])
  return {
    promotor,
    today: todayIn(),
    weekdays: Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      rules: dayRules[weekday]!,
      clients: items
        .filter((i) => i.weekday === weekday)
        .map((i) => ({ ...i.client, frequency: serializeFrequency(i), modules: i.modules, geofence: i.geofence, routeOrder: i.routeOrder })),
    })),
    rulesContext,
  }
}

/**
 * Liga ou desliga botões de um dia da semana do roteiro fixo (app do supervisor). Grava na hora e, sendo o dia de hoje,
 * já vale no app do promotor (syncTodayWithRoute).
 */
export async function setDayRules(user: AuthUser, promotorId: string, weekday: number, patch: Partial<DayRules>) {
  const promotor = await scopedPromotor(user, promotorId)
  return prisma.$transaction(
    async (tx) => {
      await lockPromotorDay(tx, promotor.id)
      const before = await planRouteDay(tx, promotor.id, todayIn())
      const rules = { ...(await dayRuleFor(tx, promotor.id, weekday)), ...patch }
      await saveDayRules(tx, promotor.id, weekday, rules)
      const today = await syncTodayWithRoute(tx, promotor.id, before)
      return { weekday, rules, today }
    },
    { timeout: 30_000 },
  )
}

/**
 * Liga ou desliga a cerca ou a ordem de um cliente num dia da semana do roteiro fixo (app do supervisor). Grava na hora e,
 * caindo hoje, já vale no app do promotor para o cliente pendente ou em atendimento (syncTodayWithRoute).
 */
export async function setItemRules(user: AuthUser, promotorId: string, weekday: number, clientId: string, patch: Partial<ItemRules>) {
  const promotor = await scopedPromotor(user, promotorId)
  return prisma.$transaction(
    async (tx) => {
      await lockPromotorDay(tx, promotor.id)
      const before = await planRouteDay(tx, promotor.id, todayIn())
      const { count } = await tx.routeItem.updateMany({ where: { promotorId: promotor.id, weekday, clientId }, data: patch })
      if (count === 0) throw conflict('Este cliente não está mais no roteiro deste dia. Atualize a tela.', 'FORA_DO_ROTEIRO')
      const item = await tx.routeItem.findFirstOrThrow({ where: { promotorId: promotor.id, weekday, clientId }, select: { geofence: true, routeOrder: true } })
      const today = await syncTodayWithRoute(tx, promotor.id, before)
      return { weekday, clientId, rules: item, today }
    },
    { timeout: 30_000 },
  )
}
