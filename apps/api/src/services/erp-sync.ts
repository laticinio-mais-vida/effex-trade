import { prisma, type LocationSource, type Prisma } from '../db'
import { cityKey, UFS } from '../lib/cities'
import { toDbDate } from '../lib/dates'
import { badRequest, conflict } from '../lib/errors'
import { clientMatcher, erpOwnsLocation, samePoint, unlocated } from './clients'
import { syncErpMix } from './erp-mix'
import { normalizeSales, replaceSales, type ErpSalesInput } from './erp-sales'
import { cleanDocument } from './time-history'

/**
 * Sincronização dos clientes com o ERP. O computador da empresa lê a tabela CLIENTES da cópia do banco (pasta sync/)
 * e manda a lista inteira; aqui ela vira o cadastro de clientes:
 * - cliente com o mesmo código do ERP: atualiza só o que mudou (nome fantasia, razão social, cidade, UF e situação);
 * - cliente novo no ERP: vincula ao cadastro sem código de mesmo nome na cidade e UF (cadastrado antes à mão) ou cria;
 * - código que sumiu do ERP: o cliente fica inativo.
 * Localização: a do ERP entra e é atualizada enquanto ninguém a editar no painel (ou pela planilha); depois disso a
 * editada vale e a sincronização não a muda mais. Coordenada vazia no ERP não apaga a que o cliente já tem.
 * No mesmo pacote vêm as vendas dos últimos 2 meses, gravadas na mesma transação (src/services/erp-sales.ts), e com elas
 * o catálogo de produtos e o mix de cada cliente do ERP: o que ele comprou no período (src/services/erp-mix.ts).
 * Vendedor: cada cliente traz o vendedor dele no ERP (a carteira, que diz quem avalia as fotos do cliente) e o pacote
 * traz a lista de vendedores do ERP, trocada inteira a cada envio (o painel escolhe dela o vendedor de cada usuário).
 * Roteiros e visitas nunca são tocados.
 */

export type ErpClientInput = {
  erpId: number
  name?: string | null
  legalName?: string | null
  /** CPF/CNPJ do ERP */
  document?: string | null
  city?: string | null
  state?: string | null
  active: boolean
  latitude?: number | null
  longitude?: number | null
  /** Vendedor do cliente no ERP (CLIENTES.ID_VENDEDOR). Ausente (sincronização da versão anterior): fica o que o cliente tem */
  sellerErpId?: number | null
}

/** Vendedor do ERP (tabela VENDEDORES) */
export type ErpSellerInput = { erpId: number; name?: string | null; fullName?: string | null; active: boolean }

/** Acima desta fração dos clientes ativos do ERP ficando inativos de uma vez, pede confirmação (cópia do banco incompleta?). */
const MAX_INACTIVATED_SHARE = 0.3
/** A trava acima só vale a partir deste número de clientes ativos do ERP. */
const MIN_FOR_GUARD = 50
const CREATE_BATCH = 1000

let running = false

const clean = (value: string | null | undefined, max: number) => (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max) || null

type Row = {
  erpId: number
  name: string
  legalName: string | null
  /** CPF/CNPJ só com dígitos; null: o ERP não trouxe (ou veio inválido) e o cadastro mantém o que tem */
  document: string | null
  city: string | null
  cityKey: string | null
  state: string | null
  active: boolean
  latitude: number | null
  longitude: number | null
  /** undefined: o envio não trouxe o vendedor (sincronização da versão anterior) e o cliente fica com o que tem */
  sellerErpId: number | null | undefined
}
type Current = {
  id: string
  erpId: number | null
  name: string
  legalName: string | null
  document: string | null
  city: string | null
  state: string | null
  active: boolean
  latitude: number | null
  longitude: number | null
  locationSource: LocationSource | null
  erpSellerId: number | null
}

/** Coordenada utilizável: as duas, dentro dos limites e fora do (0, 0) que alguns cadastros gravam no lugar de vazio. */
function point(lat: number | null | undefined, lng: number | null | undefined) {
  if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return null
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null
  return { latitude: lat, longitude: lng }
}

const codes = (list: number[]) => `${list.slice(0, 10).join(', ')}${list.length > 10 ? '…' : ''}`

function normalize(clients: ErpClientInput[]) {
  const seen = new Set<number>()
  const invalidUf: number[] = []
  const invalidPoint: number[] = []
  const rows = clients.map((c): Row => {
    if (seen.has(c.erpId)) throw badRequest(`O código ${c.erpId} aparece duas vezes no envio.`, 'CODIGO_REPETIDO')
    seen.add(c.erpId)
    const legalName = clean(c.legalName, 200)
    const city = clean(c.city, 120)
    let state = clean(c.state, 20)?.toUpperCase() ?? null
    if (state && !(UFS as readonly string[]).includes(state)) {
      invalidUf.push(c.erpId)
      state = null
    }
    const p = point(c.latitude, c.longitude)
    if (!p && (c.latitude != null || c.longitude != null)) invalidPoint.push(c.erpId)
    return {
      erpId: c.erpId,
      name: clean(c.name, 200) ?? legalName ?? `Cliente ${c.erpId}`,
      legalName,
      document: cleanDocument(c.document),
      city,
      cityKey: city ? cityKey(city) : null,
      state,
      active: c.active,
      latitude: p?.latitude ?? null,
      longitude: p?.longitude ?? null,
      sellerErpId: c.sellerErpId,
    }
  })
  const warnings = [
    ...(invalidUf.length ? [`${invalidUf.length} cliente(s) com UF inválida no ERP ficaram sem UF (códigos ${codes(invalidUf)})`] : []),
    ...(invalidPoint.length ? [`${invalidPoint.length} cliente(s) com latitude/longitude inválida no ERP foram ignorados na localização (códigos ${codes(invalidPoint)})`] : []),
  ]
  return { rows, seen, warnings }
}

const fields = (r: Row) => ({
  name: r.name,
  legalName: r.legalName,
  city: r.city,
  cityKey: r.cityKey,
  state: r.state,
  active: r.active,
  ...(r.document ? { document: r.document } : {}),
  ...(r.sellerErpId !== undefined ? { erpSellerId: r.sellerErpId } : {}),
})

/** O que mudou no ERP desde a última sincronização, fora a localização (null: nada). */
function diff(c: Current, r: Row): Prisma.ClientUpdateInput | null {
  const data: Prisma.ClientUpdateInput = {}
  if (c.name !== r.name) data.name = r.name
  if (c.legalName !== r.legalName) data.legalName = r.legalName
  if (c.city !== r.city) Object.assign(data, { city: r.city, cityKey: r.cityKey })
  if (c.state !== r.state) data.state = r.state
  // O documento do ERP vale quando vem; vazio no ERP não apaga o que foi preenchido no painel
  if (r.document && c.document !== r.document) data.document = r.document
  if (r.sellerErpId !== undefined && c.erpSellerId !== r.sellerErpId) data.erpSellerId = r.sellerErpId
  if (c.active !== r.active) data.active = r.active
  return Object.keys(data).length ? data : null
}

/** Localização do ERP para o cliente, se a dele ainda não é do painel (null: nada a mudar). */
function erpLocation(c: Pick<Current, 'latitude' | 'longitude' | 'locationSource'>, r: Row) {
  if (r.latitude == null || r.longitude == null || !erpOwnsLocation(c)) return null
  if (c.locationSource === 'ERP' && samePoint(c, r)) return null
  return { latitude: r.latitude, longitude: r.longitude, locationSource: 'ERP' as const }
}

type SyncInput = {
  clients: ErpClientInput[]
  sales?: ErpSalesInput | null
  /** Sem a lista (a leitura falhou no computador, ou a sincronização é da versão anterior), fica a do envio anterior */
  sellers?: ErpSellerInput[] | null
  sourceModifiedAt?: Date | null
  force?: boolean
}

/** Vendedores do ERP sem código repetido; sem nome, fica "Vendedor <código>". */
function normalizeSellers(sellers: ErpSellerInput[]) {
  const seen = new Set<number>()
  return sellers.map((v) => {
    if (seen.has(v.erpId)) throw badRequest(`O vendedor ${v.erpId} aparece duas vezes no envio.`, 'VENDEDOR_REPETIDO')
    seen.add(v.erpId)
    return { id: v.erpId, name: clean(v.name, 120) ?? clean(v.fullName, 120) ?? `Vendedor ${v.erpId}`, fullName: clean(v.fullName, 200), active: v.active }
  })
}

export async function syncErpClients(input: SyncInput, meta: { sentAt: Date; ip?: string }) {
  if (running) throw conflict('Já existe uma sincronização em andamento. Tente de novo em instantes.', 'SINCRONIZACAO_EM_ANDAMENTO')
  running = true
  try {
    return await run(input, meta)
  } finally {
    running = false
  }
}

async function run(input: SyncInput, meta: { sentAt: Date; ip?: string }) {
  const last = await prisma.erpSync.findFirst({ where: { kind: 'CLIENTES' }, orderBy: { sentAt: 'desc' }, select: { sentAt: true } })
  if (last && meta.sentAt <= last.sentAt) {
    throw conflict('Este envio é igual ou mais antigo que o último recebido. Rode a sincronização de novo.', 'ENVIO_REPETIDO')
  }

  const { rows, seen, warnings } = normalize(input.clients)
  // Sem as vendas no pacote, ficam as guardadas no envio anterior
  const sales = input.sales ? normalizeSales(input.sales) : null
  const sellers = input.sellers ? normalizeSellers(input.sellers) : null
  const select = {
    id: true,
    erpId: true,
    name: true,
    legalName: true,
    document: true,
    city: true,
    state: true,
    active: true,
    latitude: true,
    longitude: true,
    locationSource: true,
    erpSellerId: true,
  }
  const [existing, unlinked] = await Promise.all([
    prisma.client.findMany({ where: { erpId: { not: null } }, select }),
    prisma.client.findMany({ where: { erpId: null }, select: { id: true, latitude: true, longitude: true, locationSource: true } }),
  ])
  const byErp = new Map(existing.map((c) => [c.erpId!, c]))
  const unlinkedById = new Map(unlinked.map((c) => [c.id, c]))
  const matcher = await clientMatcher({ erpId: null })
  const taken = new Set<string>()

  const updates: { id: string; data: Prisma.ClientUpdateInput }[] = []
  const creates: Prisma.ClientCreateManyInput[] = []
  let updated = 0
  let linked = 0
  let reactivated = 0
  let inactivated = 0
  let located = 0
  let keptManual = 0
  // Ativos primeiro: com dois códigos de mesmo nome na cidade, o cadastro que já existia fica com o ativo
  for (const row of [...rows].sort((a, b) => Number(b.active) - Number(a.active))) {
    const current = byErp.get(row.erpId)
    if (current) {
      const data = diff(current, row)
      const location = erpLocation(current, row)
      if (data) {
        updated++
        if (current.active !== row.active) row.active ? reactivated++ : inactivated++
      }
      if (location) located++
      else if (row.latitude != null && current.locationSource === 'PAINEL' && !samePoint(current, row)) keptManual++
      if (data || location) updates.push({ id: current.id, data: { ...data, ...location } })
      continue
    }
    const found = matcher.match({ name: row.name, legalName: row.legalName, city: row.city, state: row.state })
    if ('client' in found && !taken.has(found.client.id)) {
      taken.add(found.client.id)
      // Cadastrado antes no painel: a localização que ele já tem é do painel; sem ela, vale a do ERP
      const c = unlinkedById.get(found.client.id)!
      const location = c.latitude != null ? (c.locationSource ? {} : { locationSource: 'PAINEL' as const }) : (erpLocation(c, row) ?? {})
      if ('latitude' in location) located++
      updates.push({ id: found.client.id, data: { erpId: row.erpId, ...fields(row), ...location } })
      linked++
      continue
    }
    const location = row.latitude != null ? { latitude: row.latitude, longitude: row.longitude, locationSource: 'ERP' as const } : {}
    if (row.latitude != null) located++
    creates.push({ erpId: row.erpId, ...fields(row), ...location })
  }

  const absent = existing.filter((c) => c.active && !seen.has(c.erpId!))
  const activeBefore = existing.filter((c) => c.active).length
  const goingInactive = inactivated + absent.length
  if (!input.force && activeBefore >= MIN_FOR_GUARD && goingInactive > activeBefore * MAX_INACTIVATED_SHARE) {
    throw conflict(
      `${goingInactive} dos ${activeBefore} clientes ativos do ERP ficariam inativos de uma vez. Confira se a cópia do banco está completa; se estiver certo, rode a sincronização com --forcar.`,
      'MUITOS_INATIVADOS',
      { inactivated: goingInactive, active: activeBefore },
    )
  }

  const saved = await prisma.$transaction(
    async (tx) => {
      for (const u of updates) await tx.client.update({ where: { id: u.id }, data: u.data })
      for (let i = 0; i < creates.length; i += CREATE_BATCH) await tx.client.createMany({ data: creates.slice(i, i + CREATE_BATCH) })
      if (absent.length) await tx.client.updateMany({ where: { id: { in: absent.map((c) => c.id) } }, data: { active: false } })
      // Depois dos clientes: as vendas dos clientes novos já encontram o cadastro
      const salesResult = sales ? await replaceSales(tx, sales) : null
      // Sem as vendas no pacote, ficam o catálogo e o mix do envio anterior
      const mix = salesResult ? await syncErpMix(tx, salesResult.products) : null
      // A lista é pequena (uma linha por vendedor): troca inteira. Usuários e clientes guardam só o código
      if (sellers) {
        await tx.erpSeller.deleteMany({})
        if (sellers.length) await tx.erpSeller.createMany({ data: sellers })
      }
      const count = await tx.client.count({ where: { AND: [{ erpId: { not: null }, active: true }, unlocated] } })
      const withSeller = await tx.client.count({ where: { erpId: { not: null }, active: true, erpSellerId: { not: null } } })
      await tx.erpSync.create({
        data: {
          sentAt: meta.sentAt,
          sourceModifiedAt: input.sourceModifiedAt ?? null,
          total: rows.length,
          created: creates.length,
          updated,
          inactivated: goingInactive,
          reactivated,
          linked,
          located,
          unlocated: count,
          sales: salesResult?.total ?? null,
          salesFrom: sales ? toDbDate(sales.from) : null,
          salesTo: sales ? toDbDate(sales.to) : null,
          ip: meta.ip ?? null,
        },
      })
      return { unlocated: count, withSeller, sales: salesResult, mix }
    },
    { maxWait: 10_000, timeout: 120_000 },
  )

  const unknown = saved.sales?.unknownClients ?? []
  if (unknown.length) {
    warnings.push(`${saved.sales!.skipped} venda(s) de ${unknown.length} cliente(s) fora do cadastro de clientes ficaram de fora (códigos ${codes(unknown)})`)
  }
  if (sellers) {
    // Vendedor do cliente que não está na lista de vendedores do ERP: não aparece para escolher no cadastro do usuário
    const known = new Set(sellers.map((v) => v.id))
    const missing = [...new Set(rows.flatMap((r) => (r.active && r.sellerErpId != null && !known.has(r.sellerErpId) ? [r.sellerErpId] : [])))]
    if (missing.length) warnings.push(`${missing.length} vendedor(es) de clientes ativos não estão na tabela de vendedores do ERP (códigos ${codes(missing)})`)
  }
  const repeated = saved.mix?.products.repeated ?? []
  if (repeated.length) {
    warnings.push(`${repeated.length} produto(s) com código repetido no ERP ficaram no catálogo com o código interno junto (${repeated.slice(0, 10).join(', ')}${repeated.length > 10 ? '…' : ''})`)
  }

  return {
    total: rows.length,
    created: creates.length,
    updated,
    inactivated: goingInactive,
    reactivated,
    linked,
    /** Receberam a localização do ERP (novos ou atualizados) */
    located,
    /** A localização do ERP mudou, mas a editada no painel foi mantida */
    keptManual,
    unchanged: rows.length - creates.length - linked - updates.filter((u) => !('erpId' in u.data)).length,
    unlocated: saved.unlocated,
    /**
     * Vendedores do ERP guardados neste envio (null: o pacote veio sem a lista, e ficou a anterior) e clientes ativos do
     * ERP com vendedor depois do envio
     */
    sellers: sellers && { total: sellers.length, active: sellers.filter((v) => v.active).length, clients: saved.withSeller },
    /** Vendas guardadas (null: o pacote veio sem as vendas, e ficaram as do envio anterior) */
    sales: saved.sales && {
      from: saved.sales.from,
      to: saved.sales.to,
      total: saved.sales.total,
      clients: saved.sales.clients,
      items: saved.sales.items,
      skipped: saved.sales.skipped,
    },
    /** Mix dos clientes do ERP depois do envio (null: o pacote veio sem as vendas, e ficou o mix anterior) */
    mix: saved.mix && {
      /** Clientes do ERP com algum produto no mix, e o total de pares cliente x produto */
      clients: saved.mix.clients,
      rows: saved.mix.rows,
      /** Pares que entraram e que saíram neste envio */
      added: saved.mix.added,
      removed: saved.mix.removed,
      products: { total: saved.mix.products.total, created: saved.mix.products.created, updated: saved.mix.products.updated, linked: saved.mix.products.linked },
    },
    warnings,
  }
}
