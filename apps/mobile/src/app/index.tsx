import { Redirect } from 'expo-router'
import { View } from 'react-native'
import { homeFor, useAuth } from '@/lib/auth'
import { colors } from '@/lib/theme'

export default function Index() {
  const { status, user } = useAuth()
  // Enquanto confere a sessão, o mesmo marinho da imagem fixa (que ainda está por cima)
  if (status === 'loading') return <View style={{ flex: 1, backgroundColor: colors.marinho }} />
  if (!user) return <Redirect href="/login" />
  return <Redirect href={homeFor(user.role)} />
}
