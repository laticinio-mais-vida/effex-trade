import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { NavLink } from 'react-router-dom'
import { api, downloadFile } from '../api'
import { fmtDate, fmtDateTime, fmtMoney, today } from '../format'
import type { PremiacaoConfig, PremiacaoMonth, PremiacaoRow, PremiacaoTier } from '../types'
import { Empty, ErrorBox, Field, Loading, Modal, PageHead } from '../ui'

/** Mês anterior (AAAA-MM): a premiação é paga no início do mês seguinte, referente ao mês anterior completo. */
function previousMonth() {
  const [y, m] = today().split('-').map(Number) as [number, number]
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

/** 89,96 -> "89,9%": trunca para não arredondar para cima uma faixa que não foi alcançada. */
const fmtPct = (p: number | null) => (p === null ? '—' : `${(Math.floor(p * 10) / 10).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`)
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const monthName = (m: string) => `${MESES[Number(m.slice(5)) - 1]} de ${m.slice(0, 4)}`
const fmtMin = (n: number) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`

function Prize({ value, tierMin }: { value: number; tierMin: number | null }) {
  return (
    <div>
      <strong className={`num ${value > 0 ? 'tom-feito' : 'muted'}`}>{fmtMoney(value)}</strong>
      <div className="small muted">{tierMin === null ? 'abaixo da 1ª faixa' : `faixa a partir de ${fmtMin(tierMin)}`}</div>
    </div>
  )
}

function Row({ r }: { r: PremiacaoRow }) {
  const p = r.photos
  const t = r.route
  return (
    <tr>
      <td>
        <strong>{r.promotor.name}</strong>
        {!r.promotor.active && <span className="chip"> inativo</span>}
        <div className="small muted">{r.supervisor?.name ?? 'sem supervisor'}</div>
      </td>
      <td className="num">
        <strong>{fmtPct(p.pct)}</strong>
        <div className="small muted">
          {p.approved} de {p.evaluated ?? p.total} fotos avaliadas
          {p.unevaluated > 0 && <> · {p.unevaluated} sem avaliação</>}
        </div>
      </td>
      <td>
        <Prize value={p.prize} tierMin={p.tierMin} />
      </td>
      <td className="num">
        <strong>{fmtPct(t.pct)}</strong>
        <div className="small muted">
          {t.total} visitas · {t.refused} recusada(s) · {t.notDone} não feita(s)
          {t.awaiting > 0 && <> · {t.awaiting} aguardando avaliação</>}
        </div>
      </td>
      <td>
        <Prize value={t.prize} tierMin={t.tierMin} />
      </td>
      <td className="num">
        <strong>{fmtMoney(r.total)}</strong>
      </td>
    </tr>
  )
}

type Draft = { fotos: { min: string; value: string }[]; roteiro: { min: string; value: string }[] }
const toDraft = (c: PremiacaoConfig): Draft => {
  const f = (t: PremiacaoTier) => ({ min: String(t.min).replace('.', ','), value: String(t.value).replace('.', ',') })
  return { fotos: c.fotos.map(f), roteiro: c.roteiro.map(f) }
}
const num = (s: string) => Number(s.replace(',', '.'))

/** Editor das faixas: percentual mínimo e valor de cada faixa, por critério. */
function TiersModal({ config, onClose, onSaved }: { config: PremiacaoConfig; onClose: () => void; onSaved: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(config))
  const save = useMutation({
    mutationFn: () => {
      const conv = (list: Draft['fotos']) => list.map((t) => ({ min: num(t.min), value: num(t.value) }))
      return api('/admin/premiacao/config', { method: 'PUT', body: { fotos: conv(draft.fotos), roteiro: conv(draft.roteiro) } })
    },
    onSuccess: onSaved,
  })
  const invalid = [...draft.fotos, ...draft.roteiro].some((t) => t.min.trim() === '' || t.value.trim() === '' || Number.isNaN(num(t.min)) || Number.isNaN(num(t.value)))

  const section = (key: keyof Draft, title: string) => (
    <section style={{ marginBottom: 'var(--esp-5)' }}>
      <h3>{title}</h3>
      {draft[key].map((t, i) => (
        <div className="toolbar" key={i}>
          <Field label="A partir de (%)">
            <input className="input" inputMode="decimal" value={t.min} onChange={(e) => setDraft((d) => ({ ...d, [key]: d[key].map((x, j) => (j === i ? { ...x, min: e.target.value } : x)) }))} />
          </Field>
          <Field label="Valor (R$)">
            <input className="input" inputMode="decimal" value={t.value} onChange={(e) => setDraft((d) => ({ ...d, [key]: d[key].map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) }))} />
          </Field>
          <button className="btn" disabled={draft[key].length <= 1} onClick={() => setDraft((d) => ({ ...d, [key]: d[key].filter((_, j) => j !== i) }))}>
            Remover
          </button>
        </div>
      ))}
      <button className="btn" disabled={draft[key].length >= 12} onClick={() => setDraft((d) => ({ ...d, [key]: [...d[key], { min: '', value: '' }] }))}>
        Adicionar faixa
      </button>
    </section>
  )

  return (
    <Modal
      title="Faixas e valores"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" disabled={invalid || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? 'Salvando…' : 'Salvar faixas'}
          </button>
        </>
      }
    >
      <p className="muted">
        O promotor ganha o valor da maior faixa que alcançou. Abaixo da menor faixa, o valor é R$ 0,00. Meses já fechados não mudam; só valem para os meses abertos.
      </p>
      <ErrorBox error={save.error} />
      {section('fotos', 'Critério 1: fotos aprovadas')}
      {section('roteiro', 'Critério 2: roteiro executado')}
    </Modal>
  )
}

/** Premiação mensal dos promotores (só administrador): números do mês, faixas editáveis, fechamento e planilha. */
export function PremiacaoPage() {
  const [month, setMonth] = useState(previousMonth)
  const [tiers, setTiers] = useState(false)
  const [confirm, setConfirm] = useState<'close' | 'reopen' | null>(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<unknown>(null)
  const qc = useQueryClient()

  const query = useQuery({
    queryKey: ['premiacao', month],
    queryFn: () => api<PremiacaoMonth>('/admin/premiacao', { query: { month } }),
    enabled: /^\d{4}-\d{2}$/.test(month),
    placeholderData: (previous) => previous,
  })
  const data = query.data?.month === month ? query.data : undefined

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['premiacao'] })
    qc.invalidateQueries({ queryKey: ['justifications'] })
  }
  const act = useMutation({
    mutationFn: (kind: 'close' | 'reopen') => api<PremiacaoMonth>(`/admin/premiacao/${kind}`, { method: 'POST', body: { month } }),
    onSuccess: () => {
      setConfirm(null)
      refresh()
    },
  })

  const exportXlsx = async () => {
    setExporting(true)
    setExportError(null)
    try {
      await downloadFile('/admin/premiacao/export', { month }, `Premiacao_${month}.xlsx`)
    } catch (e) {
      setExportError(e)
    } finally {
      setExporting(false)
    }
  }

  const closed = data?.status === 'FECHADO'
  const thisMonth = month >= today().slice(0, 7)
  const blockReason = !data ? '' : thisMonth ? 'O mês ainda não terminou.' : data.pendingJustifications > 0 ? `${data.pendingJustifications} justificativa(s) aguardando avaliação.` : ''

  return (
    <div>
      <PageHead
        title="Premiação"
        description="Quanto cada promotor ganhou no mês, por fotos aprovadas e roteiro executado."
        help="Fotos: aprovadas ÷ fotos avaliadas do mês (a foto sem avaliação ainda não pesa), e vale a decisão de quem avaliou no nível mais alto (administrador, depois supervisor, depois vendedor). Roteiro: (visitas − justificativas recusadas − visitas não feitas) ÷ visitas; justificativa aceita não desconta. Cada critério paga pela faixa que o promotor alcançou, e as faixas são editáveis. O mês corrente é contado até ontem. Para fechar o mês é preciso que ele tenha terminado e que todas as justificativas dele estejam avaliadas. Fechar grava os números e trava as decisões do mês; você pode reabrir se precisar corrigir."
        actions={
          <>
            <button className="btn" onClick={() => setTiers(true)} disabled={!data}>
              Faixas e valores
            </button>
            <button className="btn" onClick={exportXlsx} disabled={!data || exporting}>
              {exporting ? 'Gerando…' : 'Exportar planilha'}
            </button>
          </>
        }
      />
      <div className="toolbar">
        <Field label="Mês">
          <input className="input" type="month" value={month} max={today().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        </Field>
        {data && <span className={`chip ${closed ? '' : 'warn'}`}>{closed ? 'Mês fechado' : 'Mês em aberto'}</span>}
      </div>

      {query.isLoading && <Loading />}
      <ErrorBox error={query.error ?? act.error ?? exportError} />

      {data && (
        <>
          <div className="kpis" style={{ marginBottom: 'var(--esp-4)' }}>
            <div className="kpi">
              <div className="kpi-label">Total a pagar</div>
              <div className="kpi-valor num">{fmtMoney(data.totals.total)}</div>
              <div className="kpi-pe">de até {fmtMoney(data.totals.max)} possíveis</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Fotos</div>
              <div className="kpi-valor num">{fmtMoney(data.totals.fotos)}</div>
              <div className="kpi-pe">{data.unevaluatedPhotos} foto(s) sem avaliação</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Roteiro</div>
              <div className="kpi-valor num">{fmtMoney(data.totals.roteiro)}</div>
              <div className="kpi-pe">{data.rows.length} promotor(es) no mês</div>
            </div>
            <div className={`kpi ${!closed && data.pendingJustifications > 0 ? 'acao' : ''}`}>
              <div className="kpi-label">Justificativas aguardando</div>
              <div className="kpi-valor num">{closed ? 0 : data.pendingJustifications}</div>
              {!closed && data.pendingJustifications > 0 && (
                <NavLink to={`/justificativas?month=${month}`} className="btn primary">
                  Avaliar agora
                </NavLink>
              )}
            </div>
          </div>

          {data.partial && <div className="alert">Mês em andamento: contado até {fmtDate(data.through)}. Os números ainda vão mudar.</div>}
          {closed && data.closing && (
            <div className="alert ok">
              Fechado em {fmtDateTime(data.closing.closedAt)} por {data.closing.closedBy.name}. Os números abaixo estão gravados e as decisões do mês estão travadas.
            </div>
          )}
          {!closed && data.reopened && (
            <div className="alert">
              Este mês já foi fechado e foi reaberto em {fmtDateTime(data.reopened.reopenedAt)}
              {data.reopened.reopenedBy ? ` por ${data.reopened.reopenedBy.name}` : ''}. Os números abaixo são ao vivo.
            </div>
          )}

          {data.rows.length === 0 ? (
            <Empty>Nenhum promotor com visitas neste mês.</Empty>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Promotor</th>
                    <th>Fotos aprovadas</th>
                    <th>Prêmio de fotos</th>
                    <th>Roteiro executado</th>
                    <th>Prêmio de roteiro</th>
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <Row key={r.promotor.id} r={r} />
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="toolbar" style={{ marginTop: 'var(--esp-4)' }}>
            {closed ? (
              <button className="btn" onClick={() => setConfirm('reopen')}>
                Reabrir mês
              </button>
            ) : (
              <button className="btn primary" disabled={!!blockReason} onClick={() => setConfirm('close')}>
                Fechar mês
              </button>
            )}
            {!closed && blockReason && <span className="muted">{blockReason}</span>}
          </div>
        </>
      )}

      {tiers && data && (
        <TiersModal
          config={data.config}
          onClose={() => setTiers(false)}
          onSaved={() => {
            setTiers(false)
            refresh()
          }}
        />
      )}

      {confirm && data && (
        <Modal
          title={confirm === 'close' ? 'Fechar o mês?' : 'Reabrir o mês?'}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <button className="btn" onClick={() => setConfirm(null)}>
                Cancelar
              </button>
              <button className="btn primary" disabled={act.isPending} onClick={() => act.mutate(confirm)}>
                {act.isPending ? 'Aguarde…' : confirm === 'close' ? 'Fechar mês' : 'Reabrir mês'}
              </button>
            </>
          }
        >
          {confirm === 'close' ? (
            <>
              <p>
                Ao fechar <strong>{monthName(month)}</strong>, o valor a pagar de cada promotor é gravado. O total fica em <strong>{fmtMoney(data.totals.total)}</strong>.
              </p>
              <ul>
                <li>Os números do mês não mudam mais, nem se você editar as faixas depois.</li>
                <li>As decisões das justificativas do mês ficam travadas: ninguém consegue aceitar ou recusar de novo.</li>
              </ul>
              <p className="muted">Se precisar corrigir algo, é possível reabrir o mês.</p>
            </>
          ) : (
            <>
              <p>
                Ao reabrir <strong>{monthName(month)}</strong>, os números voltam a ser calculados ao vivo e as justificativas do mês podem ser decididas de novo.
              </p>
              <p className="muted">Fica registrado quem reabriu e quando. Depois de corrigir, feche o mês outra vez para gravar os novos valores.</p>
            </>
          )}
          <ErrorBox error={act.error} />
        </Modal>
      )}
    </div>
  )
}
