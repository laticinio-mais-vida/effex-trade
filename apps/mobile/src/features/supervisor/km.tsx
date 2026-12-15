import { Text, View } from 'react-native'
import { Muted, Row, styles } from '@/components/ui'
import { formatNumber } from '@/lib/format'
import { type } from '@/lib/theme'
import type { GpsCoverage, KmSummaryDay } from '@/lib/types'

// Contas da quilometragem do supervisor: as mesmas da tela Quilometragem do painel (apps/admin/src/pages/Km.tsx).

export const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const round1 = (n: number) => Math.round(n * 10) / 10
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Diferença do km percorrido (GPS) para o km pela rota, em %. Sem rota para comparar: null. */
export function diffPct(gps: number | null, route: number | null) {
  return gps != null && route ? ((gps - route) / route) * 100 : null
}

export const formatPct = (pct: number | null) =>
  pct == null ? '—' : Math.round(pct) === 0 ? '0%' : `${pct > 0 ? '+' : '−'}${formatNumber(Math.abs(pct), 0)}%`

/** Selo do km percorrido quando faltou GPS. */
export const coverageLabel: Record<Exclude<GpsCoverage, 'completo'>, string> = { parcial: 'Parte estimada (sem GPS)', estimado: 'Estimado (sem GPS)' }

export type KmTotals = {
  /** Dias já calculados (os a calcular ficam fora: falta a ida e a volta de casa) */
  days: number
  /** Rota entre clientes + ida e volta de casa */
  totalKm: number
  /** Km pela rota entre clientes (o caminho mais curto de um cliente ao seguinte) */
  routeKm: number
  homeKm: number | null
  /** Km percorrido (GPS), para comparar com a rota */
  gpsKm: number
  estimatedKm: number
  /** GPS e rota só dos trechos sem almoço, para a diferença */
  compareGpsKm: number | null
  compareRouteKm: number | null
  pendingDays: number
}

export function kmTotals(days: KmSummaryDay[]): KmTotals {
  const done = days.filter((d) => !d.gpsPending && d.totalKm != null)
  const withHome = done.filter((d) => d.homeKm != null)
  const compared = done.filter((d) => d.compareGpsKm != null && d.compareRouteKm != null)
  return {
    days: done.length,
    totalKm: round1(sum(done.map((d) => d.totalKm!))),
    routeKm: round1(sum(done.map((d) => d.routeKm ?? 0))),
    homeKm: withHome.length ? round1(sum(withHome.map((d) => d.homeKm!))) : null,
    gpsKm: round1(sum(done.map((d) => d.gpsKm ?? 0))),
    estimatedKm: round1(sum(done.map((d) => d.gpsEstimatedKm ?? 0))),
    compareGpsKm: compared.length ? round1(sum(compared.map((d) => d.compareGpsKm!))) : null,
    compareRouteKm: compared.length ? round1(sum(compared.map((d) => d.compareRouteKm!))) : null,
    pendingDays: days.filter((d) => d.gpsPending).length,
  }
}

/** Linha "rótulo ... valor" dos totais de km, com uma explicação opcional embaixo. */
export function KmLine({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <View style={{ gap: 2 }}>
      <Row style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
        <Text style={[styles.text, { flex: 1 }]}>{label}</Text>
        <Text style={[type.textoForte, styles.number]}>{value}</Text>
      </Row>
      {hint ? <Muted>{hint}</Muted> : null}
    </View>
  )
}
