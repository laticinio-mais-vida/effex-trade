import { addDays } from './format'
import type { Frequency, FrequencyType } from './types'

/**
 * Frequência do cliente no roteiro fixo. Mesma regra da API (apps/api/src/services/route-frequency.ts) e do painel
 * (apps/admin/src/routeFrequency.ts), usada aqui para mostrar as próximas visitas antes de incluir o cliente.
 */
export const DAYS_INTERVAL = { min: 2, max: 90, initial: 10 }
export const WEEKS_SKIPPED = { min: 1, max: 12, initial: 2 }

/** Ordem dos dias na tela: segunda a domingo. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]
export const weekdayShort = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
export const weekdayName = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']

const DAY_MS = 86_400_000
const asDate = (date: string) => new Date(`${date}T00:00:00Z`)
export const weekdayOf = (date: string) => asDate(date).getUTCDay()
const daysBetween = (from: string, to: string) => Math.round((asDate(to).getTime() - asDate(from).getTime()) / DAY_MS)
/** Ocorrência do dia da semana no mês (1ª a 4ª); a 5ª conta como "última". */
const weekOfMonth = (date: string) => Math.min(Math.ceil(Number(date.slice(8, 10)) / 7), 5)
const isLastOfMonth = (date: string) => asDate(date).getUTCMonth() !== asDate(addDays(date, 7)).getUTCMonth()

/** "ter 22/12" */
export const shortDay = (date: string) => `${weekdayShort[weekdayOf(date)]!.toLowerCase()} ${date.slice(8, 10)}/${date.slice(5, 7)}`

/** De X em X dias que cai no domingo passa para a segunda (próximo dia útil); a série continua contando do domingo. */
export function fallsOn(weekday: number, f: Frequency, date: string) {
  if (f.type === 'SEMANAL') return weekdayOf(date) === weekday
  if (!f.startDate || date < f.startDate) return false
  const days = daysBetween(f.startDate, date)
  if (f.type === 'DIAS') {
    const inSeries = (d: string) => d >= f.startDate! && daysBetween(f.startDate!, d) % (f.interval ?? 1) === 0
    const day = weekdayOf(date)
    return day !== 0 && (inSeries(date) || (day === 1 && inSeries(addDays(date, -1))))
  }
  if (weekdayOf(date) !== weekday) return false
  if (f.type === 'QUINZENAL') return (days / 7) % 2 === 0
  if (f.type === 'SEMANAS') return (days / 7) % ((f.interval ?? 0) + 1) === 0
  const week = weekOfMonth(f.startDate)
  return week === 5 ? isLastOfMonth(date) : weekOfMonth(date) === week
}

/** Próximas visitas a partir de `from` (inclusive). */
export function nextVisits(weekday: number, f: Frequency, from: string, count = 4) {
  const dates: string[] = []
  for (let date = from, i = 0; dates.length < count && i < 400; date = addDays(date, 1), i++) {
    if (fallsOn(weekday, f, date)) dates.push(date)
  }
  return dates
}

/** Próximas ocorrências do dia da semana a partir de `from` (inclusive): opções para a primeira visita. */
export function upcomingWeekdays(weekday: number, from: string, count = 8) {
  let first = from
  while (weekdayOf(first) !== weekday) first = addDays(first, 1)
  return Array.from({ length: count }, (_, i) => addDays(first, i * 7))
}

export function weekOfMonthLabel(weekday: number, startDate: string) {
  const week = weekOfMonth(startDate)
  return `${week === 5 ? 'última' : `${week}ª`} ${weekdayName[weekday]} do mês`
}

export function frequencyLabel(weekday: number, f: Frequency) {
  if (f.type === 'SEMANAL') return 'Semanal'
  if (f.type === 'QUINZENAL') return 'Quinzenal'
  if (f.type === 'MENSAL') return f.startDate ? `Mensal, toda ${weekOfMonthLabel(weekday, f.startDate)}` : 'Mensal'
  if (f.type === 'DIAS') return `De ${f.interval ?? '?'} em ${f.interval ?? '?'} dias`
  return `Pulando ${f.interval ?? '?'} ${f.interval === 1 ? 'semana' : 'semanas'}`
}

/** O que falta para o intervalo valer, ou null se está completo. */
export function intervalError(type: FrequencyType, interval: number | null) {
  if (type === 'DIAS' && (interval == null || interval < DAYS_INTERVAL.min || interval > DAYS_INTERVAL.max)) {
    return `O intervalo vai de ${DAYS_INTERVAL.min} a ${DAYS_INTERVAL.max} dias.`
  }
  if (type === 'SEMANAS' && (interval == null || interval < WEEKS_SKIPPED.min || interval > WEEKS_SKIPPED.max)) {
    return `Pule de ${WEEKS_SKIPPED.min} a ${WEEKS_SKIPPED.max} semanas.`
  }
  return null
}
