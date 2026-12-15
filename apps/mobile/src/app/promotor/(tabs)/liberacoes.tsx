import { useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { Alert } from 'react-native'
import Animated from 'react-native-reanimated'
import { CabecalhoSecao, EmptyState, ErrorView, LoadingView, Screen, TextAction } from '@/components/ui'
import { useDay } from '@/features/promotor/DayContext'
import { RequestCard } from '@/features/RequestCard'
import { errorMessage } from '@/lib/api'
import { transicaoPasso, useCascataLista, useMovimento } from '@/lib/motion'
import { papi } from '@/lib/offline/promotor'

/**
 * Liberações: os pedidos de hoje ao supervisor (a tela atualiza sozinha enquanto houver pedido aguardando). O contador
 * do bloco fica âmbar enquanto houver pedido aguardando.
 *
 * Movimento: na primeira abertura da sessão, os primeiros pedidos sobem um a um. Quando um pedido muda de altura
 * (cancelado, decidido), os de baixo acompanham.
 */
export default function MinhasLiberacoes() {
  const { requests, loading, error, refreshing, refresh, reload } = useDay()
  const { reduzido } = useMovimento()
  const [cancelling, setCancelling] = useState<string | null>(null)
  const entrada = useCascataLista('promotor-liberacoes', !loading)

  useFocusEffect(
    useCallback(() => {
      void reload()
    }, [reload]),
  )

  if (loading && requests.length === 0) return <LoadingView />
  if (error && requests.length === 0) return <ErrorView message={error} onRetry={refresh} />

  async function cancel(id: string) {
    setCancelling(id)
    try {
      await papi(`/promotor/requests/${id}/cancel`, { method: 'POST' })
      await reload()
    } catch (e) {
      Alert.alert('Não foi possível cancelar', errorMessage(e))
    } finally {
      setCancelling(null)
    }
  }

  const aguardando = requests.filter((r) => r.status === 'PENDENTE').length
  const lugar = reduzido ? undefined : transicaoPasso

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      {requests.length === 0 ? (
        <EmptyState icone="key-outline" title="Nenhum pedido hoje" text="Peça liberação pela tela do atendimento quando precisar." />
      ) : (
        <CabecalhoSecao
          semLinha
          titulo="Pedidos de hoje"
          contador={aguardando > 0 ? `${aguardando} aguardando` : String(requests.length)}
          tom={aguardando > 0 ? 'pendente' : 'neutro'}
        />
      )}
      {requests.map((r, i) => (
        // Fora: acompanha quando o pedido de cima muda de altura. Dentro: a cascata da primeira abertura.
        <Animated.View key={r.id} layout={lugar}>
          <Animated.View style={entrada(i)}>
            <RequestCard
              request={r}
              actions={
                r.status === 'PENDENTE' ? (
                  <TextAction title={cancelling === r.id ? 'Cancelando...' : 'Cancelar pedido'} disabled={cancelling === r.id} onPress={() => cancel(r.id)} />
                ) : null
              }
            />
          </Animated.View>
        </Animated.View>
      ))}
    </Screen>
  )
}
