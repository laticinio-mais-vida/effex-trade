import { visitReport } from './reports'

type Report = Awaited<ReturnType<typeof visitReport>>

const round1 = (n: number) => Math.round(n * 10) / 10

/**
 * Quilometragem do app do supervisor: um item por dia de promotor com deslocamento, com os mesmos números da tela
 * Quilometragem do painel (apps/admin/src/pages/Km.tsx, que monta os dias no navegador a partir do mesmo relatório).
 * O km do dia é o caminho mais curto entre os clientes (rota) mais a ida e a volta de casa. O km percorrido (GPS) vem
 * para comparar: a diferença para a rota (compareGpsKm x compareRouteKm) usa só os trechos sem almoço, porque o almoço
 * não conta no GPS.
 */
export function kmDays(report: Report) {
  const rowsByDay = new Map<string, Report['rows']>()
  for (const r of report.rows) {
    const key = `${r.promotor.id}|${r.date}`
    rowsByDay.set(key, [...(rowsByDay.get(key) ?? []), r])
  }
  return (
    report.days
      .map((d) => {
        const legs = (rowsByDay.get(`${d.promotor.id}|${d.date}`) ?? []).filter((r) => r.travelMin != null)
        const compared = legs.filter((r) => !r.afterLunch && r.travelKm != null && r.gpsKm != null)
        return {
          date: d.date,
          promotor: d.promotor,
          /** Trechos de deslocamento (da saída de um cliente até a chegada no seguinte) */
          legs: legs.length,
          /** Km do dia: rota entre clientes + ida e volta de casa; vazio enquanto o dia não foi calculado */
          totalKm: d.totalKm,
          /** Km pela rota entre clientes (o caminho mais curto de um cliente ao seguinte, em todos os trechos) */
          routeKm: d.travelKm,
          homeKm: d.homeKm,
          /** Km percorrido entre clientes (GPS), para comparar; vazio enquanto o dia não foi calculado */
          gpsKm: d.gpsKm,
          gpsEstimatedKm: d.gpsEstimatedKm,
          gpsCoverage: d.gpsCoverage,
          gpsPending: d.gpsPending,
          /** GPS e rota só dos trechos sem almoço, para a diferença entre os dois */
          compareGpsKm: compared.length ? round1(compared.reduce((s, r) => s + r.gpsKm!, 0)) : null,
          compareRouteKm: compared.length ? round1(compared.reduce((s, r) => s + r.travelKm!, 0)) : null,
        }
      })
      // Dia com um cliente só não tem trecho entre clientes, mas tem a ida e a volta de casa
      .filter((d) => d.legs > 0 || d.homeKm != null)
      .sort((a, b) => b.date.localeCompare(a.date) || a.promotor.name.localeCompare(b.promotor.name, 'pt-BR'))
  )
}

export async function kmSummary(filter: { from: string; to: string; promotorIds: string[] }) {
  return { from: filter.from, to: filter.to, days: kmDays(await visitReport(filter)) }
}
