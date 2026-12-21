import { useQuery } from '@tanstack/react-query'
import L from 'leaflet'
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CircleMarker, MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, useMap } from 'react-leaflet'
import { useSearchParams } from 'react-router-dom'
import { api } from '../api'
import { cssVar } from '../css'
import { addDays, downloadCsv, fmtDate, fmtKm, fmtLongDate, fmtNumber, fmtTime, today } from '../format'
import type { GpsCoverage, KmDay, KmDayLeg, Ref, Report, ReportRow } from '../types'
import { DateRange, Empty, ErrorBox, HelpLine, Loading, PageHead, PromotorSelect, Tabs } from '../ui'
import { homeIcon, pinIcon } from '../mapIcons'
import { KmMonthView } from './KmMonth'
import { GpsKm } from './Reports'

type Coord = [number, number]

/** Um dia de um promotor, com os números que a tela compara. */
type DayKm = {
  key: string
  date: string
  promotor: Ref
  /** Trechos de deslocamento (da saída de um cliente até a chegada no seguinte) */
  legs: number
  /** Km do dia: rota entre clientes + ida e volta de casa; vazio enquanto o dia não foi calculado */
  totalKm: number | null
  /** Km pela rota entre clientes: o caminho mais curto de um cliente ao seguinte, em todos os trechos (é o que conta) */
  routeKm: number | null
  /** Ida da casa até o primeiro cliente e volta do último até a casa (pela rota); vazias sem casa marcada */
  homeToFirstKm: number | null
  lastToHomeKm: number | null
  homeKm: number | null
  /** Km percorrido (GPS), para comparar com a rota; vazio enquanto o dia não foi calculado */
  gpsKm: number | null
  estimatedKm: number | null
  coverage: GpsCoverage | null
  pending: boolean
  /** GPS e rota só dos trechos sem almoço (o almoço não conta no GPS), para a diferença entre os dois */
  compareGpsKm: number | null
  compareRouteKm: number | null
}

type Totals = {
  days: number
  totalKm: number
  routeKm: number
  homeKm: number | null
  gpsKm: number
  estimatedKm: number
  compareGpsKm: number | null
  compareRouteKm: number | null
  pendingDays: number
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const round1 = (n: number) => Math.round(n * 10) / 10
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Diferença do km percorrido (GPS) para o km pela rota, em %. Sem rota para comparar: null. */
function diffPct(gps: number | null, route: number | null) {
  return gps != null && route ? ((gps - route) / route) * 100 : null
}

const fmtDiff = (pct: number | null) => (pct == null ? '—' : Math.round(pct) === 0 ? '0%' : `${pct > 0 ? '+' : '−'}${fmtNumber(Math.abs(pct), 0)}%`)

/** Dias com deslocamento no relatório de execução, com o GPS e a rota dos trechos sem almoço para comparar. */
function daysOf(report: Report): DayKm[] {
  const rowsByDay = new Map<string, ReportRow[]>()
  for (const r of report.rows) {
    const key = `${r.promotor.id}|${r.date}`
    rowsByDay.set(key, [...(rowsByDay.get(key) ?? []), r])
  }
  return report.days
    .map((d): DayKm => {
      const key = `${d.promotor.id}|${d.date}`
      const legs = (rowsByDay.get(key) ?? []).filter((r) => r.travelMin != null)
      const compared = legs.filter((r) => !r.afterLunch && r.travelKm != null && r.gpsKm != null)
      return {
        key,
        date: d.date,
        promotor: d.promotor,
        legs: legs.length,
        totalKm: d.totalKm,
        routeKm: d.travelKm,
        homeToFirstKm: d.homeToFirstKm,
        lastToHomeKm: d.lastToHomeKm,
        homeKm: d.homeKm,
        gpsKm: d.gpsKm,
        estimatedKm: d.gpsEstimatedKm,
        coverage: d.gpsCoverage,
        pending: d.gpsPending,
        compareGpsKm: compared.length ? round1(sum(compared.map((r) => r.gpsKm!))) : null,
        compareRouteKm: compared.length ? round1(sum(compared.map((r) => r.travelKm!))) : null,
      }
    })
    // Dia com um cliente só não tem trecho entre clientes, mas tem a ida e a volta de casa
    .filter((d) => d.legs > 0 || d.homeKm != null)
    .sort((a, b) => b.date.localeCompare(a.date) || a.promotor.name.localeCompare(b.promotor.name))
}

/** Totais dos dias já calculados (os que ainda estão a calcular ficam fora: falta a ida e a volta de casa). */
function totalsOf(days: DayKm[]): Totals {
  const done = days.filter((d) => !d.pending && d.totalKm != null)
  const withHome = done.filter((d) => d.homeKm != null)
  const compared = done.filter((d) => d.compareGpsKm != null && d.compareRouteKm != null)
  return {
    days: done.length,
    totalKm: round1(sum(done.map((d) => d.totalKm!))),
    routeKm: round1(sum(done.map((d) => d.routeKm ?? 0))),
    homeKm: withHome.length ? round1(sum(withHome.map((d) => d.homeKm!))) : null,
    gpsKm: round1(sum(done.map((d) => d.gpsKm ?? 0))),
    estimatedKm: round1(sum(done.map((d) => d.estimatedKm ?? 0))),
    compareGpsKm: compared.length ? round1(sum(compared.map((d) => d.compareGpsKm!))) : null,
    compareRouteKm: compared.length ? round1(sum(compared.map((d) => d.compareRouteKm!))) : null,
    pendingDays: days.filter((d) => d.pending).length,
  }
}

type KmTab = 'mes' | 'periodo'
const KM_TABS: { value: KmTab; label: string }[] = [
  { value: 'mes', label: 'Mês: previsto e acerto' },
  { value: 'periodo', label: 'Período: trajetos e GPS' },
]

/** Quilometragem: o mês (o previsto pago antes e o acerto, em KmMonth.tsx) e o período (o km feito dia a dia e o trajeto no mapa). */
export function KmPage() {
  const [params, setParams] = useSearchParams()
  const tab: KmTab = params.get('aba') === 'periodo' ? 'periodo' : 'mes'
  const tabs = <Tabs value={tab} options={KM_TABS} onChange={(v) => setParams(v === 'mes' ? {} : { aba: v }, { replace: true })} />
  if (tab === 'periodo') return <KmPeriodView tabs={tabs} />
  return (
    <KmMonthView
      tabs={tabs}
      renderDay={(day, onClose) => <DayDetail key={`${day.promotorId}|${day.date}`} promotorId={day.promotorId} date={day.date} onClose={onClose} />}
    />
  )
}

function KmPeriodView({ tabs }: { tabs: ReactNode }) {
  const [range, setRange] = useState({ from: addDays(today(), -6), to: today() })
  const [promotorId, setPromotorId] = useState('')
  const [open, setOpen] = useState<{ promotorId: string; date: string } | null>(null)
  const detailRef = useRef<HTMLDivElement>(null)

  // Mesma consulta do relatório de execução (a tela de relatórios e esta dividem o resultado)
  const query = useQuery({
    queryKey: ['report', range, promotorId],
    queryFn: () => api<Report>('/admin/reports/visits', { query: { ...range, promotorId } }),
  })
  const days = useMemo(() => (query.data ? daysOf(query.data) : []), [query.data])
  const totals = useMemo(() => totalsOf(days), [days])
  const byPromotor = useMemo(() => {
    const groups = new Map<string, { promotor: Ref; days: DayKm[] }>()
    for (const d of days) groups.set(d.promotor.id, { promotor: d.promotor, days: [...(groups.get(d.promotor.id)?.days ?? []), d] })
    return [...groups.values()].map((g) => ({ promotor: g.promotor, totals: totalsOf(g.days) })).sort((a, b) => b.totals.totalKm - a.totals.totalKm)
  }, [days])

  useEffect(() => {
    if (open) detailRef.current?.scrollIntoView({ block: 'start' })
  }, [open])

  const exportCsv = () =>
    downloadCsv(
      `quilometragem-${range.from}-a-${range.to}.csv`,
      [
        'Data',
        'Promotor',
        'Trechos',
        'Km total (rota entre clientes + casa)',
        'Km entre clientes (rota)',
        'Km casa até o 1º cliente (rota)',
        'Km último cliente até a casa (rota)',
        'Km percorrido entre clientes (GPS)',
        'Km GPS estimado (sem sinal)',
        'Diferença GPS x rota, trechos sem almoço (%)',
      ],
      days.map((d) => {
        const pct = d.pending ? null : diffPct(d.compareGpsKm, d.compareRouteKm)
        return [
          fmtDate(d.date),
          d.promotor.name,
          d.legs,
          d.pending ? 'a calcular' : d.totalKm,
          d.routeKm,
          d.homeToFirstKm,
          d.lastToHomeKm,
          d.pending ? '' : d.gpsKm,
          d.pending ? '' : d.estimatedKm,
          pct == null ? '' : Math.round(pct),
        ]
      }),
    )

  const openDay = (d: DayKm) => setOpen({ promotorId: d.promotor.id, date: d.date })
  const isOpen = (d: DayKm) => open?.promotorId === d.promotor.id && open.date === d.date
  const pct = diffPct(totals.compareGpsKm, totals.compareRouteKm)

  return (
    <div className="stack">
      <PageHead
        title="Quilometragem"
        description="Km feito por cada promotor no período: o caminho mais curto entre os clientes mais a ida e a volta de casa, o percorrido pelo GPS para comparar e o trajeto de cada dia no mapa."
        actions={
          <button className="btn" onClick={exportCsv} disabled={days.length === 0}>
            Exportar planilha
          </button>
        }
      />
      {tabs}
      <div className="toolbar km-toolbar">
        <DateRange from={range.from} to={range.to} onChange={setRange} />
        <PromotorSelect value={promotorId} onChange={setPromotorId} />
      </div>
      <div className="km-note">
        <HelpLine summary="Como o km é contado">
          Km total: o caminho mais curto de carro entre os clientes, na ordem em que foram atendidos, mais a ida e a volta de casa. Uma saída no meio
          do expediente (para resolver alguma coisa pessoal, por exemplo) não aumenta o km. O km do dia fecha alguns minutos depois que o promotor
          encerra o dia; os dias ainda a calcular ficam fora dos totais.
          <br />
          Entre clientes (rota): da localização cadastrada de um cliente até a do seguinte. O trecho com almoço no meio conta de um cliente ao outro,
          sem o desvio até o almoço.
          <br />
          Ida e volta de casa: com a casa do promotor marcada no cadastro (Usuários), o caminho mais curto de carro da casa até o primeiro cliente e
          do último cliente até a casa (o GPS só liga no primeiro check-in). Vale para os dias calculados depois que a casa foi marcada.
          <br />
          Percorrido (GPS): o caminho que o celular registrou da saída de um cliente até a chegada no seguinte, sem o almoço. Não entra no km: serve
          para conferir. A diferença para a rota (só nos trechos sem almoço) mostra desvios, voltas e trânsito.
        </HelpLine>
      </div>

      {query.isLoading && <Loading />}
      <ErrorBox error={query.error} />
      {query.data && days.length === 0 && <Empty>Nenhum deslocamento no período. Ajuste as datas ou o promotor.</Empty>}

      {days.length > 0 && (
        <>
          <section className="kpis" aria-label="Totais do período">
            <div className="kpi">
              <span className="kpi-label">Km total</span>
              <span className="kpi-valor">
                {fmtNumber(totals.totalKm, 1)}
                <small>km</small>
              </span>
              <span className="kpi-pe">
                {totals.days ? `${plural(totals.days, 'dia', 'dias')}, média de ${fmtNumber(totals.totalKm / totals.days, 1)} km por dia` : 'Nenhum dia calculado ainda'}
                {totals.pendingDays > 0 && ` · ${plural(totals.pendingDays, 'dia', 'dias')} a calcular, fora dos totais`}
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Entre clientes (rota)</span>
              <span className="kpi-valor">
                {fmtNumber(totals.routeKm, 1)}
                <small>km</small>
              </span>
              <span className="kpi-pe">Caminho mais curto de carro de um cliente ao seguinte</span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Ida e volta de casa</span>
              <span className="kpi-valor">
                {totals.homeKm != null ? fmtNumber(totals.homeKm, 1) : '—'}
                <small>km</small>
              </span>
              <span className="kpi-pe">
                {totals.homeKm != null ? 'Pela rota, da casa até o primeiro cliente e do último até a casa' : 'Marque a casa do promotor em Usuários para contar'}
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Diferença do GPS para a rota</span>
              <span className="kpi-valor">{fmtDiff(pct)}</span>
              <span className="kpi-pe">
                {totals.days ? `Percorrido pelo GPS entre os clientes: ${fmtNumber(totals.gpsKm, 1)} km, fora do km total` : 'Sem GPS para comparar'}
                {totals.estimatedKm > 0 && ` (${fmtNumber(totals.estimatedKm, 1)} km sem sinal)`}
              </span>
            </div>
          </section>

          {open && (
            <div ref={detailRef} className="km-detail">
              <DayDetail key={`${open.promotorId}|${open.date}`} promotorId={open.promotorId} date={open.date} onClose={() => setOpen(null)} />
            </div>
          )}

          {!promotorId && byPromotor.length > 1 && (
            <section className="panel">
              <div className="panel-head">
                <h2>Por promotor</h2>
              </div>
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Promotor</th>
                      <th className="r">Dias</th>
                      <th className="r" title="Rota entre os clientes mais a ida e a volta de casa">
                        Km total
                      </th>
                      <th className="r">Média por dia</th>
                      <th className="r" title="Caminho mais curto de carro de um cliente ao seguinte">
                        Entre clientes (rota)
                      </th>
                      <th className="r" title="Da casa até o primeiro cliente e do último até a casa, pela rota">
                        Ida e volta de casa
                      </th>
                      <th className="r" title="Caminho que o celular registrou entre os clientes, sem o almoço. Não entra no km total">
                        Percorrido (GPS)
                      </th>
                      <th className="r" title="Do GPS para a rota, só nos trechos sem almoço">
                        Diferença
                      </th>
                      <th className="r" title="Parte do km percorrido sem GPS (sem sinal, celular desligado ou sem permissão), completada pela rota estimada">
                        Sem GPS
                      </th>
                      <th className="r">A calcular</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byPromotor.map(({ promotor, totals: t }) => (
                      <tr key={promotor.id}>
                        <td className="nowrap">
                          <button className="linklike nome" onClick={() => setPromotorId(promotor.id)} title="Ver só este promotor">
                            {promotor.name}
                          </button>
                        </td>
                        <td className="r">{t.days}</td>
                        <td className="r">
                          <strong>{fmtKm(t.days ? t.totalKm : null)}</strong>
                        </td>
                        <td className="r">{t.days ? fmtKm(t.totalKm / t.days) : '—'}</td>
                        <td className="r">{fmtKm(t.days ? t.routeKm : null)}</td>
                        <td className="r">{fmtKm(t.homeKm)}</td>
                        <td className="r">{fmtKm(t.days ? t.gpsKm : null)}</td>
                        <td className="r">{fmtDiff(diffPct(t.compareGpsKm, t.compareRouteKm))}</td>
                        <td className="r">{t.estimatedKm ? fmtKm(t.estimatedKm) : '—'}</td>
                        <td className="r">{t.pendingDays ? plural(t.pendingDays, 'dia', 'dias') : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="panel">
            <div className="panel-head">
              <h2>Por dia</h2>
              <span className="muted small">Abra um dia para ver o trajeto no mapa e o km de cada trecho.</span>
            </div>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Data</th>
                    <th>Promotor</th>
                    <th className="r">Trechos</th>
                    <th className="r" title="Rota entre os clientes mais a ida e a volta de casa">
                      Km total
                    </th>
                    <th className="r" title="Caminho mais curto de carro de um cliente ao seguinte">
                      Entre clientes (rota)
                    </th>
                    <th className="r" title="Da casa até o primeiro cliente e do último até a casa, pela rota">
                      Ida e volta de casa
                    </th>
                    <th className="r" title="Caminho que o celular registrou entre os clientes, sem o almoço. Não entra no km total">
                      Percorrido (GPS)
                    </th>
                    <th className="r" title="Do GPS para a rota, só nos trechos sem almoço">
                      Diferença
                    </th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {days.map((d) => (
                    <tr key={d.key} className={`clickable ${isOpen(d) ? 'on' : ''}`} onClick={() => openDay(d)}>
                      <td className="num nowrap">{fmtDate(d.date)}</td>
                      <td className="nowrap nome">{d.promotor.name}</td>
                      <td className="r">{d.legs}</td>
                      <td className="r">{d.pending ? <span className="muted">a calcular</span> : <strong>{fmtKm(d.totalKm)}</strong>}</td>
                      <td className="r">{fmtKm(d.routeKm)}</td>
                      <td className="r">{d.pending ? '—' : fmtKm(d.homeKm)}</td>
                      <td className="r">
                        <GpsKm km={d.gpsKm} coverage={d.coverage} pending={d.pending} />
                      </td>
                      <td className="r">{d.pending ? '—' : fmtDiff(diffPct(d.compareGpsKm, d.compareRouteKm))}</td>
                      <td className="r">
                        <button
                          className="btn small"
                          aria-pressed={isOpen(d)}
                          onClick={(e) => {
                            e.stopPropagation()
                            openDay(d)
                          }}
                        >
                          Ver trajeto
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  )
}

const legName = (leg: KmDayLeg) => `${leg.from.position}. ${leg.from.name} → ${leg.to.position}. ${leg.to.name}`

/** Trajeto de um dia: o km de cada trecho (pela rota, que conta, e pelo GPS) e o mapa com o caminho registrado e os pontos brutos. */
function DayDetail({ promotorId, date, onClose }: { promotorId: string; date: string; onClose: () => void }) {
  const query = useQuery({
    queryKey: ['km-day', promotorId, date],
    queryFn: () => api<KmDay>('/admin/km/day', { query: { promotorId, date } }),
  })
  const [legId, setLegId] = useState<string | null>(null)
  const [raw, setRaw] = useState(true)
  const data = query.data
  const calculated = !!data?.calculatedAt
  const routed = data?.legs.filter((l) => l.routeKm != null) ?? []
  const routeTotal = routed.length ? sum(routed.map((l) => l.routeKm!)) : null
  const gpsTotal = data && calculated ? sum(data.legs.map((l) => l.gpsKm ?? 0)) : null
  const estimatedTotal = data && calculated ? sum(data.legs.map((l) => l.gpsEstimatedKm ?? 0)) : 0
  // Diferença do GPS para a rota só nos trechos sem almoço (o almoço não conta no GPS)
  const compared = calculated ? (data?.legs.filter((l) => !l.crossesLunch && l.routeKm != null && l.gpsKm != null) ?? []) : []
  const pct = compared.length ? diffPct(sum(compared.map((l) => l.gpsKm!)), sum(compared.map((l) => l.routeKm!))) : null
  const discarded = data ? data.pings.filter((p) => p.mocked).length : 0
  const home = data?.home ?? null
  const homeTotal = home && calculated && (home.toFirstKm != null || home.toHomeKm != null) ? (home.toFirstKm ?? 0) + (home.toHomeKm ?? 0) : null
  const pickRow = (id: string) => setLegId(legId === id ? null : id)

  return (
    <section className="panel" aria-label="Trajeto do dia">
      <div className="panel-head">
        <h2>
          {data ? `Trajeto de ${data.promotor.name}` : 'Trajeto'}, {fmtLongDate(date)}
        </h2>
        <div className="btn-row">
          <label className="check">
            <input type="checkbox" checked={raw} onChange={(e) => setRaw(e.target.checked)} />
            Pontos brutos do GPS
          </label>
          <button className="btn small" onClick={onClose}>
            Fechar
          </button>
        </div>
      </div>
      {query.isLoading && <Loading text="Montando o trajeto…" />}
      {query.error != null && (
        <div className="panel-body">
          <ErrorBox error={query.error} />
        </div>
      )}
      {data && (
        <>
          <div className="panel-body km-day-sum">
            {calculated ? (
              <span>
                Km do dia: <strong>{fmtKm((routeTotal ?? 0) + (homeTotal ?? 0))}</strong> · Entre clientes (rota): <strong>{fmtKm(routeTotal)}</strong>
                {homeTotal != null && (
                  <>
                    {' '}
                    · Ida e volta de casa: <strong>{fmtKm(homeTotal)}</strong>
                  </>
                )}{' '}
                · Percorrido (GPS), para comparar: <strong>{fmtKm(gpsTotal)}</strong>
                {estimatedTotal > 0 && <> ({fmtNumber(estimatedTotal, 1)} km sem GPS, pela rota estimada)</>} · Diferença: <strong>{fmtDiff(pct)}</strong>
              </span>
            ) : (
              <span>
                Km a calcular: ele fecha alguns minutos depois que o promotor encerra o dia{home ? ', com a ida e a volta de casa' : ''}. A rota de cada trecho
                já aparece na tabela, e o mapa mostra o caminho que o GPS registrou.
              </span>
            )}
            {discarded > 0 && <span className="texto-erro">{plural(discarded, 'ponto com GPS falso', 'pontos com GPS falso')} no dia (não contam).</span>}
          </div>
          {data.legs.length === 0 && !home ? (
            <div className="panel-body">
              <Empty>Nenhum deslocamento entre clientes neste dia.</Empty>
            </div>
          ) : (
            <>
              <DayMap data={data} legId={legId} raw={raw} onPickLeg={setLegId} />
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Trecho</th>
                      <th>Saída e chegada</th>
                      <th className="r" title="Caminho mais curto de carro: é o que conta no km do dia">
                        Km pela rota
                      </th>
                      <th className="r" title="Caminho que o celular registrou, para comparar com a rota">
                        Km percorrido (GPS)
                      </th>
                      <th>Observação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {home && <HomeRow going home={home} calculated={calculated} on={legId === HOME_OUT} onPick={() => pickRow(HOME_OUT)} />}
                    {data.legs.map((leg) => {
                      const on = leg.id === legId
                      const empty = leg.runs.length === 0 && leg.gaps.length === 0
                      return (
                        <tr key={leg.id} className={`clickable ${on ? 'on' : ''}`} onClick={() => setLegId(on ? null : leg.id)} title={on ? 'Mostrar o dia inteiro' : 'Destacar no mapa'}>
                          <td>
                            <span className="nome">
                              {leg.from.position}. {leg.from.name}
                            </span>
                            <div className="small muted">
                              para {leg.to.position}. {leg.to.name}
                            </div>
                          </td>
                          <td className="num nowrap">
                            {fmtTime(leg.start)}–{fmtTime(leg.end)}
                          </td>
                          <td className="r">{fmtKm(leg.routeKm)}</td>
                          <td className="r">
                            {calculated ? fmtKm(leg.gpsKm) : <span className="muted">a calcular</span>}
                            {!!leg.gpsEstimatedKm && <div className="small muted">{fmtNumber(leg.gpsEstimatedKm, 1)} km sem GPS</div>}
                          </td>
                          <td>
                            <div className="chip-row">
                              {leg.crossesLunch && (
                                <span
                                  className="chip"
                                  title="A rota conta o trecho de um cliente ao outro, sem o desvio até o almoço. No GPS, do início do almoço até a volta não conta, e o trecho fica fora da diferença"
                                >
                                  almoço no meio
                                </span>
                              )}
                              {leg.from.visitId === leg.to.visitId && <span className="chip">voltou ao mesmo cliente</span>}
                              {leg.gaps.length > 0 && (
                                <span className="chip warn" title="Faltou GPS em parte do trecho: essa parte segue a rota estimada">
                                  parte sem GPS
                                </span>
                              )}
                              {empty && !leg.crossesLunch && <span className="chip warn">sem pontos de GPS</span>}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                    {home && <HomeRow going={false} home={home} calculated={calculated} on={legId === HOME_BACK} onPick={() => pickRow(HOME_BACK)} />}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}

/** Ids da ida e da volta de casa para destacar no mapa (os trechos entre clientes usam o id da abertura). */
const HOME_OUT = 'casa-ida'
const HOME_BACK = 'casa-volta'

/** Linha da ida (casa até o primeiro cliente) ou da volta (último cliente até a casa) na tabela de trechos do dia. */
function HomeRow({ going, home, calculated, on, onPick }: { going: boolean; home: NonNullable<KmDay['home']>; calculated: boolean; on: boolean; onPick: () => void }) {
  const end = going ? home.first : home.last
  const km = going ? home.toFirstKm : home.toHomeKm
  const client = `${end.position}. ${end.name}`
  return (
    <tr className={`clickable ${on ? 'on' : ''}`} onClick={onPick} title={on ? 'Mostrar o dia inteiro' : 'Destacar no mapa'}>
      <td>
        <span className="nome">{going ? 'Casa' : client}</span>
        <div className="small muted">para {going ? client : 'casa'}</div>
      </td>
      <td className="num nowrap">{going ? `até ${fmtTime(end.at)}` : `a partir de ${fmtTime(end.at)}`}</td>
      <td className="r">{calculated ? fmtKm(km) : <span className="muted">a calcular</span>}</td>
      <td className="r">
        <span className="muted" title="O GPS só liga no primeiro check-in: a ida e a volta de casa contam pela rota">
          —
        </span>
      </td>
      <td>
        <div className="chip-row">
          <span className="chip" title="Caminho mais curto de carro entre a casa marcada no cadastro do promotor e o cliente. Entra no km do dia">
            {going ? 'ida de casa' : 'volta para casa'}, pela rota
          </span>
        </div>
      </td>
    </tr>
  )
}

/** Enquadra o mapa quando muda o dia ou o trecho destacado. */
function FitTo({ points, fitKey }: { points: Coord[]; fitKey: string }) {
  const map = useMap()
  const done = useRef<string | null>(null)
  useEffect(() => {
    if (done.current === fitKey || points.length === 0) return
    map.fitBounds(L.latLngBounds(points), { padding: [40, 40], maxZoom: 17 })
    done.current = fitKey
  }, [fitKey, points, map])
  return null
}

/** Onde o almoço começou: selo pequeno ao lado do ponto (costuma ser na loja, e o pino dela continua visível) */
const lunchIcon = L.divIcon({ className: '', html: '<div class="pin-mini">A</div>', iconSize: [16, 16], iconAnchor: [-8, 26] })

function DayMap({ data, legId, raw, onPickLeg }: { data: KmDay; legId: string | null; raw: boolean; onPickLeg: (id: string | null) => void }) {
  const colors = useMemo(() => ({ path: cssVar('--marinho'), focus: cssVar('--em-atendimento'), raw: cssVar('--neutro'), fake: cssVar('--nao-feito'), ring: cssVar('--superficie') }), [])
  const located = useMemo(() => data.visits.filter((v) => v.client.latitude != null && v.client.longitude != null), [data])
  const selected = data.legs.find((l) => l.id === legId) ?? null
  // Ida e volta de casa: linha pontilhada da casa até o cliente (o km é pela rota; o desenho só liga os dois pontos)
  const home = data.home
  const homeAt = home?.point ?? null
  const homeLines = useMemo(() => {
    if (!home || !homeAt) return []
    const lines = [
      { id: HOME_OUT, from: homeAt, to: home.first.point, label: `Casa → ${home.first.position}. ${home.first.name}`, km: home.toFirstKm },
      { id: HOME_BACK, from: home.last.point, to: homeAt, label: `${home.last.position}. ${home.last.name} → casa`, km: home.toHomeKm },
    ]
    return lines.flatMap((l) => (l.from && l.to ? [{ ...l, positions: [l.from, l.to] as Coord[] }] : []))
  }, [home, homeAt])
  const selectedHome = homeLines.find((l) => l.id === legId) ?? null
  const points = useMemo<Coord[]>(() => {
    const legPoints = (l: KmDayLeg) => [...l.runs.flat(), ...l.gaps.flat()]
    if (selected) return legPoints(selected)
    if (selectedHome) return selectedHome.positions
    return [...data.legs.flatMap(legPoints), ...located.map((v): Coord => [v.client.latitude!, v.client.longitude!]), ...(homeAt ? [homeAt] : [])]
  }, [data, selected, selectedHome, located, homeAt])
  const dayOpen = data.date === today() && !data.closedAt
  const hasFake = data.pings.some((p) => p.mocked)
  const lunchAt = data.lunch && data.lunch.latitude != null && data.lunch.longitude != null ? ([data.lunch.latitude, data.lunch.longitude] as Coord) : null

  return (
    <>
      <div className="km-map">
        <MapContainer center={[-12.97, -38.48]} zoom={12} scrollWheelZoom preferCanvas>
          <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
          <FitTo points={points} fitKey={`${data.date}|${data.promotor.id}|${legId ?? ''}`} />
          {data.legs.map((leg) => {
            const on = leg.id === legId
            const style = { color: on ? colors.focus : colors.path, opacity: legId && !on ? 0.25 : 0.9 }
            const kms = [leg.routeKm != null && `${fmtKm(leg.routeKm)} pela rota`, leg.gpsKm != null && `${fmtKm(leg.gpsKm)} pelo GPS`].filter(Boolean)
            const label = `${legName(leg)}${kms.length ? `: ${kms.join(' · ')}` : ''}`
            const pick = { click: () => onPickLeg(on ? null : leg.id) }
            return (
              <Fragment key={leg.id}>
                {leg.runs.map((run, i) => (
                  <Polyline key={`r${i}`} positions={run} pathOptions={{ ...style, weight: on ? 5 : 3 }} eventHandlers={pick}>
                    <Tooltip sticky>{label}</Tooltip>
                  </Polyline>
                ))}
                {leg.gaps.map((gap, i) => (
                  <Polyline key={`g${i}`} positions={gap} pathOptions={{ ...style, weight: on ? 4 : 2, dashArray: '6 8' }} eventHandlers={pick}>
                    <Tooltip sticky>{legName(leg)}: sem GPS neste pedaço, segue a rota estimada</Tooltip>
                  </Polyline>
                ))}
              </Fragment>
            )
          })}
          {homeLines.map((l) => {
            const on = l.id === legId
            return (
              <Polyline
                key={l.id}
                positions={l.positions}
                pathOptions={{ color: on ? colors.focus : colors.path, weight: on ? 4 : 3, opacity: legId && !on ? 0.25 : 0.9, dashArray: '1 8', lineCap: 'round' }}
                eventHandlers={{ click: () => onPickLeg(on ? null : l.id) }}
              >
                <Tooltip sticky>
                  {l.label}: {l.km != null ? `${fmtKm(l.km)} pela rota` : 'pela rota, a calcular'}
                </Tooltip>
              </Polyline>
            )
          })}
          {/* Pontos brutos por cima das linhas, para comparar com o caminho já limpo */}
          {raw &&
            data.pings.map((p, i) => (
              <CircleMarker
                key={i}
                center={[p.latitude, p.longitude]}
                radius={p.mocked ? 5 : 4}
                pathOptions={{ color: colors.ring, weight: 1, opacity: 1, fillColor: p.mocked ? colors.fake : colors.raw, fillOpacity: 0.85 }}
              >
                <Tooltip>
                  {fmtTime(p.at)}
                  {p.accuracy != null && ` · margem de erro ${Math.round(p.accuracy)} m`}
                  {p.mocked && ' · GPS falso, não conta'}
                </Tooltip>
              </CircleMarker>
            ))}
          {located.map((v) => (
            <Marker key={v.id} position={[v.client.latitude!, v.client.longitude!]} icon={pinIcon(v.status, v.position, dayOpen)}>
              <Popup>
                <strong>
                  {v.position}. {v.client.name}
                </strong>
                <br />
                {v.checkinAt ? `Check-in ${fmtTime(v.checkinAt)}${v.checkoutAt ? ` · check-out ${fmtTime(v.checkoutAt)}` : ''}` : 'Sem check-in'}
              </Popup>
            </Marker>
          ))}
          {homeAt && (
            <Marker position={homeAt} icon={homeIcon} zIndexOffset={-200}>
              <Tooltip>Casa de {data.promotor.name}</Tooltip>
            </Marker>
          )}
          {lunchAt && data.lunch && (
            <Marker position={lunchAt} icon={lunchIcon} zIndexOffset={-500}>
              <Tooltip>
                Almoço {fmtTime(data.lunch.start)}–{data.lunch.end ? fmtTime(data.lunch.end) : 'em curso'}: o desvio até ele não conta no km
              </Tooltip>
            </Marker>
          )}
        </MapContainer>
      </div>
      {/* Legenda numa faixa embaixo do mapa, sem cobrir o trajeto */}
      <div className="km-legend">
        <div className="legend">
          <span>
            <i className="line" />
            Caminho registrado pelo GPS
          </span>
          <span>
            <i className="line dashed" />
            Sem GPS: rota estimada
          </span>
          {homeLines.length > 0 && (
            <span>
              <i className="line dotted" />
              Ida e volta de casa (km pela rota)
            </span>
          )}
          {homeAt && (
            <span>
              <i className="pin marinho">
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12 3 2 12h3v8h5v-6h4v6h5v-8h3z" />
                </svg>
              </i>
              Casa do promotor
            </span>
          )}
          {raw && (
            <span>
              <i className="dot bruto" />
              Ponto bruto do GPS
            </span>
          )}
          {raw && hasFake && (
            <span>
              <i className="dot falso" />
              GPS falso (não conta)
            </span>
          )}
          {lunchAt && (
            <span>
              <i className="pin-mini">A</i>
              Onde o almoço começou
            </span>
          )}
        </div>
        <span className="muted">Número no pino = ordem no roteiro. Clique num trecho no mapa ou na tabela para destacar.</span>
      </div>
    </>
  )
}
