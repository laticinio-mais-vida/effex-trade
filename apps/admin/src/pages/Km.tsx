import { useQuery } from '@tanstack/react-query'
import L from 'leaflet'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { CircleMarker, MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, useMap } from 'react-leaflet'
import { api } from '../api'
import { cssVar } from '../css'
import { addDays, downloadCsv, fmtDate, fmtKm, fmtLongDate, fmtNumber, fmtTime, today } from '../format'
import type { GpsCoverage, KmDay, KmDayLeg, Ref, Report, ReportRow } from '../types'
import { DateRange, Empty, ErrorBox, HelpLine, Loading, PageHead, PromotorSelect } from '../ui'
import { pinIcon } from '../mapIcons'
import { GpsKm } from './Reports'

type Coord = [number, number]

/** Um dia de um promotor, com os números que a tela compara. */
type DayKm = {
  key: string
  date: string
  promotor: Ref
  /** Trechos de deslocamento (da saída de um cliente até a chegada no seguinte) */
  legs: number
  /** Km percorrido (GPS); vazio enquanto o dia não foi calculado */
  gpsKm: number | null
  estimatedKm: number | null
  coverage: GpsCoverage | null
  pending: boolean
  /** Km pela rota só dos trechos sem almoço (o almoço não conta no km percorrido, então fica fora da comparação) */
  routeKm: number | null
}

type Totals = { days: number; gpsKm: number; routeKm: number | null; estimatedKm: number; pendingDays: number }

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const round1 = (n: number) => Math.round(n * 10) / 10
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Diferença do km percorrido para o km pela rota, em %. Sem rota para comparar: null. */
function diffPct(gps: number | null, route: number | null) {
  return gps != null && route ? ((gps - route) / route) * 100 : null
}

const fmtDiff = (pct: number | null) => (pct == null ? '—' : Math.round(pct) === 0 ? '0%' : `${pct > 0 ? '+' : '−'}${fmtNumber(Math.abs(pct), 0)}%`)

/** Dias com deslocamento no relatório de execução, com o km pela rota só dos trechos que contam. */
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
      const route = legs.filter((r) => !r.afterLunch && r.travelKm != null)
      return {
        key,
        date: d.date,
        promotor: d.promotor,
        legs: legs.length,
        gpsKm: d.gpsKm,
        estimatedKm: d.gpsEstimatedKm,
        coverage: d.gpsCoverage,
        pending: d.gpsPending,
        routeKm: route.length ? round1(sum(route.map((r) => r.travelKm!))) : null,
      }
    })
    .filter((d) => d.legs > 0)
    .sort((a, b) => b.date.localeCompare(a.date) || a.promotor.name.localeCompare(b.promotor.name))
}

/** Totais dos dias já calculados (os que ainda estão a calcular ficam fora, para a comparação com a rota não distorcer). */
function totalsOf(days: DayKm[]): Totals {
  const done = days.filter((d) => !d.pending && d.gpsKm != null)
  const withRoute = done.filter((d) => d.routeKm != null)
  return {
    days: done.length,
    gpsKm: round1(sum(done.map((d) => d.gpsKm!))),
    routeKm: withRoute.length ? round1(sum(withRoute.map((d) => d.routeKm!))) : null,
    estimatedKm: round1(sum(done.map((d) => d.estimatedKm ?? 0))),
    pendingDays: days.filter((d) => d.pending).length,
  }
}

export function KmPage() {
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
    return [...groups.values()].map((g) => ({ promotor: g.promotor, totals: totalsOf(g.days) })).sort((a, b) => b.totals.gpsKm - a.totals.gpsKm)
  }, [days])

  useEffect(() => {
    if (open) detailRef.current?.scrollIntoView({ block: 'start' })
  }, [open])

  const exportCsv = () =>
    downloadCsv(
      `quilometragem-${range.from}-a-${range.to}.csv`,
      ['Data', 'Promotor', 'Trechos', 'Km percorrido (GPS)', 'Km GPS estimado (sem sinal)', 'Km pela rota (trechos sem almoço)', 'Diferença GPS x rota (%)'],
      days.map((d) => {
        const pct = d.pending ? null : diffPct(d.gpsKm, d.routeKm)
        return [fmtDate(d.date), d.promotor.name, d.legs, d.pending ? 'a calcular' : d.gpsKm, d.pending ? '' : d.estimatedKm, d.routeKm, pct == null ? '' : Math.round(pct)]
      }),
    )

  const openDay = (d: DayKm) => setOpen({ promotorId: d.promotor.id, date: d.date })
  const isOpen = (d: DayKm) => open?.promotorId === d.promotor.id && open.date === d.date
  const pct = diffPct(totals.gpsKm, totals.routeKm)

  return (
    <div className="stack">
      <PageHead
        title="Quilometragem"
        description="Km percorrido pelo GPS de cada promotor, comparado com o caminho mais curto entre os clientes, e o trajeto de cada dia no mapa."
        actions={
          <button className="btn" onClick={exportCsv} disabled={days.length === 0}>
            Exportar planilha
          </button>
        }
      />
      <div className="toolbar km-toolbar">
        <DateRange from={range.from} to={range.to} onChange={setRange} />
        <PromotorSelect value={promotorId} onChange={setPromotorId} />
      </div>
      <div className="km-note">
        <HelpLine summary="Como o km é contado">
          Km percorrido (GPS): o caminho que o celular registrou da saída de um cliente até a chegada no seguinte. O almoço não conta, e
          paradas de alguns minutos no mesmo lugar viram um ponto só (dentro das lojas o GPS oscila e desenha rabiscos). Onde faltou GPS,
          aquele pedaço segue a rota estimada. É calculado alguns minutos depois que o promotor encerra o dia; os dias ainda a calcular
          ficam fora dos totais.
          <br />
          Km pela rota: o caminho mais curto de carro entre os mesmos clientes, sem os trechos com almoço. A diferença mostra desvios,
          voltas e trânsito.
        </HelpLine>
      </div>

      {query.isLoading && <Loading />}
      <ErrorBox error={query.error} />
      {query.data && days.length === 0 && <Empty>Nenhum deslocamento no período. Ajuste as datas ou o promotor.</Empty>}

      {days.length > 0 && (
        <>
          <section className="kpis" aria-label="Totais do período">
            <div className="kpi">
              <span className="kpi-label">Km percorrido (GPS)</span>
              <span className="kpi-valor">
                {fmtNumber(totals.gpsKm, 1)}
                <small>km</small>
              </span>
              <span className="kpi-pe">
                {totals.days ? `${plural(totals.days, 'dia', 'dias')}, média de ${fmtNumber(totals.gpsKm / totals.days, 1)} km por dia` : 'Nenhum dia calculado ainda'}
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Km pela rota</span>
              <span className="kpi-valor">
                {totals.routeKm != null ? fmtNumber(totals.routeKm, 1) : '—'}
                <small>km</small>
              </span>
              <span className="kpi-pe">Caminho mais curto entre os mesmos clientes</span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Diferença do GPS para a rota</span>
              <span className="kpi-valor">{fmtDiff(pct)}</span>
              <span className="kpi-pe">{pct == null ? 'Sem rota para comparar' : pct >= 0 ? 'O GPS percorreu mais que a rota' : 'O GPS percorreu menos que a rota'}</span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Sem GPS (estimado)</span>
              <span className="kpi-valor">
                {fmtNumber(totals.estimatedKm, 1)}
                <small>km</small>
              </span>
              <span className="kpi-pe">
                {totals.pendingDays > 0 ? `${plural(totals.pendingDays, 'dia', 'dias')} a calcular, fora dos totais` : 'Parte do km que seguiu a rota estimada'}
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
                      <th className="r">Km percorrido (GPS)</th>
                      <th className="r">Média por dia</th>
                      <th className="r" title="Caminho mais curto entre os mesmos clientes, sem os trechos com almoço">
                        Km pela rota
                      </th>
                      <th className="r">Diferença</th>
                      <th className="r" title="Parte do km sem GPS (sem sinal, celular desligado ou sem permissão), completada pela rota estimada">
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
                          <strong>{fmtKm(t.days ? t.gpsKm : null)}</strong>
                        </td>
                        <td className="r">{t.days ? fmtKm(t.gpsKm / t.days) : '—'}</td>
                        <td className="r">{fmtKm(t.routeKm)}</td>
                        <td className="r">{fmtDiff(diffPct(t.gpsKm, t.routeKm))}</td>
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
                    <th className="r">Km percorrido (GPS)</th>
                    <th className="r" title="Caminho mais curto entre os mesmos clientes, sem os trechos com almoço">
                      Km pela rota
                    </th>
                    <th className="r">Diferença</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {days.map((d) => (
                    <tr key={d.key} className={`clickable ${isOpen(d) ? 'on' : ''}`} onClick={() => openDay(d)}>
                      <td className="num nowrap">{fmtDate(d.date)}</td>
                      <td className="nowrap nome">{d.promotor.name}</td>
                      <td className="r">{d.legs}</td>
                      <td className="r">
                        <GpsKm km={d.gpsKm} coverage={d.coverage} pending={d.pending} />
                      </td>
                      <td className="r">{fmtKm(d.routeKm)}</td>
                      <td className="r">{d.pending ? '—' : fmtDiff(diffPct(d.gpsKm, d.routeKm))}</td>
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

/** Trajeto de um dia: mapa com o caminho que entrou na conta e os pontos brutos, e o km de cada trecho. */
function DayDetail({ promotorId, date, onClose }: { promotorId: string; date: string; onClose: () => void }) {
  const query = useQuery({
    queryKey: ['km-day', promotorId, date],
    queryFn: () => api<KmDay>('/admin/km/day', { query: { promotorId, date } }),
  })
  const [legId, setLegId] = useState<string | null>(null)
  const [raw, setRaw] = useState(true)
  const data = query.data
  const calculated = !!data?.calculatedAt
  const counted = data?.legs.filter((l) => !l.crossesLunch && l.routeKm != null) ?? []
  const gpsTotal = data && calculated ? sum(data.legs.map((l) => l.gpsKm ?? 0)) : null
  const routeTotal = counted.length ? sum(counted.map((l) => l.routeKm!)) : null
  const estimatedTotal = data && calculated ? sum(data.legs.map((l) => l.gpsEstimatedKm ?? 0)) : 0
  const discarded = data ? data.pings.filter((p) => p.mocked).length : 0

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
                Km percorrido (GPS): <strong>{fmtKm(gpsTotal)}</strong>
                {estimatedTotal > 0 && <> ({fmtNumber(estimatedTotal, 1)} km sem GPS, pela rota estimada)</>} · Km pela rota: <strong>{fmtKm(routeTotal)}</strong> ·
                Diferença: <strong>{fmtDiff(diffPct(gpsTotal, routeTotal))}</strong>
              </span>
            ) : (
              <span>
                Km percorrido (GPS) a calcular: ele é gravado alguns minutos depois que o promotor encerra o dia. O mapa já mostra o caminho
                que vai entrar na conta.
              </span>
            )}
            {discarded > 0 && <span className="texto-erro">{plural(discarded, 'ponto com GPS falso', 'pontos com GPS falso')} no dia (não contam).</span>}
          </div>
          {data.legs.length === 0 ? (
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
                      <th className="r">Km pela rota</th>
                      <th className="r">Km percorrido (GPS)</th>
                      <th>Observação</th>
                    </tr>
                  </thead>
                  <tbody>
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
                          <td className="r">
                            {leg.crossesLunch ? (
                              <span className="muted" title="Trecho com almoço: fica fora da comparação com a rota">
                                —
                              </span>
                            ) : (
                              fmtKm(leg.routeKm)
                            )}
                          </td>
                          <td className="r">
                            {calculated ? fmtKm(leg.gpsKm) : <span className="muted">a calcular</span>}
                            {!!leg.gpsEstimatedKm && <div className="small muted">{fmtNumber(leg.gpsEstimatedKm, 1)} km sem GPS</div>}
                          </td>
                          <td>
                            <div className="chip-row">
                              {leg.crossesLunch && (
                                <span className="chip" title="Do início do almoço até a volta (a abertura seguinte ou uma justificativa), o km não conta">
                                  almoço não conta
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
  const points = useMemo<Coord[]>(() => {
    const legPoints = (l: KmDayLeg) => [...l.runs.flat(), ...l.gaps.flat()]
    if (selected) return legPoints(selected)
    return [...data.legs.flatMap(legPoints), ...located.map((v): Coord => [v.client.latitude!, v.client.longitude!])]
  }, [data, selected, located])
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
            const label = `${legName(leg)}${leg.gpsKm != null ? `: ${fmtKm(leg.gpsKm)}` : ''}`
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
          {/* Pontos brutos por cima das linhas, para comparar com o caminho que conta */}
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
          {lunchAt && data.lunch && (
            <Marker position={lunchAt} icon={lunchIcon} zIndexOffset={-500}>
              <Tooltip>
                Almoço {fmtTime(data.lunch.start)}–{data.lunch.end ? fmtTime(data.lunch.end) : 'em curso'}: não conta no km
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
            Caminho que conta no km
          </span>
          <span>
            <i className="line dashed" />
            Sem GPS: rota estimada
          </span>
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
