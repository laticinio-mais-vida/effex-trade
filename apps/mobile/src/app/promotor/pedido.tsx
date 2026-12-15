import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { Alert, Pressable, Text } from 'react-native'
import { Banner, Button, Card, Field, Muted, Screen, SectionTitle, styles } from '@/components/ui'
import { ClientSearch } from '@/features/ClientSearch'
import { permissionLabels, useDay } from '@/features/promotor/DayContext'
import { errorMessage } from '@/lib/api'
import { papi } from '@/lib/offline/promotor'
import { getQuickLocation } from '@/lib/location'
import { type as typeScale } from '@/lib/theme'
import type { Client } from '@/lib/types'

const descriptions: Record<string, string> = {
  CHECKIN_FORA_CERCA:
    'O supervisor libera a cerca eletrônica deste cliente: o check-out fica liberado mesmo fora do raio, e você pode atualizar a localização do cliente.',
  DISPENSA_FOTOS: 'O supervisor libera a finalização do atendimento sem as fotos obrigatórias.',
  SUBSTITUIR_CLIENTE: 'O supervisor troca este cliente do roteiro por outro.',
  LIVRE_ORDEM_CLIENTE: 'O supervisor tira este cliente da ordem do roteiro: você pode atendê-lo a qualquer momento, e os demais seguem a ordem.',
  LIVRE_ORDEM_DIA: 'O supervisor libera a ordem do roteiro hoje: você atende os clientes na sequência que preferir.',
}

/** Liberação da ordem do roteiro: só neste cliente ou no dia inteiro (o promotor escolhe no pedido). */
const orderScopes = [
  { type: 'LIVRE_ORDEM_CLIENTE', title: 'Só neste cliente', needsVisit: true },
  { type: 'LIVRE_ORDEM_DIA', title: 'O dia inteiro', needsVisit: false },
]

/** Pedido de liberação (cerca, fotos, troca de cliente ou ordem do roteiro). */
export default function PedidoLiberacao() {
  const params = useLocalSearchParams<{ type: string; visitId?: string }>()
  const router = useRouter()
  const { day, reload } = useDay()
  const [type, setType] = useState(params.type)
  const [reason, setReason] = useState('')
  const [replacement, setReplacement] = useState<Client | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const scopes = orderScopes.filter((s) => !s.needsVisit || params.visitId)
  const choosingScope = scopes.length > 1 && orderScopes.some((s) => s.type === type)
  // No pedido do dia inteiro a visita não vai junto
  const visitId = type === 'LIVRE_ORDEM_DIA' ? undefined : params.visitId
  const visit = day?.visits.find((v) => v.id === visitId)
  const needsClient = type === 'SUBSTITUIR_CLIENTE'
  const ok = reason.trim().length >= 3 && (!needsClient || !!replacement)

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      const loc = await getQuickLocation()
      await papi('/promotor/requests', {
        body: {
          type,
          visitId,
          payload: needsClient ? { clientId: replacement!.id } : undefined,
          reason: reason.trim(),
          latitude: loc?.latitude,
          longitude: loc?.longitude,
        },
      })
      await reload()
      Alert.alert(
        'Pedido enviado',
        type === 'CHECKIN_FORA_CERCA'
          ? 'O check-out deste cliente só poderá ser concluído com a liberação do supervisor. Você será avisado aqui quando ele responder.'
          : 'Você será avisado aqui quando o supervisor responder.',
        [{ text: 'OK', onPress: () => router.back() }],
      )
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen>
      <Card>
        <Text style={styles.sectionTitle}>{choosingScope ? 'Não seguir a ordem do roteiro' : (permissionLabels[type] ?? type)}</Text>
        {!choosingScope && descriptions[type] ? <Muted>{descriptions[type]}</Muted> : null}
        {visit ? (
          <Text style={styles.text}>
            Cliente: <Text style={typeScale.textoForte}>{visit.client.name}</Text>
          </Text>
        ) : null}
      </Card>

      {choosingScope ? (
        <>
          <SectionTitle>Vale para</SectionTitle>
          {scopes.map((s) => (
            <Pressable key={s.type} onPress={() => setType(s.type)} style={[styles.option, type === s.type && styles.optionActive]}>
              <Text style={styles.optionText}>{s.title}</Text>
              <Muted>{descriptions[s.type]}</Muted>
            </Pressable>
          ))}
        </>
      ) : null}

      {needsClient ? (
        <>
          <SectionTitle>Cliente substituto</SectionTitle>
          {replacement ? <Banner tone="success" text={`Selecionado: ${replacement.name}`} /> : null}
          <ClientSearch
            fetcher={(search) => papi<Client[]>(`/promotor/clients${search ? `?search=${encodeURIComponent(search)}` : ''}`)}
            onSelect={setReplacement}
            selectedId={replacement?.id}
          />
        </>
      ) : null}

      <Field label="Motivo do pedido" value={reason} onChangeText={setReason} multiline placeholder="Explique ao supervisor por que precisa desta liberação" />
      {error ? <Banner tone="danger" text={error} /> : null}
      <Button title="Enviar pedido ao supervisor" onPress={submit} loading={busy} disabled={!ok} />
    </Screen>
  )
}
