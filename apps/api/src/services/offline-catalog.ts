import { prisma, type Role } from '../db'
import { toDbDate, todayIn } from '../lib/dates'
import { located } from './clients'
import { clientScope } from './scope'
import { productRef } from './serializers'
import { getSettings } from './settings'

/**
 * O que o app do promotor guarda no celular para trabalhar sem internet, além do dia (GET /promotor/day): o catálogo de
 * produtos, o mix de cada cliente (para as fotos de depois e a ruptura) e os clientes das cidades dele (para o cliente
 * extra). Baixado poucas vezes por dia, então vem tudo numa chamada, só com os campos que o app usa.
 */
export async function offlineCatalog(user: { sub: string; role: Role }) {
  const settings = await getSettings(user.sub)
  const products = await prisma.product.findMany({ where: { active: true }, orderBy: { name: 'asc' } })
  const clients = settings.allowExtraVisits
    ? await prisma.client.findMany({
        where: { AND: [await clientScope(user), located, { active: true }] },
        select: { id: true, name: true, legalName: true, city: true, state: true, latitude: true, longitude: true, geofenceExempt: true },
        orderBy: { name: 'asc' },
      })
    : []

  // Mix dos clientes que o promotor pode atender: os do dia (cliente inativo no ERP também entra no roteiro) e os das
  // cidades dele. Agrupado no banco: uma linha por cliente, e não uma por produto
  const today = await prisma.visit.findMany({
    where: { promotorId: user.sub, date: toDbDate(todayIn()), status: { not: 'CANCELADA' } },
    select: { clientId: true },
  })
  const clientIds = [...new Set([...clients.map((c) => c.id), ...today.map((v) => v.clientId)])]
  const mix = clientIds.length
    ? await prisma.$queryRaw<{ clientId: string; products: string[] }[]>`
        SELECT cp."clientId", array_agg(cp."productId") AS products
        FROM "ClientProduct" cp
        JOIN "Product" p ON p."id" = cp."productId"
        WHERE p."active" AND cp."clientId" = ANY(${clientIds}::text[])
        GROUP BY cp."clientId"`
    : []

  return {
    generatedAt: new Date(),
    products: products.map((p) => ({ ...productRef(p), category: p.category })),
    /** Produtos que cada cliente compra (ids). Cliente fora da lista não tem mix cadastrado: vale o catálogo inteiro */
    mix: Object.fromEntries(mix.map((m) => [m.clientId, m.products])),
    clients,
  }
}
