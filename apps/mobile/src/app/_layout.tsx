// Define a tarefa de localização em segundo plano assim que o app (ou o processo headless) inicia.
import '@/lib/tracking'
import { useFonts } from 'expo-font'
import { Stack, ThemeProvider } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { navigationTheme, useStackAnimation } from '@/components/navigation'
import { ApkUpdatePrompt } from '@/features/ApkUpdate'
import { esconderAbertura } from '@/lib/abertura'
import { AuthProvider, useAuth } from '@/lib/auth'
import { MovimentoProvider } from '@/lib/motion'
import { colors, fonts } from '@/lib/theme'
import { setupTimeNotifications } from '@/lib/timing'
import { AutoUpdates } from '@/lib/updates'

// Avisos de tempo acima do normal aparecem também com o app aberto
setupTimeNotifications()

// A imagem fixa do Android fica até o destino estar pronto (fonte carregada e sessão conferida): ver @/lib/abertura
SplashScreen.preventAutoHideAsync().catch(() => {})

export default function RootLayout() {
  // Public Sans: vai junto com a atualização (arquivos em assets/fonts), sem precisar de APK novo
  const [loaded, error] = useFonts({
    [fonts.regular]: require('../../assets/fonts/PublicSans_400Regular.ttf'),
    [fonts.semibold]: require('../../assets/fonts/PublicSans_600SemiBold.ttf'),
    [fonts.bold]: require('../../assets/fonts/PublicSans_700Bold.ttf'),
    [fonts.boldItalic]: require('../../assets/fonts/PublicSans_700Bold_Italic.ttf'),
  })
  // Se a fonte falhar, o app abre com a letra do sistema em vez de ficar parado na abertura
  const ready = loaded || !!error
  // Quem tira a imagem fixa é o destino: o login, no primeiro quadro da abertura, ou o RootStack, quando há sessão.
  // Isto é só a garantia de que ela nunca fica presa
  useEffect(() => {
    if (!ready) return
    const garantia = setTimeout(() => void esconderAbertura(), 4000)
    return () => clearTimeout(garantia)
  }, [ready])
  if (!ready) return null

  return (
    // Gestos (arrastar a folha para fechar) só funcionam dentro desta raiz
    <GestureHandlerRootView style={{ flex: 1 }}>
      <MovimentoProvider>
        <SafeAreaProvider>
          <ThemeProvider value={navigationTheme}>
            <AuthProvider>
              {/* Toda tela tem o topo marinho: ícones claros na barra do sistema */}
              <StatusBar style="light" />
              <AutoUpdates />
              <ApkUpdatePrompt />
              <RootStack />
            </AuthProvider>
          </ThemeProvider>
        </SafeAreaProvider>
      </MovimentoProvider>
    </GestureHandlerRootView>
  )
}

/** Login e módulos (promotor, supervisor, vendedor): à parte para ler o movimento reduzido. */
function RootStack() {
  const animation = useStackAnimation()
  const { status } = useAuth()
  // Com sessão, o app vai direto para o módulo (ou para a tela da notificação), sem a abertura: a imagem fixa sai aqui
  useEffect(() => {
    if (status === 'signedIn') void esconderAbertura()
  }, [status])
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.fundo }, animation }}>
      {/* O login entra sem a animação da pilha: o primeiro quadro dele tem de casar com a imagem fixa do Android */}
      <Stack.Screen name="login" options={{ animation: 'none', contentStyle: { backgroundColor: colors.marinho } }} />
    </Stack>
  )
}
