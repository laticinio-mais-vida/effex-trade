import { useLocalSearchParams, useRouter } from 'expo-router'
import { useMemo, useState } from 'react'
import { Alert } from 'react-native'
import Animated, { useAnimatedRef } from 'react-native-reanimated'
import { Banner, BarraFixa, Button, CabecalhoSecao, EmptyState, Field, Screen } from '@/components/ui'
import { useDay } from '@/features/promotor/DayContext'
import { ReorderList } from '@/features/ReorderList'
import { errorMessage } from '@/lib/api'
import { papi } from '@/lib/offline/promotor'
import { placeOf } from '@/lib/format'
import { getQuickLocation } from '@/lib/location'

/**
 * Pedido de alteração da ordem dos clientes pendentes (ex.: antecipar um cliente). O promotor arrasta o cliente até a
 * vaga desejada (ver ReorderList); o envio fica na barra fixa de baixo.
 * A lista recebe o ref da rolagem da tela para rolar sozinha quando o cartão levantado chega perto da borda.
 */
export default function AlterarOrdem() {
  const { first } = useLocalSearchParams<{ first?: string }>()
  const router = useRouter()
  const { day, reload } = useDay()
  const pending = useMemo(() => day?.visits.filter((v) => v.status === 'PENDENTE') ?? [], [day])
  const original = pending.map((v) => v.id)
  const [order, setOrder] = useState<string[]>(() => (first && original.includes(first) ? [first, ...original.filter((id) => id !== first)] : original))
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rolagem = useAnimatedRef<Animated.ScrollView>()

  if (pending.length < 2) return <EmptyState icone="swap-vertical" title="Nada para reordenar" text="É preciso ter ao menos dois clientes pendentes." />

  const changed = order.some((id, i) => id !== original[i])

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      const loc = await getQuickLocation()
      await papi('/promotor/requests', {
        body: { type: 'ALTERAR_ORDEM', payload: { order }, reason: reason.trim(), latitude: loc?.latitude, longitude: loc?.longitude },
      })
      await reload()
      Alert.alert('Pedido enviado', 'Quando o supervisor aprovar, a nova ordem vale no seu roteiro.', [{ text: 'OK', onPress: () => router.back() }])
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen
      rolagemRef={rolagem}
      footer={
        <BarraFixa>
          <Button
            title="Enviar pedido ao supervisor"
            icone="paper-plane-outline"
            onPress={submit}
            loading={busy}
            disabled={!changed || reason.trim().length < 3}
          />
        </BarraFixa>
      }
    >
      <CabecalhoSecao semLinha titulo="Próximas visitas" contador={String(pending.length)} />
      <ReorderList
        items={pending.map((v) => ({ id: v.id, title: v.client.name, subtitle: placeOf(v.client) }))}
        order={order}
        onChange={setOrder}
        rolagem={rolagem}
      />
      <CabecalhoSecao titulo="Motivo" />
      <Field accessibilityLabel="Motivo" value={reason} onChangeText={setReason} multiline placeholder="Ex.: cliente só recebe até as 10h" />
      {error ? <Banner tone="danger" text={error} /> : null}
    </Screen>
  )
}
