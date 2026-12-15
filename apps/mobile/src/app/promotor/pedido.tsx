import type Ionicons from '@expo/vector-icons/Ionicons'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { Alert, StyleSheet, Text } from 'react-native'
import Animated from 'react-native-reanimated'
import { Banner, BarraFixa, Button, CabecalhoSecao, CartaoItem, Field, Pressavel, Screen, styles } from '@/components/ui'
import { ClientSearch } from '@/features/ClientSearch'
import { permissionLabels, useDay } from '@/features/promotor/DayContext'
import { errorMessage } from '@/lib/api'
import { papi } from '@/lib/offline/promotor'
import { getQuickLocation } from '@/lib/location'
import { transicaoPasso, useMovimento } from '@/lib/motion'
import { motion, space, type as typeScale } from '@/lib/theme'
import type { Client } from '@/lib/types'

const descriptions: Record<string, string> = {
  CHECKIN_FORA_CERCA:
    'O supervisor libera a cerca eletrônica deste cliente: o check-out fica liberado mesmo fora do raio, e você pode atualizar a localização do cliente.',
  DISPENSA_FOTOS: 'O supervisor libera a finalização do atendimento sem as fotos obrigatórias.',
  SUBSTITUIR_CLIENTE: 'O supervisor troca este cliente do roteiro por outro.',
  LIVRE_ORDEM_CLIENTE: 'O supervisor tira este cliente da ordem do roteiro: você pode atendê-lo a qualquer momento, e os demais seguem a ordem.',
  LIVRE_ORDEM_DIA: 'O supervisor libera a ordem do roteiro hoje: você atende os clientes na sequência que preferir.',
}

/** Ícone de cada liberação no card do pedido (o mesmo da caixa de ferramentas, quando existe lá). */
const icones: Record<string, keyof typeof Ionicons.glyphMap> = {
  CHECKIN_FORA_CERCA: 'location-outline',
  DISPENSA_FOTOS: 'camera-outline',
  SUBSTITUIR_CLIENTE: 'swap-horizontal',
  LIVRE_ORDEM_CLIENTE: 'shuffle',
  LIVRE_ORDEM_DIA: 'shuffle',
}

/** Liberação da ordem do roteiro: só neste cliente ou no dia inteiro (o promotor escolhe no pedido). */
const orderScopes = [
  { type: 'LIVRE_ORDEM_CLIENTE', title: 'Só neste cliente', needsVisit: true },
  { type: 'LIVRE_ORDEM_DIA', title: 'O dia inteiro', needsVisit: false },
]

/**
 * Pedido de liberação (cerca, fotos, troca de cliente ou ordem do roteiro): o card do que se pede, as escolhas (para
 * quando vale, o cliente substituto), o motivo e, na barra fixa de baixo, o envio.
 */
export default function PedidoLiberacao() {
  const params = useLocalSearchParams<{ type: string; visitId?: string }>()
  const router = useRouter()
  const { reduzido } = useMovimento()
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
  const lugar = reduzido ? undefined : transicaoPasso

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
    <Screen
      footer={
        <BarraFixa>
          <Button title="Enviar pedido ao supervisor" icone="paper-plane-outline" onPress={submit} loading={busy} disabled={!ok} />
        </BarraFixa>
      }
    >
      {/* O que se pede; o cliente vai na linha de cima (no pedido do dia inteiro, não vai cliente) */}
      <CartaoItem
        icone={icones[type] ?? 'key-outline'}
        sobre={visit ? visit.client.name : null}
        titulo={choosingScope ? 'Não seguir a ordem do roteiro' : (permissionLabels[type] ?? type)}
        descricao={!choosingScope ? descriptions[type] : null}
      />

      {/* Os blocos de baixo acompanham quando o card ou a seleção mudam de altura */}
      {choosingScope ? (
        <Animated.View layout={lugar} style={estilos.bloco}>
          <CabecalhoSecao titulo="Vale para" />
          {scopes.map((s) => {
            const on = type === s.type
            return (
              <Pressavel
                key={s.type}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                escala={motion.escala.cartao}
                onPress={() => setType(s.type)}
                style={[styles.option, on && styles.optionActive]}
              >
                <Text style={typeScale.tituloAtividade}>{s.title}</Text>
                <Text style={typeScale.secundario}>{descriptions[s.type]}</Text>
              </Pressavel>
            )
          })}
        </Animated.View>
      ) : null}

      {needsClient ? (
        <Animated.View layout={lugar} style={estilos.bloco}>
          <CabecalhoSecao titulo="Cliente substituto" />
          {replacement ? <Banner tone="success" text={`Selecionado: ${replacement.name}`} /> : null}
          <Animated.View layout={lugar}>
            <ClientSearch
              fetcher={(search) => papi<Client[]>(`/promotor/clients${search ? `?search=${encodeURIComponent(search)}` : ''}`)}
              onSelect={setReplacement}
              selectedId={replacement?.id}
            />
          </Animated.View>
        </Animated.View>
      ) : null}

      <Animated.View layout={lugar} style={estilos.bloco}>
        <CabecalhoSecao titulo="Motivo do pedido" />
        <Field
          accessibilityLabel="Motivo do pedido"
          value={reason}
          onChangeText={setReason}
          multiline
          placeholder="Explique ao supervisor por que precisa desta liberação"
        />
        {error ? <Banner tone="danger" text={error} /> : null}
      </Animated.View>
    </Screen>
  )
}


const estilos = StyleSheet.create({
  bloco: { gap: space.sm },
})
