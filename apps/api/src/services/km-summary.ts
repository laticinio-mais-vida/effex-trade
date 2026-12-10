import { visitReport } from './reports'

type Report = Awaited<ReturnType<typeof visitReport>>

const round1 = (n: number) => Math.round(n * 10) / 10

/**
 * Quilometragem do app do supervisor: um item por dia de promotor com deslocamento, com os mesmos números da tela
 * Quilometragem do painel (apps/admin/src/pages/Km.tsx, que monta os dias no navegador a partir do mesmo relatório).
 * O km pela rota soma só os trechos sem almoço, para comparar com o km percorrido (GPS), que não conta o almoço.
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
        const route = legs.filter((r) => !r.afterLunch && r.travelKm != null)
        return {
          date: d.date,
          promotor: d.promotor,
          /** Trechos de deslocamento (da saída de um cliente até a chegada no seguinte) */
          legs: legs.length,
          /** Km percorrido entre clientes (GPS); vazio enquanto o dia não foi calculado */
          gpsKm: d.gpsKm,
          gpsEstimatedKm: d.gpsEstimatedKm,
          gpsCoverage: d.gpsCoverage,
          gpsPending: d.gpsPending,
          /** Km pela rota só dos trechos sem almoço */
          routeKm: route.length ? round1(route.reduce((s, r) => s + r.travelKm!, 0)) : null,
          homeKm: d.homeKm,
          /** GPS entre clientes + ida e volta de casa */
          totalKm: d.totalKm,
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
