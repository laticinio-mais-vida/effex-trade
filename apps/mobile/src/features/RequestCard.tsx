import type { ReactNode } from 'react'
import { Linking, Text, View } from 'react-native'
import { Badge, Card, Row, styles, TextAction } from '@/components/ui'
import { formatDateTime, formatDistance, requestStatusInfo, sinceLabel } from '@/lib/format'
import { colors, space, type } from '@/lib/theme'
import type { PermissionRequest } from '@/lib/types'

/** Google Maps com o trajeto da localização cadastrada do cliente até onde o promotor estava no pedido. */
function mapUrl(request: PermissionRequest) {
  const here = `${request.latitude},${request.longitude}`
  const client = request.visit?.client
  if (client?.latitude != null && client.longitude != null) {
    return `https://www.google.com/maps/dir/?api=1&origin=${client.latitude},${client.longitude}&destination=${here}`
  }
  return `https://www.google.com/maps/search/?api=1&query=${here}`
}

/** Detalhes legíveis do payload de cada tipo de liberação. */
function PayloadDetails({ request }: { request: PermissionRequest }) {
  const p = request.payload
  if (!p) return null
  if (request.type === 'ALTERAR_ORDEM' && Array.isArray(p.to)) {
    return (
      <View style={{ gap: space.xs / 2 }}>
        <Text style={styles.label}>Nova ordem proposta</Text>
        {(p.to as string[]).map((name, i) => {
          const moved = Array.isArray(p.from) && p.from[i] !== name
          return (
            <Text key={`${name}-${i}`} style={moved ? [type.textoForte, { color: colors.marinho }] : styles.text}>
              {i + 1}. {name}
            </Text>
          )
        })}
      </View>
    )
  }
  if (request.type === 'CHECKIN_FORA_CERCA' && typeof p.distance === 'number') {
    return <Text style={type.textoForte}>Promotor a {formatDistance(p.distance)} da localização cadastrada do cliente</Text>
  }
  if (request.type === 'SUBSTITUIR_CLIENTE' && p.clientName) {
    return (
      <Text style={styles.text}>
        Trocar <Text style={type.textoForte}>{p.replacedClientName ?? request.visit?.client.name}</Text> por <Text style={type.textoForte}>{p.clientName}</Text>
      </Text>
    )
  }
  return null
}

/** Pedido de liberação. Aguardando decisão, mostra há quanto tempo o promotor espera. */
export function RequestCard({ request, showPromotor, actions }: { request: PermissionRequest; showPromotor?: boolean; actions?: ReactNode }) {
  const status = requestStatusInfo[request.status]
  const direct = request.createdBy.role !== 'PROMOTOR'
  const waiting = request.status === 'PENDENTE' && !direct
  return (
    <Card>
      <Row style={{ justifyContent: 'space-between', flexWrap: 'nowrap', alignItems: 'flex-start' }}>
        <Text style={[styles.sectionTitle, { flex: 1 }]}>{request.typeLabel}</Text>
        <Badge label={status.label} tone={status.tone} />
      </Row>
      {waiting ? <Text style={type.textoForte}>Aguardando {sinceLabel(request.createdAt)}</Text> : null}
      {showPromotor ? <Text style={type.textoForte}>{request.promotor.name}</Text> : null}
      {request.visit ? (
        <Text style={styles.text}>
          Cliente: {request.visit.client.name} (#{request.visit.position})
        </Text>
      ) : null}
      <PayloadDetails request={request} />
      {request.type === 'CHECKIN_FORA_CERCA' && request.latitude != null && request.longitude != null ? (
        <TextAction title="Ver no mapa: cliente e onde o promotor está" onPress={() => void Linking.openURL(mapUrl(request))} style={{ alignSelf: 'flex-start' }} />
      ) : null}
      {request.reason ? <Text style={styles.text}>"{request.reason}"</Text> : null}
      <Text style={styles.muted}>
        {direct ? `Liberação direta de ${request.createdBy.name}` : 'Pedido'} às <Text style={styles.number}>{formatDateTime(request.createdAt)}</Text>
      </Text>
      {request.decidedAt && !direct ? (
        <View style={{ gap: space.xs / 2, paddingTop: space.xs }}>
          <Text style={styles.muted}>
            {status.label} por {request.decidedBy?.name ?? 'supervisor'} às {formatDateTime(request.decidedAt)}
          </Text>
          {request.decisionNote ? <Text style={styles.text}>{request.decisionNote}</Text> : null}
        </View>
      ) : null}
      {actions}
    </Card>
  )
}
