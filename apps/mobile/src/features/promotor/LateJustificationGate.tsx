import { useEffect, useState } from 'react'
import { Alert, Modal, Switch, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Banner, Button, Card, ErrorView, Field, LoadingView, Muted, Row, Screen, styles, TextAction } from '@/components/ui'
import { useDay } from '@/features/promotor/DayContext'
import { ReasonOptions } from '@/features/promotor/ReasonOptions'
import { api, ApiError, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { formatLongDate } from '@/lib/format'
import { borders, colors, elevated, space, type } from '@/lib/theme'
import { useQuery } from '@/lib/useQuery'

type LateList = {
  count: number
  days: { date: string; visits: { id: string; position: number; client: { id: string; name: string; city: string | null } }[] }[]
  reasons: { id: string; label: string }[]
  justificationMinLength: number
}

type Entry = { reasonId: string | null; text: string }
const EMPTY: Entry = { reasonId: null, text: '' }

/**
 * Trava da justificativa: enquanto houver cliente de dia anterior sem atendimento e sem justificativa, o app do promotor
 * mostra só esta tela, por cima de todas as outras (a API também recusa as outras ações). Cada dia pode ser justificado
 * cliente a cliente ou inteiro, com o mesmo motivo e texto (ex.: doença).
 */
export function LateJustificationGate() {
  const { day } = useDay()
  const locked = !!day?.lateJustifications && day.lateJustifications > 0
  if (!locked) return null
  // Modal em tela cheia: cobre as abas e segura o botão voltar do Android (onRequestClose não fecha)
  return (
    <Modal visible animationType="fade" statusBarTranslucent onRequestClose={() => undefined}>
      <LateJustificationScreen />
    </Modal>
  )
}

function LateJustificationScreen() {
  const insets = useSafeAreaInsets()
  const { reload: reloadDay } = useDay()
  const { logout } = useAuth()
  const query = useQuery(() => api<LateList>('/promotor/late-justifications'))
  const [entries, setEntries] = useState<Record<string, Entry>>({})
  const [wholeDay, setWholeDay] = useState<Record<string, boolean>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  // A lista esvaziou (justificado em outro aparelho, ou o supervisor tirou o cliente do roteiro): libera o app
  const emptied = query.data?.count === 0
  useEffect(() => {
    if (emptied) void reloadDay()
  }, [emptied, reloadDay])

  const header = (
    <View style={{ paddingTop: insets.top + space.md, paddingHorizontal: space.lg, paddingBottom: space.sm, backgroundColor: colors.fundo }}>
      <Text style={type.titulo}>Justificativas pendentes</Text>
    </View>
  )

  if (query.loading && !query.data) return <LoadingView text="Carregando os clientes pendentes..." />
  if (query.error && !query.data) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.fundo }}>
        {header}
        <ErrorView message={query.error} onRetry={query.refresh} />
      </View>
    )
  }
  const data = query.data
  if (!data) return null
  const min = data.justificationMinLength

  if (emptied) return <LoadingView />

  const keyFor = (date: string, visitId: string) => (wholeDay[date] ? `dia:${date}` : visitId)
  const entryOf = (date: string, visitId: string) => entries[keyFor(date, visitId)] ?? EMPTY
  const isFilled = (e: Entry) => !!e.reasonId && e.text.trim().length >= min
  const all = data.days.flatMap((d) => d.visits.map((v) => ({ date: d.date, visit: v })))
  const missing = all.filter(({ date, visit }) => !isFilled(entryOf(date, visit.id))).length
  const set = (key: string, patch: Partial<Entry>) => setEntries((prev) => ({ ...prev, [key]: { ...(prev[key] ?? EMPTY), ...patch } }))

  async function submit() {
    setBusy(true)
    setErrors({})
    try {
      await api('/promotor/late-justifications', {
        body: {
          justifications: all.map(({ date, visit }) => {
            const e = entryOf(date, visit.id)
            return { visitId: visit.id, reasonId: e.reasonId!, text: e.text.trim() }
          }),
        },
      })
      await reloadDay()
      Alert.alert('Pronto', 'Justificativas enviadas. O app está liberado.')
    } catch (e) {
      if (e instanceof ApiError && e.code === 'JUSTIFICATIVA_CURTA' && e.details?.visitId) {
        const date = all.find((x) => x.visit.id === e.details.visitId)?.date
        setErrors({ [date && wholeDay[date] ? `dia:${date}` : e.details.visitId]: e.message })
      } else if (e instanceof ApiError && e.code === 'ROTEIRO_MUDOU') {
        await query.reload()
        await reloadDay()
        Alert.alert('A lista mudou', e.message)
      } else {
        Alert.alert('Não foi possível enviar', errorMessage(e))
      }
    } finally {
      setBusy(false)
    }
  }

  const errorStyle = (key: string) => (errors[key] ? { borderColor: colors.naoFeito, borderWidth: borders.campo } : undefined)

  return (
    <View style={{ flex: 1, backgroundColor: colors.fundo }}>
      {header}
      <Screen
        refreshing={query.refreshing}
        onRefresh={query.refresh}
        footer={
          <View style={{ padding: space.lg, paddingBottom: space.lg + insets.bottom, borderTopWidth: borders.fina, borderColor: colors.divisoria, backgroundColor: colors.superficie, ...elevated }}>
            <Button
              title="Enviar justificativas"
              onPress={submit}
              loading={busy}
              disabled={missing > 0}
              missing={`Falta justificar ${missing} ${missing === 1 ? 'cliente' : 'clientes'}: escolha o motivo e explique com pelo menos ${min} caracteres`}
            />
          </View>
        }
      >
        <Banner
          tone="danger"
          text={`${data.count === 1 ? '1 cliente de dia anterior ficou' : `${data.count} clientes de dias anteriores ficaram`} sem atendimento e sem justificativa. Justifique para continuar usando o app.`}
        />

        {data.days.map((d) => {
          const whole = !!wholeDay[d.date]
          const dayKey = `dia:${d.date}`
          return (
            <View key={d.date} style={{ gap: space.sm }}>
              <Text style={[styles.sectionTitle, { marginTop: space.sm }]}>
                {formatLongDate(d.date)} · {d.visits.length} {d.visits.length === 1 ? 'cliente' : 'clientes'}
              </Text>
              {d.visits.length > 1 ? (
                <Card>
                  <Row style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                    <Text style={[styles.optionText, { flex: 1 }]}>Justificar o dia inteiro (mesmo motivo e texto para todos)</Text>
                    <Switch value={whole} onValueChange={(on) => setWholeDay((prev) => ({ ...prev, [d.date]: on }))} trackColor={{ true: colors.marinho }} />
                  </Row>
                </Card>
              ) : null}

              {whole ? (
                <Card style={errorStyle(dayKey)}>
                  <Text style={styles.label}>Motivo para os {d.visits.length} clientes</Text>
                  <ReasonOptions reasons={data.reasons} value={entryOf(d.date, '').reasonId} onChange={(reasonId) => set(dayKey, { reasonId })} />
                  <Field
                    label="O que aconteceu"
                    value={entryOf(d.date, '').text}
                    onChangeText={(text) => set(dayKey, { text })}
                    multiline
                    error={errors[dayKey] ?? null}
                    hint={`${entryOf(d.date, '').text.trim().length}/${min} caracteres no mínimo`}
                  />
                  <Muted>Clientes: {d.visits.map((v) => v.client.name).join(', ')}</Muted>
                </Card>
              ) : (
                d.visits.map((v) => {
                  const e = entries[v.id] ?? EMPTY
                  return (
                    <Card key={v.id} style={errorStyle(v.id)}>
                      <Text style={styles.optionText}>
                        {v.position}. {v.client.name}
                      </Text>
                      {v.client.city ? <Muted>{v.client.city}</Muted> : null}
                      <ReasonOptions reasons={data.reasons} value={e.reasonId} onChange={(reasonId) => set(v.id, { reasonId })} />
                      <Field
                        value={e.text}
                        onChangeText={(text) => set(v.id, { text })}
                        multiline
                        placeholder="Explique por que não atendeu"
                        error={errors[v.id] ?? null}
                        hint={`${e.text.trim().length}/${min} caracteres no mínimo`}
                      />
                    </Card>
                  )
                })
              )}
            </View>
          )
        })}

        <TextAction title="Sair da conta" onPress={() => void logout()} style={{ alignSelf: 'center', marginTop: space.lg }} />
      </Screen>
    </View>
  )
}
