import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useMemo, useState } from 'react'
import { Text, View } from 'react-native'
import { Badge, Button, Card, EmptyState, ErrorView, LoadingView, Muted, PickerSheet, Row, Screen, SectionTitle, TextAction, styles } from '@/components/ui'
import { coverageLabel, diffPct, formatPct, KmLine, kmTotals, plural, type KmTotals } from '@/features/supervisor/km'
import { api } from '@/lib/api'
import { addDays, formatDate, formatKm, formatNumber, formatShortDay, todayLocal } from '@/lib/format'
import { pickDate } from '@/lib/pickDate'
import { borders, colors, space, type } from '@/lib/theme'
import type { KmSummary, KmSummaryDay } from '@/lib/types'
import { useQuery } from '@/lib/useQuery'

/** Período máximo da consulta (a API recusa acima disso) */
const MAX_DAYS = 31
const ALL = 'todos'

/**
 * Quilometragem da equipe (a mesma tela do painel): km percorrido pelo GPS entre os clientes mais a ida e a volta de
 * casa, comparado com o caminho mais curto entre os clientes. Tocar num dia abre o trajeto no mapa e o km de cada trecho.
 */
export default function Quilometragem() {
  const router = useRouter()
  const [from, setFrom] = useState(addDays(todayLocal(), -6))
  const [to, setTo] = useState(todayLocal())
  const [promotorId, setPromotorId] = useState(ALL)
  const [picking, setPicking] = useState(false)
  const [help, setHelp] = useState(false)
  const query = useQuery(() => api<KmSummary>(`/supervisor/km?from=${from}&to=${to}`), [from, to])
  const reload = query.reload

  // O km é gravado alguns minutos depois que o promotor encerra o dia: ao voltar para a aba, busca de novo
  useFocusEffect(
    useCallback(() => {
      void reload()
    }, [reload]),
  )

  const allDays = query.data?.days ?? []
  const promotores = useMemo(() => {
    const byId = new Map(allDays.map((d) => [d.promotor.id, d.promotor]))
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  }, [allDays])
  const filtered = promotorId !== ALL && promotores.some((p) => p.id === promotorId)
  const days = filtered ? allDays.filter((d) => d.promotor.id === promotorId) : allDays
  const totals = kmTotals(days)
  const byPromotor = useMemo(
    () => promotores.map((p) => ({ promotor: p, totals: kmTotals(allDays.filter((d) => d.promotor.id === p.id)) })).sort((a, b) => b.totals.totalKm - a.totals.totalKm),
    [promotores, allDays],
  )
  const promotorName = filtered ? promotores.find((p) => p.id === promotorId)!.name : 'Todos'

  function pickFrom() {
    pickDate(from, (d) => {
      setFrom(d)
      if (d > to) setTo(d)
      else if (addDays(d, MAX_DAYS - 1) < to) setTo(addDays(d, MAX_DAYS - 1))
    })
  }
  function pickTo() {
    pickDate(to, (d) => {
      setTo(d)
      if (d < from) setFrom(d)
      else if (addDays(d, -(MAX_DAYS - 1)) > from) setFrom(addDays(d, -(MAX_DAYS - 1)))
    })
  }

  return (
    <Screen refreshing={query.refreshing} onRefresh={query.refresh}>
      <SectionTitle>
        {from === to ? formatDate(from) : `${formatDate(from)} a ${formatDate(to)}`}
      </SectionTitle>
      <Row style={{ gap: space.sm }}>
        <Button title={`De ${formatDate(from)}`} variant="secondary" small onPress={pickFrom} style={{ flex: 1 }} />
        <Button title={`Até ${formatDate(to)}`} variant="secondary" small onPress={pickTo} style={{ flex: 1 }} />
      </Row>
      {promotores.length > 1 ? <Button title={`Promotor: ${promotorName}`} variant="secondary" small onPress={() => setPicking(true)} /> : null}

      {query.loading && !query.data ? <LoadingView /> : null}
      {query.error && !query.data ? <ErrorView message={query.error} onRetry={query.refresh} /> : null}
      {query.data && days.length === 0 ? <EmptyState title="Nenhum deslocamento no período" text="Ajuste as datas para ver outros dias." /> : null}

      {days.length > 0 ? (
        <>
          <TotalsCard totals={totals} />

          {!filtered && byPromotor.length > 1 ? (
            <>
              <SectionTitle>Por promotor</SectionTitle>
              {byPromotor.map(({ promotor, totals: t }) => (
                <Card key={promotor.id} onPress={() => setPromotorId(promotor.id)}>
                  <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <Text style={[styles.sectionTitle, { flex: 1 }]}>{promotor.name}</Text>
                    <Text style={[type.textoForte, styles.number]}>{formatKm(t.days ? t.totalKm : null)}</Text>
                  </Row>
                  <Muted>
                    {t.days ? `${plural(t.days, 'dia', 'dias')} · média de ${formatKm(t.totalKm / t.days)} por dia` : 'Nenhum dia calculado ainda'}
                  </Muted>
                  <Muted>
                    Entre clientes {formatKm(t.days ? t.gpsKm : null)}
                    {t.homeKm != null ? ` · casa ${formatKm(t.homeKm)}` : ''} · rota {formatKm(t.routeKm)} · diferença {formatPct(diffPct(t.gpsKm, t.routeKm))}
                  </Muted>
                  {t.estimatedKm > 0 || t.pendingDays > 0 ? (
                    <Row>
                      {t.estimatedKm > 0 ? <Badge label={`${formatKm(t.estimatedKm)} sem GPS`} tone="naoFeito" /> : null}
                      {t.pendingDays > 0 ? <Badge label={`${plural(t.pendingDays, 'dia', 'dias')} a calcular`} tone="neutro" /> : null}
                    </Row>
                  ) : null}
                </Card>
              ))}
            </>
          ) : null}

          <SectionTitle>Por dia</SectionTitle>
          <Muted>Toque num dia para ver o trajeto no mapa e o km de cada trecho.</Muted>
          {days.map((d) => (
            <DayCard key={`${d.promotor.id}|${d.date}`} d={d} showName={!filtered} onPress={() => router.push(`/supervisor/trajeto/${d.promotor.id}?date=${d.date}`)} />
          ))}
        </>
      ) : null}

      {query.data ? (
        <>
          <TextAction title={help ? 'Ocultar como o km é contado' : 'Como o km é contado'} onPress={() => setHelp((h) => !h)} style={{ alignSelf: 'flex-start' }} />
          {help ? <HelpCard /> : null}
        </>
      ) : null}

      <PickerSheet
        visible={picking}
        title="Promotor"
        value={filtered ? promotorId : ALL}
        options={[{ value: ALL, label: 'Todos' }, ...promotores.map((p) => ({ value: p.id, label: p.name }))]}
        onSelect={setPromotorId}
        onClose={() => setPicking(false)}
      />
    </Screen>
  )
}

function TotalsCard({ totals }: { totals: KmTotals }) {
  const pct = diffPct(totals.gpsKm, totals.routeKm)
  return (
    <Card>
      <Text style={type.rotulo}>Km total</Text>
      <Text style={type.destaque}>{formatNumber(totals.totalKm, 1)} km</Text>
      <Muted>
        {totals.days ? `${plural(totals.days, 'dia', 'dias')}, média de ${formatKm(totals.totalKm / totals.days)} por dia` : 'Nenhum dia calculado ainda'}
      </Muted>
      {totals.pendingDays > 0 ? <Muted>{plural(totals.pendingDays, 'dia', 'dias')} a calcular, fora dos totais</Muted> : null}
      <View style={{ borderTopWidth: borders.fina, borderTopColor: colors.divisoria, paddingTop: space.sm, gap: space.sm }}>
        <KmLine
          label="Entre clientes (GPS)"
          value={formatKm(totals.gpsKm)}
          hint={totals.estimatedKm > 0 ? `${formatKm(totals.estimatedKm)} sem GPS, pela rota estimada` : undefined}
        />
        <KmLine label="Ida e volta de casa" value={formatKm(totals.homeKm)} hint={totals.homeKm == null ? 'Sem a casa do promotor marcada no cadastro' : undefined} />
        <KmLine label="Pela rota entre clientes" value={formatKm(totals.routeKm)} hint="Caminho mais curto entre os mesmos clientes, sem os trechos com almoço" />
        <KmLine label="Diferença do GPS para a rota" value={formatPct(pct)} />
      </View>
    </Card>
  )
}

function DayCard({ d, showName, onPress }: { d: KmSummaryDay; showName: boolean; onPress: () => void }) {
  const missingGps = !d.gpsPending && d.gpsCoverage && d.gpsCoverage !== 'completo' ? coverageLabel[d.gpsCoverage] : null
  return (
    <Card onPress={onPress}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'nowrap' }}>
        <View style={{ flex: 1 }}>
          <Text style={styles.sectionTitle}>{formatShortDay(d.date, todayLocal())}</Text>
          {showName ? <Text style={styles.text}>{d.promotor.name}</Text> : null}
        </View>
        {d.gpsPending ? <Badge label="A calcular" tone="neutro" /> : <Text style={[type.secao, styles.number]}>{formatKm(d.totalKm)}</Text>}
      </Row>
      {d.gpsPending ? (
        <Muted>
          {plural(d.legs, 'trecho', 'trechos')} · pela rota {formatKm(d.routeKm)} · o km é gravado alguns minutos depois que o promotor encerra o dia
        </Muted>
      ) : (
        <>
          <Muted>
            Entre clientes {formatKm(d.gpsKm)}
            {d.homeKm != null ? ` · ida e volta de casa ${formatKm(d.homeKm)}` : ''}
          </Muted>
          <Muted>
            Pela rota {formatKm(d.routeKm)} · diferença {formatPct(diffPct(d.gpsKm, d.routeKm))} · {plural(d.legs, 'trecho', 'trechos')}
          </Muted>
        </>
      )}
      {missingGps ? <Badge label={missingGps} tone="naoFeito" /> : null}
    </Card>
  )
}

function HelpCard() {
  return (
    <Card>
      <Text style={styles.text}>
        <Text style={type.textoForte}>Entre clientes (GPS):</Text> o caminho que o celular registrou da saída de um cliente até a chegada no seguinte. O almoço não
        conta, e paradas de alguns minutos no mesmo lugar viram um ponto só. Onde faltou GPS, aquele pedaço segue a rota estimada. É calculado alguns minutos
        depois que o promotor encerra o dia; os dias ainda a calcular ficam fora dos totais.
      </Text>
      <Text style={styles.text}>
        <Text style={type.textoForte}>Pela rota:</Text> o caminho mais curto de carro entre os mesmos clientes, sem os trechos com almoço. A diferença mostra
        desvios, voltas e trânsito.
      </Text>
      <Text style={styles.text}>
        <Text style={type.textoForte}>Ida e volta de casa:</Text> com a casa do promotor marcada no cadastro, o km do dia soma o caminho mais curto da casa até o
        primeiro cliente e do último cliente até a casa (o GPS só liga no primeiro check-in).
      </Text>
      <Text style={styles.text}>
        <Text style={type.textoForte}>Km total:</Text> entre clientes (GPS) mais a ida e a volta de casa.
      </Text>
    </Card>
  )
}
