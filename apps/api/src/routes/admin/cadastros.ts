import bcrypt from 'bcryptjs'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { requireRole, type AuthUser } from '../../auth'
import { isUniqueViolation, prisma, Prisma, Role, TaskRecurrence, VisitModule } from '../../db'
import { cityKey, UFS, zCity, zUf } from '../../lib/cities'
import { fromDbDate, toDbDate, todayIn } from '../../lib/dates'
import { badRequest, conflict, notFound } from '../../lib/errors'
import { parse, zDate, zId, zIdParam, zLat, zLng, zPage, zQueryBool } from '../../lib/validate'
import { clientMatcher, clientSearch, erpActive, erpFieldChanges, located, panelLocation, unlocated, withCityKey } from '../../services/clients'
import { clientSales, salesPeriod } from '../../services/erp-sales'
import { listPermissionTypes } from '../../services/permissions'
import { frequencyColumns, serializeFrequency, zFrequency } from '../../services/route-frequency'
import { dayRuleFor, dayRulesOf, routeRulesContext, saveDayRules, zDayRules, type DayRules } from '../../services/route-rules'
import { listRouteSkips, skipRouteDate, undoRouteSkip } from '../../services/route-skips'
import { distanceMatrix } from '../../services/routing'
import { listScheduled, SCHEDULE_DAYS_AHEAD } from '../../services/scheduled-visits'
import { DEFAULT_MODULES, zModules } from '../../services/visit-structure'
import { areaWhere, assertAdmin, clientScope, inAreas, loadAreas, promotorScope } from '../../services/scope'
import { serializeAddress, serializeClient, serializeUser } from '../../services/serializers'
import { photoTypeLabels } from '../../services/settings'
import { lockPromotorDay, planRouteDay, syncTodayWithRoute } from '../../services/workdays'

const userSelect = {
  id: true,
  name: true,
  login: true,
  email: true,
  phone: true,
  role: true,
  active: true,
  supervisorId: true,
  createdAt: true,
  areas: { select: { state: true, city: true }, orderBy: [{ state: 'asc' }, { city: 'asc' }] },
  addressZip: true,
  addressStreet: true,
  addressNumber: true,
  addressComplement: true,
  addressDistrict: true,
  addressCity: true,
  addressState: true,
  addressLat: true,
  addressLng: true,
  erpSellerId: true,
} satisfies Prisma.UserSelect

const zLogin = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,40}$/, 'use de 3 a 40 caracteres: letras, números, ponto, hífen ou sublinhado')

/** Cidade atendida; sem cidade = a UF inteira. */
const zArea = z.object({ state: zUf, city: zCity.nullish() })

/** Texto opcional do endereço: sem espaços sobrando; vazio vira null. */
const zAddressText = (max: number) =>
  z
    .string()
    .transform((v) => v.replace(/\s+/g, ' ').trim())
    .pipe(z.string().max(max))
    .transform((v) => v || null)
    .nullish()

/**
 * Endereço do promotor, tudo opcional. O CEP aceita pontuação e guarda só os dígitos. A latitude e a longitude são onde
 * fica a casa no mapa (com ela, o km do dia soma a ida e a volta de casa).
 */
const zAddress = z
  .object({
    zip: z
      .string()
      .transform((v) => v.replace(/\D/g, ''))
      .refine((v) => v === '' || v.length === 8, 'o CEP tem 8 dígitos')
      .transform((v) => v || null)
      .nullish(),
    street: zAddressText(200),
    number: zAddressText(20),
    complement: zAddressText(120),
    district: zAddressText(120),
    city: zAddressText(120),
    state: z
      .string()
      .trim()
      .toUpperCase()
      .refine((v) => v === '' || (UFS as readonly string[]).includes(v), 'UF inválida')
      .transform((v) => v || null)
      .nullish(),
    latitude: zLat.nullish(),
    longitude: zLng.nullish(),
  })
  .refine((a) => (a.latitude == null) === (a.longitude == null), 'Informe a latitude e a longitude da casa juntas.')

/** Colunas do endereço. Sem endereço (null) apaga todas, a casa no mapa junto. */
function addressData(address: z.infer<typeof zAddress> | null | undefined) {
  return {
    addressZip: address?.zip ?? null,
    addressStreet: address?.street ?? null,
    addressNumber: address?.number ?? null,
    addressComplement: address?.complement ?? null,
    addressDistrict: address?.district ?? null,
    addressCity: address?.city ?? null,
    addressState: address?.state ?? null,
    addressLat: address?.latitude ?? null,
    addressLng: address?.longitude ?? null,
  }
}

const userCreate = z.object({
  name: z.string().trim().min(2).max(120),
  login: zLogin,
  password: z.string().min(6, 'a senha precisa ter ao menos 6 caracteres'),
  role: z.enum(Role),
  email: z.email().nullish(),
  phone: z.string().trim().max(30).nullish(),
  supervisorId: zId.nullish(),
  areas: z.array(zArea).max(200).optional(),
  /** Só do promotor: nos outros perfis é ignorado. Na edição, mandar troca o endereço inteiro; null apaga */
  address: zAddress.nullish(),
  /** Só do vendedor: qual vendedor do ERP ele é (VENDEDORES.ID_VENDEDOR). Nos outros perfis fica vazio; null desliga */
  erpSellerId: z.number().int().positive().max(2_147_483_647).nullish(),
})
const userUpdate = userCreate.partial().extend({ active: z.boolean().optional() })

/** Sem repetição; a UF inteira cobre as cidades dela. */
function normalizeAreas(areas: z.infer<typeof zArea>[]) {
  const wholeUf = new Set(areas.filter((a) => !a.city).map((a) => a.state))
  const seen = new Set<string>()
  return areas.flatMap((a) => {
    const key = `${a.state}|${a.city ? cityKey(a.city) : ''}`
    if ((a.city && wholeUf.has(a.state)) || seen.has(key)) return []
    seen.add(key)
    return [{ state: a.state, city: a.city ?? null }]
  })
}

/** CPF (11) ou CNPJ (14 dígitos); aceita pontuação, guarda só os dígitos. Vazio apaga. */
const zDocument = z
  .string()
  .trim()
  .transform((v) => v.replace(/\D/g, ''))
  .refine((v) => v === '' || v.length === 11 || v.length === 14, 'CPF deve ter 11 dígitos e CNPJ, 14')
  .transform((v) => v || null)

/** Cadastro do cliente: nome fantasia, razão social, CPF/CNPJ, cidade, UF e localização. */
const clientFields = {
  name: z.string().trim().min(2, 'informe o nome fantasia').max(200),
  legalName: z.string().trim().max(200).nullish(),
  document: zDocument.nullish(),
  city: zCity,
  state: zUf,
  latitude: zLat.optional(),
  longitude: zLng.optional(),
  active: z.boolean().optional(),
  /** Dispensa da cerca eletrônica: check-in e check-out neste cliente de qualquer lugar */
  geofenceExempt: z.boolean().optional(),
}

/** Liga ou desliga a dispensa da cerca do cliente, guardando quem mudou e quando (só quando muda). */
function geofenceExemptData(current: boolean, next: boolean | undefined, userId: string) {
  if (next === undefined || next === current) return {}
  return { geofenceExempt: next, geofenceExemptById: userId, geofenceExemptAt: new Date() }
}

const clientExemptInclude = { geofenceExemptBy: { select: { name: true } } } satisfies Prisma.ClientInclude

function assertCoordinates(body: { latitude?: number | null; longitude?: number | null }) {
  if ((body.latitude == null) !== (body.longitude == null)) throw badRequest('Informe a latitude e a longitude juntas.')
}

/** Linha da planilha de clientes. Coordenadas vazias mantêm as atuais. */
const importRow = z.object({
  line: z.number().int().optional(),
  id: zId.nullish(),
  name: z.string().trim().max(200).nullish(),
  legalName: z.string().trim().max(200).nullish(),
  /** Vazio mantém o atual */
  document: zDocument.nullish(),
  city: zCity.nullish(),
  state: zUf.nullish(),
  latitude: zLat.nullish(),
  longitude: zLng.nullish(),
})

const taskBody = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(2000).nullish(),
  clientId: zId.nullish(),
  promotorId: zId.nullish(),
  startDate: zDate,
  /** Sem data de fim: vale até ser desativada */
  endDate: zDate.nullish(),
  recurrence: z.enum(TaskRecurrence).default('TODA_VISITA'),
  requiresPhoto: z.boolean().default(true),
  required: z.boolean().default(false),
  active: z.boolean().optional(),
})

async function assertSupervisor(id: string | null | undefined) {
  if (!id) return
  const sup = await prisma.user.findUnique({ where: { id } })
  if (!sup || sup.role !== 'SUPERVISOR') throw badRequest('O supervisor informado não existe ou não tem perfil de supervisor.')
}

/** Perfis com cidades: o administrador vê todos os clientes e o vendedor, os da carteira dele no ERP. */
const hasAreas = (role: Role) => role === 'PROMOTOR' || role === 'SUPERVISOR'

/** Promotor e supervisor só veem clientes das suas cidades: sem nenhuma, não veriam nenhum. */
function assertAreas(role: Role, areas: unknown[]) {
  if (hasAreas(role) && areas.length === 0) throw badRequest('Informe ao menos uma cidade (ou a UF inteira) atendida pelo usuário.', 'CIDADE_OBRIGATORIA')
}

/**
 * Vendedor do ERP escolhido para um usuário vendedor ativo: precisa estar na lista que veio do ERP e não pode estar ligado
 * a outro vendedor ativo (a carteira de fotos seria a mesma para os dois).
 */
async function assertErpSeller(erpSellerId: number, userId: string | null) {
  const seller = await prisma.erpSeller.findUnique({ where: { id: erpSellerId } })
  if (!seller) throw badRequest(`O vendedor ${erpSellerId} não está na lista de vendedores do ERP. Rode a sincronização com o ERP e tente de novo.`, 'VENDEDOR_ERP_INVALIDO')
  const other = await prisma.user.findFirst({
    where: { erpSellerId, role: 'VENDEDOR', active: true, ...(userId ? { id: { not: userId } } : {}) },
    select: { name: true },
  })
  if (other) throw conflict(`O vendedor ${seller.name} (código ${erpSellerId}) do ERP já está ligado ao usuário ${other.name}.`, 'VENDEDOR_ERP_EM_USO')
}

/** Nome dos vendedores do ERP ligados aos usuários (o código fica no usuário mesmo se o vendedor sair da lista do ERP). */
async function erpSellerNames(users: { erpSellerId: number | null }[]) {
  const ids = [...new Set(users.flatMap((u) => (u.erpSellerId != null ? [u.erpSellerId] : [])))]
  if (!ids.length) return new Map<number, { erpId: number; name: string; active: boolean }>()
  const sellers = await prisma.erpSeller.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, active: true } })
  return new Map(sellers.map((v) => [v.id, { erpId: v.id, name: v.name, active: v.active }]))
}

/** Usuário com o vendedor do ERP (null: sem vendedor, ou o código não está mais na lista do ERP: só fica o erpSellerId). */
const withErpSeller = <U extends { erpSellerId: number | null }>(u: U, names: Map<number, { erpId: number; name: string; active: boolean }>) => ({
  erpSellerId: u.erpSellerId,
  erpSeller: u.erpSellerId != null ? (names.get(u.erpSellerId) ?? null) : null,
})

export async function adminCadastrosRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireRole('ADMIN', 'SUPERVISOR'))

  /** Listas para selects do painel. */
  app.get('/lookups', async () => {
    const [users, reasons] = await Promise.all([
      prisma.user.findMany({ where: { active: true }, select: { id: true, name: true, role: true, supervisorId: true }, orderBy: { name: 'asc' } }),
      prisma.justificationReason.findMany({ orderBy: [{ position: 'asc' }, { label: 'asc' }] }),
    ])
    return {
      promotores: users.filter((u) => u.role === 'PROMOTOR'),
      vendedores: users.filter((u) => u.role === 'VENDEDOR'),
      supervisores: users.filter((u) => u.role === 'SUPERVISOR'),
      reasons,
      permissionTypes: listPermissionTypes(),
      photoTypes: Object.entries(photoTypeLabels).map(([value, label]) => ({ value, label })),
    }
  })

  // ---------------- Usuários ----------------
  app.get('/users', async (req) => {
    const q = parse(z.object({ role: z.enum(Role).optional(), search: z.string().trim().optional(), active: zQueryBool.optional() }), req.query)
    const users = await prisma.user.findMany({
      where: {
        ...(q.role ? { role: q.role } : {}),
        ...(q.active !== undefined ? { active: q.active } : {}),
        ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { login: { contains: q.search.toLowerCase() } }] } : {}),
      },
      select: { ...userSelect, supervisor: { select: { id: true, name: true } } },
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
    })
    // O endereço do promotor é dado pessoal: só o administrador (quem edita o cadastro) recebe
    const isAdmin = req.user.role === 'ADMIN'
    const names = await erpSellerNames(users)
    return users.map((u) => ({ ...serializeUser(u), ...withErpSeller(u, names), supervisor: u.supervisor, ...(isAdmin ? { address: serializeAddress(u) } : {}) }))
  })

  /**
   * Vendedores do ERP, para escolher qual deles o usuário vendedor é: quantos clientes ativos cada um tem na carteira e o
   * usuário ativo já ligado a ele.
   */
  app.get('/erp-sellers', async () => {
    const [sellers, counts, users] = await Promise.all([
      prisma.erpSeller.findMany({ orderBy: { name: 'asc' } }),
      prisma.client.groupBy({ by: ['erpSellerId'], where: { active: true, erpSellerId: { not: null } }, _count: { _all: true } }),
      prisma.user.findMany({ where: { role: 'VENDEDOR', active: true, erpSellerId: { not: null } }, select: { id: true, name: true, erpSellerId: true } }),
    ])
    const clients = new Map(counts.map((c) => [c.erpSellerId!, c._count._all]))
    const userOf = new Map(users.map((u) => [u.erpSellerId!, { id: u.id, name: u.name }]))
    return sellers.map((v) => ({ erpId: v.id, name: v.name, fullName: v.fullName, active: v.active, clients: clients.get(v.id) ?? 0, user: userOf.get(v.id) ?? null }))
  })

  app.post('/users', async (req) => {
    assertAdmin(req.user)
    const { password, areas: input, address, erpSellerId: sellerInput, ...body } = parse(userCreate, req.body)
    await assertSupervisor(body.supervisorId)
    const areas = hasAreas(body.role) ? normalizeAreas(input ?? []) : []
    assertAreas(body.role, areas)
    const erpSellerId = body.role === 'VENDEDOR' ? (sellerInput ?? null) : null
    if (erpSellerId != null) await assertErpSeller(erpSellerId, null)
    try {
      const user = await prisma.user.create({
        data: {
          ...body,
          ...(body.role === 'PROMOTOR' ? addressData(address) : {}),
          erpSellerId,
          passwordHash: await bcrypt.hash(password, 10),
          areas: { create: areas },
        },
        select: userSelect,
      })
      return { ...serializeUser(user), ...withErpSeller(user, await erpSellerNames([user])), address: serializeAddress(user) }
    } catch (e) {
      if (isUniqueViolation(e)) throw conflict('Já existe um usuário com este login.')
      throw e
    }
  })

  app.patch('/users/:id', async (req) => {
    assertAdmin(req.user)
    const { id } = parse(zIdParam, req.params)
    const body = parse(userUpdate, req.body)
    await assertSupervisor(body.supervisorId)
    const current = await prisma.user.findUnique({
      where: { id },
      select: { role: true, active: true, erpSellerId: true, areas: { select: { state: true, city: true } } },
    })
    if (!current) throw notFound('Usuário')
    const { password, areas: input, address, erpSellerId: sellerInput, ...data } = body
    const role = data.role ?? current.role
    const areas = !hasAreas(role) ? [] : input ? normalizeAreas(input) : current.areas
    assertAreas(role, areas)
    // Sem mandar o vendedor do ERP, o vendedor fica com o atual; quem deixa de ser vendedor perde a ligação
    const erpSellerId = role !== 'VENDEDOR' ? null : sellerInput !== undefined ? sellerInput : current.erpSellerId
    const active = data.active ?? current.active
    // Confere ao ligar, trocar, virar vendedor ou reativar (outro vendedor ativo pode ter ficado com o código nesse meio tempo)
    if (erpSellerId != null && active && (erpSellerId !== current.erpSellerId || current.role !== 'VENDEDOR' || !current.active)) {
      await assertErpSeller(erpSellerId, id)
    }
    try {
      const user = await prisma.user.update({
        where: { id },
        data: {
          ...data,
          ...(password ? { passwordHash: await bcrypt.hash(password, 10) } : {}),
          ...(input || !hasAreas(role) ? { areas: { deleteMany: {}, create: areas } } : {}),
          // Sem mandar o endereço, o promotor fica com o atual; quem deixa de ser promotor perde o endereço
          ...(role !== 'PROMOTOR' ? addressData(null) : address !== undefined ? addressData(address) : {}),
          erpSellerId,
        },
        select: userSelect,
      })
      return { ...serializeUser(user), ...withErpSeller(user, await erpSellerNames([user])), address: serializeAddress(user) }
    } catch (e) {
      if (isUniqueViolation(e)) throw conflict('Já existe um usuário com este login.')
      throw e
    }
  })

  // ---------------- Clientes ----------------
  /** Cidades com clientes cadastrados (para escolher as cidades dos usuários e filtrar a lista). */
  app.get('/client-cities', async (req) => {
    const groups = await prisma.client.groupBy({
      by: ['state', 'cityKey', 'city'],
      where: { AND: [await clientScope(req.user), { state: { not: null }, cityKey: { not: null } }] },
      _count: { _all: true },
    })
    // Grafias diferentes da mesma cidade ("Vitória" e "VITORIA") viram uma só, com a grafia mais usada
    const cities = new Map<string, { state: string; city: string; clients: number; top: number }>()
    for (const g of groups) {
      const key = `${g.state}|${g.cityKey}`
      const entry = cities.get(key) ?? { state: g.state!, city: g.city!, clients: 0, top: 0 }
      entry.clients += g._count._all
      if (g._count._all > entry.top) Object.assign(entry, { city: g.city!, top: g._count._all })
      cities.set(key, entry)
    }
    return [...cities.values()]
      .map(({ state, city, clients }) => ({ state, city, clients }))
      .sort((a, b) => a.state.localeCompare(b.state) || a.city.localeCompare(b.city, 'pt-BR'))
  })

  const clientQuery = z.object({
    search: z.string().trim().optional(),
    state: zUf.optional(),
    city: zCity.optional(),
    /** true: só com localização; false: só sem localização */
    located: zQueryBool.optional(),
    /** Só os clientes das cidades deste promotor (roteiro) */
    promotorId: zId.optional(),
    active: zQueryBool.optional(),
    /** true: só os dispensados da cerca eletrônica */
    geofenceExempt: zQueryBool.optional(),
  })

  const clientWhere = async (user: AuthUser, q: z.infer<typeof clientQuery>): Promise<Prisma.ClientWhereInput> => {
    let promotorArea: Prisma.ClientWhereInput = {}
    if (q.promotorId) {
      const promotor = await prisma.user.findFirst({ where: { id: q.promotorId, ...promotorScope(user) }, select: { id: true } })
      if (!promotor) throw notFound('Promotor')
      promotorArea = areaWhere(await loadAreas(promotor.id))
    }
    return {
      AND: [
        await clientScope(user),
        promotorArea,
        q.state ? { state: q.state } : {},
        q.city ? { cityKey: cityKey(q.city) } : {},
        q.located === true ? located : q.located === false ? unlocated : {},
        q.active !== undefined ? { active: q.active } : {},
        q.geofenceExempt !== undefined ? { geofenceExempt: q.geofenceExempt } : {},
        q.search ? clientSearch(q.search) : {},
      ],
    }
  }

  app.get('/clients', async (req) => {
    const q = parse(clientQuery.extend(zPage), req.query)
    const where = await clientWhere(req.user, q)
    const [total, missingLocation, clients] = await Promise.all([
      prisma.client.count({ where }),
      prisma.client.count({ where: { AND: [await clientScope(req.user), unlocated, { active: true }] } }),
      prisma.client.findMany({ where, include: clientExemptInclude, orderBy: { name: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    ])
    return { total, page: q.page, pageSize: q.pageSize, missingLocation, items: clients.map(serializeClient) }
  })

  /** Todos os clientes do filtro, para baixar a planilha (e preencher a localização). */
  app.get('/clients/export', async (req) => {
    const where = await clientWhere(req.user, parse(clientQuery, req.query))
    const clients = await prisma.client.findMany({ where, orderBy: [{ state: 'asc' }, { city: 'asc' }, { name: 'asc' }] })
    return clients.map(serializeClient)
  })

  /** Última sincronização com o ERP (pasta sync/ no computador da empresa) e o período das vendas guardadas. */
  app.get('/clients/sync-status', async () => {
    const [last, fromErp, sales] = await Promise.all([
      prisma.erpSync.findFirst({ where: { kind: 'CLIENTES' }, orderBy: { receivedAt: 'desc' } }),
      erpActive(),
      salesPeriod(),
    ])
    return {
      erpActive: fromErp,
      last: last && {
        at: last.receivedAt,
        sourceModifiedAt: last.sourceModifiedAt,
        total: last.total,
        created: last.created,
        updated: last.updated,
        inactivated: last.inactivated,
        reactivated: last.reactivated,
        linked: last.linked,
        located: last.located,
        unlocated: last.unlocated,
      },
      sales,
    }
  })

  /** Vendas do cliente nos últimos 2 meses, vindas do ERP com a sincronização (só leitura). */
  app.get('/clients/:id/sales', async (req) => {
    const { id } = parse(zIdParam, req.params)
    const client = await prisma.client.findFirst({ where: { AND: [{ id }, await clientScope(req.user)] }, select: { id: true } })
    if (!client) throw notFound('Cliente')
    return clientSales(client.id)
  })

  app.post('/clients', async (req) => {
    assertAdmin(req.user)
    if (await erpActive()) throw conflict('Os clientes vêm do ERP: cadastre o cliente no ERP e rode a sincronização.', 'CLIENTE_PELO_ERP')
    const { geofenceExempt, ...body } = parse(z.object(clientFields), req.body)
    assertCoordinates(body)
    const data = { ...body, ...panelLocation({}, body), ...geofenceExemptData(false, geofenceExempt, req.user.sub) }
    return serializeClient(await prisma.client.create({ data: withCityKey(data), include: clientExemptInclude }))
  })

  app.patch('/clients/:id', async (req) => {
    const { id } = parse(zIdParam, req.params)
    const body = parse(z.object(clientFields).partial(), req.body)
    assertCoordinates(body)
    const client = await prisma.client.findFirst({ where: { AND: [{ id }, await clientScope(req.user)] } })
    if (!client) throw notFound('Cliente')
    if (client.erpId != null) {
      const changed = erpFieldChanges(client, body)
      if (changed.length) {
        throw conflict(
          `Nome, razão social, cidade, UF e situação deste cliente vêm do ERP (código ${client.erpId}). Altere no ERP e rode a sincronização.`,
          'CAMPO_DO_ERP',
          { fields: changed },
        )
      }
    }
    // Cliente do ERP: só a localização e a dispensa da cerca mudam aqui (e a localização mudada a sincronização não muda mais)
    const { latitude: _lat, longitude: _lng, geofenceExempt, document, ...fields } = body
    const data = {
      ...(client.erpId != null ? {} : fields),
      // O CPF/CNPJ não vem do ERP: pode ser preenchido aqui mesmo nos clientes do ERP
      ...(document !== undefined ? { document } : {}),
      ...panelLocation(client, body),
      ...geofenceExemptData(client.geofenceExempt, geofenceExempt, req.user.sub),
    }
    return serializeClient(await prisma.client.update({ where: { id }, data: withCityKey(data), include: clientExemptInclude }))
  })

  /**
   * Importação da planilha de clientes. A linha com id (planilha baixada do painel) altera aquele cliente; sem id,
   * o cliente é procurado pelo nome fantasia (ou razão social) na cidade e UF, e é cadastrado se não existir.
   * Latitude e longitude vazias mantêm a localização atual. Nos clientes do ERP só a localização é importada, e,
   * depois da primeira sincronização, linha sem cliente correspondente não cria cadastro.
   */
  app.post('/clients/import', async (req) => {
    assertAdmin(req.user)
    const body = parse(z.object({ clients: z.array(importRow).min(1).max(5000) }), req.body)
    const matcher = await clientMatcher()
    const fromErp = await erpActive()
    let created = 0
    let updated = 0
    let withLocation = 0
    const problems: { line: number; message: string }[] = []
    for (const [i, row] of body.clients.entries()) {
      const line = row.line ?? i + 2
      if ((row.latitude == null) !== (row.longitude == null)) {
        problems.push({ line, message: 'latitude e longitude precisam vir juntas' })
        continue
      }
      const coords = row.latitude != null && row.longitude != null ? { latitude: row.latitude, longitude: row.longitude } : {}
      const found = matcher.match(row)
      if ('error' in found && found.error !== 'NAO_ENCONTRADO') {
        problems.push({
          line,
          message:
            found.error === 'AMBIGUO'
              ? `há mais de um cliente "${row.name || row.legalName}" em ${row.city} - ${row.state}: use a coluna id (baixe a planilha do painel)`
              : 'informe o id ou o nome fantasia (ou a razão social), a cidade e a UF',
        })
        continue
      }
      if ('error' in found && row.id) {
        problems.push({ line, message: `cliente de id ${row.id} não existe` })
        continue
      }
      if ('error' in found && fromErp) {
        problems.push({ line, message: `cliente "${row.name || row.legalName}" não está no ERP: cadastre no ERP e rode a sincronização` })
        continue
      }
      // Localização igual à atual não muda nada; diferente passa a ser do painel (a sincronização não muda mais)
      const location = panelLocation('client' in found ? found.client : {}, coords)
      // CPF/CNPJ vazio na planilha mantém o atual
      const documentData = row.document ? { document: row.document } : {}
      if ('client' in found && found.client.erpId != null) {
        // Cliente do ERP: nome, cidade e UF da planilha são ignorados (vêm da sincronização); só a localização e o CPF/CNPJ entram
        if (location.latitude == null && !row.document) continue
        matcher.add(await prisma.client.update({ where: { id: found.client.id }, data: { ...location, ...documentData } }))
        updated++
        if (location.latitude != null) withLocation++
        continue
      }
      const names = { ...(row.name ? { name: row.name } : {}), ...(row.legalName ? { legalName: row.legalName } : {}) }
      const place = { ...(row.city ? { city: row.city } : {}), ...(row.state ? { state: row.state } : {}) }
      const saved =
        'client' in found
          ? await prisma.client.update({ where: { id: found.client.id }, data: withCityKey({ ...names, ...place, ...documentData, ...location }) })
          : await prisma.client.create({ data: withCityKey({ name: (row.name || row.legalName)!, legalName: row.legalName || null, city: row.city!, state: row.state!, ...documentData, ...location }) })
      matcher.add(saved)
      if ('client' in found) updated++
      else created++
      if (location.latitude != null) withLocation++
    }
    return { created, updated, located: withLocation, problems }
  })

  // ---------------- Roteiro fixo ----------------
  app.get('/routes/:id', async (req) => {
    const { id } = parse(zIdParam, req.params)
    const promotor = await prisma.user.findFirst({ where: { id, ...promotorScope(req.user) }, select: { id: true, name: true } })
    if (!promotor) throw notFound('Promotor')
    const [items, areas, skips, scheduled, dayRules, rulesContext] = await Promise.all([
      prisma.routeItem.findMany({ where: { promotorId: id }, include: { client: true }, orderBy: [{ weekday: 'asc' }, { position: 'asc' }] }),
      loadAreas(id),
      listRouteSkips(id),
      listScheduled(req.user, id),
      dayRulesOf(prisma, id),
      routeRulesContext(id),
    ])
    return {
      promotor: { ...promotor, areas },
      weekdays: Array.from({ length: 7 }, (_, weekday) => ({
        weekday,
        /** Botões do dia: cerca eletrônica, ordem do roteiro e almoço automático (ligado = a regra vale) */
        rules: dayRules[weekday]!,
        clients: items.filter((i) => i.weekday === weekday).map((i) => ({
          ...serializeClient(i.client),
          frequency: serializeFrequency(i),
          modules: i.modules,
          /** Botões do cliente neste dia: cerca eletrônica e ordem do roteiro */
          geofence: i.geofence,
          routeOrder: i.routeOrder,
          outsideArea: !inAreas(i.client, areas),
        })),
      })),
      /** O que as Regras do promotor dizem sobre os botões (raio da cerca, dias com ordem, hora do almoço automático) */
      rulesContext,
      /** Datas de hoje em diante em que o cliente foi tirado do roteiro só naquele dia */
      skips,
      /**
       * Visitas pontuais de hoje em diante: o cliente entra só numa data, fora do roteiro fixo. São gravadas e
       * desfeitas pelas rotas do supervisor (POST /supervisor/promotores/:id/scheduled-visits), que aceitam o admin.
       */
      scheduled,
      scheduleDaysAhead: SCHEDULE_DAYS_AHEAD,
    }
  })

  type RouteDayInput = {
    weekday: number
    clientIds?: string[]
    items?: { clientId: string; frequency?: z.infer<typeof zFrequency>; modules?: VisitModule[]; geofence?: boolean; routeOrder?: boolean }[]
    rules?: DayRules
  }

  /**
   * Substitui o roteiro dos dias informados e leva a alteração ao dia de hoje do promotor (só nos clientes ainda
   * pendentes), numa transação só. Sem frequência (ou só clientIds), o cliente entra como semanal. Sem os botões do
   * cliente (cerca e ordem), ficam os que ele já tinha naquele dia (cliente novo no dia: ligados); sem os do dia, ficam os
   * gravados.
   */
  const replaceRouteDays = async (promotorId: string, input: RouteDayInput[]) => {
    const days = input.map((d) => ({
      weekday: d.weekday,
      rules: d.rules,
      items: d.items ?? (d.clientIds ?? []).map((clientId) => ({ clientId, frequency: undefined, modules: undefined, geofence: undefined, routeOrder: undefined })),
    }))
    if (days.some((d) => new Set(d.items.map((i) => i.clientId)).size !== d.items.length)) throw badRequest('Cliente repetido no roteiro do mesmo dia.')
    const ids = new Set(days.flatMap((d) => d.items.map((i) => i.clientId)))
    const [clients, areas] = await Promise.all([
      prisma.client.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true, state: true, cityKey: true, latitude: true, longitude: true } }),
      loadAreas(promotorId),
    ])
    if (clients.length !== ids.size) throw badRequest('Um ou mais clientes não existem.')
    const names = (list: typeof clients) => list.map((c) => c.name).join(', ')
    const unlocated = clients.filter((c) => c.latitude == null || c.longitude == null)
    if (unlocated.length) throw badRequest(`Sem localização cadastrada: ${names(unlocated)}. Preencha a latitude e a longitude em Clientes.`, 'CLIENTE_SEM_LOCALIZACAO')
    const outside = clients.filter((c) => !inAreas(c, areas))
    if (outside.length) throw badRequest(`Fora das cidades do promotor: ${names(outside)}. Tire do roteiro ou inclua a cidade no cadastro do promotor.`, 'CLIENTE_FORA_DA_AREA')
    const rows = days.map(({ weekday, items, rules }) => ({
      weekday,
      rules,
      data: items.map(({ clientId, frequency, modules, geofence, routeOrder }, i) => ({
        promotorId,
        clientId,
        weekday,
        position: i + 1,
        ...frequencyColumns(weekday, frequency, clients.find((c) => c.id === clientId)!.name),
        modules: modules ?? DEFAULT_MODULES,
        geofence,
        routeOrder,
      })),
    }))
    return prisma.$transaction(
      async (tx) => {
        await lockPromotorDay(tx, promotorId)
        const before = await planRouteDay(tx, promotorId, todayIn())
        const beforeDay = await dayRuleFor(tx, promotorId, toDbDate(todayIn()).getUTCDay())
        // Botões dos clientes que já estavam no dia, para quem veio sem eles
        const previous = await tx.routeItem.findMany({
          where: { promotorId, weekday: { in: rows.map((r) => r.weekday) } },
          select: { clientId: true, weekday: true, geofence: true, routeOrder: true },
        })
        for (const { weekday, data, rules } of rows) {
          const kept = (clientId: string) => previous.find((p) => p.weekday === weekday && p.clientId === clientId)
          await tx.routeItem.deleteMany({ where: { promotorId, weekday } })
          await tx.routeItem.createMany({
            data: data.map((d) => ({ ...d, geofence: d.geofence ?? kept(d.clientId)?.geofence ?? true, routeOrder: d.routeOrder ?? kept(d.clientId)?.routeOrder ?? true })),
          })
          if (rules) await saveDayRules(tx, promotorId, weekday, rules)
        }
        // Quem saiu do roteiro inteiro perde as datas puladas: se voltar depois, não some de um dia sem ninguém ver
        const remaining = await tx.routeItem.findMany({ where: { promotorId }, select: { clientId: true }, distinct: ['clientId'] })
        await tx.routeSkip.deleteMany({ where: { promotorId, date: { gte: toDbDate(todayIn()) }, clientId: { notIn: remaining.map((r) => r.clientId) } } })
        return syncTodayWithRoute(tx, promotorId, before, beforeDay)
      },
      { timeout: 30_000 },
    )
  }
  const zRouteDay = {
    clientIds: z.array(zId).max(100).optional(),
    items: z
      .array(z.object({ clientId: zId, frequency: zFrequency.optional(), modules: zModules.optional(), geofence: z.boolean().optional(), routeOrder: z.boolean().optional() }))
      .max(100)
      .optional(),
    /** Botões do dia (cerca, ordem, almoço automático); sem eles, ficam os gravados */
    rules: zDayRules.optional(),
  }

  app.put('/routes/:id', async (req) => {
    const { id } = parse(zIdParam, req.params)
    const body = parse(z.object({ days: z.array(z.object({ weekday: z.number().int().min(0).max(6), ...zRouteDay })).min(1).max(7) }), req.body)
    if (new Set(body.days.map((d) => d.weekday)).size !== body.days.length) throw badRequest('Dia da semana repetido.')
    const promotor = await prisma.user.findFirst({ where: { id, ...promotorScope(req.user) } })
    if (!promotor) throw notFound('Promotor')
    const today = await replaceRouteDays(id, body.days)
    return { ok: true, days: body.days.map((d) => ({ weekday: d.weekday, count: (d.items ?? d.clientIds ?? []).length })), today }
  })

  app.put('/routes/:id/:weekday', async (req) => {
    const params = parse(z.object({ id: zId, weekday: z.coerce.number().int().min(0).max(6) }), req.params)
    const body = parse(z.object(zRouteDay), req.body)
    const promotor = await prisma.user.findFirst({ where: { id: params.id, ...promotorScope(req.user) } })
    if (!promotor) throw notFound('Promotor')
    const today = await replaceRouteDays(params.id, [{ weekday: params.weekday, ...body }])
    return { ok: true, count: (body.items ?? body.clientIds ?? []).length, today }
  })

  /** Tira o cliente do roteiro numa única data (nas outras semanas ele continua); grava na hora. */
  app.post('/routes/:id/skips', async (req) => {
    const { id } = parse(zIdParam, req.params)
    const body = parse(z.object({ clientId: zId, date: zDate }), req.body)
    return skipRouteDate(req.user, id, body)
  })

  /** Desfaz a data pulada: o cliente volta ao roteiro nela. */
  app.delete('/routes/:id/skips/:skipId', async (req) => {
    const params = parse(z.object({ id: zId, skipId: zId }), req.params)
    return undoRouteSkip(req.user, params.id, params.skipId)
  })

  /** Distâncias entre os clientes de um dia (pelas ruas, se houver OSRM), para mostrar o deslocamento e sugerir a ordem. */
  app.post('/route-distances', async (req) => {
    const body = parse(z.object({ clientIds: z.array(zId).min(1).max(100) }), req.body)
    const clients = (await prisma.client.findMany({ where: { id: { in: [...new Set(body.clientIds)] }, ...located }, select: { id: true, latitude: true, longitude: true } })).map(
      (c) => ({ id: c.id, latitude: c.latitude!, longitude: c.longitude! }),
    )
    const { meters, source } = await distanceMatrix(clients)
    return { clientIds: clients.map((c) => c.id), meters: meters.map((row) => row.map(Math.round)), source }
  })

  // ---------------- Motivos de justificativa ----------------
  app.get('/reasons', async () => prisma.justificationReason.findMany({ orderBy: [{ position: 'asc' }, { label: 'asc' }] }))

  app.post('/reasons', async (req) => {
    assertAdmin(req.user)
    const body = parse(z.object({ label: z.string().trim().min(2).max(120), position: z.number().int().default(0) }), req.body)
    return prisma.justificationReason.create({ data: body })
  })

  app.patch('/reasons/:id', async (req) => {
    assertAdmin(req.user)
    const { id } = parse(zIdParam, req.params)
    const body = parse(z.object({ label: z.string().trim().min(2).max(120), position: z.number().int(), active: z.boolean() }).partial(), req.body)
    return prisma.justificationReason.update({ where: { id }, data: body })
  })

  // ---------------- Atividades extras ----------------
  app.get('/tasks', async (req) => {
    const q = parse(z.object({ active: zQueryBool.optional() }), req.query)
    const tasks = await prisma.task.findMany({
      where: q.active !== undefined ? { active: q.active } : {},
      include: {
        client: { select: { id: true, name: true, city: true } },
        promotor: { select: { id: true, name: true } },
        createdBy: { select: { id: true, name: true } },
        _count: { select: { photos: true, completions: true } },
      },
      orderBy: { createdAt: 'desc' },
    })
    return tasks.map((t) => ({
      ...t,
      startDate: fromDbDate(t.startDate),
      endDate: t.endDate ? fromDbDate(t.endDate) : null,
      photoCount: t._count.photos,
      completionCount: t._count.completions,
    }))
  })

  app.post('/tasks', async (req) => {
    const body = parse(taskBody, req.body)
    if (body.endDate && body.endDate < body.startDate) throw badRequest('A data final precisa ser igual ou posterior à inicial.')
    const task = await prisma.task.create({
      data: { ...body, startDate: toDbDate(body.startDate), endDate: body.endDate ? toDbDate(body.endDate) : null, createdById: req.user.sub },
    })
    return { ...task, startDate: body.startDate, endDate: body.endDate ?? null }
  })

  app.patch('/tasks/:id', async (req) => {
    const { id } = parse(zIdParam, req.params)
    const body = parse(taskBody.partial(), req.body)
    const current = await prisma.task.findUnique({ where: { id } })
    if (!current) throw notFound('Atividade extra')
    const start = body.startDate ?? fromDbDate(current.startDate)
    const end = body.endDate === undefined ? (current.endDate ? fromDbDate(current.endDate) : null) : body.endDate
    if (end && end < start) throw badRequest('A data final precisa ser igual ou posterior à inicial.')
    const task = await prisma.task.update({
      where: { id },
      data: {
        ...body,
        startDate: body.startDate ? toDbDate(body.startDate) : undefined,
        // null tira a data de fim; ausente mantém a atual
        endDate: body.endDate === undefined ? undefined : body.endDate ? toDbDate(body.endDate) : null,
      },
    })
    return { ...task, startDate: fromDbDate(task.startDate), endDate: task.endDate ? fromDbDate(task.endDate) : null }
  })
}
