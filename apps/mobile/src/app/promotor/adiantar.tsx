import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Alert, StyleSheet } from 'react-native'
import Animated from 'react-native-reanimated'
import { Banner, BarraFixa, Button, CabecalhoSecao, Carregando, CartaoItem, ErroCarregar, Field, Screen } from '@/components/ui'
import { useDay } from '@/features/promotor/DayContext'
import { errorMessage } from '@/lib/api'
import { formatDiaSemanaData } from '@/lib/format'
import { getQuickLocation } from '@/lib/location'
import { transicaoPasso, useMovimento } from '@/lib/motion'
import { papi } from '@/lib/offline/promotor'
import { space } from '@/lib/theme'
import type { AdvanceDay, AdvanceWindow } from '@/lib/types'
import { useQuery } from '@/lib/useQuery'

const maiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const clientes = (n: number) => `${n} ${n === 1 ? 'cliente' : 'clientes'}`

/** "Padaria A, Mercado B, Loja C e mais 2" */
function nomes(day: AdvanceDay) {
  const shown = day.clients.slice(0, 3).map((c) => c.name)
  const rest = day.clients.length - shown.length
  return rest > 0 ? `${shown.join(', ')} e mais ${rest}` : shown.join(', ')
}

/** O que o card de cada dia diz embaixo: já adiantado, aguardando o supervisor ou sem clientes. */
function statusDe(day: AdvanceDay) {
  if (day.pendingRequestId) return { texto: 'Aguardando o supervisor', tom: 'pendente' as const }
  if (day.advanced) {
    const quando = day.advanced.doneOn.map(formatDiaSemanaData).join(' e ')
    return { texto: `Adiantado: ${clientes(day.advanced.count)} feitos ${day.advanced.doneOn.length > 1 ? 'nos dias' : 'em'} ${quando}`, tom: 'feito' as const }
  }
  if (day.clients.length === 0) {
    if (day.alreadyToday > 0) return { texto: 'Os clientes deste dia já estão no seu roteiro de hoje', tom: 'neutro' as const }
    return { texto: 'Sem clientes no roteiro', tom: 'neutro' as const }
  }
  return null
}

/**
 * Adiantar o roteiro: o promotor escolhe um ou mais dos próximos 7 dias e explica o motivo; o pedido vai ao supervisor.
 * Aprovado (tudo ou só alguns dias), os clientes dos dias liberados entram no fim da lista de hoje. Dias já adiantados aparecem como feitos, e o dia com
 * pedido aguardando não pode ser pedido de novo. Mesmo visual do pedido de liberação: os cards de escolha, o motivo e o
 * envio na barra fixa de baixo.
 */
export default function AdiantarDia() {
  const router = useRouter()
  const { reduzido } = useMovimento()
  const { reload } = useDay()
  const query = useQuery(() => papi<AdvanceWindow>('/promotor/advance-days'))
  const [dates, setDates] = useState<string[]>([])
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const lugar = reduzido ? undefined : transicaoPasso

  const days = query.data?.days ?? []
  const escolhidos = days.filter((d) => dates.includes(d.date))
  const ok = escolhidos.length > 0 && reason.trim().length >= 3
  const alterna = (date: string) => setDates((atuais) => (atuais.includes(date) ? atuais.filter((d) => d !== date) : [...atuais, date]))
  const disponivel = (d: AdvanceDay) => d.clients.length > 0 && !d.pendingRequestId

  async function submit() {
    if (escolhidos.length === 0) return
    setBusy(true)
    setError(null)
    try {
      const loc = await getQuickLocation()
      await papi('/promotor/requests', {
        body: { type: 'ADIANTAR_DIA', payload: { dates: escolhidos.map((d) => d.date) }, reason: reason.trim(), latitude: loc?.latitude, longitude: loc?.longitude },
      })
      await reload()
      Alert.alert(
        'Pedido enviado',
        `Quando o supervisor aprovar, os clientes ${escolhidos.length === 1 ? `de ${escolhidos[0].label}` : `dos dias ${escolhidos.map((d) => d.label).join(' e ')}`} entram no fim da sua lista de hoje. Ele pode liberar todos ou só alguns dos dias. Você será avisado aqui quando ele responder.`,
        [{ text: 'OK', onPress: () => router.back() }],
      )
    } catch (e) {
      setError(errorMessage(e))
      void query.reload()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen
      refreshing={query.refreshing}
      onRefresh={query.refresh}
      footer={
        <BarraFixa>
          <Button
            title={escolhidos.length > 1 ? `Enviar pedido de ${escolhidos.length} dias` : 'Enviar pedido ao supervisor'}
            icone="paper-plane-outline"
            onPress={submit}
            loading={busy}
            disabled={!ok}
            missing={escolhidos.length === 0 ? 'Escolha os dias que quer adiantar' : 'Explique o motivo do pedido'}
          />
        </BarraFixa>
      }
    >
      <CartaoItem
        icone="play-forward-outline"
        titulo="Adiantar o roteiro"
        descricao="Escolha um ou mais dias. Com a aprovação do supervisor, os clientes dos dias liberados entram no fim da sua lista de hoje. No dia deles, aparecem como feitos. Os que você não atender hoje voltam para o dia deles."
      />

      <Animated.View layout={lugar} style={estilos.bloco}>
        <CabecalhoSecao titulo="Quais dias" contador={query.data ? `próximos ${query.data.daysAhead} dias` : undefined} />
        {query.loading && !query.data ? <Carregando texto="Buscando os próximos dias do roteiro..." linhas={4} /> : null}
        {query.error && !query.data ? <ErroCarregar title="Não foi possível carregar os dias" text={query.error} onRetry={query.refresh} compacto /> : null}
        {days.map((d) => {
          const livre = disponivel(d)
          const status = statusDe(d)
          const jaHoje = d.alreadyToday > 0 ? `${clientes(d.alreadyToday)} deste dia já ${d.alreadyToday === 1 ? 'está' : 'estão'} no seu roteiro de hoje e ${d.alreadyToday === 1 ? 'fica' : 'ficam'} no dia.` : null
          return (
            <CartaoItem
              key={d.date}
              icone={d.advanced && !livre ? 'checkmark' : 'calendar-outline'}
              tomIcone={d.advanced && !livre ? 'verde' : livre ? 'azul' : 'neutro'}
              titulo={maiuscula(d.label)}
              valor={d.clients.length > 0 ? clientes(d.clients.length) : null}
              descricao={d.clients.length > 0 ? [nomes(d), jaHoje].filter(Boolean).join('\n') : null}
              status={status}
              selecionado={livre ? dates.includes(d.date) : undefined}
              onPress={livre ? () => alterna(d.date) : undefined}
              rotulo={`${maiuscula(d.label)}, ${clientes(d.clients.length)}`}
            />
          )
        })}
      </Animated.View>

      <Animated.View layout={lugar} style={estilos.bloco}>
        <CabecalhoSecao titulo="Motivo do pedido" />
        <Field
          accessibilityLabel="Motivo do pedido"
          value={reason}
          onChangeText={setReason}
          multiline
          placeholder="Explique ao supervisor por que quer adiantar"
        />
        {error ? <Banner tone="danger" text={error} /> : null}
      </Animated.View>
    </Screen>
  )
}

const estilos = StyleSheet.create({
  bloco: { gap: space.sm },
})
