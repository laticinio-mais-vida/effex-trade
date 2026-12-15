import { useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { Keyboard, StyleSheet, Text, View } from 'react-native'
import type { CSSAnimationProperties } from 'react-native-reanimated'
import { Banner, Button, CartaoItem, EmptyState, ErrorView, LinkAcao, LoadingView, PhotoThumb, Screen } from '@/components/ui'
import { CabecalhoFoto, CaixaMotivo, ConteudoPainel } from '@/features/audit/PhotoAuditScreen'
import { PhotoViewer, useViewerTyping, ViewerFooter, ViewerInfo } from '@/features/PhotoViewer'
import { api, errorMessage } from '@/lib/api'
import { papi } from '@/lib/offline/promotor'
import { contestStatusInfo, formatDate, formatDateTime, formatTime, MIN_JUSTIFICATION, photoTypeLabels, roleLabels } from '@/lib/format'
import { sentir, useCascataLista } from '@/lib/motion'
import { sizes, space, type, type TomStatus } from '@/lib/theme'
import type { ContestInfo, ContestStatus, RejectedList, RejectedPhoto } from '@/lib/types'
import { useQuery } from '@/lib/useQuery'

/** Tom do estado da contestação: esperando em âmbar, aceita em verde (com ✓), negada em vermelho. */
const tomContestacao: Record<ContestStatus, TomStatus> = { PENDENTE: 'pendente', ACEITA: 'feito', NEGADA: 'naoFeito' }

/** Aba Recusadas do promotor: fotos reprovadas dos últimos 14 dias, com as justificativas, e a contestação. */
export function RejectedScreen() {
  const { data, setData, error, loading, refreshing, refresh, reload } = useQuery(() => api<RejectedList>('/promotor/rejected'))
  const [selected, setSelected] = useState<string | null>(null)
  // Primeira abertura na sessão: os primeiros cards sobem um a um
  const entrada = useCascataLista('recusadas', !!data)

  useFocusEffect(
    useCallback(() => {
      void reload()
    }, [reload]),
  )

  if (loading && !data) return <LoadingView />
  if (error && !data) return <ErrorView message={error} onRetry={refresh} />

  const items = data?.items ?? []
  const current = items.find((p) => p.id === selected) ?? null
  const remaining = data?.remainingToday ?? 0

  function onContested(res: { item: RejectedPhoto; remainingToday: number }) {
    setData((d) => (d ? { ...d, remainingToday: res.remainingToday, usedToday: d.limitPerDay - res.remainingToday, items: d.items.map((p) => (p.id === res.item.id ? res.item : p)) } : d))
  }

  return (
    <View style={estilos.tela}>
      <Screen refreshing={refreshing} onRefresh={refresh}>
        <Text style={type.secundario}>
          Suas fotos reprovadas nos últimos {data?.windowDays ?? 14} dias. Se a foto estiver certa, conteste: até {data?.limitPerDay ?? 2} por dia.
        </Text>
        <Banner
          tone={remaining > 0 ? 'info' : 'warning'}
          text={remaining > 0 ? `Hoje você ainda pode contestar ${remaining} ${remaining === 1 ? 'foto' : 'fotos'}.` : 'Você já usou as contestações de hoje. Amanhã pode contestar outras.'}
        />
        {items.length === 0 ? (
          <EmptyState icone="images-outline" title="Nenhuma foto reprovada" text="Quando uma foto sua for reprovada, ela aparece aqui com a justificativa." />
        ) : null}
        {items.map((p, i) => (
          <RejectedRow key={p.id} photo={p} podeContestar={p.canContest && remaining > 0} entrada={entrada(i)} onPress={() => setSelected(p.id)} />
        ))}
      </Screen>
      <PhotoViewer url={current?.url ?? null} visible={!!current} onClose={() => setSelected(null)} slots>
        {current ? <ContestPanel key={current.id} photo={current} remaining={remaining} onContested={onContested} /> : null}
      </PhotoViewer>
    </View>
  )
}

/**
 * Foto reprovada no card padrão: a câmera em vermelho (problema), o tipo e a hora, o cliente, a justificativa, a foto
 * e, no rodapé, o estado da contestação e a ação (Contestar, enquanto der; senão, Ver foto).
 */
function RejectedRow({
  photo,
  podeContestar,
  entrada,
  onPress,
}: {
  photo: RejectedPhoto
  podeContestar: boolean
  entrada: CSSAnimationProperties | null
  onPress: () => void
}) {
  const first = photo.rejections[0]
  const c = photo.contest
  const status = c ? { texto: contestStatusInfo[c.status].label, tom: tomContestacao[c.status] } : null
  return (
    <CartaoItem
      entrada={entrada}
      icone="camera-outline"
      tomIcone="vermelho"
      sobre={`${photoTypeLabels[photo.type]} · ${formatDate(photo.visit.date)} ${formatTime(photo.takenAt)}`}
      titulo={photo.client.name}
      descricao={first?.justification ? `"${first.justification}"` : null}
      status={status}
      acao={podeContestar ? <Button title="Contestar" icone="arrow-forward" iconeDepois small onPress={onPress} /> : <LinkAcao titulo="Ver foto" onPress={onPress} />}
      onPress={onPress}
      rotulo={[photo.client.name, photoTypeLabels[photo.type], formatDate(photo.visit.date), status?.texto].filter(Boolean).join(', ')}
    >
      <PhotoThumb url={photo.url} size={sizes.miniatura} onPress={onPress} />
    </CartaoItem>
  )
}

/** A contestação no card padrão: a explicação do promotor e, no rodapé, se está esperando, aceita ou negada (e por quem). */
function CartaoContestacao({ contest }: { contest: ContestInfo }) {
  const quem = contest.decidedBy?.name ?? 'supervisor'
  const status =
    contest.status === 'PENDENTE'
      ? { texto: 'Aguardando o supervisor', tom: tomContestacao.PENDENTE }
      : { texto: `${contest.status === 'ACEITA' ? 'Aceita' : 'Negada'} por ${quem}`, tom: tomContestacao[contest.status] }
  return (
    <CartaoItem sobre={`Enviada em ${formatDateTime(contest.createdAt)}`} titulo="Sua contestação" descricao={`"${contest.reason}"`} status={status}>
      {contest.status === 'ACEITA' || contest.response ? (
        <View style={estilos.resposta}>
          {contest.status === 'ACEITA' ? <Text style={type.secundario}>A foto passou a valer como aprovada.</Text> : null}
          {contest.response ? <Text style={type.texto}>{contest.response}</Text> : null}
        </View>
      ) : null}
    </CartaoItem>
  )
}

function ContestPanel({
  photo,
  remaining,
  onContested,
}: {
  photo: RejectedPhoto
  remaining: number
  onContested: (res: { item: RejectedPhoto; remainingToday: number }) => void
}) {
  const [writing, setWriting] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Escrevendo a explicação, a caixa vai para o alto do visualizador e o teclado abre abaixo dela
  useViewerTyping(writing)

  async function submit() {
    Keyboard.dismiss()
    setBusy(true)
    setError(null)
    try {
      const res = await papi<{ item: RejectedPhoto; remainingToday: number }>(`/promotor/photos/${photo.id}/contest`, { body: { reason: reason.trim() } })
      // Contestação enviada: o retorno tátil no instante em que a API responde
      sentir.sucesso()
      setWriting(false)
      onContested(res)
    } catch (e) {
      sentir.erro()
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const stop = () => {
    Keyboard.dismiss()
    setWriting(false)
  }

  return (
    <>
      <ViewerInfo>
        <ConteudoPainel>
          {writing ? (
            <CaixaMotivo
              titulo="Por que a foto está certa?"
              valor={reason}
              onChange={setReason}
              placeholder="Ex.: a gôndola estava completa; a luz da loja deixou a foto escura"
              dica={`Mínimo de ${MIN_JUSTIFICATION} caracteres. O supervisor lê antes de decidir.`}
              acao={{ titulo: 'Enviar contestação', variante: 'primary', loading: busy, onPress: () => void submit() }}
              onVoltar={stop}
            />
          ) : null}
          {error ? <Banner tone="danger" text={error} /> : null}
          <CabecalhoFoto titulo={photo.client.name} detalhe={`${photoTypeLabels[photo.type]} · ${formatDate(photo.visit.date)} às ${formatTime(photo.takenAt)}`} />
          {photo.rejections.map((r) => (
            <CartaoItem
              key={r.id}
              sobre={formatDateTime(r.at)}
              titulo={`Reprovada por ${r.auditor.name} (${roleLabels[r.auditor.role]})`}
              descricao={r.justification ? `"${r.justification}"` : null}
            />
          ))}
          {photo.contest ? <CartaoContestacao contest={photo.contest} /> : null}
          {!writing && photo.canContest && remaining <= 0 ? (
            <Banner tone="info" text="Você já usou as contestações de hoje. Amanhã pode contestar esta foto, se ela ainda estiver nos últimos 14 dias." />
          ) : null}
        </ConteudoPainel>
      </ViewerInfo>
      {!writing && photo.canContest && remaining > 0 ? (
        <ViewerFooter>
          <Button title="Contestar esta foto" onPress={() => setWriting(true)} />
        </ViewerFooter>
      ) : null}
    </>
  )
}

const estilos = StyleSheet.create({
  tela: { flex: 1 },
  resposta: { gap: space.xs },
})
