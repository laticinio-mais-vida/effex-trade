import { Redirect, Stack } from 'expo-router'
import { stackOptions, useStackAnimation } from '@/components/navigation'
import { LoadingView } from '@/components/ui'
import { useAuth } from '@/lib/auth'

export default function SupervisorLayout() {
  const { status, user } = useAuth()
  const animation = useStackAnimation()
  if (status === 'loading') return <LoadingView />
  if (!user) return <Redirect href="/login" />
  if (user.role !== 'SUPERVISOR' && user.role !== 'ADMIN') return <Redirect href="/" />

  return (
    <Stack
      screenOptions={{ ...stackOptions, animation }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      {/* O Dia do promotor desenha o próprio topo marinho (com o nome e o andamento do dia) */}
      <Stack.Screen name="promotor/[id]" options={{ title: 'Dia do promotor', headerShown: false }} />
      {/* O Trajeto do dia também: o topo marinho leva o total do dia */}
      <Stack.Screen name="trajeto/[id]" options={{ title: 'Trajeto do dia', headerShown: false }} />
      {/* Cerca, ordem e almoço do roteiro fixo: o mesmo topo marinho, com o nome do promotor */}
      <Stack.Screen name="roteiro/[id]" options={{ title: 'Cerca, ordem e almoço', headerShown: false }} />
    </Stack>
  )
}
