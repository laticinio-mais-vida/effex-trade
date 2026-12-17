import Ionicons from '@expo/vector-icons/Ionicons'
import { StyleSheet, Text, View } from 'react-native'
import { Interruptor, LinhaAgrupada, Pressavel } from '@/components/ui'
import { formatMinutes, formatTime, originLabels, placeOf, visitMinutes } from '@/lib/format'
import { colors, fonts, sizes, space, type } from '@/lib/theme'
import type { Visit } from '@/lib/types'

/** Botão de cerca ou de ordem do cliente, só hoje (null: não se aplica a este cliente agora). */
export type BotaoDoCliente = { ligado: boolean; desabilitado?: boolean; onChange: (ligado: boolean) => void } | null

/**
 * Linha do cliente no Dia do promotor (desenho do Codex), numa lista só: o círculo diz o estado (✓ verde feito, número
 * marinho em atendimento, âmbar justificado, cinza a fazer, vermelho não feito num dia encerrado); embaixo do nome, uma
 * linha com o que o supervisor precisa saber (desde quando está no cliente, a liberação esperando por ele, a
 * justificativa); à direita, o tempo no cliente das visitas feitas. O cliente em atendimento fica com o fundo azul
 * claro; fora da cerca, esperando a liberação, com o fundo vermelho claro. Do cliente ainda por atender (ou em
 * atendimento), embaixo, os botões de cerca e ordem de hoje, fora da área de toque do card (que abre as liberações).
 * `onTirar`: o ✕ à direita, que tira o cliente só do roteiro de hoje (o cliente ainda por atender, com o dia aberto).
 */
export function LinhaVisita({
  visit,
  dayOpen,
  dayGeofenceWaived,
  onPress,
  cerca,
  ordem,
  onTirar,
}: {
  visit: Visit
  dayOpen: boolean
  dayGeofenceWaived: boolean
  onPress: () => void
  cerca?: BotaoDoCliente
  ordem?: BotaoDoCliente
  onTirar?: () => void
}) {
  const inProgress = visit.status === 'EM_ATENDIMENTO'
  const pendingRequests = visit.requests?.filter((r) => r.status === 'PENDENTE').length ?? 0
  // Entrou fora da cerca e o check-out ainda espera a liberação do supervisor
  const awaitingGeofence = inProgress && !!visit.checkinOutsideGeofence && !visit.geofenceWaived && !dayGeofenceWaived && !visit.client.geofenceExempt
  const origem = originLabels[visit.origin]
  const lugar = visit.client.city ? placeOf(visit.client) : null

  const linha: { texto: string; cor?: string } = awaitingGeofence
    ? { texto: 'Fora da cerca: check-out aguarda liberação', cor: colors.naoFeito }
    : inProgress
      ? { texto: `Em atendimento desde ${formatTime(visit.checkinAt)}`, cor: colors.emAtendimento }
      : visit.status === 'CONCLUIDA'
        ? { texto: [visit.checkoutAt ? `Feito às ${formatTime(visit.checkoutAt)}` : 'Feito', visit.ruptures?.length ? `${visit.ruptures.length} ruptura(s)` : null].filter(Boolean).join(' · ') }
        : visit.status === 'JUSTIFICADA'
          ? { texto: visit.justification ? `Justificado: ${visit.justification.reason}` : 'Justificado', cor: colors.aviso }
          : visit.status === 'CANCELADA'
            ? { texto: 'Cancelada' }
            : pendingRequests > 0
              ? { texto: 'Aguardando supervisor', cor: colors.aviso }
              : !dayOpen
                ? { texto: 'Não feito', cor: colors.naoFeito }
                : { texto: [origem ? `Visita ${origem.toLowerCase()}` : null, lugar].filter(Boolean).join(' · ') || 'A fazer' }

  const corMarcada = awaitingGeofence ? colors.naoFeitoSuave : colors.emAtendimentoSuave
  const linhaCard = (
    <LinhaAgrupada
      inicio={<Marca visit={visit} dayOpen={dayOpen} />}
      titulo={visit.client.name}
      subtitulo={linha.texto}
      corSubtitulo={linha.cor}
      valor={visit.status === 'CONCLUIDA' && visit.checkinAt ? formatMinutes(visitMinutes(visit)) : null}
      marcada={inProgress}
      corMarcada={corMarcada}
      onPress={onPress}
      rotulo={`${visit.position}. ${visit.client.name}, ${linha.texto}. Toque para conceder uma liberação`}
    />
  )
  const card = onTirar ? (
    <View style={[estilos.comTirar, { backgroundColor: inProgress ? corMarcada : colors.superficie }]}>
      <View style={estilos.encolhe}>{linhaCard}</View>
      <Pressavel onPress={onTirar} accessibilityRole="button" accessibilityLabel={`Tirar ${visit.client.name} do roteiro de hoje`} style={estilos.tirar}>
        <Ionicons name="close" size={sizes.iconeComTexto + 2} color={colors.naoFeito} />
      </Pressavel>
    </View>
  ) : (
    linhaCard
  )
  if (!cerca && !ordem) return card
  return (
    <View>
      {card}
      <View style={[estilos.botoes, { backgroundColor: inProgress ? corMarcada : colors.superficie }]}>
        {cerca ? (
          <View style={estilos.botao}>
            <Ionicons name="location-outline" size={16} color={colors.textoSecundario} />
            <Text style={type.secundario}>Cerca</Text>
            <Interruptor pequeno ligado={cerca.ligado} desabilitado={cerca.desabilitado} onChange={cerca.onChange} rotulo={`Cerca eletrônica hoje em ${visit.client.name}`} />
          </View>
        ) : null}
        {ordem ? (
          <View style={estilos.botao}>
            <Ionicons name="list-outline" size={16} color={colors.textoSecundario} />
            <Text style={type.secundario}>Ordem</Text>
            <Interruptor pequeno ligado={ordem.ligado} desabilitado={ordem.desabilitado} onChange={ordem.onChange} rotulo={`Ordem de atendimento hoje em ${visit.client.name}`} />
          </View>
        ) : null}
      </View>
    </View>
  )
}

function Marca({ visit, dayOpen }: { visit: Visit; dayOpen: boolean }) {
  if (visit.status === 'CONCLUIDA') {
    return (
      <View style={[estilos.marca, { backgroundColor: colors.feito }]}>
        <Ionicons name="checkmark" size={16} color={colors.branco} />
      </View>
    )
  }
  const tom =
    visit.status === 'EM_ATENDIMENTO'
      ? { fundo: colors.marinho, cor: colors.branco }
      : visit.status === 'JUSTIFICADA'
        ? { fundo: colors.justificadoSuave, cor: colors.justificado }
        : visit.status === 'PENDENTE' && !dayOpen
          ? { fundo: colors.naoFeitoSuave, cor: colors.naoFeito }
          : { fundo: colors.neutroSuave, cor: colors.texto }
  return (
    <View style={[estilos.marca, { backgroundColor: tom.fundo }]}>
      <Text allowFontScaling={false} style={[estilos.numero, { color: tom.cor }]}>
        {visit.position}
      </Text>
    </View>
  )
}

const estilos = StyleSheet.create({
  marca: { width: sizes.pontoPasso, height: sizes.pontoPasso, borderRadius: sizes.pontoPasso / 2, alignItems: 'center', justifyContent: 'center' },
  numero: { fontFamily: fonts.bold, fontSize: 13, lineHeight: 16 },
  // Alinhados com o nome: a margem da linha (14) + o círculo (28) + o espaço até o texto (12)
  botoes: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.xl,
    rowGap: space.xs,
    paddingLeft: space.md + space.xs / 2 + sizes.pontoPasso + space.md,
    paddingRight: space.md + space.xs / 2,
    paddingBottom: space.sm + space.xs / 2,
    marginTop: -space.xs,
  },
  botao: { flexDirection: 'row', alignItems: 'center', gap: space.xs + space.xs / 2 },
  comTirar: { flexDirection: 'row', alignItems: 'center' },
  encolhe: { flex: 1 },
  tirar: { width: sizes.toque, height: sizes.toque, alignItems: 'center', justifyContent: 'center', marginRight: space.xs },
})
