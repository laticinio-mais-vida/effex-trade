import { z } from 'zod'
import { prisma, type Prisma } from '../db'
import { getSettings } from './settings'

type Tx = Prisma.TransactionClient

/**
 * Botões de Roteiros (painel e app do supervisor): em cada dia da semana do roteiro fixo, a cerca eletrônica, a ordem do
 * roteiro e o almoço automático; em cada cliente do dia, a cerca e a ordem. Ligado = a regra vale (padrão).
 * O dia gerado guarda a cópia (WorkDay.geofenceOff, routeOrderOff, autoLunchOff; Visit.geofenceOff, routeOrderOff),
 * e a alteração do roteiro leva a mudança ao dia de hoje (syncTodayWithRoute).
 */
export type DayRules = { geofence: boolean; routeOrder: boolean; autoLunch: boolean }
export type ItemRules = { geofence: boolean; routeOrder: boolean }

export const ALL_ON: DayRules = { geofence: true, routeOrder: true, autoLunch: true }

export const zDayRules = z.object({ geofence: z.boolean(), routeOrder: z.boolean(), autoLunch: z.boolean() })
export const zDayRulesPatch = zDayRules.partial().refine((r) => Object.keys(r).length > 0, 'informe ao menos uma regra')
export const zItemRulesPatch = z
  .object({ geofence: z.boolean(), routeOrder: z.boolean() })
  .partial()
  .refine((r) => Object.keys(r).length > 0, 'informe ao menos uma regra')

const pick = (r: DayRules): DayRules => ({ geofence: r.geofence, routeOrder: r.routeOrder, autoLunch: r.autoLunch })

/** Regras dos 7 dias da semana do promotor (índice = dia da semana; sem linha gravada, tudo ligado). */
export async function dayRulesOf(db: Tx | typeof prisma, promotorId: string): Promise<DayRules[]> {
  const rows = await db.routeDayRule.findMany({ where: { promotorId } })
  return Array.from({ length: 7 }, (_, weekday) => {
    const row = rows.find((r) => r.weekday === weekday)
    return row ? pick(row) : { ...ALL_ON }
  })
}

export async function dayRuleFor(db: Tx | typeof prisma, promotorId: string, weekday: number): Promise<DayRules> {
  const row = await db.routeDayRule.findUnique({ where: { promotorId_weekday: { promotorId, weekday } } })
  return row ? pick(row) : { ...ALL_ON }
}

/** Grava as regras do dia; tudo ligado apaga a linha (é o padrão). */
export async function saveDayRules(db: Tx | typeof prisma, promotorId: string, weekday: number, rules: DayRules) {
  if (rules.geofence && rules.routeOrder && rules.autoLunch) {
    await db.routeDayRule.deleteMany({ where: { promotorId, weekday } })
    return
  }
  await db.routeDayRule.upsert({
    where: { promotorId_weekday: { promotorId, weekday } },
    create: { promotorId, weekday, ...pick(rules) },
    update: pick(rules),
  })
}

/** Cópia das regras do dia da semana no dia gerado. */
export const workDayRuleColumns = (r: DayRules) => ({ geofenceOff: !r.geofence, routeOrderOff: !r.routeOrder, autoLunchOff: !r.autoLunch })

/** Cópia da cerca e da ordem do cliente no roteiro na visita do dia. */
export const visitRuleColumns = (r: ItemRules) => ({ geofenceOff: !r.geofence, routeOrderOff: !r.routeOrder })

/**
 * O que as Regras do promotor dizem sobre os botões, para as telas explicarem quando um deles não pesa: a ordem só vale
 * nos dias da semana marcados em Regras, e o almoço automático só existe com o almoço ligado e um horário (não 0).
 */
export async function routeRulesContext(promotorId: string) {
  const settings = await getSettings(promotorId)
  return {
    geofenceRadiusMeters: settings.geofenceRadiusMeters,
    /** Dias da semana com a ordem do roteiro obrigatória (Regras) */
    orderWeekdays: settings.enforceRouteOrderWeekdays,
    /** Hora do almoço automático (0 = sem almoço automático, ou almoço desligado em Regras) */
    autoLunchHour: settings.lunchBreakEnabled ? settings.autoLunchHour : 0,
  }
}
