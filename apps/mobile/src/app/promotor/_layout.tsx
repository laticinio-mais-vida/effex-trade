import { Redirect, Stack } from 'expo-router'
import { useEffect } from 'react'
import { stackOptions, useStackAnimation } from '@/components/navigation'
import { LoadingView } from '@/components/ui'
import { DayProvider } from '@/features/promotor/DayContext'
import { LateJustificationGate } from '@/features/promotor/LateJustificationGate'
import { TimingPrompt } from '@/features/promotor/TimingPrompt'
import { useAuth } from '@/lib/auth'
import { ensureNotifications } from '@/lib/timing'

export default function PromotorLayout() {
  const { status, user } = useAuth()
  const animation = useStackAnimation()
  // Pede a permissão de notificações logo na entrada, para o aviso de tempo funcionar com o app minimizado
  useEffect(() => {
    if (user?.role === 'PROMOTOR') void ensureNotifications()
  }, [user?.role])
  if (status === 'loading') return <LoadingView />
  if (!user) return <Redirect href="/login" />
  if (user.role !== 'PROMOTOR') return <Redirect href="/" />

  return (
    <DayProvider>
      <Stack
        screenOptions={{ ...stackOptions, animation }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        {/* Atendimento: sem cabeçalho, o voltar e o título ficam no topo marinho da própria tela */}
        <Stack.Screen name="visita/[id]" options={{ title: 'Atendimento', headerShown: false }} />
        <Stack.Screen name="adicionar" options={{ title: 'Incluir cliente extra' }} />
        <Stack.Screen name="pedido" options={{ title: 'Pedir liberação' }} />
        <Stack.Screen name="ordem" options={{ title: 'Alterar ordem' }} />
        <Stack.Screen name="encerrar" options={{ title: 'Encerrar roteiro' }} />
        <Stack.Screen name="adiantar" options={{ title: 'Adiantar um dia' }} />
      </Stack>
      <TimingPrompt />
      {/* Cliente de dia anterior sem justificativa: tela cheia por cima de tudo, até o promotor justificar */}
      <LateJustificationGate />
    </DayProvider>
  )
}
