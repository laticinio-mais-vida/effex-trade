import Ionicons from '@expo/vector-icons/Ionicons'
import { createContext, useContext } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { addDays, formatNumber, mesCurto } from '@/lib/format'
import { colors, radius, sizes, space, tabular, type } from '@/lib/theme'
import type { KmSummary, KmSummaryDay } from '@/lib/types'
import type { useQuery } from '@/lib/useQuery'

// Contas da quilometragem do supervisor: as mesmas da tela Quilometragem do painel (apps/admin/src/pages/Km.tsx).

export const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const round1 = (n: number) => Math.round(n * 10) / 10
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Período máximo da consulta (a API recusa acima disso) */
export const MAX_DAYS = 31

/** Diferença do km percorrido (GPS) para o km pela rota, em %. Sem rota para comparar: null. */
export function diffPct(gps: number | null, route: number | null) {
  return gps != null && route ? ((gps - route) / route) * 100 : null
}

export const formatPct = (pct: number | null) =>
  pct == null ? '—' : Math.round(pct) === 0 ? '0%' : `${pct > 0 ? '+' : '−'}${formatNumber(Math.abs(pct), 0)}%`

/** Aviso de quando faltou GPS (o mesmo texto em todas as telas): não presume o motivo. */
export const textoSemGps = (km: string) => `Em ${km} sem GPS, só a distância calculada está disponível.`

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

/** Atalhos do período nos filtros. "Este mês" vai do dia 1 até hoje (cabe nos 31 dias). */
export function presetsPeriodo(hoje: string) {
  return [
    { chave: 'hoje', rotulo: 'Hoje', from: hoje, to: hoje },
    { chave: 'semana', rotulo: 'Últimos 7 dias', from: addDays(hoje, -6), to: hoje },
    { chave: 'mes', rotulo: 'Este mês', from: `${hoje.slice(0, 8)}01`, to: hoje },
  ]
}

// ---------------- Filtros e dados da aba (compartilhados pelo resumo e pelo detalhamento) ----------------

export type FiltrosKm = { from: string; to: string; promotor: { id: string; name: string } | null }

export type KmAba = {
  filtros: FiltrosKm
  aplicar: (f: FiltrosKm) => void
  query: ReturnType<typeof useQuery<KmSummary>>
  /** Dias do período já com o filtro de promotor */
  dias: KmSummaryDay[]
  /** Promotores com jornada no período (para o filtro e o "Por promotor") */
  promotores: { id: string; name: string }[]
  abrirFiltros: () => void
  abrirAjuda: () => void
}

export const KmAbaContexto = createContext<KmAba | null>(null)

export function useKmAba() {
  const km = useContext(KmAbaContexto)
  if (!km) throw new Error('useKmAba fora da aba Km')
  return km
}

// ---------------- Peças ----------------

/**
 * Linha "rótulo ... valor" da quilometragem. `icone`: no resumo, o ícone de cada parte do total; `fraca`: rótulo em cinza
 * (as linhas de dentro de um card, embaixo da linha fina).
 */
export function LinhaKm({
  rotulo,
  valor,
  icone,
  corIcone = colors.marinho,
  fraca,
  forte,
  destaque,
}: {
  rotulo: string
  valor: string
  icone?: keyof typeof Ionicons.glyphMap
  corIcone?: string
  fraca?: boolean
  /** Valor e rótulo em Bold (o Total) */
  forte?: boolean
  /** Um pedaço do valor em azul, depois dele (a diferença do GPS: "(+12%)") */
  destaque?: string | null
}) {
  return (
    <View style={estilos.linha}>
      {icone ? <Ionicons name={icone} size={sizes.iconeComTexto} color={corIcone} /> : null}
      <Text style={[fraca ? type.secundario : type.texto, forte && type.textoForte, estilos.rotulo]}>{rotulo}</Text>
      <Text style={[fraca ? estilos.valorFraco : type.textoForte, tabular, forte && estilos.valorForte]}>
        {valor}
        {destaque ? <Text style={estilos.destaque}> {destaque}</Text> : null}
      </Text>
    </View>
  )
}

/** Selo da data das jornadas: o mês em cima ("DEZ") e o dia embaixo ("15"). */
export function SeloData({ date }: { date: string }) {
  return (
    <View style={estilos.selo} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Text style={type.seloMes}>{mesCurto(date)}</Text>
      <Text style={type.seloDia}>{Number(date.slice(8, 10))}</Text>
    </View>
  )
}

/** Aviso âmbar de dentro dos cards (faltou GPS): o ícone e o texto, sem caixa. */
export function AvisoKm({ texto, icone = 'alert-circle-outline' }: { texto: string; icone?: keyof typeof Ionicons.glyphMap }) {
  return (
    <View style={estilos.aviso}>
      <Ionicons name={icone} size={sizes.iconePasso} color={colors.aviso} style={estilos.avisoIcone} />
      <Text style={[type.rotulo, estilos.avisoTexto]}>{texto}</Text>
    </View>
  )
}

const estilos = StyleSheet.create({
  linha: { flexDirection: 'row', alignItems: 'center', gap: space.sm + space.xs / 2 },
  rotulo: { flex: 1, flexShrink: 1 },
  valorFraco: { ...type.texto, color: colors.texto },
  valorForte: { fontFamily: type.textoForte.fontFamily },
  destaque: { color: colors.km.gps },
  selo: {
    width: sizes.seloData,
    minHeight: sizes.seloData,
    borderRadius: radius.md,
    backgroundColor: colors.seloData,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: space.xs,
  },
  aviso: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  avisoIcone: { marginTop: (type.rotulo.lineHeight - sizes.iconePasso) / 2 },
  avisoTexto: { flex: 1, color: colors.aviso },
})
