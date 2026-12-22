import type Ionicons from '@expo/vector-icons/Ionicons'
import type { ReactNode } from 'react'
import { Linking, StyleSheet, Text, View } from 'react-native'
import type { CSSAnimationProperties } from 'react-native-reanimated'
import { CartaoItem, LinkAcao } from '@/components/ui'
import { formatDiaSemanaData, formatDistance, formatTime, requestStatusInfo, sinceLabel } from '@/lib/format'
import { space, tabular, type, type TomStatus } from '@/lib/theme'
import type { PermissionRequest, RequestStatus } from '@/lib/types'

/** Google Maps com o trajeto da localização cadastrada do cliente até onde o promotor estava no pedido. */
function mapUrl(request: PermissionRequest) {
  const here = `${request.latitude},${request.longitude}`
  const client = request.visit?.client
  if (client?.latitude != null && client.longitude != null) {
    return `https://www.google.com/maps/dir/?api=1&origin=${client.latitude},${client.longitude}&destination=${here}`
  }
  return `https://www.google.com/maps/search/?api=1&query=${here}`
}

/** Ícone de cada tipo de liberação, no quadrado azul do card (o das coisas de trabalho). */
const icones: Record<string, keyof typeof Ionicons.glyphMap> = {
  CHECKIN_FORA_CERCA: 'location-outline',
  CERCA_LIVRE_DIA: 'location-outline',
  DISPENSA_FOTOS: 'camera-outline',
  ALTERAR_ORDEM: 'swap-vertical',
  LIVRE_ORDEM_CLIENTE: 'shuffle',
  LIVRE_ORDEM_DIA: 'shuffle',
  SUBSTITUIR_CLIENTE: 'repeat',
  ADIANTAR_DIA: 'play-forward-outline',
}

/** Cor do status no rodapé: aguardando em âmbar, aprovada em verde (com ✓), negada em vermelho, cancelada em cinza. */
const tomStatus: Record<RequestStatus, TomStatus> = { PENDENTE: 'pendente', APROVADA: 'feito', NEGADA: 'naoFeito', CANCELADA: 'neutro' }

/** Detalhes legíveis do payload de cada tipo de liberação (null quando o tipo não tem). */
function detalhePedido(request: PermissionRequest): ReactNode {
  const p = request.payload
  if (!p) return null
  if (request.type === 'ALTERAR_ORDEM' && Array.isArray(p.to)) {
    return (
      <View style={estilos.ordem}>
        <Text style={type.sobretitulo}>Nova ordem proposta</Text>
        {(p.to as string[]).map((name, i) => {
          const moved = Array.isArray(p.from) && p.from[i] !== name
          return (
            <Text key={`${name}-${i}`} style={[moved ? type.textoForte : type.texto, tabular]}>
              {i + 1}. {name}
            </Text>
          )
        })}
      </View>
    )
  }
  if (request.type === 'CHECKIN_FORA_CERCA' && typeof p.distance === 'number') {
    return <Text style={[type.textoForte, tabular]}>Promotor a {formatDistance(p.distance)} da localização cadastrada do cliente</Text>
  }
  if (request.type === 'ADIANTAR_DIA' && Array.isArray(p.days)) {
    const days = p.days as { date: string; label?: string; clients: { name: string }[] }[]
    // Aprovação parcial: o resumo diz quais dias o supervisor liberou
    const liberados = Array.isArray(p.approvedDates) ? (p.approvedDates as string[]) : null
    return (
      <View style={estilos.ordem}>
        <Text style={type.texto}>
          Fazer hoje o roteiro {days.length === 1 ? 'de' : 'dos dias'}{' '}
          <Text style={type.textoForte}>{days.map((d) => d.label ?? formatDiaSemanaData(d.date)).join(', ')}</Text>
        </Text>
        {liberados && liberados.length < days.length ? (
          <Text style={type.textoForte}>
            Liberado: {days.filter((d) => liberados.includes(d.date)).map((d) => d.label ?? formatDiaSemanaData(d.date)).join(', ')}
          </Text>
        ) : null}
        {days.map((d) => (
          <View key={d.date}>
            {days.length > 1 ? <Text style={type.sobretitulo}>{d.label ?? formatDiaSemanaData(d.date)}</Text> : null}
            {d.clients.map((c, i) => (
              <Text key={`${c.name}-${i}`} style={[type.secundario, tabular]}>
                {i + 1}. {c.name}
              </Text>
            ))}
          </View>
        ))}
      </View>
    )
  }
  if (request.type === 'SUBSTITUIR_CLIENTE' && p.clientName) {
    return (
      <Text style={type.texto}>
        Trocar <Text style={type.textoForte}>{p.replacedClientName ?? request.visit?.client.name}</Text> por <Text style={type.textoForte}>{p.clientName}</Text>
      </Text>
    )
  }
  return null
}

/**
 * Pedido de liberação, no card padrão: o ícone do tipo, quem pediu e quando, o tipo, o cliente; depois de uma linha, os
 * detalhes (a ordem proposta, a distância, o motivo, o mapa); no rodapé, o status em texto e a ação.
 *
 * Aguardando decisão, a linha de cima diz há quanto tempo o promotor espera (muda a cada minuto sem animar). Quando é
 * decidido, o rodapé antigo (com os botões) sai e entra o status ("✓ Aprovada por Ana às 10:42"), com a observação.
 * `actions`: os botões da decisão (supervisor) ou o "Cancelar pedido" (promotor). Para ocupar a linha inteira do
 * rodapé, quem chama passa um bloco de largura total.
 */
export function RequestCard({
  request,
  showPromotor,
  actions,
  entrada,
}: {
  request: PermissionRequest
  showPromotor?: boolean
  actions?: ReactNode
  /** Cascata da abertura da tela */
  entrada?: CSSAnimationProperties | null
}) {
  const info = requestStatusInfo[request.status]
  const direct = request.createdBy.role !== 'PROMOTOR'
  const waiting = request.status === 'PENDENTE' && !direct
  const hora = formatTime(request.createdAt)

  // Linha de cima: quem pediu e quando. A liberação direta diz quem liberou no status.
  const quando = waiting ? sinceLabel(request.createdAt) : `às ${hora}`
  const sobre = direct ? (showPromotor ? request.promotor.name : null) : showPromotor ? `${request.promotor.name} · pedido ${quando}` : `Pedido ${quando}`

  // Status estável: o texto é a chave da troca do rodapé, então nada aqui muda com o relógio
  const status: { texto: string; tom: TomStatus } =
    direct && request.status === 'APROVADA'
      ? { texto: `Liberação direta de ${request.createdBy.name} às ${hora}`, tom: 'feito' }
      : request.status === 'PENDENTE'
        ? { texto: info.label, tom: 'pendente' }
        : {
            texto: [info.label, request.decidedBy && !direct ? `por ${request.decidedBy.name}` : null, request.decidedAt ? `às ${formatTime(request.decidedAt)}` : null]
              .filter(Boolean)
              .join(' '),
            tom: tomStatus[request.status],
          }

  const detalhe = detalhePedido(request)
  const temMapa = request.type === 'CHECKIN_FORA_CERCA' && request.latitude != null && request.longitude != null
  const temDetalhes = !!detalhe || !!request.reason || temMapa
  // A observação de quem decidiu vem junto com o status, e troca junto com ele
  const nota = request.decisionNote && !direct && request.status !== 'PENDENTE' ? <Text style={[type.texto, estilos.linhaInteira]}>{request.decisionNote}</Text> : null

  return (
    <CartaoItem
      entrada={entrada}
      icone={icones[request.type] ?? 'key-outline'}
      tomIcone="azul"
      sobre={sobre}
      titulo={request.typeLabel}
      descricao={request.visit ? `${request.visit.client.name} · ${request.visit.position}º do roteiro` : null}
      status={status}
      acao={actions ?? nota}
    >
      {temDetalhes ? (
        <>
          {detalhe}
          {request.reason ? <Text style={type.texto}>"{request.reason}"</Text> : null}
          {temMapa ? (
            <View style={estilos.linkSolto}>
              <LinkAcao titulo="Ver no mapa: cliente e onde o promotor está" onPress={() => void Linking.openURL(mapUrl(request))} />
            </View>
          ) : null}
        </>
      ) : null}
    </CartaoItem>
  )
}

const estilos = StyleSheet.create({
  ordem: { gap: space.xs / 2 },
  // Ocupa a linha inteira do rodapé, embaixo do status
  linhaInteira: { width: '100%' },
  // O link tem 8 dp de respiro à esquerda (feito para a direita do rodapé): aqui, sozinho, alinha com o texto
  linkSolto: { alignSelf: 'flex-start', marginLeft: -space.sm },
})
