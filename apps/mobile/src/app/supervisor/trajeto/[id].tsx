import { useLocalSearchParams } from 'expo-router'
import { useRef, useState } from 'react'
import { Text, View } from 'react-native'
import Animated, { useAnimatedRef } from 'react-native-reanimated'
import { Badge, Banner, Button, Card, EmptyState, ErrorView, LoadingView, Muted, Row, Screen, SectionTitle, styles } from '@/components/ui'
import { diffPct, formatPct, KmLine, plural, sum } from '@/features/supervisor/km'
import { HOME_BACK, HOME_OUT, RouteMap } from '@/features/supervisor/RouteMap'
import { api } from '@/lib/api'
import { formatKm, formatLongDate, formatTime, todayLocal } from '@/lib/format'
import { borders, colors, space, type } from '@/lib/theme'
import type { KmDay, KmDayLeg } from '@/lib/types'
import { useQuery } from '@/lib/useQuery'

/**
 * Trajeto de um dia de um promotor da equipe (a mesma visão do painel, em Quilometragem): o km de cada trecho pela rota
 * (que conta) e pelo GPS (para comparar), e no mapa o caminho que o GPS registrou. Tocar num trecho destaca e enquadra ele.
 */
export default function Trajeto() {
  const { id, date } = useLocalSearchParams<{ id: string; date?: string }>()
  const day = date ?? todayLocal()
  const query = useQuery(() => api<KmDay>(`/supervisor/km/day?promotorId=${encodeURIComponent(id)}&date=${day}`), [id, day])
  const [legId, setLegId] = useState<string | null>(null)
  const rolagemRef = useAnimatedRef<Animated.ScrollView>()
  /** Onde o mapa começa na tela rolável: ao destacar um trecho pela lista (abaixo do mapa), a tela volta até ele */
  const mapY = useRef(0)

  if (query.loading && !query.data) return <LoadingView text="Montando o trajeto…" />
  if (query.error && !query.data) return <ErrorView message={query.error} onRetry={query.refresh} />
  const data = query.data!
  const calculated = !!data.calculatedAt
  const routed = data.legs.filter((l) => l.routeKm != null)
  const routeTotal = routed.length ? sum(routed.map((l) => l.routeKm!)) : null
  const gpsTotal = calculated ? sum(data.legs.map((l) => l.gpsKm ?? 0)) : null
  const estimatedTotal = calculated ? sum(data.legs.map((l) => l.gpsEstimatedKm ?? 0)) : 0
  // Diferença do GPS para a rota só nos trechos sem almoço (o almoço não conta no GPS)
  const compared = calculated ? data.legs.filter((l) => !l.crossesLunch && l.routeKm != null && l.gpsKm != null) : []
  const pct = compared.length ? diffPct(sum(compared.map((l) => l.gpsKm!)), sum(compared.map((l) => l.routeKm!))) : null
  const home = data.home
  const homeTotal = home && calculated && (home.toFirstKm != null || home.toHomeKm != null) ? (home.toFirstKm ?? 0) + (home.toHomeKm ?? 0) : null
  const pick = (key: string) => {
    const on = legId !== key
    setLegId(on ? key : null)
    if (on) rolagemRef.current?.scrollTo({ y: Math.max(0, mapY.current - space.sm), animated: true })
  }
  const selected = data.legs.find((l) => l.id === legId) ?? null
  const selectedHome = legId === HOME_OUT || legId === HOME_BACK

  return (
    <Screen refreshing={query.refreshing} onRefresh={query.refresh} rolagemRef={rolagemRef}>
      <Card>
        <Text style={styles.sectionTitle}>{data.promotor.name}</Text>
        <Muted>{formatLongDate(data.date)}</Muted>
        {calculated ? (
          <>
            <Text style={type.rotulo}>Km do dia</Text>
            <Text style={type.destaque}>{formatKm((routeTotal ?? 0) + (homeTotal ?? 0))}</Text>
            <View style={{ borderTopWidth: borders.fina, borderTopColor: colors.divisoria, paddingTop: space.sm, gap: space.sm }}>
              <KmLine label="Entre clientes (rota)" value={formatKm(routeTotal)} />
              {homeTotal != null ? <KmLine label="Ida e volta de casa" value={formatKm(homeTotal)} /> : null}
              <KmLine
                label="Percorrido (GPS), para comparar"
                value={formatKm(gpsTotal)}
                hint={estimatedTotal > 0 ? `${formatKm(estimatedTotal)} sem GPS, pela rota estimada` : 'Não entra no km do dia'}
              />
              <KmLine label="Diferença do GPS para a rota" value={formatPct(pct)} hint="Só nos trechos sem almoço" />
            </View>
          </>
        ) : (
          <Banner
            text={`Km a calcular: ele fecha alguns minutos depois que o promotor encerra o dia${home ? ', com a ida e a volta de casa' : ''}. A rota de cada trecho já aparece abaixo, e o mapa mostra o caminho que o GPS registrou.`}
          />
        )}
      </Card>
      {data.fakePings > 0 ? <Banner tone="danger" text={`${plural(data.fakePings, 'ponto com GPS falso', 'pontos com GPS falso')} no dia (não contam).`} /> : null}

      {data.legs.length === 0 && !home ? (
        <EmptyState title="Nenhum deslocamento entre clientes neste dia" />
      ) : (
        <>
          <View onLayout={(e) => (mapY.current = e.nativeEvent.layout.y)}>
            <RouteMap data={data} legId={legId} onPickLeg={setLegId} />
          </View>
          {selected || selectedHome ? <Button title="Mostrar o dia inteiro" variant="secondary" small onPress={() => setLegId(null)} /> : null}

          <SectionTitle>Trechos</SectionTitle>
          {home ? <HomeCard going home={home} calculated={calculated} on={legId === HOME_OUT} onPress={() => pick(HOME_OUT)} /> : null}
          {data.legs.map((leg) => (
            <LegCard key={leg.id} leg={leg} calculated={calculated} on={leg.id === legId} onPress={() => pick(leg.id)} />
          ))}
          {home ? <HomeCard going={false} home={home} calculated={calculated} on={legId === HOME_BACK} onPress={() => pick(HOME_BACK)} /> : null}
        </>
      )}
    </Screen>
  )
}

/** Km pela rota e percorrido (GPS) do trecho, lado a lado. */
function KmPair({ route, gps }: { route: string; gps: string }) {
  return (
    <Row style={{ gap: space.lg }}>
      <Text style={styles.text}>
        Rota <Text style={[type.textoForte, styles.number]}>{route}</Text>
      </Text>
      <Text style={styles.text}>
        GPS <Text style={[type.textoForte, styles.number]}>{gps}</Text>
      </Text>
    </Row>
  )
}

function LegCard({ leg, calculated, on, onPress }: { leg: KmDayLeg; calculated: boolean; on: boolean; onPress: () => void }) {
  const empty = leg.runs.length === 0 && leg.gaps.length === 0
  return (
    <Card onPress={onPress} variant={on ? 'emAtendimento' : 'normal'}>
      <View>
        <Text style={type.textoForte}>
          {leg.from.position}. {leg.from.name}
        </Text>
        <Muted>
          para {leg.to.position}. {leg.to.name} · {formatTime(leg.start)}–{formatTime(leg.end)}
        </Muted>
      </View>
      <KmPair route={formatKm(leg.routeKm)} gps={calculated ? formatKm(leg.gpsKm) : 'a calcular'} />
      {leg.gpsEstimatedKm ? <Muted>{formatKm(leg.gpsEstimatedKm)} sem GPS, pela rota estimada</Muted> : null}
      {leg.crossesLunch || leg.from.visitId === leg.to.visitId || leg.gaps.length > 0 || empty ? (
        <Row>
          {leg.crossesLunch ? <Badge label="Almoço no meio" tone="neutro" /> : null}
          {leg.from.visitId === leg.to.visitId ? <Badge label="Voltou ao mesmo cliente" tone="neutro" /> : null}
          {leg.gaps.length > 0 ? <Badge label="Parte sem GPS" tone="naoFeito" /> : null}
          {empty && !leg.crossesLunch ? <Badge label="Sem pontos de GPS" tone="naoFeito" /> : null}
        </Row>
      ) : null}
    </Card>
  )
}

/** Ida (casa até o primeiro cliente) ou volta (último cliente até a casa): contam pela rota, o GPS só liga no primeiro check-in. */
function HomeCard({ going, home, calculated, on, onPress }: { going: boolean; home: NonNullable<KmDay['home']>; calculated: boolean; on: boolean; onPress: () => void }) {
  const end = going ? home.first : home.last
  const km = going ? home.toFirstKm : home.toHomeKm
  const client = `${end.position}. ${end.name}`
  return (
    <Card onPress={onPress} variant={on ? 'emAtendimento' : 'normal'}>
      <View>
        <Text style={type.textoForte}>{going ? 'Casa' : client}</Text>
        <Muted>
          para {going ? client : 'casa'} · {going ? `até ${formatTime(end.at)}` : `a partir de ${formatTime(end.at)}`}
        </Muted>
      </View>
      <KmPair route={calculated ? formatKm(km) : 'a calcular'} gps="—" />
      <Row>
        <Badge label={going ? 'Ida de casa, pela rota' : 'Volta para casa, pela rota'} tone="neutro" />
      </Row>
    </Card>
  )
}
