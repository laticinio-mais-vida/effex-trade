import Ionicons from '@expo/vector-icons/Ionicons'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useMemo, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Animated, { LayoutAnimationConfig, useAnimatedRef } from 'react-native-reanimated'
import { Banner, CabecalhoSecao, Carregando, CartaoInfo, LinhaAgrupada, ListaAgrupada, Screen, TextAction, TopoMarca } from '@/components/ui'
import { diffPct, formatPct, LinhaKm, plural, sum } from '@/features/supervisor/km'
import { HOME_BACK, HOME_OUT, RouteMap, type LegendaMapa, type PinoMapa } from '@/features/supervisor/RouteMap'
import { api } from '@/lib/api'
import { formatDiaExtenso, formatKm, formatNumber, formatTime, todayLocal } from '@/lib/format'
import { entradaFade } from '@/lib/motion'
import { borders, colors, fonts, radius, sizes, space, tabular, type } from '@/lib/theme'
import type { KmDay, KmDayLeg, SupervisorDay } from '@/lib/types'
import { useQuery } from '@/lib/useQuery'

/**
 * Trajeto do dia de um promotor (desenho do Codex): no topo, o km do dia (ou "a calcular"); o mapa na largura toda com
 * o caminho do GPS; e os trechos numa lista só. Tocar num trecho (na lista ou no mapa) enquadra ele no mapa e abre o
 * detalhe em cima da lista. Os clientes também vêm do roteiro do promotor: os pinos aparecem enquanto o trajeto
 * carrega e continuam no mapa se ele falhar.
 */
export default function Trajeto() {
  const router = useRouter()
  const { id, date, nome } = useLocalSearchParams<{ id: string; date?: string; nome?: string }>()
  const day = date ?? todayLocal()
  const query = useQuery(() => api<KmDay>(`/supervisor/km/day?promotorId=${encodeURIComponent(id)}&date=${day}`), [id, day])
  const roteiro = useQuery(() => api<SupervisorDay>(`/supervisor/promotores/${encodeURIComponent(id)}/day?date=${day}`), [id, day])
  const [legId, setLegId] = useState<string | null>(null)
  const rolagemRef = useAnimatedRef<Animated.ScrollView>()
  /** Onde o mapa começa na tela rolável: ao destacar um trecho pela lista (abaixo do mapa), a tela volta até ele */
  const mapY = useRef(0)

  const data = query.data
  const pinos = useMemo<PinoMapa[]>(() => {
    const visitas = data?.visits ?? roteiro.data?.visits ?? []
    return visitas.flatMap((v) => (v.client.latitude != null && v.client.longitude != null ? [{ id: v.id, position: v.position, coord: [v.client.latitude, v.client.longitude] }] : []))
  }, [data, roteiro.data])
  const nomePromotor = data?.promotor.name ?? roteiro.data?.promotor.name ?? nome ?? 'Trajeto do dia'
  const temGps = !!data?.legs.some((l) => l.runs.some((r) => r.length > 0))
  const legenda: LegendaMapa = data ? (temGps ? 'gps' : 'semGps') : query.error ? 'indisponivel' : 'carregando'

  function escolher(key: string | null) {
    const on = key != null && legId !== key
    setLegId(on ? key : null)
    if (on) rolagemRef.current?.scrollTo({ y: Math.max(0, mapY.current), animated: true })
  }

  return (
    <Screen
      padded={false}
      refreshing={query.refreshing}
      onRefresh={() => {
        void query.refresh()
        void roteiro.reload()
      }}
      rolagemRef={rolagemRef}
    >
      <TopoMarca titulo={nomePromotor} subtitulo={formatDiaExtenso(day)} onVoltar={() => router.back()}>
        {data ? <ResumoTopo data={data} /> : null}
      </TopoMarca>
      <View onLayout={(e) => (mapY.current = e.nativeEvent.layout.y)}>
        <RouteMap pinos={pinos} data={data} legId={legId} onPickLeg={data ? escolher : undefined} legenda={legenda} />
      </View>
      <View style={estilos.corpo}>
        {data ? (
          <Conteudo data={data} legId={legId} temGps={temGps} nomePromotor={nomePromotor} onEscolher={escolher} />
        ) : query.error ? (
          <>
            <CartaoInfo
              icone="cloud-offline-outline"
              tom="vermelho"
              titulo="Falha ao buscar o trajeto"
              texto={pinos.length ? 'As localizações dos clientes continuam no mapa.' : 'Confira sua conexão e tente de novo.'}
              acao={<TextAction title="Tentar novamente" onPress={query.refresh} />}
            />
            <ClientesDoDia roteiro={roteiro.data} />
          </>
        ) : (
          <Carregando texto="Buscando o trajeto do dia…" linhas={4} />
        )}
      </View>
    </Screen>
  )
}

/** Números do dia no topo: o total grande e as duas partes; ou "a calcular" com o que já se sabe. */
function ResumoTopo({ data }: { data: KmDay }) {
  const calculado = !!data.calculatedAt
  const rotas = data.legs.filter((l) => l.routeKm != null)
  const entreClientes = rotas.length ? sum(rotas.map((l) => l.routeKm!)) : 0
  const casa = casaDoDia(data)
  if (!calculado) {
    return (
      <View style={estilos.resumo}>
        <Text style={estilos.aCalcular}>Quilometragem a calcular</Text>
        <Text style={[type.subtituloTopo, tabular]}>
          {data.legs.length ? `${plural(data.legs.length, 'trecho', 'trechos')} · ${formatKm(entreClientes)} calculados até agora` : 'Nenhum trecho entre clientes ainda'}
        </Text>
      </View>
    )
  }
  return (
    <View style={estilos.resumoLinha}>
      <Text style={tabular} accessibilityLabel={`${formatKm(entreClientes + (casa ?? 0))} no dia`}>
        <Text style={type.numeroTopo}>{formatNumber(entreClientes + (casa ?? 0), 1)}</Text>
        <Text style={type.unidadeHeroi}> km</Text>
      </Text>
      <View style={estilos.resumoPartes}>
        <Text style={[type.subtituloTopo, tabular, estilos.direita]}>{formatKm(entreClientes)} entre clientes</Text>
        {casa != null ? <Text style={[type.subtituloTopo, tabular, estilos.direita]}>{formatKm(casa)} de casa</Text> : null}
      </View>
    </View>
  )
}

/** Ida e volta de casa, já calculadas (null: sem casa marcada ou o dia ainda não fechou). */
function casaDoDia(data: KmDay) {
  const h = data.home
  return h && data.calculatedAt && (h.toFirstKm != null || h.toHomeKm != null) ? (h.toFirstKm ?? 0) + (h.toHomeKm ?? 0) : null
}

function Conteudo({
  data,
  legId,
  temGps,
  nomePromotor,
  onEscolher,
}: {
  data: KmDay
  legId: string | null
  temGps: boolean
  nomePromotor: string
  onEscolher: (id: string | null) => void
}) {
  const calculado = !!data.calculatedAt
  const home = data.home
  const gpsTotal = calculado ? sum(data.legs.map((l) => l.gpsKm ?? 0)) : null
  // Diferença do GPS para a rota só nos trechos sem almoço (o almoço não conta no GPS)
  const comparados = calculado ? data.legs.filter((l) => !l.crossesLunch && l.routeKm != null && l.gpsKm != null) : []
  const pct = comparados.length ? diffPct(sum(comparados.map((l) => l.gpsKm!)), sum(comparados.map((l) => l.routeKm!))) : null
  const temAlmoco = data.legs.some((l) => l.crossesLunch)
  const primeiroNome = nomePromotor.split(' ')[0]
  const semTrechos = data.legs.length === 0 && !home

  return (
    <>
      {data.fakePings > 0 ? <Banner tone="danger" text={`${plural(data.fakePings, 'ponto com GPS falso', 'pontos com GPS falso')} no dia (não contam).`} /> : null}

      {/* O detalhe do trecho entra em fade no lugar do resumo do GPS (ao abrir a tela, nada anima) */}
      <LayoutAnimationConfig skipEntering>
        <Animated.View key={legId ?? 'dia'} entering={entradaFade} style={estilos.bloco}>
          {legId ? (
            <DetalheTrecho data={data} legId={legId} />
          ) : !calculado ? (
            semTrechos || data.legs.length === 0 ? (
              <CartaoInfo
                icone="flag-outline"
                tom="verde"
                titulo="Primeiro cliente do dia"
                texto="Ainda não há deslocamento entre clientes. Os trechos aparecem após o próximo atendimento."
              />
            ) : (
              <CartaoInfo
                icone="time-outline"
                tom="ambar"
                titulo="Quando o total fica pronto?"
                texto={`${data.closedAt ? 'O dia já foi encerrado: em alguns minutos.' : `Alguns minutos depois que ${primeiroNome} encerrar o dia.`}${home ? ' O cálculo inclui a ida e a volta de casa.' : ''}`}
              />
            )
          ) : !temGps && data.legs.length > 0 ? (
            <CartaoInfo
              icone="navigate-outline"
              tom="neutro"
              titulo="Sem GPS neste dia"
              texto="Os números indicam onde ficam os clientes. Não há um caminho registrado; vale a distância calculada."
            />
          ) : data.legs.length > 0 ? (
            <View style={estilos.gpsDia}>
              <LinhaKm icone="navigate-outline" corIcone={colors.km.gps} rotulo="GPS do dia" valor={formatKm(gpsTotal)} destaque={pct != null ? `(${formatPct(pct)})` : null} />
              {temAlmoco ? <Text style={type.secundario}>A comparação exclui o trecho com almoço.</Text> : null}
            </View>
          ) : null}
        </Animated.View>
      </LayoutAnimationConfig>

      {semTrechos ? (
        <>
          {calculado ? (
            <CartaoInfo icone="navigate-outline" titulo="Sem deslocamento neste dia" texto="Os números no mapa indicam onde ficam os clientes." />
          ) : null}
          <ClientesDoDia km={data} />
        </>
      ) : (
        <>
          <CabecalhoSecao
            titulo="Trechos"
            total={data.legs.length + (home ? 2 : 0)}
            semLinha
            acao={<Text style={type.secundario}>{calculado ? 'Toque para ver o trecho' : 'Distância calculada'}</Text>}
          />
          <ListaAgrupada>
            {home ? (
              <LinhaAgrupada
                key={HOME_OUT}
                inicio={<ParTrecho de="casa" para={home.first.position} />}
                titulo={home.first.name}
                subtitulo={`Saída de casa · até ${formatTime(home.first.at)}`}
                valor={calculado ? formatKm(home.toFirstKm) : null}
                valorSub={calculado ? null : 'a calcular'}
                marcada={legId === HOME_OUT}
                corMarcada={colors.km.gpsSuave}
                onPress={() => onEscolher(HOME_OUT)}
                rotulo={`Ida de casa até ${home.first.name}`}
              />
            ) : null}
            {data.legs.map((leg) => (
              <LinhaAgrupada
                key={leg.id}
                inicio={<ParTrecho de={leg.from.position} para={leg.to.position} />}
                titulo={leg.to.name}
                subtitulo={`${formatTime(leg.start)}–${formatTime(leg.end)}${leg.crossesLunch ? ' · Almoço' : ''}`}
                valor={formatKm(leg.routeKm)}
                valorSub={gpsDaLinha(leg, calculado)}
                marcada={legId === leg.id}
                corMarcada={colors.km.gpsSuave}
                onPress={() => onEscolher(leg.id)}
                rotulo={`Trecho ${leg.from.position} para ${leg.to.position}, ${leg.to.name}`}
              />
            ))}
            {home ? (
              <LinhaAgrupada
                key={HOME_BACK}
                inicio={<ParTrecho de={home.last.position} para="casa" />}
                titulo="Volta para casa"
                subtitulo={`Saída às ${formatTime(home.last.at)}`}
                valor={calculado ? formatKm(home.toHomeKm) : null}
                valorSub={calculado ? null : 'a calcular'}
                marcada={legId === HOME_BACK}
                corMarcada={colors.km.gpsSuave}
                onPress={() => onEscolher(HOME_BACK)}
                rotulo={`Volta de ${home.last.name} para casa`}
              />
            ) : null}
          </ListaAgrupada>
        </>
      )}
    </>
  )
}

/** O que a linha do trecho diz do GPS, embaixo da distância calculada */
function gpsDaLinha(leg: KmDayLeg, calculado: boolean) {
  if (!calculado) return 'GPS a calcular'
  if (leg.runs.length === 0 && leg.gaps.length === 0) return 'Sem GPS'
  if (leg.gaps.length > 0 || leg.gpsEstimatedKm) return 'GPS parcial'
  return `GPS ${formatKm(leg.gpsKm)}`
}

/** Explicação do trecho, quando há algo a dizer (almoço no meio, sinal que faltou, voltou ao mesmo cliente). */
function notaDoTrecho(leg: KmDayLeg, calculado: boolean): { titulo: string; texto: string } | null {
  const parcial = calculado && (leg.gaps.length > 0 || !!leg.gpsEstimatedKm)
  const semPontos = calculado && leg.runs.length === 0 && leg.gaps.length === 0
  const almoco = 'Trechos com almoço ficam fora da comparação.'
  const completado = 'Onde faltou sinal, o GPS foi completado pela distância calculada.'
  if (leg.crossesLunch && parcial) return { titulo: 'Almoço e GPS parcial neste trecho', texto: `${completado} ${almoco}` }
  if (leg.crossesLunch) return { titulo: 'Almoço neste trecho', texto: almoco }
  if (parcial) return { titulo: 'GPS parcial neste trecho', texto: completado }
  if (semPontos) return { titulo: 'Sem GPS neste trecho', texto: 'O celular não registrou o caminho entre os dois clientes. Vale a distância calculada.' }
  if (leg.from.visitId === leg.to.visitId) return { titulo: 'Voltou ao mesmo cliente', texto: 'O atendimento foi reaberto no mesmo cliente.' }
  return null
}

/** Detalhe do trecho destacado: de onde para onde, as duas horas, a distância calculada ao lado do GPS e a nota. */
function DetalheTrecho({ data, legId }: { data: KmDay; legId: string }) {
  const calculado = !!data.calculatedAt
  const home = data.home
  if ((legId === HOME_OUT || legId === HOME_BACK) && home) {
    const ida = legId === HOME_OUT
    const fim = ida ? home.first : home.last
    const km = ida ? home.toFirstKm : home.toHomeKm
    return (
      <View style={estilos.detalhe}>
        <View style={estilos.detalheTopo}>
          <Text style={type.tituloAtividade}>{ida ? `Casa → ${fim.position}` : `${fim.position} → Casa`}</Text>
          <Text style={[type.secundario, tabular]}>{ida ? `até ${formatTime(fim.at)}` : `a partir de ${formatTime(fim.at)}`}</Text>
        </View>
        <View style={estilos.passos}>
          <Passo marca={ida ? 'casa' : fim.position} nome={ida ? 'Casa' : fim.name} hora={ida ? null : formatTime(fim.at)} primeiro />
          <Passo marca={ida ? fim.position : 'casa'} nome={ida ? fim.name : 'Casa'} hora={ida ? formatTime(fim.at) : null} />
        </View>
        <View style={estilos.divisoria} />
        <Coluna rotulo="Distância calculada" valor={calculado ? formatKm(km) : 'a calcular'} />
        <NotaTrecho titulo={ida ? 'Ida de casa' : 'Volta para casa'} texto="Conta a distância calculada: o GPS só liga no primeiro check-in do dia." />
      </View>
    )
  }
  const leg = data.legs.find((l) => l.id === legId)
  if (!leg) return null
  const nota = notaDoTrecho(leg, calculado)
  const semPontos = leg.runs.length === 0 && leg.gaps.length === 0
  const parcial = leg.gaps.length > 0 || !!leg.gpsEstimatedKm
  return (
    <View style={estilos.detalhe}>
      <View style={estilos.detalheTopo}>
        <Text style={[type.tituloAtividade, tabular]}>
          Trecho {leg.from.position} → {leg.to.position}
        </Text>
        <Text style={[type.secundario, tabular]}>
          {formatTime(leg.start)} – {formatTime(leg.end)}
        </Text>
      </View>
      <View style={estilos.passos}>
        <Passo marca={leg.from.position} nome={leg.from.name} hora={formatTime(leg.start)} primeiro />
        <Passo marca={leg.to.position} nome={leg.to.name} hora={formatTime(leg.end)} />
      </View>
      <View style={estilos.divisoria} />
      <View style={estilos.colunas}>
        <Coluna rotulo="Distância calculada" valor={formatKm(leg.routeKm)} />
        <Coluna
          rotulo={!calculado ? 'GPS' : semPontos ? 'GPS' : parcial ? 'GPS parcial' : 'GPS'}
          valor={!calculado ? 'a calcular' : semPontos ? '—' : formatKm(leg.gpsKm)}
          azul={calculado && !semPontos}
        />
      </View>
      {nota ? <NotaTrecho titulo={nota.titulo} texto={nota.texto} /> : null}
    </View>
  )
}

function Coluna({ rotulo, valor, azul }: { rotulo: string; valor: string; azul?: boolean }) {
  return (
    <View style={estilos.coluna}>
      <Text style={type.secundario}>{rotulo}</Text>
      <Text style={[type.tituloAtividade, tabular, azul && { color: colors.km.gps }]}>{valor}</Text>
    </View>
  )
}

/** Nota âmbar do trecho: o ícone, o título e a explicação, num fundo âmbar claro. */
function NotaTrecho({ titulo, texto }: { titulo: string; texto: string }) {
  return (
    <View style={estilos.nota}>
      <Ionicons name="information-circle-outline" size={sizes.iconeComTexto} color={colors.aviso} />
      <View style={estilos.notaTextos}>
        <Text style={[type.textoForte, { color: colors.aviso }]}>{titulo}</Text>
        <Text style={[type.secundario, { color: colors.aviso }]}>{texto}</Text>
      </View>
    </View>
  )
}

/** Passo do detalhe: o círculo marinho (número ou casa), o nome e a hora; a linha liga um ao outro. */
function Passo({ marca, nome, hora, primeiro }: { marca: number | 'casa'; nome: string; hora: string | null; primeiro?: boolean }) {
  return (
    <View style={estilos.passo}>
      <View style={estilos.passoTrilho}>
        <Marca valor={marca} />
        {primeiro ? <View style={estilos.passoLinha} /> : null}
      </View>
      <Text style={[type.texto, estilos.passoNome]}>{nome}</Text>
      {hora ? <Text style={[type.secundario, tabular]}>{hora}</Text> : null}
    </View>
  )
}

/** Círculo marinho com o número do cliente, ou a casa */
function Marca({ valor, pequena }: { valor: number | 'casa'; pequena?: boolean }) {
  const lado = pequena ? 22 : sizes.pinoMapa
  return (
    <View style={[estilos.marca, { width: lado, height: lado, borderRadius: lado / 2 }, valor === 'casa' && { backgroundColor: colors.km.casa }]}>
      {valor === 'casa' ? (
        <Ionicons name="home" size={pequena ? 11 : 13} color={colors.branco} />
      ) : (
        <Text allowFontScaling={false} style={[estilos.marcaNumero, pequena && estilos.marcaNumeroPequeno]}>
          {valor}
        </Text>
      )}
    </View>
  )
}

/** Início da linha do trecho, em texto: "1 → 2", "⌂ → 1" ou "7 → ⌂" */
function ParTrecho({ de, para }: { de: number | 'casa'; para: number | 'casa' }) {
  const ponta = (v: number | 'casa') =>
    v === 'casa' ? <Ionicons name="home-outline" size={sizes.iconePasso} color={colors.texto} /> : <Text style={[type.textoForte, tabular]}>{v}</Text>
  return (
    <View style={estilos.par} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {ponta(de)}
      <Ionicons name="arrow-forward" size={12} color={colors.textoSecundario} />
      {ponta(para)}
    </View>
  )
}

/** Clientes do dia (sem trechos, ou quando o trajeto não carregou): o número, o nome e as horas. */
function ClientesDoDia({ km, roteiro }: { km?: KmDay; roteiro?: SupervisorDay | null }) {
  const visitas = km?.visits ?? roteiro?.visits ?? []
  if (visitas.length === 0) return null
  const localizadas = visitas.filter((v) => v.client.latitude != null && v.client.longitude != null).length
  return (
    <>
      <CabecalhoSecao titulo="Clientes do dia" semLinha acao={<Text style={[type.secundario, tabular]}>{plural(localizadas, 'localização', 'localizações')}</Text>} />
      <ListaAgrupada>
        {visitas.map((v) => (
          <LinhaAgrupada
            key={v.id}
            inicio={<Marca valor={v.position} pequena />}
            titulo={v.client.name}
            subtitulo={v.checkinAt ? `${formatTime(v.checkinAt)}${v.checkoutAt ? `–${formatTime(v.checkoutAt)}` : ''}` : v.client.latitude == null ? 'Sem localização no cadastro' : null}
          />
        ))}
      </ListaAgrupada>
    </>
  )
}

const estilos = StyleSheet.create({
  corpo: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.md },
  bloco: { gap: space.md },
  resumo: { gap: space.xs / 2 },
  aCalcular: { ...type.tituloBloco, color: colors.branco },
  resumoLinha: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', columnGap: space.md, rowGap: space.xs },
  resumoPartes: { alignItems: 'flex-end', paddingBottom: space.xs },
  direita: { textAlign: 'right' },
  gpsDia: { gap: space.xs },
  detalhe: {
    backgroundColor: colors.superficie,
    borderRadius: radius.cartaoAtividade,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    padding: space.md + space.xs / 2,
    gap: space.md,
  },
  detalheTopo: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: space.md },
  passos: { gap: space.sm },
  passo: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  passoTrilho: { width: sizes.pinoMapa, alignItems: 'center' },
  // A linha do primeiro círculo até o segundo (passa por baixo do espaço entre eles)
  passoLinha: { position: 'absolute', top: sizes.pinoMapa, width: 2, height: space.sm + space.xs, backgroundColor: colors.divisoria },
  passoNome: { flex: 1 },
  divisoria: { height: borders.fina, backgroundColor: colors.divisoria },
  colunas: { flexDirection: 'row', gap: space.md },
  coluna: { flex: 1, gap: space.xs / 2 },
  nota: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.avisoSuave },
  notaTextos: { flex: 1, gap: space.xs / 2 },
  marca: { backgroundColor: colors.marinho, alignItems: 'center', justifyContent: 'center' },
  marcaNumero: { fontFamily: fonts.bold, fontSize: 12, lineHeight: 15, color: colors.branco },
  marcaNumeroPequeno: { fontSize: 11, lineHeight: 13 },
  par: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
})
