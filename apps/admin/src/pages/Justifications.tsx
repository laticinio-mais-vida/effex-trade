import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../api'
import { useAuth } from '../auth'
import { fmtDate, fmtDateTime } from '../format'
import type { JustificationList } from '../types'
import { Empty, ErrorBox, Field, Loading, PageHead, Pager, Segmented, StatusPill } from '../ui'
import { JustifyForPromotorModal } from './JustifyForPromotor'

type State = 'pendentes' | 'aceitas' | 'recusadas' | 'todas'
type Timing = '' | 'true' | 'false'
type DecidedBy = '' | 'SUPERVISOR' | 'ADMIN'
type Decision = 'ACEITA' | 'RECUSADA'
const PAGE_SIZES = [25, 50, 100, 200]

/** Avaliação das justificativas dos promotores (premiação): todas as equipes, com a decisão de cada uma. */
export function JustificationsPage() {
  const [state, setState] = useState<State>('pendentes')
  // O link da aba Premiação abre a lista já no mês que está bloqueando o fechamento (?month=AAAA-MM)
  const [params] = useSearchParams()
  const [month, setMonth] = useState(() => (/^\d{4}-\d{2}$/.test(params.get('month') ?? '') ? params.get('month')! : ''))
  const [supervisorId, setSupervisorId] = useState('')
  const [promotorId, setPromotorId] = useState('')
  const [reasonId, setReasonId] = useState('')
  const [late, setLate] = useState<Timing>('')
  const [decidedBy, setDecidedBy] = useState<DecidedBy>('')
  const [q, setQ] = useState('')
  const [pageSize, setPageSize] = useState(50)
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [justifyFor, setJustifyFor] = useState(false)
  const [done, setDone] = useState('')
  const qc = useQueryClient()
  const isAdmin = useAuth().user?.role === 'ADMIN'

  const filters = { state, month, supervisorId, promotorId, reasonId, late, decidedBy: state === 'pendentes' ? '' : decidedBy, q: q.trim(), page, pageSize }
  const query = useQuery({
    queryKey: ['justifications', filters],
    queryFn: () => api<JustificationList>('/supervisor/justifications', { query: filters }),
    placeholderData: (previous) => previous,
  })
  const data = query.data
  const items = data?.items ?? []
  const supervisorOf = (promotor: string) => data?.promotores.find((p) => p.id === promotor)?.supervisorId
  const promotores = (data?.promotores ?? []).filter((p) => !supervisorId || p.supervisorId === supervisorId)

  // Mudar um filtro volta à primeira página e limpa a seleção
  const change =
    <T,>(fn: (v: T) => void) =>
    (v: T) => {
      fn(v)
      setPage(1)
      setSelected([])
    }

  const decide = useMutation({
    mutationFn: (decision: Decision) => api<{ decided: number }>('/supervisor/justifications/decide', { method: 'POST', body: { visitIds: selected, decision, note: note.trim() || undefined } }),
    onSuccess: () => {
      setSelected([])
      setNote('')
      qc.invalidateQueries({ queryKey: ['justifications'] })
      qc.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })

  const allSelected = items.length > 0 && items.every((i) => selected.includes(i.id))
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))

  return (
    <div>
      <PageHead
        title="Justificativas"
        description="Avaliação das justificativas dos promotores: aceitar não desconta da aderência; recusar desconta."
        help="Toda justificativa feita pelo promotor (inclusive as anteriores à trava do app) entra aqui para ser aceita ou recusada. Aceita: não desconta da aderência do promotor. Recusada: desconta. O supervisor avalia a equipe dele pelo app (aba Gestão) e você vê e decide todas. A sua decisão vale acima da do supervisor: depois dela, o supervisor não consegue mudar. Dá para decidir várias de uma vez (marque na lista). A decisão pode ser mudada até o mês ser fechado. O promotor não vê a decisão. Se o promotor não conseguir justificar pelo app (ficou sem celular, por exemplo), use “Justificar pelo promotor”: você justifica de uma vez os clientes que travam o app dele, e eles já entram como Aceita."
        actions={
          isAdmin && (
            <button
              className="btn"
              onClick={() => {
                setDone('')
                setJustifyFor(true)
              }}
            >
              Justificar pelo promotor
            </button>
          )
        }
      />
      {done && <div className="alert ok">{done}</div>}
      {justifyFor && (
        <JustifyForPromotorModal
          onClose={() => setJustifyFor(false)}
          onDone={(msg) => {
            setJustifyFor(false)
            setDone(msg)
          }}
        />
      )}
      <div className="toolbar">
        <Field label="Mês da visita">
          <input className="input" type="month" value={month} onChange={(e) => change(setMonth)(e.target.value)} />
        </Field>
        <Field label="Supervisor">
          <select className="input" value={supervisorId} onChange={(e) => change(setSupervisorId)(e.target.value)}>
            <option value="">Todos os supervisores</option>
            {data?.supervisores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Promotor">
          <select className="input" value={promotorId} onChange={(e) => change(setPromotorId)(e.target.value)}>
            <option value="">Todos os promotores</option>
            {promotores.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Motivo">
          <select className="input" value={reasonId} onChange={(e) => change(setReasonId)(e.target.value)}>
            <option value="">Todos os motivos</option>
            {data?.reasons.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Cliente">
          <input className="input" type="search" placeholder="Parte do nome" value={q} onChange={(e) => change(setQ)(e.target.value)} />
        </Field>
      </div>
      <div className="toolbar">
        <Segmented<State>
          value={state}
          onChange={change(setState)}
          options={[
            { value: 'pendentes', label: 'Pendentes' },
            { value: 'aceitas', label: 'Aceitas' },
            { value: 'recusadas', label: 'Recusadas' },
            { value: 'todas', label: 'Todas' },
          ]}
        />
        <Segmented<Timing>
          value={late}
          onChange={change(setLate)}
          options={[
            { value: '', label: 'Qualquer momento' },
            { value: 'true', label: 'Depois do dia' },
            { value: 'false', label: 'No próprio dia' },
          ]}
        />
        {state !== 'pendentes' && (
          <Segmented<DecidedBy>
            value={decidedBy}
            onChange={change(setDecidedBy)}
            options={[
              { value: '', label: 'Quem decidiu: todos' },
              { value: 'SUPERVISOR', label: 'Supervisor' },
              { value: 'ADMIN', label: 'Administrador' },
            ]}
          />
        )}
        <Field label="Por página">
          <select className="input" value={pageSize} onChange={(e) => change(setPageSize)(Number(e.target.value))}>
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </Field>
      </div>

      {selected.length > 0 && (
        <div className="toolbar" style={{ position: 'sticky', top: 0, zIndex: 2, background: 'var(--superficie)', padding: 'var(--esp-2) 0' }}>
          <strong className="num">{selected.length} selecionada(s)</strong>
          <input className="input" style={{ minWidth: 260 }} placeholder="Observação (opcional)" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="btn reject" disabled={decide.isPending} onClick={() => decide.mutate('RECUSADA')}>
            Recusar (desconta)
          </button>
          <button className="btn approve" disabled={decide.isPending} onClick={() => decide.mutate('ACEITA')}>
            Aceitar (não desconta)
          </button>
          <button className="btn" disabled={decide.isPending} onClick={() => setSelected([])}>
            Limpar seleção
          </button>
        </div>
      )}
      <ErrorBox error={decide.error} />
      {query.isLoading && <Loading />}
      <ErrorBox error={query.error} />
      {data && items.length === 0 && <Empty>{state === 'pendentes' ? 'Nenhuma justificativa esperando avaliação.' : 'Nenhuma justificativa.'}</Empty>}
      {items.length > 0 && (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>
                  <input type="checkbox" aria-label="Selecionar todas desta página" checked={allSelected} onChange={() => setSelected(allSelected ? [] : items.map((i) => i.id))} />
                </th>
                <th>Dia</th>
                <th>Promotor</th>
                <th>Cliente</th>
                <th>Justificativa</th>
                <th>Situação</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id} className={selected.includes(i.id) ? 'selected' : undefined}>
                  <td>
                    <input type="checkbox" aria-label={`Selecionar ${i.client.name}`} checked={selected.includes(i.id)} onChange={() => toggle(i.id)} />
                  </td>
                  <td className="nowrap">{fmtDate(i.date)}</td>
                  <td>
                    {i.promotor.name}
                    {supervisorOf(i.promotor.id) && <div className="small muted">{data?.supervisores.find((s) => s.id === supervisorOf(i.promotor.id))?.name}</div>}
                  </td>
                  <td>
                    {i.client.name}
                    {i.client.city && <div className="small muted">{i.client.city}</div>}
                  </td>
                  <td>
                    <strong>{i.reason?.label ?? '—'}</strong>
                    {i.text && <div className="small">"{i.text}"</div>}
                    {i.justifiedBy && <span className="chip">Justificada por {i.justifiedBy.name} (administrador)</span>}
                    {i.late && <span className="chip warn">Depois do dia{i.justifiedAt ? `, ${fmtDateTime(i.justifiedAt)}` : ''}</span>}
                  </td>
                  <td>
                    {i.review ? (
                      <>
                        <StatusPill status={i.review.decision === 'ACEITA' ? 'APROVADA' : 'REPROVADA'} label={i.review.decision === 'ACEITA' ? 'Aceita' : 'Recusada'} />
                        <div className="small muted">
                          {i.review.decidedBy.name} ({i.review.decidedBy.role === 'ADMIN' ? 'administrador' : 'supervisor'}), {fmtDateTime(i.review.decidedAt)}
                        </div>
                        {i.review.note && <div className="small">{i.review.note}</div>}
                      </>
                    ) : (
                      <span className="chip">Aguardando</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pager page={page} pageSize={pageSize} total={data.total} onPage={(p) => {
        setPage(p)
        setSelected([])
      }}
        />}
    </div>
  )
}
