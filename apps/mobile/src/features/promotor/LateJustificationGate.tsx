import { Ionicons } from '@expo/vector-icons'
import { useEffect, useState, type ReactNode } from 'react'
import { Alert, Modal, Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Banner, Button, Card, ErrorView, Field, LoadingView, Muted, Screen, SectionTitle, styles, TextAction } from '@/components/ui'
import { useDay } from '@/features/promotor/DayContext'
import { ReasonOptions } from '@/features/promotor/ReasonOptions'
import { ApiError, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { formatLongDate } from '@/lib/format'
import { flushOutbox, useOutbox } from '@/lib/offline/outbox'
import { papi } from '@/lib/offline/promotor'
import { borders, colors, elevated, sizes, space, type } from '@/lib/theme'
import { useQuery } from '@/lib/useQuery'

type LateVisit = { id: string; position: number; client: { id: string; name: string; city: string | null } }

type LateList = {
  count: number
  days: { date: string; visits: LateVisit[] }[]
  reasons: { id: string; label: string }[]
  justificationMinLength: number
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * Trava da justificativa: enquanto houver cliente de dia anterior sem atendimento e sem justificativa, o app do promotor
 * mostra só esta tela, por cima de todas as outras (a API também recusa as outras ações).
 */
export function LateJustificationGate() {
  const { day } = useDay()
  const outbox = useOutbox()
  const locked = !!day?.lateJustifications && day.lateJustifications > 0
  if (!locked) return null
  // O promotor trabalhou sem internet e os registros ainda estão subindo: para o servidor, os clientes desses dias seguem
  // "não atendidos" até o envio chegar. Em vez de pedir justificativa do que foi atendido, o app espera o envio
  const waiting = outbox.ops.filter((op) => op.status === 'pending' && op.path !== '/promotor/late-justifications').length
  if (waiting > 0) return <SendingGate waiting={waiting} online={outbox.online} sending={outbox.sending} />
  return <LateJustificationScreen />
}

function SendingGate({ waiting, online, sending }: { waiting: number; online: boolean; sending: boolean }) {
  const insets = useSafeAreaInsets()
  const [busy, setBusy] = useState(false)
  return (
    <Modal visible animationType="fade" statusBarTranslucent onRequestClose={() => {}}>
      <View style={{ flex: 1, backgroundColor: colors.fundo, paddingTop: insets.top + space.md, paddingHorizontal: space.lg, gap: space.md }}>
        <Text style={type.titulo}>Enviando seus registros</Text>
        <Banner
          tone={online ? 'info' : 'warning'}
          text={`${plural(waiting, 'registro feito', 'registros feitos')} sem internet ainda ${waiting === 1 ? 'não chegou' : 'não chegaram'} ao servidor. ${
            online ? 'O envio é automático e leva poucos minutos.' : 'Sem internet agora: procure sinal para o envio começar.'
          }`}
        />
        <Muted>Enquanto o envio não termina, o servidor ainda não sabe dos clientes que você atendeu nos dias anteriores. Assim que terminar, o app é liberado.</Muted>
        <Button
          title={busy || sending ? 'Enviando...' : 'Enviar agora'}
          loading={busy}
          disabled={sending && !busy}
          onPress={async () => {
            setBusy(true)
            try {
              await flushOutbox()
            } finally {
              setBusy(false)
            }
          }}
        />
      </View>
    </Modal>
  )
}

/**
 * Em duas etapas: o promotor marca os clientes que ficaram sem atendimento pelo mesmo motivo (um só, o dia inteiro ou
 * todos de uma vez, ex.: ficou sem celular a semana toda) e escreve o motivo e o texto, que valem para os marcados. Cada
 * envio grava só os marcados; a lista diminui até esvaziar e o app ser liberado.
 */
function LateJustificationScreen() {
  const insets = useSafeAreaInsets()
  const { reload: reloadDay } = useDay()
  const { logout } = useAuth()
  const query = useQuery(() => papi<LateList>('/promotor/late-justifications'))
  const data = query.data
  const [selected, setSelected] = useState<string[]>([])
  const [writing, setWriting] = useState(false)
  const [reasonId, setReasonId] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<{ justified: number; remaining: number } | null>(null)

  // A lista esvaziou (justificado em outro aparelho, ou o supervisor tirou o cliente do roteiro): libera o app
  const emptied = data?.count === 0
  useEffect(() => {
    if (emptied) void reloadDay()
  }, [emptied, reloadDay])

  // Marcados que saíram da lista ao recarregar deixam de contar
  useEffect(() => {
    if (!data) return
    const ids = new Set(data.days.flatMap((d) => d.visits.map((v) => v.id)))
    setSelected((prev) => prev.filter((id) => ids.has(id)))
  }, [data])

  // Modal em tela cheia: cobre as abas e segura o botão voltar do Android, que só volta da etapa do motivo para a lista
  const frame = (content: ReactNode) => (
    <Modal visible animationType="fade" statusBarTranslucent onRequestClose={() => setWriting(false)}>
      <View style={{ flex: 1, backgroundColor: colors.fundo }}>
        <View style={{ paddingTop: insets.top + space.md, paddingHorizontal: space.lg, paddingBottom: space.sm, backgroundColor: colors.fundo }}>
          <Text style={type.titulo}>Justificativas pendentes</Text>
        </View>
        {content}
      </View>
    </Modal>
  )

  if (query.loading && !data) return frame(<LoadingView text="Carregando os clientes pendentes..." />)
  if (query.error && !data) return frame(<ErrorView message={query.error} onRetry={query.refresh} />)
  if (!data || emptied) return frame(<LoadingView />)

  const min = data.justificationMinLength
  const chosen = new Set(selected)
  const allIds = data.days.flatMap((d) => d.visits.map((v) => v.id))
  const allChosen = allIds.every((id) => chosen.has(id))
  const mark = (ids: string[], on: boolean) => {
    const set = new Set(ids)
    setSelected((prev) => (on ? [...prev.filter((id) => !set.has(id)), ...ids] : prev.filter((id) => !set.has(id))))
  }
  const footer = (children: ReactNode) => (
    <View style={{ padding: space.lg, paddingBottom: space.lg + insets.bottom, borderTopWidth: borders.fina, borderColor: colors.divisoria, backgroundColor: colors.superficie, ...elevated }}>
      {children}
    </View>
  )

  async function submit() {
    if (!reasonId) return
    setBusy(true)
    setError(null)
    try {
      const res = await papi<{ justified: number; remaining: number }>('/promotor/late-justifications', {
        body: { justifications: selected.map((visitId) => ({ visitId, reasonId, text: text.trim() })) },
      })
      setSelected([])
      setReasonId(null)
      setText('')
      setWriting(false)
      setSent(res)
      if (res.remaining === 0) {
        await reloadDay()
        Alert.alert('Pronto', 'Justificativas enviadas. O app está liberado.')
      } else {
        await query.reload()
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === 'JUSTIFICATIVA_CURTA') {
        setError(e.message)
      } else if (e instanceof ApiError && e.code === 'ROTEIRO_MUDOU') {
        setWriting(false)
        await query.reload()
        await reloadDay()
        Alert.alert('A lista mudou', `${e.message} Confira os clientes marcados e envie de novo.`)
      } else {
        Alert.alert('Não foi possível enviar', errorMessage(e))
      }
    } finally {
      setBusy(false)
    }
  }

  if (writing && selected.length > 0) {
    const ok = !!reasonId && text.trim().length >= min
    const byDay = data.days.map((d) => ({ date: d.date, count: d.visits.filter((v) => chosen.has(v.id)).length })).filter((d) => d.count > 0)
    return frame(
      <Screen
        footer={footer(
          <Button
            title={`Enviar justificativa (${plural(selected.length, 'cliente', 'clientes')})`}
            onPress={submit}
            loading={busy}
            disabled={!ok}
            missing={!reasonId ? 'Escolha o motivo' : `Explique com pelo menos ${min} caracteres`}
          />,
        )}
      >
        <Text style={styles.sectionTitle}>Justificar {plural(selected.length, 'cliente', 'clientes')}</Text>
        {byDay.map((d) => (
          <Muted key={d.date}>
            {formatLongDate(d.date)}: {plural(d.count, 'cliente', 'clientes')}
          </Muted>
        ))}
        <Muted>O motivo e o texto valem para todos os clientes marcados.</Muted>
        <Card>
          <Text style={styles.label}>Motivo</Text>
          <ReasonOptions reasons={data.reasons} value={reasonId} onChange={setReasonId} />
          <Field
            label="O que aconteceu"
            value={text}
            onChangeText={setText}
            multiline
            placeholder="Ex.: fiquei sem celular e não consegui usar o app"
            error={error}
            hint={`${text.trim().length}/${min} caracteres no mínimo`}
          />
        </Card>
        <TextAction title="Voltar e mudar os clientes marcados" onPress={() => setWriting(false)} style={{ alignSelf: 'center' }} />
      </Screen>,
    )
  }

  return frame(
    <Screen
      refreshing={query.refreshing}
      onRefresh={query.refresh}
      footer={footer(
        <Button
          title={selected.length > 0 ? `Justificar ${plural(selected.length, 'cliente marcado', 'clientes marcados')}` : 'Justificar os clientes marcados'}
          onPress={() => {
            setError(null)
            setWriting(true)
          }}
          disabled={selected.length === 0}
          missing="Toque nos clientes para marcar os que ficaram sem atendimento pelo mesmo motivo"
        />,
      )}
    >
      <Banner
        tone="danger"
        text={`${data.count === 1 ? '1 cliente de dia anterior ficou' : `${data.count} clientes de dias anteriores ficaram`} sem atendimento e sem justificativa. Justifique para continuar usando o app.`}
      />
      {sent ? (
        <Banner tone="success" text={`${plural(sent.justified, 'justificativa enviada', 'justificativas enviadas')}. Faltam ${plural(sent.remaining, 'cliente', 'clientes')}.`} />
      ) : null}
      <Muted>
        Marque os clientes que ficaram sem atendimento pelo mesmo motivo e toque em Justificar: pode ser um só, o dia inteiro ou todos de uma vez. Os
        que tiveram outro motivo você justifica em seguida, separado.
      </Muted>
      {allIds.length > 1 ? (
        <TextAction
          title={allChosen ? 'Desmarcar todos' : `Marcar todos (${allIds.length})`}
          onPress={() => setSelected(allChosen ? [] : allIds)}
          style={{ alignSelf: 'flex-start' }}
        />
      ) : null}

      {data.days.map((d) => {
        const dayIds = d.visits.map((v) => v.id)
        const dayChosen = dayIds.every((id) => chosen.has(id))
        return (
          <View key={d.date} style={{ gap: space.sm }}>
            <SectionTitle
              right={
                data.days.length > 1 && d.visits.length > 1 ? (
                  <TextAction title={dayChosen ? 'Desmarcar o dia' : 'Marcar o dia'} onPress={() => mark(dayIds, !dayChosen)} />
                ) : undefined
              }
            >
              {formatLongDate(d.date)} · {plural(d.visits.length, 'cliente', 'clientes')}
            </SectionTitle>
            {d.visits.map((v) => (
              <LateRow key={v.id} visit={v} checked={chosen.has(v.id)} onPress={() => mark([v.id], !chosen.has(v.id))} />
            ))}
          </View>
        )
      })}

      <TextAction title="Sair da conta" onPress={() => void logout()} style={{ alignSelf: 'center', marginTop: space.lg }} />
    </Screen>,
  )
}

function LateRow({ visit, checked, onPress }: { visit: LateVisit; checked: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md },
        checked && { borderColor: colors.marinho, borderWidth: borders.campo },
        pressed && styles.pressed,
      ]}
    >
      <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={sizes.icone} color={colors.marinho} />
      <View style={{ flex: 1, gap: space.xs / 2 }}>
        <Text style={styles.optionText}>
          {visit.position}. {visit.client.name}
        </Text>
        {visit.client.city ? <Muted>{visit.client.city}</Muted> : null}
      </View>
    </Pressable>
  )
}
