import { useQuery } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { api } from './api'
import { Icon } from './icons'
import { visitStatusLabel } from './format'
import type { Client, Lookups, Paged, Product, Stats, VisitStatus } from './types'

/** Cabeçalho da página. Com `help`, a descrição fica numa linha e o "?" abre a explicação completa. */
export function PageHead({ title, description, help, actions }: { title: string; description?: ReactNode; help?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {help ? <HelpLine summary={description}>{help}</HelpLine> : description && <p>{description}</p>}
      </div>
      {actions && <div className="btn-row">{actions}</div>}
    </header>
  )
}

/**
 * Selo de status. "Não feito" (PENDENTE) é vermelho nos dias anteriores e nos relatórios e cinza com o dia aberto:
 * passe `dayOpen` onde o dia ainda está em andamento.
 */
/** Anterior e Próxima das janelas de foto: setas grandes. */
export function NavArrows({ onPrev, onNext, hasPrev, hasNext }: { onPrev: () => void; onNext: () => void; hasPrev: boolean; hasNext: boolean }) {
  return (
    <div className="nav-arrows">
      <button className="btn nav-arrow" onClick={onPrev} disabled={!hasPrev} aria-label="Foto anterior" title="Anterior (seta para a esquerda)">
        <Icon name="arrow-back" size={24} />
      </button>
      <button className="btn nav-arrow" onClick={onNext} disabled={!hasNext} aria-label="Próxima foto" title="Próxima (seta para a direita)">
        <Icon name="arrow-forward" size={24} />
      </button>
    </div>
  )
}

/** Atalho de teclado dentro do botão: "Reprovar · R". */
export function Shortcut({ k }: { k: string }) {
  return <span className="atalho" aria-hidden="true">· {k}</span>
}

/** Uma linha de resumo e um "?" que abre (e fecha) a explicação completa logo abaixo. */
export function HelpLine({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="help-line">
      <p className="help-summary">
        <span>{summary}</span>
        <button
          type="button"
          className="help-btn"
          aria-expanded={open}
          aria-controls={id}
          aria-label={open ? 'Fechar a explicação' : 'Como funciona'}
          title={open ? 'Fechar a explicação' : 'Como funciona'}
          onClick={() => setOpen((o) => !o)}
        >
          ?
        </button>
      </p>
      {open && (
        <div id={id} className="help-full">
          {children}
        </div>
      )}
    </div>
  )
}

export function StatusPill({ status, label, dayOpen }: { status: string; label?: string; dayOpen?: boolean }) {
  const cls = status === 'PENDENTE' && dayOpen ? 'PENDENTE-aberto' : status
  return <span className={`pill st-${cls}`}>{label ?? visitStatusLabel[status as VisitStatus] ?? status}</span>
}

export function ExecBar({ stats }: { stats: Stats }) {
  const total = Math.max(stats.total, 1)
  const pct = (n: number) => `${(n / total) * 100}%`
  return (
    <div
      className="execbar"
      role="img"
      aria-label={`${stats.done} feitos, ${stats.justified} justificados, ${stats.inProgress} em atendimento, ${stats.pending} não feitos`}
    >
      <span className="b-done" style={{ width: pct(stats.done) }} />
      <span className="b-just" style={{ width: pct(stats.justified) }} />
      <span className="b-prog" style={{ width: pct(stats.inProgress) }} />
      <span className="b-pend" style={{ width: pct(stats.pending) }} />
    </div>
  )
}

export function Loading({ text = 'Carregando…' }: { text?: string }) {
  return <div className="loading">{text}</div>
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null
  return <div className="alert">{error instanceof Error ? error.message : String(error)}</div>
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}

/**
 * Botão liga/desliga (os botões de cerca, ordem e almoço em Roteiros): pílula verde com "ON" quando ligado, cinza com
 * "OFF" quando desligado. `label` é o nome lido pelo leitor de tela; `title`, a explicação ao passar o mouse.
 */
export function Switch({
  checked,
  onChange,
  label,
  title,
  disabled,
  small,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  title?: string
  disabled?: boolean
  small?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={title}
      disabled={disabled}
      className={`switch${checked ? ' on' : ''}${small ? ' small' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span aria-hidden="true">{checked ? 'ON' : 'OFF'}</span>
    </button>
  )
}

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`field ${className ?? ''}`}>
      <span>{label}</span>
      {children}
    </label>
  )
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
}) {
  const titleId = useId()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <button className="btn icon" onClick={onClose} aria-label="Fechar">
            <Icon name="close" size={24} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="group">
      {options.map((o) => (
        <button key={o.value} type="button" className={o.value === value ? 'on' : ''} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={o.value === value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (total === 0) return null
  return (
    <div className="pager">
      <span className="num">
        {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} de {total}
      </span>
      <div className="btn-row">
        <button className="btn small" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Anterior
        </button>
        <button className="btn small" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Próxima
        </button>
      </div>
    </div>
  )
}

export function useLookups() {
  return useQuery({ queryKey: ['lookups'], queryFn: () => api<Lookups>('/admin/lookups'), staleTime: 60_000 })
}

export function PromotorSelect({ value, onChange, allLabel = 'Todos os promotores' }: { value: string; onChange: (v: string) => void; allLabel?: string }) {
  const { data } = useLookups()
  return (
    <Field label="Promotor">
      <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{allLabel}</option>
        {data?.promotores.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </Field>
  )
}

export function DateRange({ from, to, onChange }: { from: string; to: string; onChange: (r: { from: string; to: string }) => void }) {
  return (
    <>
      <Field label="De">
        <input className="input" type="date" value={from} max={to} onChange={(e) => e.target.value && onChange({ from: e.target.value, to })} />
      </Field>
      <Field label="Até">
        <input className="input" type="date" value={to} min={from} onChange={(e) => e.target.value && onChange({ from, to: e.target.value })} />
      </Field>
    </>
  )
}

/** Campo de busca de produto do catálogo. */
export function ProductPicker({ onPick, exclude = [] }: { onPick: (p: Product) => void; exclude?: string[] }) {
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)
  const [debounced, setDebounced] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 250)
    return () => clearTimeout(t)
  }, [search])
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false)
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])
  const { data } = useQuery({
    queryKey: ['product-search', debounced],
    queryFn: () => api<Paged<Product>>('/admin/products', { query: { search: debounced, active: true, pageSize: 30 } }),
    enabled: open,
  })
  const items = data?.items.filter((p) => !exclude.includes(p.id)) ?? []
  return (
    <div className="picker" ref={ref}>
      <input
        className="input"
        style={{ width: '100%' }}
        value={search}
        placeholder="Adicionar produto: nome, código ou marca"
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setSearch(e.target.value)
          setOpen(true)
        }}
      />
      {open && (
        <div className="picker-list">
          {items.length === 0 && <div className="muted small" style={{ padding: 'var(--esp-3)' }}>Nenhum produto encontrado.</div>}
          {items.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                onPick(p)
                setSearch('')
              }}
            >
              <strong>{p.code} · {p.name}</strong>
              {p.category && <span className="muted"> {p.category}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * Campo de busca de cliente com lista de resultados. Com `selectedIds`, marca vários: cada clique marca ou desmarca,
 * a lista continua aberta e `onPickMany` marca (ou desmarca) todos os resultados da busca.
 */
export function ClientPicker({
  onPick,
  onPickMany,
  selectedIds,
  placeholder = 'Buscar cliente por nome, razão social ou cidade',
  exclude = [],
  forPromotorId,
}: {
  onPick: (c: Client) => void
  onPickMany?: (clients: Client[]) => void
  selectedIds?: string[]
  placeholder?: string
  exclude?: string[]
  /** Só clientes que podem entrar no roteiro deste promotor: das cidades dele e com localização */
  forPromotorId?: string
}) {
  const multi = selectedIds !== undefined
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)
  const [debounced, setDebounced] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 250)
    return () => clearTimeout(t)
  }, [search])
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false)
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])
  const { data } = useQuery({
    queryKey: ['client-search', debounced, forPromotorId],
    queryFn: () =>
      api<Paged<Client>>('/admin/clients', {
        // No roteiro entram também os inativos no ERP (loja que compra pelo CNPJ de outra da mesma rede)
        query: { search: debounced, pageSize: 20, ...(forPromotorId ? { promotorId: forPromotorId, located: true } : { active: true }) },
      }),
    enabled: open,
  })
  const items = data?.items.filter((c) => !exclude.includes(c.id)) ?? []
  return (
    <div className="picker" ref={ref}>
      <input
        className="input"
        style={{ width: '100%' }}
        value={search}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setSearch(e.target.value)
          setOpen(true)
        }}
      />
      {open && (
        <div className="picker-list">
          {items.length === 0 && <div className="muted small" style={{ padding: 'var(--esp-3)' }}>Nenhum cliente encontrado.</div>}
          {multi && onPickMany && items.length > 1 && (
            <button type="button" className="picker-all" onClick={() => onPickMany(items)}>
              {items.every((c) => selectedIds.includes(c.id)) ? `Desmarcar os ${items.length} resultados` : `Marcar os ${items.length} resultados`}
            </button>
          )}
          {items.map((c) => {
            const on = multi && selectedIds.includes(c.id)
            return (
              <button
                key={c.id}
                type="button"
                className={on ? 'on' : undefined}
                aria-pressed={multi ? on : undefined}
                onClick={() => {
                  onPick(c)
                  if (multi) return
                  setSearch('')
                  setOpen(false)
                }}
              >
                {multi && (
                  <span className="picker-check" aria-hidden="true">
                    {on ? '✓' : ''}
                  </span>
                )}
                <strong>{c.name}</strong>
                <span className="muted">
                  {' '}
                  {[c.city, c.state].filter(Boolean).join(' - ')}
                  {!c.active && ` · ${c.erpId != null ? 'inativo no ERP' : 'inativo'}`}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
