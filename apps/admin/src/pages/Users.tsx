import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { MapContainer, Marker, TileLayer } from 'react-leaflet'
import { api } from '../api'
import { useAuth } from '../auth'
import { areaLabel, fmtCep, roleLabel, UFS } from '../format'
import { homeIcon } from '../mapIcons'
import { PickLocation, Recenter } from '../mapPick'
import type { Address, Area, ClientCity, ErpSeller, Role, User } from '../types'
import { Empty, ErrorBox, Field, Loading, Modal, PageHead, Segmented, useLookups } from '../ui'

type RoleFilter = Role | 'todos'
/** Campos de texto do endereço (a casa no mapa fica à parte) */
type AddressForm = Record<Exclude<keyof Address, 'latitude' | 'longitude'>, string>
type Point = { latitude: number; longitude: number }

/** Endereço do cadastro nos campos do formulário: vazio no lugar de null e CEP pontuado. */
function addressForm(a: Address | null | undefined): AddressForm {
  return {
    zip: fmtCep(a?.zip),
    street: a?.street ?? '',
    number: a?.number ?? '',
    complement: a?.complement ?? '',
    district: a?.district ?? '',
    city: a?.city ?? '',
    state: a?.state ?? '',
  }
}

const ROLES: Role[] = ['PROMOTOR', 'VENDEDOR', 'SUPERVISOR', 'ADMIN']
const newLabel: Record<Role, string> = { PROMOTOR: 'Novo promotor', VENDEDOR: 'Novo vendedor', SUPERVISOR: 'Novo supervisor', ADMIN: 'Novo administrador' }
const roleHelp: Record<Role, string> = {
  PROMOTOR: 'Faz o roteiro no app. Só pode ter no roteiro clientes das cidades dele.',
  VENDEDOR: 'Audita no app as fotos dos clientes da carteira dele: os que têm ele como vendedor no cadastro do ERP.',
  SUPERVISOR: 'Libera os pedidos dos promotores da equipe, audita fotos e confere as auditorias dos vendedores. Vê os clientes das cidades dele.',
  ADMIN: 'Acesso completo ao painel: cadastros, regras e usuários. Vê todos os clientes.',
}

export function UsersPage() {
  const { user: me } = useAuth()
  const isAdmin = me?.role === 'ADMIN'
  const [role, setRole] = useState<RoleFilter>('todos')
  const [editing, setEditing] = useState<User | Role | null>(null)
  const query = useQuery({ queryKey: ['users', role], queryFn: () => api<User[]>('/admin/users', { query: { role: role === 'todos' ? undefined : role } }) })

  return (
    <div>
      <PageHead
        title="Usuários"
        description="Promotores e supervisores só veem os clientes das cidades do seu cadastro; o vendedor audita as fotos dos clientes da carteira dele no ERP. Promotores e vendedores ficam ligados a um supervisor, que recebe os pedidos de liberação e confere as auditorias deles."
        actions={
          isAdmin && (
            <button className="btn primary" onClick={() => setEditing(role === 'todos' ? 'PROMOTOR' : role)}>
              {role === 'todos' ? 'Novo usuário' : newLabel[role]}
            </button>
          )
        }
      />
      <div className="toolbar">
        <Segmented<RoleFilter>
          value={role}
          onChange={setRole}
          options={[
            { value: 'todos', label: 'Todos' },
            { value: 'PROMOTOR', label: 'Promotores' },
            { value: 'VENDEDOR', label: 'Vendedores' },
            { value: 'SUPERVISOR', label: 'Supervisores' },
            { value: 'ADMIN', label: 'Administradores' },
          ]}
        />
      </div>
      {query.isLoading && <Loading />}
      <ErrorBox error={query.error} />
      {query.data?.length === 0 && <Empty>Nenhum usuário com este perfil.</Empty>}
      {query.data && query.data.length > 0 && (
        <div className="panel table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Nome</th>
                <th>Login</th>
                <th>Perfil</th>
                <th>Atende</th>
                <th>Supervisor</th>
                <th>Telefone</th>
                <th>Situação</th>
              </tr>
            </thead>
            <tbody>
              {query.data.map((u) => (
                <tr key={u.id} className={isAdmin ? 'clickable' : ''} onClick={() => isAdmin && setEditing(u)}>
                  <td>
                    <strong>{u.name}</strong>
                  </td>
                  <td className="num">{u.login}</td>
                  <td>{roleLabel[u.role]}</td>
                  <td>
                    {u.role === 'ADMIN' ? (
                      <span className="muted">Todas as cidades</span>
                    ) : u.role === 'VENDEDOR' ? (
                      <SellerCell user={u} />
                    ) : u.areas.length ? (
                      u.areas.map(areaLabel).join(', ')
                    ) : (
                      <span style={{ color: 'var(--nao-feito)' }}>Nenhuma: não vê clientes</span>
                    )}
                  </td>
                  <td>{u.supervisor?.name ?? <span className="muted">—</span>}</td>
                  <td className="num">{u.phone ?? '—'}</td>
                  <td>{u.active ? 'Ativo' : <span className="muted">Inativo</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <UserForm user={typeof editing === 'string' ? null : editing} initialRole={typeof editing === 'string' ? editing : editing.role} onClose={() => setEditing(null)} />}
    </div>
  )
}

/** Carteira do vendedor na lista: o vendedor do ERP ligado a ele. */
function SellerCell({ user }: { user: User }) {
  if (user.erpSellerId == null) return <span style={{ color: 'var(--nao-feito)' }}>Sem vendedor do ERP: não vê fotos</span>
  if (!user.erpSeller) return <span style={{ color: 'var(--nao-feito)' }}>Vendedor {user.erpSellerId} do ERP (saiu da lista do ERP)</span>
  return (
    <>
      Carteira de {user.erpSeller.name} <span className="muted">· cód. {user.erpSeller.erpId} no ERP</span>
      {!user.erpSeller.active && <span className="muted"> · inativo no ERP</span>}
    </>
  )
}

function UserForm({ user, initialRole, onClose }: { user: User | null; initialRole: Role; onClose: () => void }) {
  const qc = useQueryClient()
  const lookups = useLookups()
  const [form, setForm] = useState({
    name: user?.name ?? '',
    login: user?.login ?? '',
    role: initialRole,
    supervisorId: user?.supervisorId ?? '',
    email: user?.email ?? '',
    phone: user?.phone ?? '',
    password: '',
    active: user?.active ?? true,
    erpSellerId: user?.erpSellerId ?? null,
  })
  const [areas, setAreas] = useState<Area[]>(user?.areas ?? [])
  const [address, setAddress] = useState(() => addressForm(user?.address))
  const saved = user?.address
  const [home, setHome] = useState<Point | null>(saved?.latitude != null && saved.longitude != null ? { latitude: saved.latitude, longitude: saved.longitude } : null)
  const needsSupervisor = form.role === 'PROMOTOR' || form.role === 'VENDEDOR'
  // O administrador vê todos os clientes e o vendedor, os da carteira dele no ERP: cidades só para promotor e supervisor
  const needsAreas = form.role === 'PROMOTOR' || form.role === 'SUPERVISOR'
  const isSeller = form.role === 'VENDEDOR'
  // Só o promotor tem endereço: nos outros perfis o campo some e o endereço é apagado ao salvar
  const hasAddress = form.role === 'PROMOTOR'
  const zipDigits = address.zip.replace(/\D/g, '').length
  const badZip = hasAddress && zipDigits > 0 && zipDigits !== 8

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: form.name,
        login: form.login,
        role: form.role,
        supervisorId: needsSupervisor ? form.supervisorId || null : null,
        email: form.email || null,
        phone: form.phone || null,
        areas: needsAreas ? areas : [],
        erpSellerId: isSeller ? form.erpSellerId : null,
        address: hasAddress ? { ...address, latitude: home?.latitude ?? null, longitude: home?.longitude ?? null } : null,
        ...(form.password ? { password: form.password } : {}),
        ...(user ? { active: form.active } : {}),
      }
      return user ? api(`/admin/users/${user.id}`, { method: 'PATCH', body }) : api('/admin/users', { method: 'POST', body })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['users'] })
      qc.invalidateQueries({ queryKey: ['lookups'] })
      qc.invalidateQueries({ queryKey: ['erp-sellers'] })
      onClose()
    },
  })

  const missingAreas = needsAreas && areas.length === 0
  return (
    <Modal
      title={user ? user.name : newLabel[form.role]}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            className="btn primary"
            disabled={save.isPending || !form.name || !form.login || (!user && form.password.length < 6) || missingAreas || badZip}
            title={missingAreas ? 'Inclua ao menos uma cidade atendida.' : badZip ? 'O CEP tem 8 dígitos.' : undefined}
            onClick={() => save.mutate()}
          >
            {user ? 'Salvar usuário' : `Criar ${roleLabel[form.role].toLowerCase()}`}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field full" style={{ minWidth: 0 }}>
          <span>Perfil</span>
          {/* Rola de lado em tela estreita, em vez de alargar a janela */}
          <div style={{ overflowX: 'auto', minWidth: 0 }}>
            <Segmented<Role> value={form.role} onChange={(role) => setForm({ ...form, role })} options={ROLES.map((r) => ({ value: r, label: roleLabel[r] }))} />
          </div>
          <span className="small muted" style={{ fontWeight: 400, whiteSpace: 'normal' }}>
            {roleHelp[form.role]}
          </span>
        </div>
        <Field label="Nome" className="full">
          <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Login">
          <input className="input" value={form.login} onChange={(e) => setForm({ ...form, login: e.target.value.toLowerCase() })} placeholder="ex.: joao.santos" />
        </Field>
        <Field label={user ? 'Nova senha (deixe vazio para manter)' : 'Senha (mínimo 6 caracteres)'}>
          <input className="input" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        <Field label="Supervisor">
          <select className="input" value={form.supervisorId} disabled={!needsSupervisor} onChange={(e) => setForm({ ...form, supervisorId: e.target.value })}>
            <option value="">{needsSupervisor ? 'Sem supervisor' : 'Não se aplica'}</option>
            {lookups.data?.supervisores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Telefone">
          <input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        </Field>
        <Field label="E-mail" className="full">
          <input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        {needsAreas && <AreasField areas={areas} onChange={setAreas} />}
        {isSeller && <ErpSellerField value={form.erpSellerId} userId={user?.id ?? null} onChange={(erpSellerId) => setForm({ ...form, erpSellerId })} />}
        {/* Atualização em função: a resposta do CEP chega depois e não pode desfazer o que foi digitado enquanto isso */}
        {hasAddress && <AddressFields address={address} onChange={(patch) => setAddress((a) => ({ ...a, ...patch }))} />}
        {hasAddress && <HomeMap address={address} home={home} onHome={setHome} />}
        {user && (
          <label className="check full">
            <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
            Usuário ativo (inativos não conseguem entrar)
          </label>
        )}
      </div>
      <ErrorBox error={save.error} />
    </Modal>
  )
}

/**
 * Rua, bairro, cidade e UF do CEP no ViaCEP (serviço público e gratuito, chamado direto do navegador).
 * null = o CEP não existe. CEP geral da cidade não traz rua nem bairro: só vem o que o ViaCEP tem.
 */
async function lookupCep(digits: string): Promise<Partial<AddressForm> | null> {
  const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`, { signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`ViaCEP respondeu ${res.status}`)
  const data = (await res.json()) as { erro?: boolean | string; logradouro?: string; bairro?: string; localidade?: string; uf?: string }
  if (data.erro) return null
  const found = { street: data.logradouro, district: data.bairro, city: data.localidade, state: data.uf }
  return Object.fromEntries(Object.entries(found).filter(([, v]) => v?.trim()))
}

type CepStatus = 'buscando' | 'nao-encontrado' | 'falhou' | null
const cepMessage: Record<Exclude<CepStatus, null>, string> = {
  buscando: 'Buscando o endereço do CEP…',
  'nao-encontrado': 'CEP não encontrado: confira o número ou preencha o endereço à mão.',
  falhou: 'Não deu para consultar o CEP agora: preencha o endereço à mão.',
}

/** Endereço do promotor, tudo opcional. O CEP preenche rua, bairro, cidade e UF; a cidade sugere as que já têm clientes. */
function AddressFields({ address, onChange }: { address: AddressForm; onChange: (patch: Partial<AddressForm>) => void }) {
  const cities = useQuery({ queryKey: ['client-cities'], queryFn: () => api<ClientCity[]>('/admin/client-cities') })
  const zipDigits = address.zip.replace(/\D/g, '').length
  const [cepStatus, setCepStatus] = useState<CepStatus>(null)
  // Último CEP digitado: começa no do cadastro, para abrir o usuário não buscar de novo; resposta de CEP antigo é ignorada
  const lastCep = useRef(address.zip.replace(/\D/g, ''))

  const changeZip = (value: string) => {
    const zip = fmtCep(value)
    const digits = zip.replace(/\D/g, '')
    onChange({ zip })
    if (digits === lastCep.current) return
    lastCep.current = digits
    if (digits.length !== 8) return setCepStatus(null)
    setCepStatus('buscando')
    lookupCep(digits).then(
      (found) => {
        if (lastCep.current !== digits) return
        if (found) onChange(found)
        setCepStatus(found ? null : 'nao-encontrado')
      },
      () => lastCep.current === digits && setCepStatus('falhou'),
    )
  }

  return (
    <>
      <div className="full" style={{ display: 'grid', gap: 'var(--esp-1)', marginTop: 'var(--esp-2)' }}>
        <h3>Endereço do promotor</h3>
        <span className="small muted">Opcional. Digite o CEP para preencher rua, bairro, cidade e UF. Só administradores veem.</span>
      </div>
      <Field label="CEP">
        <input
          className="input"
          style={{ fontVariantNumeric: 'tabular-nums' }}
          inputMode="numeric"
          value={address.zip}
          placeholder="00000-000"
          onChange={(e) => changeZip(e.target.value)}
        />
        {zipDigits > 0 && zipDigits !== 8 ? (
          <span className="field-error small">O CEP tem 8 dígitos.</span>
        ) : (
          cepStatus && (
            <span className={`small ${cepStatus === 'buscando' ? 'field-hint' : 'field-error'}`} role="status" style={{ whiteSpace: 'normal' }}>
              {cepMessage[cepStatus]}
            </span>
          )
        )}
      </Field>
      <Field label="Bairro">
        <input className="input" value={address.district} onChange={(e) => onChange({ district: e.target.value })} />
      </Field>
      <Field label="Rua" className="full">
        <input className="input" value={address.street} placeholder="ex.: Rua das Flores" onChange={(e) => onChange({ street: e.target.value })} />
      </Field>
      <Field label="Número">
        <input className="input" value={address.number} placeholder="ex.: 120 ou S/N" onChange={(e) => onChange({ number: e.target.value })} />
      </Field>
      <Field label="Complemento">
        <input className="input" value={address.complement} placeholder="ex.: Apto 302" onChange={(e) => onChange({ complement: e.target.value })} />
      </Field>
      <Field label="Cidade">
        <input className="input" list="address-cities" value={address.city} onChange={(e) => onChange({ city: e.target.value })} />
        <datalist id="address-cities">
          {cities.data
            ?.filter((c) => c.state === address.state)
            .map((c) => (
              <option key={c.city} value={c.city} />
            ))}
        </datalist>
      </Field>
      <Field label="UF">
        <select className="input" value={address.state} onChange={(e) => onChange({ state: e.target.value })}>
          <option value="">—</option>
          {UFS.map((uf) => (
            <option key={uf} value={uf}>
              {uf}
            </option>
          ))}
        </select>
      </Field>
    </>
  )
}

/** Quão perto da casa o endereço chegou no mapa (pela classificação do resultado no OpenStreetMap). */
type GeoPrecision = 'numero' | 'rua' | 'bairro' | 'cidade'
type HomeStatus = { kind: 'buscando' } | { kind: 'achou'; precision: GeoPrecision } | { kind: 'nao-achou' } | { kind: 'falhou' } | { kind: 'manual' } | null

const zoomFor: Record<GeoPrecision, number> = { numero: 17, rua: 16, bairro: 14, cidade: 12 }

/**
 * Onde fica o endereço no mapa, pelo Nominatim (serviço público do OpenStreetMap, chamado direto do navegador). Vai do
 * mais preciso ao menos: rua com número, só a rua, o bairro e a cidade. Muita casa não tem número no OpenStreetMap: aí
 * o pino cai no meio da rua e o administrador arrasta. null: não achou nem a cidade.
 */
async function geocodeAddress(a: AddressForm): Promise<(Point & { precision: GeoPrecision }) | null> {
  const city = a.city.trim()
  const street = a.street.trim()
  const number = a.number.trim()
  const district = a.district.trim()
  const tries: Record<string, string>[] = [
    ...(street && /\d/.test(number) ? [{ street: `${number} ${street}`, city, state: a.state }] : []),
    ...(street ? [{ street, city, state: a.state }] : []),
    ...(district ? [{ q: `${district}, ${city}, ${a.state}` }] : []),
    { city, state: a.state },
  ]
  for (const [i, params] of tries.entries()) {
    // O Nominatim pede no máximo um pedido por segundo
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, 1100))
    const url = new URL('https://nominatim.openstreetmap.org/search')
    for (const [key, value] of Object.entries({ format: 'jsonv2', limit: '1', countrycodes: 'br', ...params })) url.searchParams.set(key, value)
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) })
    if (!res.ok) throw new Error(`OpenStreetMap respondeu ${res.status}`)
    const [hit] = (await res.json()) as { lat: string; lon: string; place_rank: number }[]
    if (!hit) continue
    const precision: GeoPrecision = hit.place_rank >= 28 ? 'numero' : hit.place_rank >= 26 ? 'rua' : hit.place_rank >= 17 ? 'bairro' : 'cidade'
    return { latitude: Number(hit.lat), longitude: Number(hit.lon), precision }
  }
  return null
}

const homeMessage: Record<Exclude<NonNullable<HomeStatus>['kind'], 'achou'> | GeoPrecision, { text: string; warn: boolean }> = {
  buscando: { text: 'Procurando a casa no mapa pelo endereço…', warn: false },
  numero: { text: 'Casa marcada pelo endereço. Confira o pino e, se precisar, arraste até a casa.', warn: false },
  rua: { text: 'Achou a rua, mas não o número: arraste o pino até a casa.', warn: true },
  bairro: { text: 'Achou só o bairro: arraste o pino até a casa.', warn: true },
  cidade: { text: 'Achou só a cidade: arraste o pino até a casa.', warn: true },
  'nao-achou': { text: 'Não achou o endereço no mapa: clique no mapa onde fica a casa.', warn: true },
  falhou: { text: 'Não deu para buscar no mapa agora: clique no mapa onde fica a casa.', warn: true },
  manual: { text: 'Casa marcada à mão no mapa.', warn: false },
}

/**
 * A casa do promotor no mapa: com ela, o km do dia soma a ida de casa até o primeiro cliente e a volta do último até a
 * casa. Quando o endereço muda (ou ao abrir um cadastro com endereço e sem casa marcada), busca sozinho pelo endereço;
 * o administrador confere e arrasta o pino ou clica no mapa.
 */
function HomeMap({ address, home, onHome }: { address: AddressForm; home: Point | null; onHome: (home: Point | null) => void }) {
  const [status, setStatus] = useState<HomeStatus>(null)
  // A cada resultado da busca o mapa vai até o pino (arrastar ou clicar não move o mapa)
  const [view, setView] = useState({ key: 0, zoom: home ? 16 : 11 })
  const where = [address.street, address.number, address.district, address.city, address.state].map((s) => s.trim().toLowerCase()).join('|')
  const canSearch = address.city.trim().length >= 2 && !!address.state
  // Endereço da última busca: abrir um cadastro com a casa já marcada não busca de novo
  const searched = useRef(home ? where : '')

  const locate = (key: string, target: AddressForm) => {
    searched.current = key
    setStatus({ kind: 'buscando' })
    geocodeAddress(target).then(
      (found) => {
        if (searched.current !== key) return
        if (!found) return setStatus({ kind: 'nao-achou' })
        onHome({ latitude: found.latitude, longitude: found.longitude })
        setView((v) => ({ key: v.key + 1, zoom: zoomFor[found.precision] }))
        setStatus({ kind: 'achou', precision: found.precision })
      },
      () => searched.current === key && setStatus({ kind: 'falhou' }),
    )
  }

  // Busca um pouco depois de parar de digitar (o complemento e o CEP não mudam o lugar)
  useEffect(() => {
    if (where === searched.current || !canSearch) return
    const timer = setTimeout(() => locate(where, address), 1200)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [where, canSearch])

  const pick = (latitude: number, longitude: number) => {
    searched.current = where
    onHome({ latitude, longitude })
    setStatus({ kind: 'manual' })
  }
  const message = status ? homeMessage[status.kind === 'achou' ? status.precision : status.kind] : null
  const center: [number, number] = home ? [home.latitude, home.longitude] : [-12.97, -38.48]

  return (
    <div className="field full" style={{ minWidth: 0 }}>
      <span>Casa no mapa</span>
      <span className="small muted" style={{ fontWeight: 400, whiteSpace: 'normal' }}>
        Com a casa marcada, o km do dia soma a ida de casa até o primeiro cliente e a volta do último cliente até a casa, pela rota. Clique no mapa ou arraste o pino até a casa.
      </span>
      <div style={{ height: 260, borderRadius: 'var(--raio)', overflow: 'hidden', border: '1px solid var(--divisoria)' }}>
        <MapContainer center={center} zoom={view.zoom} style={{ height: '100%' }}>
          <TileLayer attribution="&copy; OpenStreetMap" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
          <PickLocation onPick={pick} />
          <Recenter lat={center[0]} lng={center[1]} zoom={view.zoom} target={String(view.key)} />
          {home && (
            <Marker
              position={center}
              draggable
              icon={homeIcon}
              eventHandlers={{ dragend: (e) => pick(e.target.getLatLng().lat, e.target.getLatLng().lng) }}
            />
          )}
        </MapContainer>
      </div>
      <div className="btn-row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <span
          className={`small ${message?.warn ? 'field-error' : 'field-hint'}`}
          role="status"
          style={{ fontWeight: 400, whiteSpace: 'normal', flex: 1, minWidth: 0 }}
        >
          {message?.text ?? (home ? 'Casa marcada no mapa.' : 'Sem a casa no mapa, a ida e a volta de casa não entram no km.')}
        </span>
        <span className="btn-row">
          <button type="button" className="btn small" disabled={!canSearch || status?.kind === 'buscando'} onClick={() => locate(where, address)}>
            Buscar pelo endereço
          </button>
          {home && (
            <button
              type="button"
              className="btn small"
              onClick={() => {
                searched.current = where
                onHome(null)
                setStatus(null)
              }}
            >
              Tirar do mapa
            </button>
          )}
        </span>
      </div>
    </div>
  )
}

/**
 * Qual vendedor do ERP o usuário vendedor é: ele audita as fotos dos clientes que têm esse vendedor no cadastro do ERP. A
 * lista vem da sincronização com o ERP; vendedor já ligado a outro usuário ativo não pode ser escolhido.
 */
function ErpSellerField({ value, userId, onChange }: { value: number | null; userId: string | null; onChange: (erpSellerId: number | null) => void }) {
  const sellers = useQuery({ queryKey: ['erp-sellers'], queryFn: () => api<ErpSeller[]>('/admin/erp-sellers') })
  // Inativos no ERP só entram se ainda têm carteira ou se são o escolhido
  const options = (sellers.data ?? []).filter((v) => v.active || v.clients > 0 || v.erpId === value)
  const selected = sellers.data?.find((v) => v.erpId === value)
  const takenBy = (v: ErpSeller) => (v.user && v.user.id !== userId ? v.user : null)

  return (
    <div className="field full" style={{ minWidth: 0 }}>
      <span>Vendedor no ERP</span>
      <span className="small muted" style={{ fontWeight: 400, whiteSpace: 'normal' }}>
        O vendedor audita no app só as fotos dos clientes que têm este vendedor no cadastro do ERP. A lista e a carteira de cada um vêm da sincronização com o ERP.
      </span>
      <select
        className="input"
        value={value ?? ''}
        disabled={sellers.isLoading}
        onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
      >
        <option value="">{sellers.isLoading ? 'Carregando os vendedores do ERP…' : 'Nenhum (não vê fotos)'}</option>
        {value != null && sellers.data && !selected && <option value={value}>Vendedor {value} (não está mais na lista do ERP)</option>}
        {options.map((v) => {
          const other = takenBy(v)
          return (
            <option key={v.erpId} value={v.erpId} disabled={!!other}>
              {v.name} · cód. {v.erpId} · {v.clients} {v.clients === 1 ? 'cliente' : 'clientes'}
              {!v.active ? ' · inativo no ERP' : ''}
              {other ? ` · já ligado a ${other.name}` : ''}
            </option>
          )
        })}
      </select>
      <ErrorBox error={sellers.error} />
      {sellers.data?.length === 0 && (
        <span className="small field-error" style={{ fontWeight: 400, whiteSpace: 'normal' }}>
          A lista de vendedores do ERP ainda não chegou: rode a sincronização com o ERP no computador da empresa.
        </span>
      )}
      {value == null && sellers.data && sellers.data.length > 0 && (
        <span className="small field-error" style={{ fontWeight: 400, whiteSpace: 'normal' }}>
          Sem o vendedor do ERP, ele não vê nenhuma foto para auditar.
        </span>
      )}
      {selected && selected.clients === 0 && (
        <span className="small field-error" style={{ fontWeight: 400, whiteSpace: 'normal' }}>
          Este vendedor não tem nenhum cliente ativo no ERP: não vai aparecer foto para auditar.
        </span>
      )}
    </div>
  )
}

/** Cidades atendidas: UF + cidade (sugere as cidades que já têm clientes) ou a UF inteira. */
function AreasField({ areas, onChange }: { areas: Area[]; onChange: (areas: Area[]) => void }) {
  const cities = useQuery({ queryKey: ['client-cities'], queryFn: () => api<ClientCity[]>('/admin/client-cities') })
  const [state, setState] = useState(() => areas[areas.length - 1]?.state ?? cities.data?.[0]?.state ?? 'BA')
  const [city, setCity] = useState('')
  const options = cities.data?.filter((c) => c.state === state) ?? []
  const key = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase()
  const typed = city.replace(/\s+/g, ' ').trim()
  const known = options.find((c) => key(c.city) === key(typed))
  const wholeUf = areas.some((a) => a.state === state && !a.city)
  const duplicate = areas.some((a) => a.state === state && (typed ? !!a.city && key(a.city) === key(typed) : !a.city))

  const add = () => {
    const area = { state, city: typed ? (known?.city ?? typed) : null }
    // A UF inteira substitui as cidades dela já incluídas
    onChange([...areas.filter((a) => !(area.city === null && a.state === state)), area])
    setCity('')
  }
  const countOf = (a: Area) =>
    a.city ? (cities.data?.find((c) => c.state === a.state && key(c.city) === key(a.city!))?.clients ?? 0) : (cities.data ?? []).filter((c) => c.state === a.state).reduce((s, c) => s + c.clients, 0)

  return (
    <div className="field full" style={{ minWidth: 0 }}>
      <span>Cidades atendidas</span>
      <span className="small muted" style={{ fontWeight: 400, whiteSpace: 'normal' }}>
        Só os clientes destas cidades aparecem para o usuário. Deixe a cidade vazia para incluir a UF inteira.
      </span>
      <div className="btn-row" style={{ alignItems: 'stretch', flexWrap: 'nowrap' }}>
        <select className="input" style={{ width: 84, flex: 'none' }} aria-label="UF" value={state} onChange={(e) => setState(e.target.value)}>
          {UFS.map((uf) => (
            <option key={uf} value={uf}>
              {uf}
            </option>
          ))}
        </select>
        <input
          className="input"
          style={{ flex: 1, minWidth: 0 }}
          aria-label="Cidade"
          list="area-cities"
          value={city}
          placeholder={wholeUf ? `A UF ${state} inteira já está incluída` : `Cidade (vazio = ${state} inteira)`}
          onChange={(e) => setCity(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !duplicate && !wholeUf) {
              e.preventDefault()
              add()
            }
          }}
        />
        <datalist id="area-cities">
          {options.map((c) => (
            <option key={c.city} value={c.city}>
              {c.clients} clientes
            </option>
          ))}
        </datalist>
        <button type="button" className="btn" disabled={duplicate || wholeUf} onClick={add}>
          Incluir
        </button>
      </div>
      {typed && !known && cities.data && <span className="small" style={{ color: 'var(--nao-feito)', fontWeight: 400 }}>Ainda não há clientes cadastrados em {typed} - {state}.</span>}
      {areas.length === 0 ? (
        <span className="small" style={{ color: 'var(--nao-feito)', fontWeight: 400 }}>
          Nenhuma cidade: inclua ao menos uma para o usuário ver clientes.
        </span>
      ) : (
        <ul className="client-chips" style={{ marginTop: 'var(--esp-1)' }}>
          {areas.map((a) => (
            <li key={`${a.state}|${a.city ?? ''}`} className="client-chip">
              <span>
                {areaLabel(a)} <span className="muted">· {countOf(a)} clientes</span>
              </span>
              <button type="button" aria-label={`Tirar ${areaLabel(a)}`} onClick={() => onChange(areas.filter((x) => x !== a))}>
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
