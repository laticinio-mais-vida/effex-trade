import Ionicons from '@expo/vector-icons/Ionicons'
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker'
import { useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { Alert, StyleSheet, Text, View, type ViewStyle } from 'react-native'
import Animated, { LayoutAnimationConfig, type CSSAnimationProperties, type CSSTransitionProperties } from 'react-native-reanimated'
import { Banner, Button, CabecalhoSecao, EmptyState, ErrorView, LoadingView, Pressavel, Screen, styles } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { emitBadgesChanged } from '@/lib/events'
import { formatDate, formatDiff, formatHms, formatLongDate, formatShort, formatTime, todayLocal } from '@/lib/format'
import { curvasCss, entradaRotulo, saidaRotulo, useCascataLista, useMovimento } from '@/lib/motion'
import { borders, colors, coresStatus, motion, radius, sizes, space, tabular, type } from '@/lib/theme'
import type { TimeOccurrence, TimePromotorDay, TimeReport } from '@/lib/types'
import { useQuery } from '@/lib/useQuery'

const kindLabel = (o: TimeOccurrence) => (o.kind === 'DESLOCAMENTO' ? 'Deslocamento longo' : o.direction === 'ACIMA' ? 'Tempo longo na loja' : 'Tempo curto na loja')
const ratioText = (r: number) => `${r >= 100 ? '99+' : r.toFixed(1)}x`

/**
 * Seta do acordeão girando de ▶ para ▼ (200 ms, curva de movimento). Com movimento reduzido, troca sem girar.
 */
const transicaoSeta: CSSTransitionProperties<ViewStyle> = {
  transitionProperty: 'transform',
  transitionDuration: motion.duracao.padrao,
  transitionTimingFunction: curvasCss.movimento,
}

/** Abre o seletor de data do Android; devolve AAAA-MM-DD (não deixa passar de hoje). */
function pickDate(current: string, onPick: (date: string) => void) {
  DateTimePickerAndroid.open({
    value: new Date(`${current}T12:00:00`),
    maximumDate: new Date(),
    mode: 'date',
    onChange: (event, picked) => {
      if (event.type !== 'set' || !picked) return
      const d = `${picked.getFullYear()}-${String(picked.getMonth() + 1).padStart(2, '0')}-${String(picked.getDate()).padStart(2, '0')}`
      onPick(d > todayLocal() ? todayLocal() : d)
    },
  })
}

/**
 * Tempos de roteiro: tempo em cada cliente e deslocamento da equipe contra a média do histórico. No dia de hoje é o
 * acumulado até o último registro (o relatório "de tarde" do supervisor) e se atualiza a cada minuto.
 *
 * Cada promotor é um acordeão: tocar abre os pontos fora da média e os clientes sem visita. A seta gira e o conteúdo
 * entra em fade de 160 ms; fechar é na hora, e os cards de baixo descem ou sobem de uma vez (sem animar altura).
 */
export default function Tempos() {
  const [from, setFrom] = useState(todayLocal())
  const [to, setTo] = useState(todayLocal())
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const isToday = to === todayLocal()
  const ranged = from !== to
  const query = useQuery(() => api<TimeReport>(`/supervisor/time-report?from=${from}&to=${to}`), [from, to])
  const reload = query.reload
  const entrada = useCascataLista('supervisor-tempos', !!query.data)

  useFocusEffect(
    useCallback(() => {
      void reload()
      if (!isToday) return
      const timer = setInterval(() => void reload(), 60_000)
      return () => clearInterval(timer)
    }, [reload, isToday]),
  )

  const report = query.data
  const days = report ? [...report.promotores].sort((a, b) => b.occurrences.length - a.occurrences.length || a.name.localeCompare(b.name, 'pt-BR')) : []
  const totals = {
    visited: days.reduce((s, p) => s + p.visited, 0),
    total: days.reduce((s, p) => s + p.total, 0),
    occurrences: days.reduce((s, p) => s + p.occurrences.length, 0),
    notVisited: days.reduce((s, p) => s + p.notVisited, 0),
  }

  async function acknowledge(flagId: string) {
    try {
      await api(`/supervisor/time-flags/${flagId}/ack`, { body: {} })
      await query.refresh()
      emitBadgesChanged()
    } catch (e) {
      Alert.alert('Não foi possível dar ciente', errorMessage(e))
    }
  }

  return (
    <Screen refreshing={query.refreshing} onRefresh={query.refresh}>
      <CabecalhoSecao semLinha titulo={ranged ? 'Período' : isToday ? 'Hoje' : 'Dia'} />
      <Text style={[type.secundario, tabular]}>
        {ranged ? `${formatDate(from)} a ${formatDate(to)}` : formatLongDate(from)}
        {isToday && !ranged ? ', até o último registro' : ''}
      </Text>
      <View style={estilos.datas}>
        <CampoData
          rotulo="De"
          data={from}
          onPress={() =>
            pickDate(from, (d) => {
              setFrom(d)
              if (d > to) setTo(d)
            })
          }
        />
        <CampoData
          rotulo="Até"
          data={to}
          onPress={() =>
            pickDate(to, (d) => {
              setTo(d)
              if (d < from) setFrom(d)
            })
          }
        />
      </View>

      {query.loading && !report ? <LoadingView /> : null}
      {query.error && !report ? <ErrorView message={query.error} onRetry={query.refresh} /> : null}
      {report?.warnings.map((w) => <Banner key={w} text={w} tone="warning" />)}
      {report && days.length === 0 && report.warnings.length === 0 ? <EmptyState icone="timer-outline" title="Nenhum roteiro nesta data" /> : null}

      {report && days.length > 0 ? (
        <>
          <View style={[styles.item, estilos.resumo]}>
            <View style={estilos.contagem}>
              <Text style={type.destaque}>{totals.visited}</Text>
              <Text style={[type.secundario, tabular]}>de {totals.total} visitas feitas</Text>
            </View>
            <Text style={[type.secundario, tabular]}>
              {totals.occurrences} fora da média · {totals.notVisited} não visitados · dados do {report.source === 'TRADEPRO' ? 'TradePro' : 'EFFEX'}
              {isToday ? ` · atualizado às ${formatTime(report.generatedAt)}` : ''}
            </Text>
          </View>

          {/* Ao trocar para uma data sem roteiro, some seco (sem esperar a saída do contador) */}
          <LayoutAnimationConfig skipExiting>
            <CabecalhoSecao titulo="Promotores" contador={String(days.length)} />
          </LayoutAnimationConfig>
          {days.map((p, i) => (
            <PromotorCard
              key={p.key}
              p={p}
              ranged={ranged}
              expanded={!!open[p.key]}
              entrada={entrada(i)}
              onToggle={() => setOpen((o) => ({ ...o, [p.key]: !o[p.key] }))}
              onAck={acknowledge}
            />
          ))}
          {days.some((p) => p.occurrences.some((o) => o.fallback)) ? (
            <Text style={type.secundario}>* sem histórico suficiente para a referência própria: comparação feita contra a média geral.</Text>
          ) : null}
        </>
      ) : null}
    </Screen>
  )
}

/** Data do relatório: um campo tocável (como os do formulário) que abre o calendário do Android. */
function CampoData({ rotulo, data, onPress }: { rotulo: string; data: string; onPress: () => void }) {
  return (
    <Pressavel
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${rotulo} ${formatDate(data)}`}
      escala={motion.escala.cartao}
      style={estilos.campoData}
    >
      <Ionicons name="calendar-outline" size={sizes.iconeComTexto} color={colors.marinho} />
      <View style={estilos.encolhe}>
        <Text style={type.sobretitulo}>{rotulo}</Text>
        <Text style={[type.textoForte, tabular]}>{formatDate(data)}</Text>
      </View>
    </Pressavel>
  )
}

function PromotorCard({
  p,
  ranged,
  expanded,
  entrada,
  onToggle,
  onAck,
}: {
  p: TimePromotorDay
  ranged: boolean
  expanded: boolean
  entrada?: CSSAnimationProperties | null
  onToggle: () => void
  onAck: (flagId: string) => Promise<void>
}) {
  const { reduzido } = useMovimento()
  const waiting = p.pending + p.inProgress
  const fora = p.occurrences.length
  return (
    <Animated.View style={entrada}>
      <Pressavel onPress={onToggle} escala={motion.escala.cartao} accessibilityRole="button" accessibilityState={{ expanded }} style={styles.item}>
        <View style={estilos.nomeLinha}>
          <Animated.View style={[{ transform: [{ rotate: expanded ? '90deg' : '0deg' }] }, !reduzido && transicaoSeta]}>
            <Ionicons name="caret-forward" size={sizes.iconeComTexto} color={colors.marinho} />
          </Animated.View>
          <Text style={[type.tituloAtividade, estilos.encolhe]}>{p.name}</Text>
        </View>
        <Text style={[type.secundario, tabular]}>
          <Text style={type.rotulo}>
            {p.visited} de {p.total}
          </Text>{' '}
          visitas{waiting > 0 ? ` · ${waiting} a visitar` : ''} · {p.notVisited} sem visita
        </Text>
        <Text style={[type.secundario, tabular]}>
          Loja {formatShort(p.clientSeconds)} · deslocamento {formatShort(p.travelSeconds)}
          {ranged ? '' : ` · ${formatTime(p.firstCheckin)} às ${formatTime(p.lastCheckout)}`}
        </Text>
        {p.outsideDay > 0 ? <Text style={[type.secundario, { color: colors.naoFeito }]}>{p.outsideDay} visita(s) registrada(s) em outro dia (roteiro aberto)</Text> : null}
        {fora > 0 ? (
          <View style={styles.itemParte}>
            <Text style={[type.rotulo, tabular, { color: coresStatus.pendente }]}>{fora} fora da média</Text>
          </View>
        ) : null}

        {/* Abrir: fade de 160 ms (o que está dentro não anima junto); fechar: na hora, sem esperar as saídas de dentro */}
        {expanded ? (
          <LayoutAnimationConfig skipExiting>
            <Animated.View entering={entradaRotulo} style={[styles.itemParte, estilos.detalhes]}>
              <LayoutAnimationConfig skipEntering>
                {fora === 0 ? <Text style={type.secundario}>Nenhum ponto fora da média neste período.</Text> : null}
                {p.occurrences.map((o, i) => (
                  <Ocorrencia key={`${o.rowId}-${o.kind}`} o={o} ranged={ranged} primeira={i === 0} onAck={onAck} />
                ))}
                {p.notVisitedList.length > 0 ? (
                  <Text style={[type.rotulo, tabular, fora > 0 && estilos.blocoSeguinte]}>Sem visita · {p.notVisitedList.length}</Text>
                ) : null}
                {p.notVisitedList.map((n) => (
                  <View key={n.rowId} style={estilos.semVisita}>
                    <Text style={[type.texto, tabular]}>
                      {ranged ? `${formatDate(n.date).slice(0, 5)} · ` : ''}
                      {n.clientName}
                      {n.city ? ` · ${n.city}` : ''}
                    </Text>
                    <Text style={type.secundario}>
                      {n.reason ?? (n.state === 'JUSTIFICADA' ? 'Justificado' : 'Sem justificativa')}
                      {n.comment ? ` · ${n.comment}` : ''}
                    </Text>
                  </View>
                ))}
              </LayoutAnimationConfig>
            </Animated.View>
          </LayoutAnimationConfig>
        ) : null}
      </Pressavel>
    </Animated.View>
  )
}

/**
 * Um ponto fora da média: o tipo na cor (azul abaixo, âmbar acima), o cliente, os horários, a diferença e a
 * justificativa do promotor. "Ciente" troca por "✓ Ciente" em fade quando a resposta chega.
 */
function Ocorrencia({ o, ranged, primeira, onAck }: { o: TimeOccurrence; ranged: boolean; primeira: boolean; onAck: (flagId: string) => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const tone = o.direction === 'ABAIXO' ? colors.emAtendimento : colors.justificado
  const flag = o.flag
  const ciente = !!flag?.acknowledgedAt
  return (
    <View style={[estilos.ocorrencia, !primeira && estilos.blocoSeguinte]}>
      <Text style={[type.rotulo, { color: tone }]}>{kindLabel(o)}</Text>
      <Text style={type.texto}>
        {o.clientName}
        {o.city ? ` · ${o.city}` : ''}
      </Text>
      <Text style={[type.secundario, tabular]}>
        {ranged ? `${formatDate(o.date).slice(0, 5)} · ` : ''}
        {formatTime(o.from)} – {formatTime(o.to)} · {formatHms(o.valueSeconds)} · média {formatHms(o.baseSeconds)}
        {o.fallback ? ' *' : ''}
      </Text>
      <Text style={[type.textoForte, tabular, { color: tone }]}>
        {formatDiff(o.diffSeconds)} ({ratioText(o.ratio)})
      </Text>
      {flag?.justification ? (
        <Text style={type.secundario}>Justificativa do promotor: {flag.justification}</Text>
      ) : flag ? (
        <Text style={type.secundario}>Sem justificativa do promotor</Text>
      ) : null}
      {flag ? (
        <Animated.View key={ciente ? 'ciente' : 'falta'} entering={entradaRotulo} exiting={saidaRotulo} style={estilos.ciente}>
          {ciente ? (
            <View style={estilos.cienteFeito}>
              <Ionicons name="checkmark" size={sizes.iconeComTexto} color={colors.feito} />
              <Text style={[type.rotulo, { color: colors.feito }]}>Ciente</Text>
            </View>
          ) : (
            <Button
              title="Ciente"
              small
              loading={busy}
              onPress={async () => {
                setBusy(true)
                try {
                  await onAck(flag.id)
                } finally {
                  setBusy(false)
                }
              }}
            />
          )}
        </Animated.View>
      ) : null}
    </View>
  )
}

const estilos = StyleSheet.create({
  datas: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  campoData: {
    flexGrow: 1,
    flexBasis: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: sizes.toque,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    backgroundColor: colors.superficie,
    borderRadius: radius.md,
    borderWidth: borders.campo,
    borderColor: colors.bordaCampo,
  },
  encolhe: { flexShrink: 1 },
  resumo: { gap: space.xs },
  contagem: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: space.sm },
  nomeLinha: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  detalhes: { gap: space.sm },
  ocorrencia: { gap: space.xs / 2 },
  // Linha fina entre um ponto e o próximo (e antes de "Sem visita")
  blocoSeguinte: { borderTopWidth: borders.fina, borderTopColor: colors.divisoria, paddingTop: space.md - space.xs / 2 },
  semVisita: { gap: space.xs / 2 },
  ciente: { alignSelf: 'flex-start', marginTop: space.xs },
  cienteFeito: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: sizes.toque },
})
