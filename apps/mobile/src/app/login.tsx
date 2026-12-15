import { Redirect } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import { Banner, Button, Field, styles as ui, TextAction } from '@/components/ui'
import { FIM, MarcaAnimada, montarCena, useEstiloFolha } from '@/features/AberturaLogin'
import { esconderAbertura } from '@/lib/abertura'
import { errorMessage } from '@/lib/api'
import { homeFor, useAuth } from '@/lib/auth'
import { apiUrl, defaultApiUrl, normalizeUrl, saveApiUrl } from '@/lib/config'
import { sentir, useMovimento } from '@/lib/motion'
import { colors, radius, space, type } from '@/lib/theme'

const nunca = { reduceMotion: ReduceMotion.Never }

export default function Login() {
  const { status, user, login } = useAuth()
  const insets = useSafeAreaInsets()
  const { reduzido } = useMovimento()
  const [loginName, setLoginName] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [server, setServer] = useState(apiUrl())
  const [editingServer, setEditingServer] = useState(false)
  const [serverStatus, setServerStatus] = useState<{ ok: boolean; text: string } | null>(null)

  // Abertura: tamanho da tela (medido uma vez), relógio da animação e se os campos já podem ser usados
  const [tela, setTela] = useState<{ w: number; h: number } | null>(null)
  const [pronto, setPronto] = useState(false)
  const t = useSharedValue(0)
  const visivel = useSharedValue(1)
  const tremida = useSharedValue(0)
  const iniciou = useRef(false)
  const cena = useMemo(() => (tela ? montarCena(tela.w, tela.h, insets.top) : null), [tela, insets.top])
  const estiloFolha = useEstiloFolha(t, cena)
  const estiloTudo = useAnimatedStyle(() => ({ opacity: visivel.get() }))
  const estiloForm = useAnimatedStyle(() => ({ transform: [{ translateX: tremida.get() }] }))

  const liberar = useCallback(() => setPronto(true), [])

  useEffect(() => {
    if (!cena || iniciou.current) return
    iniciou.current = true
    // Dois quadros para o primeiro desenho da etiqueta estar na tela antes de a imagem fixa sair
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        void esconderAbertura().then(() => {
          if (reduzido) {
            // Sem movimento: a etiqueta some e o login pronto aparece, só com opacidade
            visivel.set(
              withSequence(
                withTiming(0, { duration: 150, ...nunca }),
                withTiming(1, { duration: 200, ...nunca }, (ok) => {
                  if (ok) scheduleOnRN(liberar)
                }),
              ),
            )
            t.set(withDelay(150, withTiming(FIM, { duration: 0, ...nunca }), ReduceMotion.Never))
            return
          }
          t.set(
            withTiming(FIM, { duration: FIM, easing: Easing.linear, ...nunca }, (ok) => {
              if (ok) scheduleOnRN(liberar)
            }),
          )
        })
      }),
    )
  }, [cena, reduzido, t, visivel, liberar])

  /** Um toque durante a abertura vai direto para o login pronto. */
  const pular = useCallback(() => {
    cancelAnimation(t)
    cancelAnimation(visivel)
    t.set(FIM)
    visivel.set(1)
    setPronto(true)
  }, [t, visivel])

  // Enquanto confere a sessão, o mesmo marinho da imagem fixa (que ainda está por cima)
  if (status === 'loading') return <View style={estilos.raiz} />
  if (user) return <Redirect href={homeFor(user.role)} />

  async function submit() {
    setError(null)
    setBusy(true)
    try {
      if (normalizeUrl(server) !== apiUrl()) await saveApiUrl(server)
      await login(loginName, password)
    } catch (e) {
      setError(errorMessage(e))
      sentir.erro()
      // Erro: o formulário dá uma tremida curta (4 dp, 3 vaivéns, 300 ms), além da faixa vermelha
      if (!reduzido) {
        const passo = (v: number) => withTiming(v, { duration: 50, easing: Easing.linear, ...nunca })
        tremida.set(withSequence(passo(-4), passo(4), passo(-4), passo(4), passo(-2), passo(0)))
      }
    } finally {
      setBusy(false)
    }
  }

  async function testServer() {
    const url = normalizeUrl(server)
    setServerStatus(null)
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 8000)
      const res = await fetch(`${url}/health`, { signal: controller.signal })
      clearTimeout(timer)
      if (!res.ok) throw new Error()
      await saveApiUrl(url)
      setServer(url)
      setServerStatus({ ok: true, text: 'Servidor encontrado e salvo.' })
    } catch {
      setServerStatus({ ok: false, text: `Não consegui falar com ${url}. Confira o endereço e se o celular está na mesma rede.` })
    }
  }

  return (
    <View
      style={estilos.raiz}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout
        if (!tela) setTela({ w: width, h: height })
      }}
    >
      <StatusBar style="light" />
      {cena ? (
        <Animated.View style={[StyleSheet.absoluteFill, estiloTudo]}>
          <MarcaAnimada t={t} cena={cena} />
          <Animated.View style={[estilos.folha, { top: cena.folha }, estiloFolha]}>
            <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
              <ScrollView
                contentContainerStyle={{
                  paddingHorizontal: cena.margem,
                  paddingTop: space.xl + space.xs,
                  paddingBottom: insets.bottom + space.xl,
                  gap: space.lg,
                }}
                keyboardShouldPersistTaps="handled"
              >
                <Text style={type.titulo} accessibilityRole="header">
                  Entrar
                </Text>
                <Animated.View style={[{ gap: space.lg }, estiloForm]}>
                  <Field label="Login" value={loginName} onChangeText={setLoginName} autoCapitalize="none" autoCorrect={false} placeholder="seu.login" returnKeyType="next" />
                  <Field label="Senha" value={password} onChangeText={setPassword} secureTextEntry placeholder="••••••" returnKeyType="go" onSubmitEditing={submit} />
                  {error ? <Banner tone="danger" text={error} /> : null}
                  <Button title="Entrar →" onPress={submit} loading={busy} disabled={!loginName.trim() || !password} missing="Preencha o login e a senha" />
                </Animated.View>

                <View style={{ marginTop: space.sm, gap: space.xs }}>
                  <Text style={ui.muted}>
                    Servidor: <Text style={{ color: colors.texto }}>{apiUrl()}</Text>
                  </Text>
                  <TextAction title={editingServer ? 'Fechar' : 'Alterar servidor'} onPress={() => setEditingServer((v) => !v)} style={{ alignSelf: 'flex-start' }} />
                  {editingServer ? (
                    <View style={{ gap: space.sm }}>
                      <Field value={server} onChangeText={setServer} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="http://192.168.0.10:3333" hint={`Padrão: ${defaultApiUrl()}`} />
                      <Button title="Testar e salvar" variant="secondary" small onPress={testServer} />
                      {serverStatus ? <Banner tone={serverStatus.ok ? 'success' : 'danger'} text={serverStatus.text} /> : null}
                    </View>
                  ) : null}
                </View>
              </ScrollView>
            </KeyboardAvoidingView>
          </Animated.View>
        </Animated.View>
      ) : null}
      {/* Durante a abertura, um toque em qualquer lugar pula para o login pronto */}
      {!pronto ? (
        <Pressable style={StyleSheet.absoluteFill} onPress={pular} accessibilityRole="button" accessibilityLabel="Pular a abertura" />
      ) : null}
    </View>
  )
}

const estilos = StyleSheet.create({
  raiz: { flex: 1, backgroundColor: colors.marinho },
  folha: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.fundo,
    borderTopLeftRadius: radius.login,
    borderTopRightRadius: radius.login,
  },
})
