import Ionicons from '@expo/vector-icons/Ionicons'
import { useRouter } from 'expo-router'
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { Button, CabecalhoSecao, Carregando, EmptyState, ErroCarregar, ListaAcoes, Pressavel, Screen, TextAction, TopoMarca } from '@/components/ui'
import { AvisoKm, diffPct, formatPct, kmTotals, LinhaKm, plural, textoSemGps, useKmAba, type KmTotals } from '@/features/supervisor/km'
import { formatKm, formatNumber, formatPeriodo } from '@/lib/format'
import { borders, colors, motion, radius, sizes, space, tabular, type } from '@/lib/theme'

/** Quanto o card do resumo sobe por cima do topo marinho */
const SOBRE_TOPO = space.xl

/**
 * Quilometragem (desenho do Codex): no topo marinho, o período e o promotor (os dois abrem os Filtros) e o total grande;
 * logo abaixo, o card do resumo subindo por cima do topo, com a proporção entre clientes e casa, o GPS para comparar e
 * o "Como o km é contado". Embaixo, o Detalhamento abre a lista por promotor ou por dia.
 */
export default function KmResumo() {
  const router = useRouter()
  const { filtros, query, dias, promotores, abrirFiltros, abrirAjuda } = useKmAba()
  const t = kmTotals(dias)
  // Com a letra grande, o período e o promotor vão um embaixo do outro, cada um na largura toda (o texto não corta)
  const empilhar = useWindowDimensions().fontScale > 1.1
  const pronto = !!query.data
  const vazio = pronto && dias.length === 0
  const comResumo = pronto && !vazio

  return (
    <Screen padded={false} refreshing={query.refreshing} onRefresh={query.refresh}>
      <TopoMarca titulo="Quilometragem">
        <View style={[estilos.seletores, empilhar && estilos.seletoresEmpilhados]}>
          <Seletor icone="calendar-outline" texto={formatPeriodo(filtros.from, filtros.to)} rotulo="Período" onPress={abrirFiltros} peso={empilhar ? null : 3} />
          <Seletor icone="people-outline" texto={filtros.promotor?.name ?? 'Todos'} rotulo="Promotor" onPress={abrirFiltros} peso={empilhar ? null : 2} />
        </View>
        {comResumo ? (
          <View style={[estilos.total, { paddingBottom: SOBRE_TOPO }]}>
            <Text style={estilos.totalLinha} accessibilityLabel={`${formatKm(t.days ? t.totalKm : null)} no período`}>
              <Text style={type.numeroHeroi}>{t.days ? formatNumber(t.totalKm, 1) : '—'}</Text>
              <Text style={type.unidadeHeroi}> km</Text>
            </Text>
            <Text style={[type.subtituloTopo, tabular]}>
              {[plural(dias.length, 'jornada', 'jornadas'), t.days ? `média de ${formatKm(t.totalKm / t.days)} por dia` : 'nenhum dia calculado ainda'].join(' · ')}
            </Text>
          </View>
        ) : null}
      </TopoMarca>

      {/* O card do resumo sobe SOBRE_TOPO por cima do marinho (o espaço de cima do corpo também entra na conta) */}
      <View style={[estilos.corpo, comResumo && { marginTop: -(SOBRE_TOPO + space.lg) }]}>
        {query.loading && !pronto ? <Carregando texto="Buscando os quilômetros do período..." linhas={3} /> : null}
        {query.error && !pronto ? (
          <ErroCarregar
            title="Não foi possível carregar o resumo"
            text="Confira sua conexão e tente de novo. Os filtros foram mantidos."
            onRetry={query.refresh}
          />
        ) : null}
        {vazio ? (
          <EmptyState
            icone="calendar-outline"
            tomIcone="verde"
            title="Nenhuma jornada neste período"
            text="Altere as datas ou escolha outro promotor para consultar a quilometragem."
            acao={
              <View style={estilos.acoesVazio}>
                <Button title="Alterar filtros" icone="options-outline" small onPress={abrirFiltros} />
                <TextAction title="Como o km é contado" onPress={abrirAjuda} />
              </View>
            }
          />
        ) : null}

        {comResumo ? (
          <>
            <CartaoResumo t={t} onAjuda={abrirAjuda} />
            <CabecalhoSecao titulo="Detalhamento" />
            <ListaAcoes
              branca
              acoes={[
                ...(filtros.promotor
                  ? []
                  : [
                      {
                        titulo: 'Por promotor',
                        valor: plural(promotores.length, 'promotor', 'promotores'),
                        onPress: () => router.push('/supervisor/km/detalhe?aba=promotor'),
                      },
                    ]),
                {
                  titulo: 'Por dia',
                  valor: plural(dias.length, 'jornada', 'jornadas'),
                  onPress: () => router.push('/supervisor/km/detalhe?aba=dia'),
                },
              ]}
            />
          </>
        ) : null}
      </View>
    </Screen>
  )
}

/** Seletor do topo: pílula escura com contorno claro, o ícone, o valor e a seta. Os dois abrem os Filtros. */
function Seletor({
  icone,
  texto,
  rotulo,
  onPress,
  peso,
}: {
  icone: keyof typeof Ionicons.glyphMap
  texto: string
  rotulo: string
  onPress: () => void
  /** Parte da largura da linha (o período ocupa mais); null: um embaixo do outro, na largura toda */
  peso: number | null
}) {
  return (
    <Pressavel
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${rotulo}: ${texto}. Alterar filtros`}
      escala={motion.escala.cartao}
      style={[estilos.seletor, peso != null && { flex: peso }]}
    >
      <Ionicons name={icone} size={sizes.iconeComTexto} color={colors.sobreMarinhoTexto} />
      <Text style={[type.rotulo, estilos.seletorTexto]} numberOfLines={1}>
        {texto}
      </Text>
      <Ionicons name="chevron-down" size={sizes.iconePasso} color={colors.sobreMarinhoTexto} />
    </Pressavel>
  )
}

/**
 * Card do resumo: a barra da proporção (marinho entre clientes, verde a casa), as duas partes do total, o GPS para
 * comparar com a diferença em azul e, no pé, o "Como o km é contado".
 */
function CartaoResumo({ t, onAjuda }: { t: KmTotals; onAjuda: () => void }) {
  const pct = diffPct(t.compareGpsKm, t.compareRouteKm)
  const casa = t.homeKm ?? 0
  const soma = t.routeKm + casa
  return (
    <View style={estilos.cartao}>
      {soma > 0 ? (
        <View style={estilos.proporcao} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={[estilos.parte, { flex: t.routeKm, backgroundColor: colors.km.entreClientes }]} />
          {casa > 0 ? <View style={[estilos.parte, { flex: casa, backgroundColor: colors.km.casa }]} /> : null}
        </View>
      ) : null}
      <View style={estilos.linhas}>
        <LinhaKm icone="map-outline" rotulo="Entre clientes" valor={formatKm(t.days ? t.routeKm : null)} />
        <LinhaKm icone="home-outline" corIcone={colors.km.casa} rotulo="Ida e volta de casa" valor={formatKm(t.homeKm)} />
        {t.homeKm == null && t.days ? <Text style={type.secundario}>Sem a casa do promotor marcada no cadastro.</Text> : null}
      </View>
      <View style={estilos.divisoria} />
      <View style={estilos.linhas}>
        <LinhaKm icone="navigate-outline" corIcone={colors.km.gps} rotulo="Registrado pelo GPS" valor={formatKm(t.days ? t.gpsKm : null)} />
        <Text style={type.secundario}>
          {pct != null ? (
            <>
              <Text style={estilos.pct}>{formatPct(pct)}</Text> nos trechos sem almoço.{' '}
            </>
          ) : null}
          O GPS não entra no total.
        </Text>
        {t.estimatedKm > 0 ? <AvisoKm texto={textoSemGps(formatKm(t.estimatedKm))} /> : null}
        {t.pendingDays > 0 ? (
          <AvisoKm icone="time-outline" texto={`${plural(t.pendingDays, 'dia', 'dias')} a calcular, fora do total. O km fecha minutos depois do fim do dia.`} />
        ) : null}
      </View>
      <View style={estilos.divisoria} />
      <Pressavel onPress={onAjuda} accessibilityRole="button" escala={motion.escala.cartao} style={estilos.ajuda}>
        <Ionicons name="information-circle-outline" size={sizes.iconeComTexto} color={colors.marinho} />
        <Text style={[type.textoForte, estilos.ajudaTexto]}>Como o km é contado</Text>
        <Ionicons name="arrow-up-outline" size={sizes.iconePasso} color={colors.marinho} style={estilos.seta} />
      </Pressavel>
    </View>
  )
}

const estilos = StyleSheet.create({
  seletores: { flexDirection: 'row', gap: space.sm },
  seletoresEmpilhados: { flexDirection: 'column' },
  seletor: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: sizes.toque,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: borders.fina,
    borderColor: colors.sobreMarinho.seletorBorda,
    backgroundColor: colors.sobreMarinho.seletor,
  },
  seletorTexto: { flex: 1, color: colors.branco },
  total: { gap: space.xs / 2, paddingTop: space.xs },
  totalLinha: { ...tabular },
  corpo: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.md },
  acoesVazio: { alignItems: 'center', gap: space.sm },
  cartao: {
    backgroundColor: colors.superficie,
    borderRadius: radius.cartaoAtividade,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    padding: space.lg,
    gap: space.md,
  },
  proporcao: { flexDirection: 'row', height: space.sm, borderRadius: space.xs, overflow: 'hidden', gap: 2 },
  parte: { height: '100%' },
  linhas: { gap: space.sm + space.xs / 2 },
  divisoria: { height: borders.fina, backgroundColor: colors.divisoria },
  pct: { fontFamily: type.textoForte.fontFamily, color: colors.km.gps },
  ajuda: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: sizes.toque, marginVertical: -space.sm },
  ajudaTexto: { flex: 1 },
  // A seta "abre em folha": inclinada para cima e para a direita
  seta: { transform: [{ rotate: '45deg' }] },
})
