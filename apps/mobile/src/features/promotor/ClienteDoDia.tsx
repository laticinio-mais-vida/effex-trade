import Ionicons from '@expo/vector-icons/Ionicons'
import { StyleSheet, Text, View } from 'react-native'
import Animated, { type CSSAnimationProperties, type CSSTransitionProperties } from 'react-native-reanimated'
import { Badge, LinkAcao, NumberCircle, Pressavel, Row, styles } from '@/components/ui'
import { formatDiaSemanaData, formatMinutes, formatTime, isDefaultStructure, originLabels, placeOf, structureLabel, visitMinutes, visitStatusFor } from '@/lib/format'
import { entradaCheckFeito, entradaFade, entradaTroca, saidaFade, saidaTroca, transicaoLugar, useMovimento } from '@/lib/motion'
import { borders, colors, motion, radius, sizes, space, type } from '@/lib/theme'
import type { AdvancedClient, Visit } from '@/lib/types'

/** A faixa muda de cor junto com a troca do conteúdo. */
const transicaoFaixa: CSSTransitionProperties = { transitionProperty: 'backgroundColor', transitionDuration: motion.troca.entra, transitionTimingFunction: 'ease' }

/**
 * Linha de cliente do Meu dia (plano de motion, 2A.2). Uma faixa de 4 dp à esquerda na cor do status (o próximo,
 * marinho). Feito vira uma linha compacta (✓, nome e tempo); justificado, também (selo "Justificado"); os outros
 * mostram o número, o lugar e o selo. A ordem é a do roteiro e tocar abre o atendimento.
 *
 * Quando o status muda (check-out, por exemplo), o conteúdo antigo sai e o novo entra no lugar; as linhas de baixo
 * acompanham a mudança de altura. `cascata`: a entrada da primeira abertura do dia.
 */
export function ClienteDoDia({
  visit,
  isNext,
  dayOpen,
  dayGeofenceWaived,
  cascata,
  onPress,
}: {
  visit: Visit
  isNext: boolean
  /** Dia em andamento: "Não feito" fica cinza (vermelho nos dias encerrados) */
  dayOpen: boolean
  /** Cerca eletrônica liberada no dia inteiro: nenhum check-out fica esperando a liberação de um cliente */
  dayGeofenceWaived: boolean
  cascata?: CSSAnimationProperties | null
  onPress: () => void
}) {
  const { reduzido } = useMovimento()
  const status = visitStatusFor(visit.status, dayOpen)
  const feito = visit.status === 'CONCLUIDA'
  const justificado = visit.status === 'JUSTIFICADA'
  const emAtendimento = visit.status === 'EM_ATENDIMENTO'
  const faixa = feito
    ? colors.feito
    : justificado
      ? colors.justificado
      : emAtendimento
        ? colors.emAtendimento
        : isNext
          ? colors.marinho
          : status.tone === 'naoFeito'
            ? colors.naoFeito
            : colors.faixaPendente
  const minutos = visit.checkinAt ? formatMinutes(visitMinutes(visit)) : null
  const tasksOpen = feito ? 0 : (visit.tasks?.filter((t) => !t.done).length ?? 0)
  const sub = emAtendimento
    ? `desde ${formatTime(visit.checkinAt)}`
    : [visit.client.city ? placeOf(visit.client) : null, tasksOpen > 0 ? `${tasksOpen} ${tasksOpen === 1 ? 'atividade' : 'atividades'}` : null].filter(Boolean).join(' · ')
  const rotuloStatus = isNext ? 'Próximo' : status.label
  const rotulo = [`${visit.position}. ${visit.client.name}`, rotuloStatus, feito && minutos ? minutos : null, !feito && !justificado ? sub : null].filter(Boolean).join(', ')
  // Troca o conteúdo quando muda o que a linha mostra
  const chave = `${visit.status}:${isNext ? 'proximo' : ''}`

  return (
    // Fora: acompanha a mudança de altura (e corta o cartão enquanto isso). Dentro: a entrada da cascata.
    <Animated.View layout={reduzido ? undefined : transicaoLugar} style={estilos.lugar}>
      <Animated.View style={cascata ?? undefined}>
        <Pressavel accessibilityRole="button" accessibilityLabel={rotulo} onPress={onPress} escala={motion.escala.cartao} style={[styles.card, estilos.linha]}>
          <Animated.View style={[estilos.faixa, { backgroundColor: faixa }, !reduzido && transicaoFaixa]} />
          <Animated.View key={chave} entering={reduzido ? entradaFade : entradaTroca} exiting={reduzido ? saidaFade : saidaTroca} style={estilos.conteudo}>
            {feito || justificado ? (
              <View style={estilos.linhaUnica}>
                <Animated.View
                  entering={feito && !reduzido ? entradaCheckFeito : undefined}
                  style={[estilos.icone, { backgroundColor: feito ? colors.feitoSuave : colors.justificadoSuave }]}
                >
                  <Ionicons name={feito ? 'checkmark' : 'chatbubble-outline'} size={feito ? 16 : 13} color={feito ? colors.feito : colors.justificado} />
                </Animated.View>
                <Text style={[type.textoForte, estilos.nome]} numberOfLines={1}>
                  {visit.client.name}
                </Text>
                {feito ? (
                  minutos ? <Text style={[styles.muted, styles.number]}>{minutos}</Text> : null
                ) : (
                  <Badge label="Justificado" tone="justificado" />
                )}
              </View>
            ) : (
              <Ativo visit={visit} isNext={isNext} sub={sub} statusLabel={status.label} statusTone={status.tone} dayGeofenceWaived={dayGeofenceWaived} />
            )}
          </Animated.View>
        </Pressavel>
      </Animated.View>
    </Animated.View>
  )
}

/** Cliente que ainda falta ou está em atendimento: número, nome, lugar e selo, e os avisos do cliente embaixo. */
function Ativo({
  visit,
  isNext,
  sub,
  statusLabel,
  statusTone,
  dayGeofenceWaived,
}: {
  visit: Visit
  isNext: boolean
  sub: string
  statusLabel: string
  statusTone: ReturnType<typeof visitStatusFor>['tone']
  dayGeofenceWaived: boolean
}) {
  const inProgress = visit.status === 'EM_ATENDIMENTO'
  // O adiantado diz de que dia veio ("Adiantado de quarta, 23/12")
  const origin = visit.origin === 'ADIANTADA' && visit.advancedFrom ? `Adiantado de ${formatDiaSemanaData(visit.advancedFrom)}` : originLabels[visit.origin]
  const pendingRequests = visit.requests?.filter((r) => r.status === 'PENDENTE').length ?? 0
  const reopened = (visit.sessions?.length ?? 0) > 1
  // Entrou fora da cerca e o check-out ainda espera a liberação do supervisor
  const awaitingGeofence = inProgress && !!visit.checkinOutsideGeofence && !visit.geofenceWaived && !dayGeofenceWaived && !visit.client.geofenceExempt
  const avisos = [
    origin ? <Badge key="origem" label={origin} tone="neutro" /> : null,
    !isDefaultStructure(visit.modules) ? <Badge key="estrutura" label={structureLabel(visit.modules!)} tone="neutro" /> : null,
    awaitingGeofence ? <Badge key="cerca" label="Fora da cerca: check-out aguarda liberação" tone="naoFeito" /> : null,
    visit.geofenceWaived ? <Badge key="cercaLiberada" label="Cerca liberada" tone="neutro" /> : null,
    visit.clientLocationUpdatedAt ? <Badge key="local" label="Localização atualizada" tone="neutro" /> : null,
    visit.client.geofenceExempt ? <Badge key="semCerca" label="Sem cerca" tone="neutro" /> : null,
    visit.photosWaived ? <Badge key="fotos" label="Fotos dispensadas" tone="neutro" /> : null,
    visit.routeOrderWaived && visit.status === 'PENDENTE' ? <Badge key="ordem" label="Fora da ordem" tone="neutro" /> : null,
    reopened ? <Badge key="reaberto" label="Reaberto" tone="neutro" /> : null,
    pendingRequests > 0 ? <Badge key="pedido" label="Aguardando supervisor" tone="neutro" /> : null,
  ].filter(Boolean)
  const circulo = isNext ? 'marinho' : inProgress ? 'emAtendimento' : statusTone
  return (
    <View style={{ gap: space.sm }}>
      <View style={estilos.linhaUnica}>
        <NumberCircle n={visit.position} tone={circulo} />
        <View style={estilos.nome}>
          <Text style={type.textoForte} numberOfLines={1}>
            {visit.client.name}
          </Text>
          {sub ? (
            <Text style={[styles.muted, styles.number]} numberOfLines={1}>
              {sub}
            </Text>
          ) : null}
        </View>
        {isNext ? <Badge label="Próximo" marinho /> : <Badge label={statusLabel} tone={statusTone} />}
      </View>
      {avisos.length > 0 ? <Row style={estilos.recuo}>{avisos}</Row> : null}
      {visit.scheduled?.note ? (
        <Text style={[styles.muted, estilos.recuo]} numberOfLines={2}>
          Recado de {visit.scheduled.createdBy}: {visit.scheduled.note}
        </Text>
      ) : null}
    </View>
  )
}

/**
 * Cliente deste dia que foi adiantado e atendido antes: a linha compacta de "Feito" (✓ e nome), com o dia em que foi
 * feito embaixo e, no dia de hoje, o "Abrir de novo" à direita (volta para a lista de hoje como cliente do roteiro).
 */
export function ClienteAdiantado({ item, onReopen, busy }: { item: AdvancedClient; onReopen?: () => void; busy?: boolean }) {
  const { reduzido } = useMovimento()
  const justificado = item.status === 'JUSTIFICADA'
  const feitoEm = `${justificado ? 'Justificado' : 'Feito'} em ${formatDiaSemanaData(item.doneOn)}`
  return (
    <Animated.View layout={reduzido ? undefined : transicaoLugar} style={estilos.lugar}>
      <View style={[styles.card, estilos.linha]} accessible={!onReopen} accessibilityLabel={`${item.client.name}, adiantado. ${feitoEm}`}>
        <View style={[estilos.faixa, { backgroundColor: justificado ? colors.justificado : colors.feito }]} />
        <View style={estilos.linhaUnica}>
          <View style={[estilos.icone, { backgroundColor: justificado ? colors.justificadoSuave : colors.feitoSuave }]}>
            <Ionicons name={justificado ? 'chatbubble-outline' : 'checkmark'} size={justificado ? 13 : 16} color={justificado ? colors.justificado : colors.feito} />
          </View>
          <View style={estilos.nome}>
            <Text style={type.textoForte} numberOfLines={1}>
              {item.client.name}
            </Text>
            <Text style={[styles.muted, styles.number]} numberOfLines={1}>
              Adiantado · {feitoEm}
            </Text>
          </View>
          {onReopen ? <LinkAcao titulo={busy ? 'Abrindo...' : 'Abrir de novo'} onPress={() => !busy && onReopen()} /> : null}
        </View>
      </View>
    </Animated.View>
  )
}

const estilos = StyleSheet.create({
  lugar: { overflow: 'hidden', borderRadius: radius.md },
  // O cartão da base comum, mais baixo; a faixa ocupa os 4 dp da esquerda
  linha: {
    overflow: 'hidden',
    minHeight: sizes.toque,
    justifyContent: 'center',
    paddingVertical: space.sm + space.xs / 2,
    paddingLeft: space.lg + borders.destaque - borders.fina,
    paddingRight: space.md,
  },
  faixa: { position: 'absolute', left: 0, top: 0, bottom: 0, width: borders.destaque },
  conteudo: { gap: space.sm },
  linhaUnica: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  nome: { flex: 1, minWidth: 0 },
  icone: { width: sizes.iconeLinha, height: sizes.iconeLinha, borderRadius: sizes.iconeLinha / 2, alignItems: 'center', justifyContent: 'center' },
  // Avisos alinhados com o nome (depois do número em círculo)
  recuo: { marginLeft: space.xxl + space.md },
})
