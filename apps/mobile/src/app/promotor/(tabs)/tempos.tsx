import { useFocusEffect } from 'expo-router'
import { useCallback, useState, type ReactNode } from 'react'
import { Alert, StyleSheet, Text, View } from 'react-native'
import Animated, { type CSSAnimationProperties } from 'react-native-reanimated'
import { Banner, Button, CabecalhoSecao, CartaoItem, EmptyState, ErrorView, LinkAcao, LoadingView, PromptSheet, Screen, TopoTela } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { papi } from '@/lib/offline/promotor'
import { formatDiff, formatHms, formatLongDate, formatShort, formatTime } from '@/lib/format'
import { transicaoPasso, useCascataLista, useMovimento } from '@/lib/motion'
import { colors, space, tabular, type } from '@/lib/theme'
import type { PromotorTimeView, TimeOccurrence } from '@/lib/types'
import { useQuery } from '@/lib/useQuery'

const kindLabel = (o: TimeOccurrence) => (o.kind === 'DESLOCAMENTO' ? 'Deslocamento acima do normal' : 'Tempo acima do normal no cliente')
const contar = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

/**
 * Meu tempo: o dia do próprio promotor. No topo marinho, o tempo do dia (em loja e em deslocamento) e o andamento; no
 * corpo, o que passou do limite e ainda está em andamento, os desvios de tempo acima do normal (com a explicação dele,
 * que o supervisor vê) e os clientes sem visita. Atualiza a cada minuto.
 *
 * Movimento: na primeira abertura da sessão, os blocos e os cards sobem um a um. Quando um desvio recebe a explicação,
 * o rodapé do card troca e os de baixo acompanham. Os números do topo mudam sem animar (atualizam a cada minuto).
 */
export default function MeuTempo() {
  const [justify, setJustify] = useState<TimeOccurrence | null>(null)
  const { reduzido } = useMovimento()
  const query = useQuery(() => api<PromotorTimeView>('/promotor/time-report'))
  const reload = query.reload
  const entrada = useCascataLista('promotor-tempos', !!query.data)

  useFocusEffect(
    useCallback(() => {
      void reload()
      const timer = setInterval(() => void reload(), 60_000)
      return () => clearInterval(timer)
    }, [reload]),
  )

  if (query.loading && !query.data) {
    return (
      <SoTopo>
        <LoadingView />
      </SoTopo>
    )
  }
  if (query.error && !query.data) {
    return (
      <SoTopo>
        <ErrorView message={query.error} onRetry={query.refresh} />
      </SoTopo>
    )
  }
  const view = query.data!
  const day = view.day
  const lugar = reduzido ? undefined : transicaoPasso
  // Cascata: cada bloco e cada card, na ordem da tela (só os primeiros sobem; o resto já está lá)
  let ordem = 0
  const proxima = (): CSSAnimationProperties | null => entrada(ordem++)
  const aExplicar = day ? day.occurrences.filter((o) => o.flag && !o.flag.justification && !o.flag.acknowledgedAt).length : 0

  return (
    <Screen padded={false} refreshing={query.refreshing} onRefresh={query.refresh}>
      <TopoTela titulo="Meu tempo">
        <Text style={estilos.topoTexto}>{formatLongDate(view.date)}</Text>
        {day ? (
          <>
            <View style={estilos.numeros}>
              <Numero valor={formatShort(day.clientSeconds)} rotulo="em loja" />
              <Numero valor={formatShort(day.travelSeconds)} rotulo="em deslocamento" />
            </View>
            <Text style={[estilos.topoTexto, tabular]}>
              {day.visited} de {day.total} clientes visitados
              {day.pending + day.inProgress > 0 ? ` · ${day.pending + day.inProgress} a visitar` : ''} · {day.notVisited} sem visita
            </Text>
            <Text style={[estilos.topoTexto, tabular]}>
              Primeira visita {formatTime(day.firstCheckin)} · última {formatTime(day.lastCheckout)} · atualizado às {formatTime(view.generatedAt)}
            </Text>
          </>
        ) : null}
      </TopoTela>

      <View style={estilos.corpo}>
        {view.warnings.map((w) => (
          <Banner key={w} text={w} tone="warning" />
        ))}
        {!day ? <EmptyState icone="timer-outline" title="Sem roteiro hoje" text="Quando o seu roteiro estiver lançado, o resumo do dia aparece aqui." /> : null}

        {day && day.live.length > 0 ? (
          <>
            <Bloco entrada={proxima()} lugar={lugar}>
              <CabecalhoSecao semLinha titulo="Acontecendo agora" />
            </Bloco>
            {day.live.map((l, i) => (
              <CartaoItem
                key={i}
                entrada={proxima()}
                icone={l.kind === 'ATENDIMENTO_LONGO' ? 'storefront-outline' : 'car-outline'}
                tomIcone="ambar"
                titulo={
                  l.kind === 'ATENDIMENTO_LONGO'
                    ? `Você está em ${l.clientName ?? 'um cliente'} há ${formatShort(l.elapsedSeconds)}`
                    : `Você está em deslocamento há ${formatShort(l.elapsedSeconds)}`
                }
                descricao={`O normal é cerca de ${formatShort(l.baseSeconds)}.`}
              />
            ))}
          </>
        ) : null}

        {day ? (
          <>
            <Bloco entrada={proxima()} lugar={lugar}>
              <CabecalhoSecao
                semLinha={day.live.length === 0}
                titulo="Desvios do padrão"
                contador={day.occurrences.length === 0 ? null : aExplicar > 0 ? contar(aExplicar, 'pendente', 'pendentes') : String(day.occurrences.length)}
                tom={aExplicar > 0 ? 'pendente' : 'neutro'}
              />
              {day.occurrences.length === 0 ? <Text style={type.secundario}>Nenhum ponto acima do normal hoje. Continue assim!</Text> : null}
            </Bloco>
            {day.occurrences.map((o) => (
              <Desvio key={`${o.rowId}-${o.kind}`} o={o} entrada={proxima()} onExplicar={() => setJustify(o)} />
            ))}

            {day.notVisitedList.length > 0 ? (
              <Bloco entrada={proxima()} lugar={lugar}>
                <CabecalhoSecao titulo="Sem visita" contador={String(day.notVisitedList.length)} />
              </Bloco>
            ) : null}
            {day.notVisitedList.map((n) => (
              <CartaoItem
                key={n.rowId}
                entrada={proxima()}
                icone="storefront-outline"
                tomIcone="neutro"
                titulo={n.clientName}
                descricao={[n.city, n.reason, n.comment].filter(Boolean).join(' · ') || null}
                status={n.state === 'JUSTIFICADA' ? { texto: 'Justificado', tom: 'neutro' } : { texto: 'Sem justificativa', tom: 'pendente' }}
              />
            ))}
          </>
        ) : null}
      </View>

      <PromptSheet
        visible={!!justify}
        title="Explique o tempo"
        message={justify ? `${kindLabel(justify)}: ${justify.clientName}` : undefined}
        placeholder="Ex.: esperei o gerente conferir o pedido"
        minLength={5}
        confirmLabel="Enviar"
        onConfirm={async (text) => {
          try {
            await papi(`/promotor/time-flags/${justify!.flag!.id}/justify`, { body: { text } })
            setJustify(null)
            await query.refresh()
          } catch (e) {
            Alert.alert('Não foi possível enviar', errorMessage(e))
          }
        }}
        onClose={() => setJustify(null)}
      />
    </Screen>
  )
}

/** Carregando ou com erro: o topo marinho com o título, e o resto da tela embaixo. */
function SoTopo({ children }: { children: ReactNode }) {
  return (
    <View style={estilos.tela}>
      <TopoTela titulo="Meu tempo" />
      {children}
    </View>
  )
}

/** Número grande do topo (o tempo) e o que ele mede embaixo. */
function Numero({ valor, rotulo }: { valor: string; rotulo: string }) {
  return (
    <View>
      <Text style={type.numeroTopo}>{valor}</Text>
      <Text style={estilos.topoTexto}>{rotulo}</Text>
    </View>
  )
}

/** Cabeçalho de bloco que acompanha os cards de cima quando eles mudam de altura, e entra na cascata. */
function Bloco({ entrada, lugar, children }: { entrada: CSSAnimationProperties | null; lugar: typeof transicaoPasso | undefined; children: ReactNode }) {
  return (
    <Animated.View layout={lugar}>
      <Animated.View style={[estilos.bloco, entrada]}>{children}</Animated.View>
    </Animated.View>
  )
}

/**
 * Desvio de tempo: o tipo e quanto passou na linha de cima, o cliente, o horário e o normal. A explicação, quando já
 * foi dada, vem depois da linha fina. Rodapé: "Pendente" com o botão "Explicar"; explicada, o link para alterar;
 * supervisor ciente, em verde (e nada mais muda).
 */
function Desvio({ o, entrada, onExplicar }: { o: TimeOccurrence; entrada: CSSAnimationProperties | null; onExplicar: () => void }) {
  const flag = o.flag
  const ciente = !!flag?.acknowledgedAt
  const explicada = !!flag?.justification
  const status = !flag ? null : ciente ? { texto: 'Supervisor ciente', tom: 'feito' as const } : explicada ? null : { texto: 'Pendente', tom: 'pendente' as const }
  const acao =
    flag && !ciente ? (
      explicada ? (
        <LinkAcao titulo="Alterar explicação" onPress={onExplicar} />
      ) : (
        <Button title="Explicar" icone="arrow-forward" iconeDepois small onPress={onExplicar} />
      )
    ) : null
  return (
    <CartaoItem
      entrada={entrada}
      icone={o.kind === 'DESLOCAMENTO' ? 'car-outline' : 'storefront-outline'}
      tomIcone="ambar"
      sobre={`${kindLabel(o)} · ${formatDiff(o.diffSeconds)}`}
      titulo={o.clientName}
      descricao={`${o.city ? `${o.city} · ` : ''}${formatTime(o.from)} – ${formatTime(o.to)} · ${formatHms(o.valueSeconds)} · o normal é ${formatHms(o.baseSeconds)}`}
      status={status}
      acao={acao}
    >
      {explicada ? (
        <View style={estilos.explicacao}>
          <Text style={type.sobretitulo}>Sua explicação</Text>
          <Text style={type.texto}>{flag!.justification}</Text>
        </View>
      ) : null}
    </CartaoItem>
  )
}

const estilos = StyleSheet.create({
  tela: { flex: 1, backgroundColor: colors.fundo },
  topoTexto: { ...type.secundario, color: colors.sobreMarinhoTexto },
  numeros: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.xxl, rowGap: space.sm, marginTop: space.xs },
  corpo: { padding: space.lg, gap: space.sm },
  bloco: { gap: space.sm },
  explicacao: { gap: space.xs / 2 },
})
