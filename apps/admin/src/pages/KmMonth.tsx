import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api } from '../api'
import { useAuth } from '../auth'
import { distanceModeLabel, downloadCsv, fmtDate, fmtDateTime, fmtKm, fmtNumber, today, weekdayLabel } from '../format'
import type { KmCompareDay, KmMonth, KmMonthRow } from '../types'
import { Empty, ErrorBox, Field, Loading, Modal, PageHead } from '../ui'

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const monthName = (m: string) => `${MESES[Number(m.slice(5)) - 1]} de ${m.slice(0, 4)}`
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** O mês que vem (AAAA-MM): o km é pago antes, então o que se confere no fim de um mês é o seguinte. */
function nextMonth() {
  const [y, m] = today().split('-').map(Number) as [number, number]
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

/** Diferença em km com sinal: "+12,3 km", "−4,0 km", "0 km". */
function fmtDiffKm(km: number | null | undefined) {
  if (km == null) return '—'
  if (Math.abs(km) < 0.05) return '0 km'
  return `${km > 0 ? '+' : '−'}${fmtNumber(Math.abs(km), 1)} km`
}

const weekdayOf = (date: string) => weekdayLabel[new Date(`${date}T12:00:00Z`).getUTCDay()]!.slice(0, 3).toLowerCase()
const fmtDay = (date: string) => `${fmtDate(date).slice(0, 5)}, ${weekdayOf(date)}`

/** Por que o executado do dia saiu diferente do previsto. */
function Changes({ d }: { d: KmCompareDay }) {
  if (d.state === 'por_vir') return <span className="muted">—</span>
  if (d.state === 'a_calcular') {
    return (
      <span className="chip" title="O km do dia fecha alguns minutos depois que o promotor encerra o roteiro">
        km a calcular
      </span>
    )
  }
  const chips: ReactNode[] = []
  if (d.state === 'nao_trabalhou') {
    chips.push(
      <span key="falta" className="chip warn" title="Nenhum atendimento aberto no dia: o previsto inteiro é descontado">
        sem atendimento no dia
      </span>,
    )
  } else {
    if (d.plannedKm == null) {
      chips.push(
        <span key="fora" className="chip" title="O dia não estava na previsão do mês: o km feito entra inteiro">
          dia fora da previsão
        </span>,
      )
    }
    if (d.missed.length > 0) {
      chips.push(
        <span key="faltou" className="chip warn" title={`Previstos e não atendidos: ${d.missed.join(', ')}`}>
          {plural(d.missed.length, 'não atendido', 'não atendidos')}
        </span>,
      )
    }
    if (d.added.length > 0 && d.plannedKm != null) {
      chips.push(
        <span key="mais" className="chip" title={`Atendidos fora da previsão: ${d.added.join(', ')}`}>
          {plural(d.added.length, 'cliente a mais', 'clientes a mais')}
        </span>,
      )
    }
    if (d.reordered) {
      chips.push(
        <span key="ordem" className="chip" title={`Ordem atendida: ${d.executedClients.join(' → ')}`}>
          ordem diferente
        </span>,
      )
    }
    if (d.returned) {
      chips.push(
        <span key="voltou" className="chip" title="Abriu de novo um cliente já atendido, depois de passar por outro: o caminho de volta conta">
          voltou a um cliente
        </span>,
      )
    }
    if (d.homeOnly) {
      chips.push(
        <span
          key="casa"
          className="chip"
          title={
            d.homeOnly === 'executado'
              ? 'A casa do promotor foi marcada depois da previsão: a ida e a volta de casa entraram só no executado'
              : 'O dia foi calculado sem a casa do promotor: a ida e a volta de casa entraram só no previsto'
          }
        >
          {d.homeOnly === 'executado' ? 'casa fora da previsão' : 'casa só na previsão'}
        </span>,
      )
    }
  }
  if (chips.length === 0) {
    return Math.abs(d.diffKm ?? 0) < 0.05 ? (
      <span className="muted">como previsto</span>
    ) : (
      <span className="chip" title="Mesmos clientes, na mesma ordem: mudou a localização de um cliente ou a casa do promotor depois da previsão">
        rota recalculada
      </span>
    )
  }
  return <div className="chip-row">{chips}</div>
}

type OpenDay = { promotorId: string; date: string }

/**
 * Quilometragem do mês: o previsto de cada promotor (pago antes), o acerto dos dias já feitos que entra no pagamento e
 * o total. O mês fecha sozinho no dia 1º, ou antes pelo administrador, e grava os números. `renderDay` desenha o trajeto
 * de um dia (a mesma tela da aba de período).
 */
export function KmMonthView({ tabs, renderDay }: { tabs: ReactNode; renderDay: (day: OpenDay, onClose: () => void) => ReactNode }) {
  const isAdmin = useAuth().user?.role === 'ADMIN'
  const [month, setMonth] = useState(nextMonth)
  const [promotorId, setPromotorId] = useState<string | null>(null)
  const [openDay, setOpenDay] = useState<OpenDay | null>(null)
  const [confirm, setConfirm] = useState<'close' | 'reopen' | null>(null)
  const detailRef = useRef<HTMLDivElement>(null)
  const dayRef = useRef<HTMLDivElement>(null)
  const qc = useQueryClient()

  const query = useQuery({
    queryKey: ['km-month', month],
    queryFn: () => api<KmMonth>('/admin/km/month', { query: { month } }),
    enabled: /^\d{4}-\d{2}$/.test(month),
    placeholderData: (previous) => previous,
  })
  const data = query.data?.month === month ? query.data : undefined

  const act = useMutation({
    mutationFn: (kind: 'close' | 'reopen') => api<KmMonth>(`/admin/km/month/${kind}`, { method: 'POST', body: { month } }),
    onSuccess: () => {
      setConfirm(null)
      qc.invalidateQueries({ queryKey: ['km-month'] })
    },
  })

  useEffect(() => {
    if (promotorId) detailRef.current?.scrollIntoView({ block: 'start' })
  }, [promotorId])
  useEffect(() => {
    if (openDay) dayRef.current?.scrollIntoView({ block: 'start' })
  }, [openDay])

  const pickMonth = (m: string) => {
    setMonth(m)
    setOpenDay(null)
  }
  const pickPromotor = (id: string | null) => {
    setPromotorId(id)
    setOpenDay(null)
  }

  const closed = data?.status === 'FECHADO'
  const name = monthName(month)
  const noHome = data?.rows.filter((r) => r.planned.days > 0 && !r.home).map((r) => r.promotor.name) ?? []
  const check = data?.started
    ? data.rows.reduce(
        (t, r) => ({
          plannedKm: t.plannedKm + (r.check?.plannedKm ?? 0),
          executedKm: t.executedKm + (r.check?.executedKm ?? 0),
          diffKm: t.diffKm + (r.check?.diffKm ?? 0),
          days: t.days + (r.check?.days ?? 0),
        }),
        { plannedKm: 0, executedKm: 0, diffKm: 0, days: 0 },
      )
    : null

  const exportCsv = () => {
    if (!data) return
    downloadCsv(
      `quilometragem-${month}${closed ? '-fechado' : ''}.csv`,
      [
        'Promotor',
        'Dias previstos',
        'Visitas previstas',
        'Previsto do mês (km)',
        'Acerto: dias',
        'Acerto: previsto desses dias (km)',
        'Acerto: executado desses dias (km)',
        'Acerto (km)',
        'A pagar (km)',
        'Ida e volta de casa na previsão',
      ],
      data.rows.map((r) => [
        r.promotor.name,
        r.planned.days,
        r.planned.visits,
        r.planned.km,
        r.adjustment.days,
        r.adjustment.plannedKm,
        r.adjustment.executedKm,
        r.adjustment.diffKm,
        r.payKm,
        r.planned.days === 0 ? '' : r.home ? 'sim' : 'não (casa não marcada)',
      ]),
    )
  }

  return (
    <div className="stack">
      <PageHead
        title="Quilometragem"
        description="O km de cada promotor no mês: o previsto, que é pago antes, e o acerto do que foi feito diferente."
        help={
          <>
            Previsto: os clientes do roteiro fixo de cada dia do mês, na ordem cadastrada no roteiro, pelo caminho mais curto de carro de um ao seguinte,
            mais a ida e a volta de casa. É o km pago adiantado.
            <br />
            Executado: depois que o dia passa, o caminho mais curto entre os clientes na ordem em que o promotor atendeu, mais a ida e a volta de casa. O
            caminho que o GPS registrou não entra: uma saída no meio do expediente não vira km.
            <br />
            Acerto: a diferença do executado para o previsto. Atender em outra ordem ou um cliente a mais aumenta; cliente não atendido ou dia sem
            trabalho diminui. A diferença entra no pagamento seguinte, para mais ou para menos.
            <br />
            Fechar o mês grava o previsto dele e o acerto dos dias que já passaram. O mês fecha sozinho no dia 1º, às 6h, com o acerto do mês anterior
            inteiro. O administrador pode fechar antes: o acerto conta até a véspera, e os dias que faltam entram no fechamento seguinte. Depois de fechado, mudar o roteiro fixo não altera o previsto do mês: a diferença aparece no acerto.
          </>
        }
        actions={
          <>
            <button className="btn" onClick={exportCsv} disabled={!data || data.rows.length === 0}>
              Exportar planilha
            </button>
            {isAdmin && data && !closed && (
              <button className="btn primary" onClick={() => setConfirm('close')}>
                Fechar mês
              </button>
            )}
            {isAdmin && data && closed && (
              <button className="btn" onClick={() => setConfirm('reopen')}>
                Reabrir mês
              </button>
            )}
          </>
        }
      />
      {tabs}
      <div className="toolbar km-toolbar">
        <Field label="Mês do pagamento">
          <input className="input" type="month" value={month} onChange={(e) => e.target.value && pickMonth(e.target.value)} />
        </Field>
        {data && <span className={`chip ${closed ? '' : 'warn'}`}>{closed ? 'Mês fechado' : 'Mês em aberto'}</span>}
        {data?.autoCloseOn && <span className="muted small">Fecha sozinho em {fmtDate(data.autoCloseOn)}, a partir das 6h.</span>}
      </div>

      {query.isLoading && <Loading text="Calculando o mês…" />}
      <ErrorBox error={query.error} />

      {data && (
        <>
          {closed && data.closing && (
            <div className="alert ok">
              Fechado {data.closing.closedBy ? '' : 'automaticamente '}em {fmtDateTime(data.closing.closedAt)}
              {data.closing.closedBy ? ` por ${data.closing.closedBy.name}` : ''}. O previsto e o acerto abaixo estão gravados; o acerto contou os
              dias até {fmtDate(data.through)}.
            </div>
          )}
          {!closed && data.reopened && (
            <div className="alert">
              Este mês já foi fechado e foi reaberto em {fmtDateTime(data.reopened.reopenedAt)}
              {data.reopened.reopenedBy ? ` por ${data.reopened.reopenedBy.name}` : ''}. Os números abaixo são os de agora.
              {data.autoCloseOn ? '' : ' Ele não fecha mais sozinho: feche de novo quando terminar.'}
            </div>
          )}
          {!closed && data.distanceSource && data.distanceSource !== 'ruas' && (
            <div className="alert">
              As distâncias do previsto saíram {distanceModeLabel[data.distanceSource]}, menores que o caminho de carro. Com o servidor de rotas no ar elas
              saem pelas ruas: atualize a página em alguns minutos.
            </div>
          )}
          {noHome.length > 0 && (
            <div className="alert">
              Sem a casa marcada no cadastro, a previsão não conta a ida e a volta de casa: {noHome.join(', ')}. Marque a casa em Usuários
              {closed ? ' e reabra o mês para refazer a previsão' : ''}.
            </div>
          )}

          <section className="kpis" aria-label={`Totais de ${name}`}>
            <div className="kpi">
              <span className="kpi-label">Previsto de {MESES[Number(month.slice(5)) - 1]}</span>
              <span className="kpi-valor">
                {fmtNumber(data.totals.plannedKm, 1)}
                <small>km</small>
              </span>
              <span className="kpi-pe">
                {plural(data.rows.filter((r) => r.planned.days > 0).length, 'promotor', 'promotores')}, pelo roteiro fixo na ordem cadastrada
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Acerto de dias já feitos</span>
              <span className="kpi-valor">{fmtDiffKm(data.totals.adjustmentKm)}</span>
              <span className="kpi-pe">
                {data.totals.adjustmentDays > 0
                  ? `${plural(data.totals.adjustmentDays, 'dia', 'dias')} de meses anteriores, até ${fmtDate(data.through)}`
                  : data.previous.closed
                    ? 'Nenhum dia para acertar ainda'
                    : `Sem acerto: ${monthName(data.previous.month)} não teve a previsão fechada`}
                {data.totals.pendingDays > 0 && ` · ${plural(data.totals.pendingDays, 'dia', 'dias')} a calcular, para o próximo fechamento`}
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">A pagar</span>
              <span className="kpi-valor">
                {fmtNumber(data.totals.payKm, 1)}
                <small>km</small>
              </span>
              <span className="kpi-pe">Previsto do mês mais o acerto</span>
            </div>
            {check && (
              <div className="kpi">
                <span className="kpi-label">Feito no mês até agora</span>
                <span className="kpi-valor">
                  {fmtNumber(check.executedKm, 1)}
                  <small>km</small>
                </span>
                <span className="kpi-pe">
                  {check.days > 0
                    ? `${plural(check.days, 'dia', 'dias')}: previsto ${fmtNumber(check.plannedKm, 1)} km, diferença de ${fmtDiffKm(check.diffKm)}`
                    : 'Nenhum dia do mês fechou o km ainda'}
                </span>
              </div>
            )}
          </section>

          {data.rows.length === 0 ? (
            <Empty>Nenhum promotor com roteiro neste mês. Monte o roteiro fixo em Roteiros para a previsão aparecer.</Empty>
          ) : (
            <section className="panel">
              <div className="panel-head">
                <h2>Por promotor</h2>
                <span className="muted small">Abra um promotor para ver os dias: o previsto, o executado e o que mudou.</span>
              </div>
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Promotor</th>
                      <th className="r" title="Dias do mês com cliente no roteiro">
                        Dias
                      </th>
                      <th className="r" title="Roteiro fixo de cada dia, na ordem cadastrada, mais a ida e a volta de casa">
                        Previsto
                      </th>
                      <th className="r" title="Executado menos previsto, nos dias já feitos de meses anteriores que ainda não tinham entrado em pagamento">
                        Acerto
                      </th>
                      <th className="r" title="Previsto do mês mais o acerto">
                        A pagar
                      </th>
                      {data.started && (
                        <th className="r" title="Os dias deste mês que já passaram: o executado e a diferença para o previsto deles">
                          Feito no mês
                        </th>
                      )}
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((r) => {
                      const on = r.promotor.id === promotorId
                      return (
                        <tr key={r.promotor.id} className={`clickable ${on ? 'on' : ''}`} onClick={() => pickPromotor(on ? null : r.promotor.id)}>
                          <td>
                            <span className="nome">{r.promotor.name}</span>
                            {!r.promotor.active && <span className="chip"> inativo</span>}
                            {r.planned.days > 0 && !r.home && <div className="small texto-erro">sem a ida e a volta de casa</div>}
                          </td>
                          <td className="r">{r.planned.days || '—'}</td>
                          <td className="r">{r.planned.days ? fmtKm(r.planned.km) : '—'}</td>
                          <td className="r">
                            {r.adjustment.days > 0 ? fmtDiffKm(r.adjustment.diffKm) : '—'}
                            {r.adjustment.days > 0 && (
                              <div className="small muted">
                                {plural(r.adjustment.days, 'dia', 'dias')}: previsto {fmtNumber(r.adjustment.plannedKm, 1)}, feito {fmtNumber(r.adjustment.executedKm, 1)}
                              </div>
                            )}
                            {r.adjustment.pendingDays > 0 && <div className="small muted">{plural(r.adjustment.pendingDays, 'dia', 'dias')} a calcular</div>}
                          </td>
                          <td className="r">
                            <strong>{fmtKm(r.payKm)}</strong>
                          </td>
                          {data.started && (
                            <td className="r">
                              {r.check && r.check.days > 0 ? fmtKm(r.check.executedKm) : '—'}
                              {r.check && r.check.days > 0 && (
                                <div className="small muted">
                                  previsto {fmtNumber(r.check.plannedKm, 1)}, diferença de {fmtDiffKm(r.check.diffKm)}
                                </div>
                              )}
                            </td>
                          )}
                          <td className="r">
                            <button
                              className="btn small"
                              aria-pressed={on}
                              onClick={(e) => {
                                e.stopPropagation()
                                pickPromotor(on ? null : r.promotor.id)
                              }}
                            >
                              {on ? 'Fechar' : 'Ver dias'}
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {promotorId && (
            <div ref={detailRef} className="km-detail">
              <PromotorDays key={`${month}|${promotorId}`} month={month} promotorId={promotorId} openDay={openDay} onOpenDay={setOpenDay} onClose={() => pickPromotor(null)} />
            </div>
          )}
          {openDay && (
            <div ref={dayRef} className="km-detail">
              {renderDay(openDay, () => setOpenDay(null))}
            </div>
          )}
        </>
      )}

      {confirm && data && (
        <Modal
          title={confirm === 'close' ? `Fechar ${name}?` : `Reabrir ${name}?`}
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
                Ficam gravados o previsto de cada promotor (<strong>{fmtKm(data.totals.plannedKm)}</strong> no total) e o acerto de{' '}
                {plural(data.totals.adjustmentDays, 'dia já feito', 'dias já feitos')} (<strong>{fmtDiffKm(data.totals.adjustmentKm)}</strong>), contados até{' '}
                {fmtDate(data.through)}. Total a pagar: <strong>{fmtKm(data.totals.payKm)}</strong>.
              </p>
              <ul>
                <li>Mudar o roteiro fixo depois não altera o previsto deste mês: a diferença aparece no acerto do pagamento seguinte.</li>
                <li>Os dias acertados agora não entram em outro pagamento. Os que ainda não passaram entram no fechamento seguinte.</li>
              </ul>
              <p className="muted">Dá para reabrir o mês enquanto o acerto de outro mês não tiver usado esta previsão.</p>
            </>
          ) : (
            <>
              <p>
                O previsto de <strong>{name}</strong> volta a ser calculado pelo roteiro fixo de agora, e os dias acertados neste fechamento voltam a esperar o
                próximo.
              </p>
              <p className="muted">
                Se o pagamento já foi feito com os números gravados, exporte a planilha antes: ao fechar de novo, a comparação passa a ser com o previsto novo.
              </p>
            </>
          )}
          <ErrorBox error={act.error} />
        </Modal>
      )}
    </div>
  )
}

/** Os dias de um promotor: os que entram no acerto deste pagamento e os do próprio mês, com o previsto e o executado. */
function PromotorDays({
  month,
  promotorId,
  openDay,
  onOpenDay,
  onClose,
}: {
  month: string
  promotorId: string
  openDay: OpenDay | null
  onOpenDay: (day: OpenDay | null) => void
  onClose: () => void
}) {
  const query = useQuery({
    queryKey: ['km-month', month, promotorId],
    queryFn: () => api<KmMonth>('/admin/km/month', { query: { month, promotorId } }),
  })
  const row: KmMonthRow | undefined = query.data?.rows[0]
  const details = row?.details

  return (
    <section className="panel" aria-label="Dias do promotor">
      <div className="panel-head">
        <h2>{row ? `${row.promotor.name}, ${monthName(month)}` : 'Dias do promotor'}</h2>
        <button className="btn small" onClick={onClose}>
          Fechar
        </button>
      </div>
      {query.isLoading && <Loading text="Montando os dias…" />}
      {query.error != null && (
        <div className="panel-body">
          <ErrorBox error={query.error} />
        </div>
      )}
      {query.data && !row && (
        <div className="panel-body">
          <Empty>Nada previsto nem feito por este promotor no mês.</Empty>
        </div>
      )}
      {row && details && (
        <>
          <div className="panel-body km-day-sum">
            <span>
              Previsto do mês: <strong>{fmtKm(row.planned.km)}</strong> em {plural(row.planned.days, 'dia', 'dias')} · Acerto: <strong>{fmtDiffKm(row.adjustment.diffKm)}</strong> ·
              A pagar: <strong>{fmtKm(row.payKm)}</strong>
            </span>
          </div>
          {details.adjustment.length > 0 && (
            <DaysTable
              title="Acerto que entra neste pagamento"
              hint="Dias já feitos de meses anteriores. Clique num dia para ver o trajeto."
              days={details.adjustment}
              promotorId={promotorId}
              openDay={openDay}
              onOpenDay={onOpenDay}
            />
          )}
          {details.days.length > 0 && (
            <DaysTable
              title={`Dias de ${monthName(month)}`}
              hint={query.data?.started ? 'O previsto de cada dia e, nos que já passaram, o executado.' : 'O previsto de cada dia. O executado aparece depois que o dia passa.'}
              days={details.days}
              promotorId={promotorId}
              openDay={openDay}
              onOpenDay={onOpenDay}
              settled={query.data?.status === 'FECHADO' ? 'no próximo fechamento' : 'mês sem previsão fechada'}
            />
          )}
        </>
      )}
    </section>
  )
}

function DaysTable({
  title,
  hint,
  days,
  promotorId,
  openDay,
  onOpenDay,
  settled,
}: {
  title: string
  hint: string
  days: KmCompareDay[]
  promotorId: string
  openDay: OpenDay | null
  onOpenDay: (day: OpenDay | null) => void
  /** Mostra a coluna do pagamento em que a diferença do dia entrou; o texto é o do dia passado que ainda não entrou */
  settled?: string
}) {
  const showSettled = settled != null
  return (
    <>
      <div className="panel-head">
        <h2>{title}</h2>
        <span className="muted small">{hint}</span>
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th>Dia</th>
              <th title="Na ordem cadastrada no roteiro fixo">Clientes previstos</th>
              <th className="r">Previsto</th>
              <th className="r" title="Caminho mais curto entre os clientes na ordem em que foram atendidos, mais a ida e a volta de casa">
                Executado
              </th>
              <th className="r" title="Executado menos previsto">
                Diferença
              </th>
              <th>O que mudou</th>
              {showSettled && <th title="Em que pagamento a diferença do dia entrou">Acerto</th>}
            </tr>
          </thead>
          <tbody>
            {days.map((d) => {
              // Só o dia com atendimento tem trajeto para abrir
              const hasRoute = d.state === 'feito' || d.state === 'a_calcular'
              const on = openDay?.promotorId === promotorId && openDay.date === d.date
              const changed = d.executedClients.length > 0 && (d.reordered || d.returned || d.missed.length > 0 || d.added.length > 0)
              return (
                <tr
                  key={d.date}
                  className={`${hasRoute ? 'clickable' : ''} ${on ? 'on' : ''}`}
                  onClick={hasRoute ? () => onOpenDay(on ? null : { promotorId, date: d.date }) : undefined}
                  title={hasRoute ? (on ? 'Fechar o trajeto' : 'Ver o trajeto do dia') : undefined}
                >
                  <td className="num nowrap">{fmtDay(d.date)}</td>
                  <td>
                    {d.plannedClients.length > 0 ? plural(d.plannedClients.length, 'cliente', 'clientes') : <span className="muted">fora da previsão</span>}
                    {/* Dia igual ao previsto: a lista numa linha só. Com cliente a mais, a menos ou fora de ordem: as duas listas inteiras */}
                    {changed ? (
                      <div className="small muted">
                        {d.plannedClients.length > 0 && <div>Previsto: {d.plannedClients.join(' → ')}</div>}
                        <div>Feito: {d.executedClients.join(' → ')}</div>
                      </div>
                    ) : (
                      d.plannedClients.length > 0 && (
                        <div className="small muted km-clientes" title={d.plannedClients.join(' → ')}>
                          {d.plannedClients.join(' → ')}
                        </div>
                      )
                    )}
                  </td>
                  <td className="r nowrap">{fmtKm(d.plannedKm)}</td>
                  <td className="r nowrap">{d.state === 'a_calcular' ? <span className="muted">a calcular</span> : fmtKm(d.executedKm)}</td>
                  <td className="r nowrap">{d.diffKm == null ? '—' : <strong>{fmtDiffKm(d.diffKm)}</strong>}</td>
                  <td>
                    <Changes d={d} />
                  </td>
                  {showSettled && (
                    <td className="nowrap">
                      {d.settledIn ? (
                        <span className="chip">pago em {monthName(d.settledIn)}</span>
                      ) : d.state === 'por_vir' ? (
                        <span className="muted">—</span>
                      ) : (
                        <span className="muted">{settled}</span>
                      )}
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}
