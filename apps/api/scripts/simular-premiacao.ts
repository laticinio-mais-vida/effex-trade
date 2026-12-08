/**
 * Dados simulados para ver a aba Premiação, SÓ em banco de teste.
 *
 * Recria um mês inteiro (padrão: o mês anterior; aceita o mês corrente, só até ontem) para os promotores do seed, com visitas feitas, justificadas e não
 * feitas, fotos avaliadas (e algumas sem avaliação) e justificativas aceitas, recusadas e ainda pendentes. Os
 * promotores têm desempenhos diferentes para cair em faixas diferentes. As fotos reaproveitam uma imagem que já existe
 * no seed. Roda de novo sem problema: apaga o que simulou antes naquele mês.
 *
 * Uso: npm run simular-premiacao -- [--mes AAAA-MM] [--sem-pendentes] [--limpar]
 *   --sem-pendentes  deixa todas as justificativas avaliadas (o botão Fechar mês fica liberado)
 *   --limpar         só apaga as visitas do mês
 */
import { prisma } from '../src/db'
import { addDays, toDbDate, todayIn } from '../src/lib/dates'
import { monthRange, closedMonths, CLOSED_MONTHS_KEY } from '../src/services/justification-reviews'

const args = process.argv.slice(2)
const arg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const today = todayIn()
const prev = (() => {
  const [y, m] = today.split('-').map(Number) as [number, number]
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
})()
const month = arg('--mes') ?? prev
if (month > today.slice(0, 7)) throw new Error('Esse mês ainda não começou.')
// Mês corrente (para ver os cards do app): simula só os dias úteis até ontem

// Número pseudoaleatório repetível
let seed = 20261207
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296)

const full = monthRange(month)
// Mês corrente: mexe só nos dias até ontem (o dia de hoje do seed fica intacto)
const range = month === today.slice(0, 7) ? { gte: full.gte, lt: toDbDate(today) } : full
const promotores = await prisma.user.findMany({ where: { role: 'PROMOTOR', active: true }, orderBy: { login: 'asc' } })
const ids = promotores.map((p) => p.id)

// A imagem de exemplo vem de uma foto que já existe (pega antes de apagar o mês)
const sample = await prisma.photo.findFirstOrThrow({ select: { path: true } })

// Limpa o que já existia no mês (e a marca de mês fechado)
await prisma.premiacaoClosing.deleteMany({ where: { month } })
await prisma.visit.deleteMany({ where: { promotorId: { in: ids }, date: range } })
await prisma.workDay.deleteMany({ where: { promotorId: { in: ids }, date: range } })
const closed = (await closedMonths()).filter((m) => m !== month)
await prisma.setting.upsert({ where: { key: CLOSED_MONTHS_KEY }, create: { key: CLOSED_MONTHS_KEY, value: closed }, update: { value: closed } })
if (args.includes('--limpar')) {
  console.log(`Mês ${month} limpo.`)
  await prisma.$disconnect()
  process.exit(0)
}

const clients = await prisma.client.findMany({ where: { active: true }, take: 12, orderBy: { createdAt: 'asc' } })
const reasons = await prisma.justificationReason.findMany({ where: { active: true } })
const vendedor = await prisma.user.findFirstOrThrow({ where: { role: 'VENDEDOR' } })
const supervisor = await prisma.user.findFirstOrThrow({ where: { role: 'SUPERVISOR' } })
const admin = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } })

// Desempenho de cada promotor: chance de a visita ser feita / justificada, e de a foto ser aprovada
const profiles = [
  { done: 0.99, justified: 0.01, approved: 0.97, unevaluated: 0.01 }, // excelente
  { done: 0.88, justified: 0.08, approved: 0.86, unevaluated: 0.02 }, // médio
  { done: 0.72, justified: 0.14, approved: 0.7, unevaluated: 0.04 }, // fraco
  { done: 0.95, justified: 0.04, approved: 0.92, unevaluated: 0.02 },
]

const days: string[] = []
for (let d = `${month}-01`; d < `${addDays(`${month}-01`, 31).slice(0, 7) === month ? addDays(`${month}-01`, 31) : range.lt.toISOString().slice(0, 10)}`; d = addDays(d, 1)) {
  const wd = new Date(`${d}T12:00:00Z`).getUTCDay()
  if (wd !== 0 && wd !== 6 && d.startsWith(month) && d < today) days.push(d)
}

const pendingJustifications: string[] = []
let stats = { visits: 0, photos: 0, justified: 0 }

for (const [pi, promotor] of promotores.entries()) {
  const prof = profiles[pi % profiles.length]!
  for (const d of days) {
    const date = toDbDate(d)
    const wd = await prisma.workDay.create({ data: { promotorId: promotor.id, date, startedAt: new Date(`${d}T11:00:00Z`), endedAt: new Date(`${d}T20:00:00Z`), closedAt: new Date(`${d}T20:00:00Z`) } })
    for (let i = 0; i < 5; i++) {
      const client = clients[(pi * 3 + i + days.indexOf(d)) % clients.length]!
      const roll = rand()
      const status = roll < prof.done ? 'CONCLUIDA' : roll < prof.done + prof.justified ? 'JUSTIFICADA' : 'PENDENTE'
      const visit = await prisma.visit.create({
        data: {
          workDayId: wd.id,
          promotorId: promotor.id,
          clientId: client.id,
          date,
          position: i + 1,
          status,
          checkinAt: status === 'CONCLUIDA' ? new Date(`${d}T${String(12 + i).padStart(2, '0')}:00:00Z`) : null,
          checkoutAt: status === 'CONCLUIDA' ? new Date(`${d}T${String(12 + i).padStart(2, '0')}:40:00Z`) : null,
          ...(status === 'JUSTIFICADA'
            ? { justificationReasonId: reasons[Math.floor(rand() * reasons.length)]!.id, justificationText: 'Justificativa simulada para teste.', justifiedAt: new Date(`${d}T${String(12 + i).padStart(2, '0')}:30:00Z`) }
            : {}),
        },
      })
      stats.visits++
      if (status === 'JUSTIFICADA') {
        stats.justified++
        const r = rand()
        // Fora a fração pendente, metade é aceita e metade recusada (a recusada desconta)
        if (!args.includes('--sem-pendentes') && r < 0.2) pendingJustifications.push(visit.id)
        else await prisma.justificationReview.create({ data: { visitId: visit.id, decision: r < 0.6 ? 'ACEITA' : 'RECUSADA', decidedById: supervisor.id } })
      }
      if (status !== 'CONCLUIDA') continue
      for (const type of ['FACHADA', 'ANTES', 'DEPOIS'] as const) {
        const photo = await prisma.photo.create({ data: { visitId: visit.id, type, path: sample.path, takenAt: new Date(`${d}T${String(12 + i).padStart(2, '0')}:10:00Z`) } })
        stats.photos++
        const p = rand()
        if (p < prof.unevaluated) continue // ninguém avaliou
        const ok = rand() < prof.approved
        await prisma.photoAudit.create({ data: { photoId: photo.id, auditorId: vendedor.id, status: ok ? 'APROVADA' : 'REPROVADA', justification: ok ? null : 'Foto fora do padrão.' } })
        // Às vezes o supervisor ou o admin corrige o vendedor (vale o nível mais alto)
        if (!ok && rand() < 0.25) await prisma.photoAudit.create({ data: { photoId: photo.id, auditorId: supervisor.id, status: 'APROVADA' } })
        else if (ok && rand() < 0.03) await prisma.photoAudit.create({ data: { photoId: photo.id, auditorId: admin.id, status: 'REPROVADA', justification: 'Reprovada pelo administrador.' } })
      }
    }
  }
}

console.log(`Mês ${month} simulado para ${promotores.length} promotor(es): ${stats.visits} visitas, ${stats.photos} fotos, ${stats.justified} justificativas (${pendingJustifications.length} sem avaliação).`)
if (pendingJustifications.length) console.log('Avalie as pendentes em Justificativas para liberar o botão Fechar mês (ou rode de novo com --sem-pendentes).')
await prisma.$disconnect()
