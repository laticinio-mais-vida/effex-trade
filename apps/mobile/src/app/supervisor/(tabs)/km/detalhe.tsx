import Ionicons from '@expo/vector-icons/Ionicons'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useMemo, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Animated, { LayoutAnimationConfig, type CSSAnimationProperties } from 'react-native-reanimated'
import {
  AbasSublinhadas,
  BotaoTopo,
  Button,
  CabecalhoSecao,
  Carregando,
  EmptyState,
  ErroCarregar,
  ListaAgrupada,
  Pressavel,
  Screen,
  TopoMarca,
} from '@/components/ui'
import { AvisoKm, diffPct, formatPct, kmTotals, LinhaKm, plural, SeloData, textoSemGps, useKmAba, type KmTotals } from '@/features/supervisor/km'
import { diaDaSemana, formatKm, formatPeriodo, todayLocal } from '@/lib/format'
import { entradaFade, entradaRotulo, saidaRotulo, useCascataLista } from '@/lib/motion'
import { borders, colors, motion, radius, sizes, space, tabular, type } from '@/lib/theme'
import type { KmSummaryDay } from '@/lib/types'

type Aba = 'promotor' | 'dia'

/**
 * Detalhamento da quilometragem (desenho do Codex): por promotor (cada um abre as partes do seu total) ou por dia (um
 * card por jornada; tocar abre o trajeto no mapa). Os filtros são os do resumo, e o botão do topo abre os mesmos.
 */
export default function KmDetalhe() {
  const router = useRouter()
  const { aba: abaInicial } = useLocalSearchParams<{ aba?: string }>()
  const { filtros, query, dias, promotores, abrirFiltros } = useKmAba()
  const umPromotor = !!filtros.promotor
  const [escolhida, setAba] = useState<Aba>(abaInicial === 'dia' ? 'dia' : 'promotor')
  // Com um promotor só no filtro, não há o que dividir por promotor
  const aba: Aba = umPromotor ? 'dia' : escolhida
  const pronto = !!query.data

  const porPromotor = useMemo(
    () =>
      promotores
        .map((p) => ({ promotor: p, t: kmTotals(dias.filter((d) => d.promotor.id === p.id)) }))
        .sort((a, b) => b.t.totalKm - a.t.totalKm),
    [promotores, dias],
  )
  // Mais recentes primeiro; no mesmo dia, pelo nome
  const jornadas = useMemo(
    () => [...dias].sort((a, b) => (a.date === b.date ? a.promotor.name.localeCompare(b.promotor.name, 'pt-BR') : a.date < b.date ? 1 : -1)),
    [dias],
  )
  const total = kmTotals(dias)

  return (
    <Screen padded={false} refreshing={query.refreshing} onRefresh={query.refresh}>
      <TopoMarca
        titulo="Quilometragem"
        subtitulo={`${formatPeriodo(filtros.from, filtros.to)} · ${filtros.promotor?.name ?? 'Todos os promotores'}`}
        onVoltar={() => router.back()}
        direita={<BotaoTopo icone="options-outline" rotulo="Filtros" onPress={abrirFiltros} />}
      />
      {umPromotor ? null : (
        <AbasSublinhadas
          value={aba}
          onChange={setAba}
          options={[
            { value: 'promotor', label: 'Por promotor', total: pronto ? porPromotor.length : undefined },
            { value: 'dia', label: 'Por dia', total: pronto ? jornadas.length : undefined },
          ]}
        />
      )}
      {/* Trocar de aba: a parte nova só entra em fade (as abas não deslizam); ao abrir, nada anima */}
      <LayoutAnimationConfig skipEntering>
        <Animated.View key={aba} entering={entradaFade} style={estilos.corpo}>
          {aba === 'promotor' ? (
            <PorPromotor linhas={porPromotor} total={total} pronto={pronto} carregando={query.loading} erro={query.error} onRetry={query.refresh} onFiltros={abrirFiltros} />
          ) : (
            <PorDia
              jornadas={jornadas}
              mostrarNome={!umPromotor}
              pronto={pronto}
              carregando={query.loading}
              erro={query.error}
              onRetry={query.refresh}
              onFiltros={abrirFiltros}
              onAbrir={(d) => router.push(`/supervisor/trajeto/${d.promotor.id}?date=${d.date}&nome=${encodeURIComponent(d.promotor.name)}`)}
            />
          )}
        </Animated.View>
      </LayoutAnimationConfig>
    </Screen>
  )
}

type Estado = { pronto: boolean; carregando: boolean; erro: string | null; onRetry: () => void; onFiltros: () => void }

function PorPromotor({ linhas, total, pronto, carregando, erro, onRetry, onFiltros }: Estado & { linhas: { promotor: { id: string; name: string }; t: KmTotals }[]; total: KmTotals }) {
  const [aberto, setAberto] = useState<string | null>(null)
  if (carregando && !pronto) return <Carregando texto="Buscando os promotores…" linhas={3} comIcone={false} />
  if (erro && !pronto) return <ErroCarregar title="Falha ao buscar os promotores" text="Confira sua conexão e tente de novo. Os filtros foram mantidos." onRetry={onRetry} />
  if (linhas.length === 0)
    return (
      <EmptyState
        icone="people-outline"
        tomIcone="verde"
        title="Nenhum promotor neste período"
        text="Nenhum promotor registrou jornada nas datas escolhidas."
        acao={<Button title="Alterar filtros" icone="options-outline" small onPress={onFiltros} />}
      />
    )
  return (
    <>
      <CabecalhoSecao
        titulo="Equipe"
        semLinha
        acao={total.days ? <Text style={[type.secundario, tabular]}>{formatKm(total.totalKm)} no total</Text> : null}
      />
      <ListaAgrupada>
        {linhas.map(({ promotor, t }) => (
          <LinhaPromotor key={promotor.id} nome={promotor.name} t={t} aberta={aberto === promotor.id} onToggle={() => setAberto((a) => (a === promotor.id ? null : promotor.id))} />
        ))}
      </ListaAgrupada>
    </>
  )
}

/** Linha do promotor: o total dele à direita e o + que abre as partes (entre clientes, casa, GPS). */
function LinhaPromotor({ nome, t, aberta, onToggle }: { nome: string; t: KmTotals; aberta: boolean; onToggle: () => void }) {
  const pct = diffPct(t.compareGpsKm, t.compareRouteKm)
  return (
    <Pressavel onPress={onToggle} accessibilityRole="button" accessibilityState={{ expanded: aberta }} escala={motion.escala.cartao} cores style={estilos.promotor}>
      <View style={estilos.promotorLinha}>
        <View style={estilos.promotorTextos}>
          <Text style={type.textoForte}>{nome}</Text>
          <Text style={[type.secundario, tabular]}>
            {t.days ? `${plural(t.days, 'dia', 'dias')} · média de ${formatKm(t.totalKm / t.days)}/dia` : 'Nenhum dia calculado ainda'}
          </Text>
        </View>
        <Text style={[type.textoForte, tabular]}>{formatKm(t.days ? t.totalKm : null)}</Text>
        {/* O + vira − em fade (troca de ícone, sem girar) */}
        <LayoutAnimationConfig skipEntering skipExiting>
          <Animated.View key={aberta ? 'menos' : 'mais'} entering={entradaRotulo} exiting={saidaRotulo}>
            <Ionicons name={aberta ? 'remove' : 'add'} size={sizes.iconeComTexto} color={colors.marinho} />
          </Animated.View>
        </LayoutAnimationConfig>
      </View>
      {/* Abrir: fade curto; fechar: na hora */}
      {aberta ? (
        <LayoutAnimationConfig skipExiting>
          <Animated.View entering={entradaRotulo} style={estilos.partes}>
            <LinhaKm fraca rotulo="Entre clientes" valor={formatKm(t.days ? t.routeKm : null)} />
            <LinhaKm fraca rotulo="Ida e volta de casa" valor={formatKm(t.homeKm)} />
            <LinhaKm fraca rotulo="GPS para comparação" valor={formatKm(t.days ? t.gpsKm : null)} destaque={pct != null ? `(${formatPct(pct)})` : null} />
            {t.estimatedKm > 0 ? <AvisoKm texto={textoSemGps(formatKm(t.estimatedKm))} /> : null}
            {t.pendingDays > 0 ? <AvisoKm icone="time-outline" texto={`${plural(t.pendingDays, 'dia', 'dias')} a calcular, fora do total.`} /> : null}
          </Animated.View>
        </LayoutAnimationConfig>
      ) : null}
    </Pressavel>
  )
}

function PorDia({
  jornadas,
  mostrarNome,
  pronto,
  carregando,
  erro,
  onRetry,
  onFiltros,
  onAbrir,
}: Estado & { jornadas: KmSummaryDay[]; mostrarNome: boolean; onAbrir: (d: KmSummaryDay) => void }) {
  const entrada = useCascataLista('supervisor-km-dias', pronto)
  if (carregando && !pronto) return <Carregando texto="Buscando as jornadas…" linhas={4} />
  if (erro && !pronto) return <ErroCarregar title="As jornadas não carregaram" text="Confira sua conexão e tente de novo. Os filtros foram mantidos." onRetry={onRetry} />
  if (jornadas.length === 0)
    return (
      <EmptyState
        icone="calendar-outline"
        tomIcone="verde"
        title="Nenhuma jornada registrada"
        text="Altere as datas ou escolha outro promotor para consultar a quilometragem."
        acao={<Button title="Alterar filtros" icone="options-outline" small onPress={onFiltros} />}
      />
    )
  const hoje = todayLocal()
  return (
    <>
      <CabecalhoSecao titulo="Jornadas" semLinha acao={<Text style={type.secundario}>Mais recentes primeiro</Text>} />
      <View style={estilos.dica}>
        <Ionicons name="map-outline" size={sizes.iconePasso} color={colors.textoSecundario} />
        <Text style={[type.secundario, estilos.dicaTexto]}>Toque em um dia para ver o trajeto.</Text>
      </View>
      {jornadas.map((d, i) => (
        <CartaoJornada key={`${d.promotor.id}|${d.date}`} d={d} hoje={hoje} mostrarNome={mostrarNome} entrada={entrada(i)} onPress={() => onAbrir(d)} />
      ))}
    </>
  )
}

/** Card da jornada: o selo da data, quem e quantos trechos, o total (ou "A calcular") e as partes embaixo. */
function CartaoJornada({ d, hoje, mostrarNome, entrada, onPress }: { d: KmSummaryDay; hoje: string; mostrarNome: boolean; entrada: CSSAnimationProperties | null; onPress: () => void }) {
  const pct = diffPct(d.compareGpsKm, d.compareRouteKm)
  const semGps = !d.gpsPending && d.gpsEstimatedKm ? d.gpsEstimatedKm : 0
  const quando = `${diaDaSemana(d.date, hoje)} · ${plural(d.legs, 'trecho', 'trechos')}`
  return (
    <Animated.View style={entrada}>
      <Pressavel onPress={onPress} accessibilityRole="button" accessibilityHint="Abre o trajeto do dia" escala={motion.escala.cartao} cores style={estilos.jornada}>
        <View style={estilos.jornadaTopo}>
          <SeloData date={d.date} />
          <View style={estilos.jornadaTextos}>
            <Text style={type.textoForte}>{mostrarNome ? d.promotor.name : diaDaSemana(d.date, hoje)}</Text>
            <Text style={[type.secundario, tabular]}>{mostrarNome ? quando : plural(d.legs, 'trecho', 'trechos')}</Text>
          </View>
          {d.gpsPending ? (
            <View style={estilos.aCalcular}>
              <Ionicons name="time-outline" size={sizes.iconePasso} color={colors.aviso} />
              <Text style={[type.rotulo, { color: colors.aviso }]}>A calcular</Text>
            </View>
          ) : (
            <Text style={[type.tituloAtividade, tabular]}>{formatKm(d.totalKm)}</Text>
          )}
        </View>
        <View style={estilos.divisoria} />
        {d.gpsPending ? (
          <Text style={[type.secundario, tabular]}>
            {formatKm(d.routeKm)} calculados até agora. O total fica disponível após o encerramento do dia.
          </Text>
        ) : (
          <View style={estilos.partes}>
            <LinhaKm fraca rotulo="Entre clientes" valor={formatKm(d.routeKm)} />
            <LinhaKm fraca rotulo="Ida e volta de casa" valor={formatKm(d.homeKm)} />
            <LinhaKm fraca rotulo="GPS para comparação" valor={formatKm(d.gpsKm)} destaque={pct != null ? `(${formatPct(pct)})` : null} />
            {semGps > 0 ? <AvisoKm texto={textoSemGps(formatKm(semGps))} /> : null}
          </View>
        )}
      </Pressavel>
    </Animated.View>
  )
}

const estilos = StyleSheet.create({
  corpo: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.md },
  promotor: { paddingHorizontal: space.md + space.xs / 2, paddingVertical: space.md, gap: space.md, backgroundColor: colors.superficie },
  promotorLinha: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: sizes.toque - space.md },
  promotorTextos: { flex: 1, gap: space.xs / 2 },
  partes: { gap: space.sm },
  dica: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: -space.sm },
  dicaTexto: { flex: 1 },
  jornada: {
    backgroundColor: colors.superficie,
    borderRadius: radius.cartaoAtividade,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    padding: space.md + space.xs / 2,
    gap: space.md,
  },
  jornadaTopo: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  jornadaTextos: { flex: 1, gap: space.xs / 2 },
  aCalcular: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  divisoria: { height: borders.fina, backgroundColor: colors.divisoria },
})
