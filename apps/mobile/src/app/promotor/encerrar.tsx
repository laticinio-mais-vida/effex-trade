import { useRouter } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { Alert, StyleSheet, Switch, Text, View } from 'react-native'
import Animated from 'react-native-reanimated'
import { Banner, BarraFixa, Button, CabecalhoSecao, CartaoItem, EmptyState, Field, LoadingView, Screen } from '@/components/ui'
import { dayClosed, useDay } from '@/features/promotor/DayContext'
import { ReasonOptions } from '@/features/promotor/ReasonOptions'
import { ApiError, errorMessage } from '@/lib/api'
import { formatDiaSemanaData } from '@/lib/format'
import { getQuickLocation } from '@/lib/location'
import { entradaFade, entradaTroca, saidaFade, saidaTroca, useMovimento } from '@/lib/motion'
import { pendingOps } from '@/lib/offline/outbox'
import { papi } from '@/lib/offline/promotor'
import { scheduleUploadReminder } from '@/lib/offline/reminder'
import { borders, colors, radius, sizes, space, type } from '@/lib/theme'
import { cancelTimeAlerts } from '@/lib/timing'
import { flushQueue, stopTracking } from '@/lib/tracking'

type Entry = { reasonId: string | null; text: string }

/**
 * Encerrar o roteiro do dia. Com a regra de roteiro completo, os clientes sem atendimento
 * precisam ser justificados um a um (ou com o mesmo motivo para todos) na mesma ação.
 *
 * Visual: o atendimento aberto e cada cliente sem atendimento no card padrão; o contador do bloco mostra quantos já
 * estão justificados; o botão fica na barra fixa de baixo. Ligar "o mesmo motivo para todos" troca os cards no lugar
 * (o antigo sai e o novo entra, em fade).
 */
export default function EncerrarRoteiro() {
  const router = useRouter()
  const { reduzido } = useMovimento()
  const { day, reload } = useDay()
  const [entries, setEntries] = useState<Record<string, Entry>>({})
  const [same, setSame] = useState(false)
  const [shared, setShared] = useState<Entry>({ reasonId: null, text: '' })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  // Adiantados sem atendimento não se justificam: voltam sozinhos para o dia deles no encerramento
  const pending = useMemo(() => day?.visits.filter((v) => v.status === 'PENDENTE' && v.origin !== 'ADIANTADA') ?? [], [day])
  const advancedBack = useMemo(() => day?.visits.filter((v) => v.status === 'PENDENTE' && v.origin === 'ADIANTADA') ?? [], [day])
  const inProgress = day?.visits.find((v) => v.status === 'EM_ATENDIMENTO')

  useEffect(() => {
    setEntries((prev) => Object.fromEntries(pending.map((v) => [v.id, prev[v.id] ?? { reasonId: null, text: '' }])))
  }, [pending])

  if (!day) return <LoadingView />
  const rules = day.rules
  const min = rules.justificationMinLength
  const required = rules.requireCompleteRouteToEnd

  const entryOf = (visitId: string): Entry => (same ? shared : (entries[visitId] ?? { reasonId: null, text: '' }))
  const isFilled = (e: Entry) => !!e.reasonId && e.text.trim().length >= min
  const isStarted = (e: Entry) => !!e.reasonId || e.text.trim().length > 0
  const toSend = pending.filter((v) => (required ? true : isStarted(entryOf(v.id))))
  const ready = toSend.every((v) => isFilled(entryOf(v.id)))
  // Contador do bloco: quantos já estão justificados (âmbar enquanto falta, verde quando estão todos)
  const justificados = pending.filter((v) => isFilled(entryOf(v.id))).length
  const tomContador = justificados === pending.length ? 'feito' : required ? 'pendente' : 'neutro'

  async function submit() {
    setBusy(true)
    setErrors({})
    try {
      const loc = await getQuickLocation()
      // Antes de encerrar, manda as posições ainda guardadas no celular (o km percorrido do dia é calculado logo depois).
      // Sem internet boa, não segura o encerramento por mais de 10 s: elas vão depois.
      await Promise.race([flushQueue(), new Promise((resolve) => setTimeout(resolve, 10_000))])
      await papi('/promotor/day/end', {
        body: {
          latitude: loc?.latitude,
          longitude: loc?.longitude,
          justifications: toSend.map((v) => ({ visitId: v.id, reasonId: entryOf(v.id).reasonId!, text: entryOf(v.id).text.trim() })),
        },
      })
      await stopTracking()
      void cancelTimeAlerts()
      await reload()
      // Com o roteiro encerrado o envio em segundo plano para: o que ficou no celular sobe quando o app for aberto com internet
      const waiting = (await pendingOps()).length
      if (waiting > 0) void scheduleUploadReminder(waiting)
      Alert.alert(
        'Roteiro encerrado',
        waiting > 0
          ? `Bom descanso!\n\n${waiting} ${waiting === 1 ? 'registro de hoje ainda está' : 'registros de hoje ainda estão'} só neste celular, esperando internet. Quando tiver sinal, abra o app para enviar.`
          : 'Bom descanso!',
        [{ text: 'OK', onPress: () => router.back() }],
      )
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.code === 'JUSTIFICATIVA_CURTA' && e.details?.visitId) {
          setErrors({ [e.details.visitId]: e.message })
          if (same) Alert.alert('Justificativa curta', e.message)
        } else if (e.code === 'ROTEIRO_INCOMPLETO' || e.code === 'ROTEIRO_MUDOU') {
          await reload()
          Alert.alert('O roteiro mudou', e.message)
        } else if (e.code === 'ATENDIMENTO_EM_ANDAMENTO') {
          Alert.alert('Atendimento em andamento', e.message)
        } else {
          Alert.alert('Não foi possível encerrar', e.message)
        }
      } else {
        Alert.alert('Não foi possível encerrar', errorMessage(e))
      }
    } finally {
      setBusy(false)
    }
  }

  if (dayClosed(day)) {
    return (
      <Screen>
        <EmptyState icone="flag-outline" title="O roteiro de hoje já está encerrado" />
      </Screen>
    )
  }

  return (
    <Screen
      footer={
        <BarraFixa>
          <Button
            title={pending.length > 0 ? 'Justificar e encerrar roteiro' : 'Encerrar roteiro'}
            icone="flag-outline"
            onPress={submit}
            loading={busy}
            disabled={!!inProgress || !ready}
            missing={inProgress ? 'Faça o check-out do atendimento aberto' : 'Escolha o motivo e explique cada cliente sem atendimento'}
          />
        </BarraFixa>
      }
    >
      {inProgress ? (
        <CartaoItem
          icone="time-outline"
          sobre="Atendimento em andamento"
          titulo={inProgress.client.name}
          descricao="Faça o check-out desse cliente antes de encerrar o roteiro."
          acao={
            <Button title="Ir para o atendimento" icone="arrow-forward" iconeDepois small onPress={() => router.replace(`/promotor/visita/${inProgress.id}`)} />
          }
        />
      ) : null}

      {advancedBack.length > 0 ? (
        <CartaoItem
          icone="arrow-undo-outline"
          titulo={advancedBack.length === 1 ? 'Cliente adiantado volta para o dia dele' : `${advancedBack.length} clientes adiantados voltam para o dia deles`}
          descricao={`${advancedBack
            .map((v) => (v.advancedFrom ? `${v.client.name} (${formatDiaSemanaData(v.advancedFrom)})` : v.client.name))
            .join(', ')}. Sem atendimento hoje, eles saem da sua lista ao encerrar, sem justificativa.`}
        />
      ) : null}

      {pending.length === 0 ? (
        <CartaoItem
          icone="checkmark"
          tomIcone="verde"
          titulo="Tudo certo"
          descricao="Todos os clientes do dia foram atendidos ou justificados. Ao encerrar, o envio da sua localização é interrompido."
        />
      ) : (
        <>
          <Banner
            tone="warning"
            text={
              required
                ? `Ainda há ${pending.length} cliente(s) sem atendimento. Para encerrar o roteiro agora, justifique cada um.`
                : `Ainda há ${pending.length} cliente(s) sem atendimento. Os que não forem justificados ficam como "não feito".`
            }
          />

          <CabecalhoSecao titulo="Justificativas" contador={`${justificados} de ${pending.length}`} tom={tomContador} />

          {pending.length > 1 ? (
            <View style={estilos.mesmo}>
              <Text style={[type.textoForte, estilos.mesmoTexto]}>Usar o mesmo motivo e texto para todos</Text>
              <Switch
                value={same}
                onValueChange={setSame}
                accessibilityLabel="Usar o mesmo motivo e texto para todos"
                trackColor={{ true: colors.marinho, false: colors.desabilitadoFundo }}
                thumbColor={colors.branco}
              />
            </View>
          ) : null}

          {/* Um card para todos ou um por cliente: o antigo sai e o novo entra no lugar */}
          <Animated.View key={same ? 'todos' : 'cada'} entering={reduzido ? entradaFade : entradaTroca} exiting={reduzido ? saidaFade : saidaTroca} style={estilos.bloco}>
            {same ? (
              <CartaoItem
                icone="chatbubble-outline"
                tomIcone="ambar"
                titulo={`Motivo para os ${pending.length} clientes`}
                descricao={`Clientes: ${pending.map((v) => v.client.name).join(', ')}`}
              >
                <ReasonOptions reasons={day.reasons} value={shared.reasonId} onChange={(reasonId) => setShared({ ...shared, reasonId })} />
                <Field
                  label="O que aconteceu"
                  value={shared.text}
                  onChangeText={(text) => setShared({ ...shared, text })}
                  multiline
                  hint={`${shared.text.trim().length}/${min} caracteres no mínimo`}
                />
              </CartaoItem>
            ) : (
              pending.map((v) => {
                const entry = entries[v.id] ?? { reasonId: null, text: '' }
                const set = (patch: Partial<Entry>) => setEntries((prev) => ({ ...prev, [v.id]: { ...entry, ...patch } }))
                return (
                  <CartaoItem
                    key={v.id}
                    icone="chatbubble-outline"
                    tomIcone="ambar"
                    sobre={`${v.position}º do roteiro`}
                    titulo={v.client.name}
                    destaque={!!errors[v.id]}
                  >
                    <ReasonOptions reasons={day.reasons} value={entry.reasonId} onChange={(reasonId) => set({ reasonId })} />
                    <Field
                      accessibilityLabel={`O que aconteceu em ${v.client.name}`}
                      value={entry.text}
                      onChangeText={(text) => set({ text })}
                      multiline
                      placeholder="Explique por que não atendeu"
                      error={errors[v.id] ?? null}
                      hint={`${entry.text.trim().length}/${min} caracteres no mínimo`}
                    />
                  </CartaoItem>
                )
              })
            )}
          </Animated.View>
        </>
      )}
    </Screen>
  )
}


const estilos = StyleSheet.create({
  bloco: { gap: space.sm },
  // A chave "o mesmo para todos": uma linha branca com borda fina, o texto encolhe antes da chave
  mesmo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: sizes.toque,
    backgroundColor: colors.superficie,
    borderRadius: radius.cartaoAtividade,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    paddingVertical: space.sm,
    paddingHorizontal: space.md + space.xs / 2,
  },
  mesmoTexto: { flex: 1, flexShrink: 1 },
})
