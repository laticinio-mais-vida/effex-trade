import type Ionicons from '@expo/vector-icons/Ionicons'
import { Text } from 'react-native'
import type { CSSAnimationProperties } from 'react-native-reanimated'
import { CartaoItem } from '@/components/ui'
import { formatMinutes, formatSessions, formatTime, isDefaultStructure, originLabels, placeOf, structureLabel, visitMinutes, visitStatusFor } from '@/lib/format'
import { colors, tabular, type, type TomIcone, type TomStatus } from '@/lib/theme'
import type { Visit } from '@/lib/types'

/**
 * Cartão de visita do dia do promotor visto pelo supervisor, no card padrão. O quadrado do ícone diz o estado (como as
 * linhas do Meu dia): ✓ verde feito, balão âmbar justificado, loja azul em atendimento, loja cinza a fazer (vermelha
 * num dia já encerrado). Em cima, a posição no roteiro; o nome; o lugar e as atividades; depois de uma linha, os avisos
 * do cliente em texto, os horários, a justificativa e o recado; no rodapé, o status em texto. A visita a fazer num dia
 * aberto não tem rodapé. Fora da cerca, com o check-out esperando a liberação: borda e status em vermelho.
 *
 * Quando o status muda (o dia recarregou), o rodapé antigo sai e o novo entra; o card acompanha a mudança de altura.
 * `compact`: só a posição e o nome, para o cliente que já aparece em outro lugar da tela (marcado "acima").
 */
export function VisitCard({
  visit,
  isNext,
  dayOpen = true,
  dayGeofenceWaived,
  compact,
  entrada,
  onPress,
}: {
  visit: Visit
  isNext?: boolean
  /** Cerca eletrônica liberada no dia inteiro: nenhum check-out fica esperando a liberação de um cliente */
  dayGeofenceWaived?: boolean
  /** Dia em andamento: "Não feito" só aparece (em vermelho) nos dias encerrados */
  dayOpen?: boolean
  compact?: boolean
  /** Cascata da abertura da tela */
  entrada?: CSSAnimationProperties | null
  onPress?: () => void
}) {
  const status = visitStatusFor(visit.status, dayOpen)
  const origin = originLabels[visit.origin]
  const pendingRequests = visit.requests?.filter((r) => r.status === 'PENDENTE').length ?? 0
  const tasksOpen = visit.status === 'CONCLUIDA' ? 0 : (visit.tasks?.filter((t) => !t.done).length ?? 0)
  const reopened = (visit.sessions?.length ?? 0) > 1
  const inProgress = visit.status === 'EM_ATENDIMENTO'
  // Entrou fora da cerca e o check-out ainda espera a liberação do supervisor
  const awaitingGeofence = inProgress && !!visit.checkinOutsideGeofence && !visit.geofenceWaived && !dayGeofenceWaived && !visit.client.geofenceExempt

  const marca = marcaDe(visit, dayOpen)
  const sobre = [`${visit.position}º do roteiro`, origin].filter(Boolean).join(' · ')
  const descricao =
    [visit.client.city ? placeOf(visit.client) : null, tasksOpen > 0 ? `${tasksOpen} ${tasksOpen === 1 ? 'atividade' : 'atividades'}` : null].filter(Boolean).join(' · ') ||
    null

  // Status do rodapé: texto estável (é a chave da troca), sem nada que mude com o relógio
  const rodape: { texto: string; tom: TomStatus } | null = awaitingGeofence
    ? { texto: 'Fora da cerca: check-out aguarda liberação', tom: 'naoFeito' }
    : visit.status === 'CONCLUIDA'
      ? { texto: visit.checkoutAt ? `Feito às ${formatTime(visit.checkoutAt)}` : status.label, tom: 'feito' }
      : visit.status === 'JUSTIFICADA'
        ? // O âmbar do Justificado (é a mesma cor do pendente)
          { texto: status.label, tom: 'pendente' }
        : inProgress
          ? { texto: `${status.label} desde ${formatTime(visit.checkinAt)}`, tom: 'neutro' }
          : visit.status === 'CANCELADA'
            ? { texto: status.label, tom: 'neutro' }
            : pendingRequests > 0
              ? { texto: 'Aguardando supervisor', tom: 'pendente' }
              : isNext
                ? { texto: 'Próximo', tom: 'neutro' }
                : !dayOpen
                  ? { texto: status.label, tom: 'naoFeito' }
                  : null
  const rotulo = [`${visit.position}. ${visit.client.name}`, rodape?.texto ?? status.label, descricao].filter(Boolean).join(', ')

  if (compact) {
    return (
      <CartaoItem
        entrada={entrada}
        icone={marca.icone}
        tomIcone={marca.tom}
        sobre={sobre}
        titulo={visit.client.name}
        status={{ texto: 'Acima', tom: 'neutro' }}
        onPress={onPress}
        rotulo={rotulo}
      />
    )
  }

  // Avisos do cliente, em texto numa linha só (sem selos)
  const avisos = [
    !isDefaultStructure(visit.modules) ? structureLabel(visit.modules!) : null,
    visit.geofenceWaived ? 'Cerca liberada' : null,
    visit.clientLocationUpdatedAt ? 'Localização atualizada' : null,
    visit.client.geofenceExempt ? 'Sem cerca' : null,
    visit.photosWaived ? 'Fotos dispensadas' : null,
    visit.routeOrderWaived && visit.status === 'PENDENTE' ? 'Fora da ordem' : null,
    reopened ? 'Reaberto' : null,
    visit.autoClosed ? 'Encerrado automaticamente' : null,
    pendingRequests > 0 && rodape?.texto !== 'Aguardando supervisor' ? 'Aguardando supervisor' : null,
  ].filter(Boolean)
  const rupturas = visit.status === 'CONCLUIDA' && visit.ruptures?.length ? visit.ruptures.length : 0
  const temDetalhes = avisos.length > 0 || rupturas > 0 || !!visit.checkinAt || !!visit.justification || !!visit.scheduled?.note

  return (
    <CartaoItem
      entrada={entrada}
      icone={marca.icone}
      tomIcone={marca.tom}
      sobre={sobre}
      titulo={visit.client.name}
      descricao={descricao}
      status={rodape}
      destaque={awaitingGeofence}
      onPress={onPress}
      rotulo={rotulo}
    >
      {temDetalhes ? (
        <>
          {avisos.length > 0 ? <Text style={type.secundario}>{avisos.join(' · ')}</Text> : null}
          {rupturas > 0 ? <Text style={[type.secundario, { color: colors.naoFeito }]}>{rupturas} ruptura(s)</Text> : null}
          {visit.checkinAt ? (
            <Text style={[type.secundario, tabular]}>
              {formatSessions(visit)} ({formatMinutes(visitMinutes(visit))}){visit.photos ? ` · ${visit.photos.length} foto(s)` : ''}
            </Text>
          ) : null}
          {visit.justification ? (
            <Text style={type.secundario}>
              {visit.justification.reason}: {visit.justification.text}
            </Text>
          ) : null}
          {visit.scheduled?.note ? (
            <Text style={type.secundario}>
              Recado de {visit.scheduled.createdBy}: {visit.scheduled.note}
            </Text>
          ) : null}
        </>
      ) : null}
    </CartaoItem>
  )
}

/** Ícone e tom do quadrado: o estado da visita. */
function marcaDe(visit: Visit, dayOpen: boolean): { icone: keyof typeof Ionicons.glyphMap; tom: TomIcone } {
  switch (visit.status) {
    case 'CONCLUIDA':
      return { icone: 'checkmark', tom: 'verde' }
    case 'JUSTIFICADA':
      return { icone: 'chatbubble-outline', tom: 'ambar' }
    case 'EM_ATENDIMENTO':
      return { icone: 'storefront-outline', tom: 'azul' }
    case 'CANCELADA':
      return { icone: 'swap-horizontal', tom: 'neutro' }
    default:
      return { icone: 'storefront-outline', tom: dayOpen ? 'neutro' : 'vermelho' }
  }
}
