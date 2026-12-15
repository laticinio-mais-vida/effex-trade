import { Redirect, Stack } from 'expo-router'
import { useEffect, useState } from 'react'
import { Alert, Text } from 'react-native'
import { stackOptions } from '@/components/navigation'
import { Banner, Button, Card, EmptyState, LoadingView, Muted, Screen, SectionTitle, styles, TextAction } from '@/components/ui'
import { useAuth } from '@/lib/auth'
import { formatDate, formatDateTime, formatTime } from '@/lib/format'
import { discardOp, flushOutbox, useOutbox, type OutboxOp } from '@/lib/offline/outbox'
import { offlineReadiness, refreshCatalog } from '@/lib/offline/promotor'
import { flushQueue, pendingPings } from '@/lib/tracking'

type Readiness = Awaited<ReturnType<typeof offlineReadiness>>

/**
 * Envios pendentes: o que foi feito sem internet e ainda está guardado no celular, o que o servidor não aceitou (com o
 * motivo) e, para o promotor, se o celular já tem o que precisa para trabalhar offline hoje.
 */
export default function Envios() {
  const { status, user } = useAuth()
  const outbox = useOutbox()
  const [sending, setSending] = useState(false)
  const [readiness, setReadiness] = useState<Readiness | null>(null)
  const [downloading, setDownloading] = useState(false)
  const [pings, setPings] = useState(0)
  const isPromotor = user?.role === 'PROMOTOR'

  useEffect(() => {
    if (!isPromotor) return
    void offlineReadiness().then(setReadiness)
    void pendingPings().then(setPings)
  }, [isPromotor, outbox.pending])

  if (status === 'loading') return <LoadingView />
  if (!user) return <Redirect href="/login" />

  const pending = outbox.ops.filter((op) => op.status === 'pending')
  const refused = outbox.ops.filter((op) => op.status === 'refused')

  async function sendNow() {
    setSending(true)
    try {
      await Promise.all([flushOutbox(), isPromotor ? flushQueue() : Promise.resolve()])
      if (isPromotor) setPings(await pendingPings())
    } finally {
      setSending(false)
    }
  }

  async function download() {
    setDownloading(true)
    try {
      await refreshCatalog(true)
      setReadiness(await offlineReadiness())
    } finally {
      setDownloading(false)
    }
  }

  function discard(op: OutboxOp) {
    Alert.alert('Descartar este registro?', `${op.label}\n\nEle não foi aceito pelo servidor e sai do celular${op.form?.fileUri ? ', junto com a foto' : ''}.`, [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Descartar', style: 'destructive', onPress: () => void discardOp(op.id) },
    ])
  }

  return (
    <Screen onRefresh={sendNow} refreshing={sending}>
      <Stack.Screen options={{ ...stackOptions, headerShown: true, title: 'Envios pendentes' }} />
      <Banner
        tone={outbox.online ? (pending.length > 0 ? 'info' : 'success') : 'warning'}
        text={
          outbox.online
            ? pending.length > 0
              ? 'Com internet. Os registros abaixo são enviados sozinhos, em ordem.'
              : 'Com internet. Nada esperando envio.'
            : 'Sem internet. O que você fizer fica guardado no celular e é enviado sozinho quando a conexão voltar.'
        }
      />

      {pending.length > 0 || pings > 0 ? (
        <Button title={sending || outbox.sending ? 'Enviando...' : 'Enviar agora'} onPress={sendNow} loading={sending} disabled={outbox.sending && !sending} />
      ) : null}
      {pings > 0 ? <Muted>{pings} {pings === 1 ? 'posição do GPS aguardando' : 'posições do GPS aguardando'} envio.</Muted> : null}

      {refused.length > 0 ? (
        <>
          <SectionTitle>Não aceitos pelo servidor</SectionTitle>
          <Muted>Estes registros chegaram ao servidor e foram recusados. Confira o motivo; se precisar, fale com o supervisor antes de descartar.</Muted>
          {refused.map((op) => (
            <Card key={op.id}>
              <Text style={styles.optionText}>{op.label}</Text>
              <Muted>Feito em {formatDateTime(op.at ?? op.createdAt)}</Muted>
              {op.error ? <Banner tone="danger" text={op.error} /> : null}
              <TextAction title="Descartar" onPress={() => discard(op)} />
            </Card>
          ))}
        </>
      ) : null}

      <SectionTitle>Aguardando envio</SectionTitle>
      {pending.length === 0 ? <EmptyState title="Tudo enviado" text={outbox.lastSentAt ? `Último envio às ${formatTime(outbox.lastSentAt)}.` : undefined} /> : null}
      {pending.map((op) => (
        <Card key={op.id}>
          <Text style={styles.optionText}>{op.label}</Text>
          <Muted>
            Feito em {formatDateTime(op.at ?? op.createdAt)}
            {op.form?.fileUri ? ' · com foto' : ''}
          </Muted>
          {op.tries > 0 && op.error ? <Muted>Última tentativa: {op.error}</Muted> : null}
        </Card>
      ))}

      {isPromotor && readiness ? (
        <>
          <SectionTitle>Guardado para trabalhar sem internet</SectionTitle>
          <Card>
            <Muted>
              {readiness.isToday
                ? 'Roteiro de hoje: baixado.'
                : readiness.dayDate
                  ? `Roteiro: o guardado é de ${formatDate(readiness.dayDate)}. Conecte para baixar o de hoje.`
                  : 'Roteiro: ainda não baixado. Conecte para baixar o de hoje.'}
            </Muted>
            <Muted>
              {readiness.catalogAt
                ? `Produtos (${readiness.products}) e clientes para incluir como extra (${readiness.clients}): baixados em ${formatDateTime(readiness.catalogAt)}.`
                : 'Produtos e clientes para incluir como extra: ainda não baixados.'}
            </Muted>
            <Button title="Baixar de novo" variant="secondary" small onPress={download} loading={downloading} />
          </Card>
        </>
      ) : null}
    </Screen>
  )
}
