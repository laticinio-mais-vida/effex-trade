import Ionicons from '@expo/vector-icons/Ionicons'
import { Image } from 'expo-image'
import { usePathname, useRouter } from 'expo-router'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react'
import {
  ActivityIndicator,
  type LayoutChangeEvent,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type TextProps,
  type ViewStyle,
} from 'react-native'
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler'
import Animated, {
  cancelAnimation,
  type CSSAnimationProperties,
  type CSSTransitionProperties,
  Extrapolation,
  interpolate,
  LayoutAnimationConfig,
  ReduceMotion,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useScrollOffset,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
  type AnimatedRef,
  type SharedValue,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Path, Rect } from 'react-native-svg'
import { scheduleOnRN } from 'react-native-worklets'
import { etiqueta } from '@/components/marca'
import { resolveUrl } from '@/lib/config'
import { formatDate as formatarData } from '@/lib/format'
import {
  curvasCss,
  elastico,
  entradaAviso,
  entradaAvisoRapido,
  entradaCheck,
  entradaFade,
  entradaRotulo,
  entradaSurgir,
  entradaTroca,
  projetar,
  saidaAvisoRapido,
  saidaFade,
  saidaRotulo,
  saidaTroca,
  sentir,
  tempo,
  transicaoPasso,
  useMovimento,
} from '@/lib/motion'
import { useOutbox } from '@/lib/offline/outbox'
import {
  borders,
  colors,
  coresStatus,
  elevated,
  fonts,
  motion,
  radius,
  sizes,
  space,
  tabular,
  tones,
  tonsIcone,
  type,
  type Tone,
  type TomIcone,
  type TomStatus,
} from '@/lib/theme'

// Componentes da base comum (briefing, seção 6). As telas montam com eles; cor, fonte, medida e movimento vêm de
// @/lib/theme (o movimento, também de @/lib/motion).

// Transições de estado (sem gesto): o Reanimated anima a mudança do estilo, como uma transição CSS.
type Transicao = CSSTransitionProperties<ViewStyle>
const transicaoToque: Transicao = {
  transitionProperty: 'transform',
  transitionDuration: motion.duracao.toque,
  transitionTimingFunction: curvasCss.saida,
}
// Botão: o toque e, ao habilitar ou desabilitar, a cor de fundo e da borda (cor usa "ease")
const transicaoToqueECor: Transicao = {
  transitionProperty: ['transform', 'backgroundColor', 'borderColor'],
  transitionDuration: [motion.duracao.toque, motion.duracao.rapida, motion.duracao.rapida],
  transitionTimingFunction: [curvasCss.saida, 'ease', 'ease'],
}
// Movimento reduzido: só a cor
const transicaoCor: Transicao = {
  transitionProperty: ['backgroundColor', 'borderColor'],
  transitionDuration: motion.duracao.rapida,
  transitionTimingFunction: 'ease',
}
const transicaoCorTexto: CSSTransitionProperties<TextStyle> = { transitionProperty: 'color', transitionDuration: motion.duracao.rapida, transitionTimingFunction: 'ease' }
const transicaoCaixa: Transicao = { ...transicaoCor, transitionDuration: motion.duracao.toque }
// Card padrão: a altura acompanha a troca de conteúdo (a mesma dos passos) e a borda fica vermelha em 200 ms
const transicaoItem = transicaoPasso
const transicaoBordaItem: Transicao = { transitionProperty: 'borderColor', transitionDuration: motion.duracao.padrao, transitionTimingFunction: 'ease' }
const transicaoSeletor: Transicao = {
  transitionProperty: 'transform',
  transitionDuration: motion.duracao.padrao,
  transitionTimingFunction: curvasCss.movimento,
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)

/**
 * Tocável com retorno de pressionar: encolhe um pouco já no toque (não no soltar), em 120 ms. Com movimento reduzido
 * volta a ser a opacidade de antes. `ativo` falso (desabilitado, carregando): sem retorno. `cores`: a cor de fundo e
 * da borda também mudam com transição.
 */
export function Pressavel({
  escala = motion.escala.toque,
  ativo = true,
  cores,
  style,
  onPressIn,
  onPressOut,
  ...props
}: Omit<PressableProps, 'style'> & { escala?: number; ativo?: boolean; cores?: boolean; style?: StyleProp<ViewStyle> }) {
  const { reduzido } = useMovimento()
  const [pressed, setPressed] = useState(false)
  const on = pressed && ativo
  const feedback = reduzido
    ? [cores && transicaoCor, on && styles.pressed]
    : [cores ? transicaoToqueECor : transicaoToque, { transform: [{ scale: on ? escala : 1 }] }]
  return (
    <AnimatedPressable
      {...props}
      onPressIn={(e) => {
        setPressed(true)
        onPressIn?.(e)
      }}
      onPressOut={(e) => {
        setPressed(false)
        onPressOut?.(e)
      }}
      style={[style, ...feedback]}
    />
  )
}

const hhmm = (iso: string) => {
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
const records = (n: number) => `${n} ${n === 1 ? 'registro' : 'registros'}`
/** "às 14:32" ou, se não foi hoje, "em 12/12 às 14:32" */
const savedWhen = (iso: string) => {
  const d = new Date(iso)
  const today = new Date().toDateString() === d.toDateString()
  return today ? `às ${hhmm(iso)}` : `em ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} às ${hhmm(iso)}`
}

/**
 * Faixa do modo offline, no alto de toda tela: aparece quando o app está sem internet, quando há registros guardados no
 * celular esperando envio ou quando o servidor não aceitou algum. Tocar abre a tela Envios pendentes. Com internet e
 * tudo enviado, não aparece (só o "Tudo enviado", por um minuto depois que a fila esvazia). É o Banner do app: entra
 * com a animação de aviso, e o toque tem o mesmo retorno dos outros botões (Pressavel).
 */
export function SyncStrip() {
  const { pending, refused, sending, online, lastSentAt, savedAt } = useOutbox()
  const router = useRouter()
  const pathname = usePathname()
  const justSent = !!lastSentAt && Date.now() - new Date(lastSentAt).getTime() < 60_000
  let text: string | null = null
  let tone: 'info' | 'warning' | 'danger' | 'success' = 'info'
  if (refused > 0) {
    text = `${records(refused)} ${refused === 1 ? 'não foi aceito' : 'não foram aceitos'} pelo servidor. Toque para ver.`
    tone = 'danger'
  } else if (pending > 0) {
    text = online ? `${sending ? 'Enviando' : 'Aguardando envio'}: ${records(pending)}` : `Sem internet · ${records(pending)} aguardando envio`
    tone = online ? 'info' : 'warning'
  } else if (!online) {
    text = savedAt ? `Sem internet: mostrando os dados baixados ${savedWhen(savedAt)}.` : 'Sem internet: o app mostra o que já estava guardado no celular.'
    tone = 'warning'
  } else if (justSent) {
    text = `Tudo enviado às ${hhmm(lastSentAt!)}`
    tone = 'success'
  }
  if (!text || pathname === '/envios') return null
  return (
    <Pressavel accessibilityRole="button" accessibilityLabel={`${text} Abre os envios pendentes.`} onPress={() => router.push('/envios')}>
      <Banner text={text} tone={tone} />
    </Pressavel>
  )
}

export function Screen({
  children,
  refreshing,
  onRefresh,
  padded = true,
  footer,
  rolagemRef,
}: {
  children: ReactNode
  refreshing?: boolean
  onRefresh?: () => void
  padded?: boolean
  footer?: ReactNode
  /** Ref da rolagem da tela, para quem precisa rolar sozinho (ex.: a lista de arrastar chegando perto da borda) */
  rolagemRef?: AnimatedRef<Animated.ScrollView>
}) {
  const rolagemInterna = useAnimatedRef<Animated.ScrollView>()
  const rolagem = rolagemRef ?? rolagemInterna
  const deslocamento = useScrollOffset(rolagem)
  const area = useRef<ComponentRef<typeof View>>(null)
  const [folga, setFolga] = useState(0)

  // Android, tela inteira (edge-to-edge): a tela não encolhe com o teclado, e ele cobria o campo que se escreve.
  // Quando o teclado abre, a lista ganha uma folga do tamanho do que ele cobre e rola até o campo em foco.
  // Se o sistema já encolheu a tela, não há o que cobrir e só a rolagem até o campo acontece.
  useEffect(() => {
    if (Platform.OS !== 'android') return
    let espera: ReturnType<typeof setTimeout> | undefined
    const abre = Keyboard.addListener('keyboardDidShow', (e) => {
      const tecladoY = e.endCoordinates.screenY
      area.current?.measureInWindow((_x, y, _w, altura) => {
        const cobre = Math.max(0, Math.round(y + altura - tecladoY))
        setFolga(cobre)
        const campo = TextInput.State.currentlyFocusedInput?.()
        if (!campo) return
        // Espera a folga entrar na lista (próximo quadro) para a rolagem poder chegar ao campo
        espera = setTimeout(() => {
          campo.measureInWindow((_cx, campoY, _cw, campoAltura) => {
            const visivelAte = Math.min(y + altura, tecladoY) - space.md
            const sobra = campoY + campoAltura - visivelAte
            if (sobra > 0) rolagem.current?.scrollTo({ y: deslocamento.get() + sobra, animated: true })
          })
        }, 80)
      })
    })
    const fecha = Keyboard.addListener('keyboardDidHide', () => setFolga(0))
    return () => {
      if (espera) clearTimeout(espera)
      abre.remove()
      fecha.remove()
    }
  }, [rolagem, deslocamento])

  return (
    <View ref={area} style={{ flex: 1, backgroundColor: colors.fundo }}>
      <Animated.ScrollView
        ref={rolagem}
        scrollEventThrottle={16}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[padded && { padding: space.lg, gap: space.sm }, { paddingBottom: space.xxl + space.sm + folga }]}
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} colors={[colors.marinho]} /> : undefined}
      >
        {/* A faixa do modo offline fica fora do skipEntering: quando a internet cai depois de a tela abrir, ela entra animando */}
        {padded ? <SyncStrip /> : null}
        {/* O que já está na tela quando ela abre não anima; só o que surge depois (ex.: um aviso novo) */}
        <LayoutAnimationConfig skipEntering>{children}</LayoutAnimationConfig>
      </Animated.ScrollView>
      {footer}
    </View>
  )
}

/** Destaque do cartão: o próximo cliente (borda marinho) ou o atendimento aberto (borda azul). */
export type CardVariant = 'normal' | 'proximo' | 'emAtendimento'

/** Cartão: branco, borda fina, sem sombra. */
export function Card({
  children,
  style,
  onPress,
  variant = 'normal',
}: {
  children: ReactNode
  style?: StyleProp<ViewStyle>
  onPress?: () => void
  variant?: CardVariant
}) {
  const highlight = variant === 'proximo' ? styles.cardProximo : variant === 'emAtendimento' ? styles.cardEmAtendimento : null
  if (onPress) {
    return (
      <Pressavel accessibilityRole="button" onPress={onPress} escala={motion.escala.cartao} style={[styles.card, highlight, style]}>
        {children}
      </Pressavel>
    )
  }
  return <View style={[styles.card, highlight, style]}>{children}</View>
}

/**
 * primary: ação principal (marinho cheio), uma por tela ou passo. secondary: fundo branco com borda marinho.
 * approve/reject: decisões, na cor do resultado. negativa: o lado negativo do par de decisão, suave (fundo branco,
 * texto vermelho, borda vermelha clara). exit: ação rara destrutiva (Sair). text: ação de texto.
 * Os nomes antigos continuam valendo: success = approve, danger = reject, ghost = text.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'approve' | 'reject' | 'negativa' | 'exit' | 'text' | 'success' | 'danger' | 'ghost'

const buttonPalette: Record<'primary' | 'secondary' | 'approve' | 'reject' | 'negativa' | 'exit', { bg: string; fg: string; border: string; borderWidth: number }> = {
  primary: { bg: colors.marinho, fg: colors.branco, border: colors.marinho, borderWidth: 0 },
  secondary: { bg: colors.superficie, fg: colors.marinho, border: colors.marinho, borderWidth: borders.botao },
  approve: { bg: colors.feito, fg: colors.branco, border: colors.feito, borderWidth: 0 },
  reject: { bg: colors.naoFeito, fg: colors.branco, border: colors.naoFeito, borderWidth: 0 },
  negativa: { bg: colors.superficie, fg: colors.naoFeito, border: colors.naoFeitoBorda, borderWidth: borders.campo },
  exit: { bg: colors.superficie, fg: colors.naoFeito, border: colors.naoFeito, borderWidth: borders.botao },
}

function normalizeVariant(variant: ButtonVariant) {
  if (variant === 'success') return 'approve'
  if (variant === 'danger') return 'reject'
  if (variant === 'ghost') return 'text'
  return variant
}

/**
 * Rótulo do botão. Quando o texto muda (passo seguinte, "Enviando..."), o novo entra em fade por cima do antigo. Ao
 * abrir a tela e ao sumir o botão não anima. Com ícone, o ícone troca junto com o texto.
 */
function ButtonLabel({
  title,
  color,
  hidden,
  icone,
  iconeDepois,
}: {
  title: string
  color: string
  hidden: boolean
  icone?: keyof typeof Ionicons.glyphMap
  iconeDepois?: boolean
}) {
  const marca = icone ? <Ionicons name={icone} size={sizes.iconeComTexto} color={color} /> : null
  return (
    <LayoutAnimationConfig skipEntering skipExiting>
      {icone ? (
        <Animated.View key={title} entering={entradaRotulo} exiting={saidaRotulo} style={[styles.buttonLabelRow, hidden && styles.hidden]}>
          {iconeDepois ? null : marca}
          <Text style={[styles.buttonText, styles.buttonTextShrink, { color }]} numberOfLines={2}>
            {title}
          </Text>
          {iconeDepois ? marca : null}
        </Animated.View>
      ) : (
        <Animated.Text
          key={title}
          entering={entradaRotulo}
          exiting={saidaRotulo}
          style={[styles.buttonText, transicaoCorTexto, { color }, hidden && styles.hidden]}
          numberOfLines={2}
        >
          {title}
        </Animated.Text>
      )}
    </LayoutAnimationConfig>
  )
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  loading,
  disabled,
  missing,
  small,
  icone,
  iconeDepois,
  style,
}: {
  title: string
  onPress: () => void
  variant?: ButtonVariant
  loading?: boolean
  disabled?: boolean
  /** Desabilitado: linha abaixo do botão dizendo o que falta (ex.: "Escreva pelo menos 10 caracteres") */
  missing?: string | null
  /** Menos espaço nas laterais; a altura de toque continua 48 */
  small?: boolean
  /** Ícone antes do rótulo (barra fixa do Atendimento) */
  icone?: keyof typeof Ionicons.glyphMap
  /** O ícone vai depois do rótulo (a seta → das atividades extras) */
  iconeDepois?: boolean
  style?: StyleProp<ViewStyle>
}) {
  const kind = normalizeVariant(variant)
  if (kind === 'text') return <TextAction title={title} onPress={onPress} disabled={disabled || loading} style={style} />
  const p = buttonPalette[kind]
  const blocked = !!disabled && !loading
  const fg = blocked ? colors.desabilitadoTexto : p.fg
  const button = (
    <Pressavel
      accessibilityRole="button"
      accessibilityState={{ disabled: blocked, busy: !!loading }}
      onPress={disabled || loading ? undefined : onPress}
      ativo={!disabled && !loading}
      cores
      style={[
        styles.button,
        small && styles.buttonSmall,
        { backgroundColor: p.bg, borderColor: p.border, borderWidth: p.borderWidth },
        blocked && styles.buttonDisabled,
        missing && blocked ? null : style,
      ]}
    >
      {/* Carregando: o texto fica invisível e o spinner por cima, para o botão não mudar de largura */}
      <ButtonLabel title={title} color={fg} hidden={!!loading} icone={icone} iconeDepois={iconeDepois} />
      {loading ? (
        <View style={styles.buttonSpinner} pointerEvents="none">
          <ActivityIndicator color={fg} />
        </View>
      ) : null}
    </Pressavel>
  )
  if (!(missing && blocked)) return button
  return (
    <View style={[{ gap: space.xs }, style]}>
      {button}
      <Text style={styles.muted}>{missing}</Text>
    </View>
  )
}

/** Ação de texto: marinho, SemiBold 15, com área de toque de 48dp. */
export function TextAction({ title, onPress, disabled, style }: { title: string; onPress: () => void; disabled?: boolean; style?: StyleProp<ViewStyle> }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      onPress={disabled ? undefined : onPress}
      style={({ pressed }) => [styles.textAction, pressed && !disabled && styles.pressed, style]}
    >
      <Text style={[type.acaoTexto, disabled && { color: colors.desabilitadoTexto }]}>{title}</Text>
    </Pressable>
  )
}

type DecisionButton = { title: string; onPress: () => void; loading?: boolean; disabled?: boolean }

/**
 * Par de decisão, lado a lado: a negativa à esquerda, suave (branca, texto vermelho), e a positiva à direita, marinho
 * cheio. `motivo`: os dois ficam bloqueados e o motivo aparece numa linha embaixo (ex.: "Carregue a foto para
 * conferir").
 */
export function DecisionPair({ negative, positive, motivo }: { negative: DecisionButton; positive: DecisionButton; motivo?: string | null }) {
  const par = (
    <View style={styles.pair}>
      <Button variant="negativa" {...negative} disabled={!!motivo || negative.disabled} style={styles.pairButton} />
      <Button variant="primary" {...positive} disabled={!!motivo || positive.disabled} style={styles.pairButton} />
    </View>
  )
  if (!motivo) return par
  return (
    <View style={{ gap: space.xs }}>
      {par}
      <Text style={styles.muted}>{motivo}</Text>
    </View>
  )
}

/**
 * Botão de contorno (Filtros, Selecionar, Tentar de novo): fundo branco, borda bege mais forte que a divisória e rótulo
 * marinho. `ativo` (há filtro ligado, o modo de seleção está ligado): a borda fica marinho e mais grossa. Tem 44 de
 * altura e 48 de toque. Não é a ação principal da tela.
 */
export function BotaoContorno({
  titulo,
  onPress,
  icone,
  ativo,
  loading,
  disabled,
  rotulo,
  style,
}: {
  titulo: string
  onPress: () => void
  icone?: keyof typeof Ionicons.glyphMap
  ativo?: boolean
  loading?: boolean
  disabled?: boolean
  /** Leitura para o leitor de tela, quando o rótulo sozinho não diz tudo ("Filtros, 2 ligados") */
  rotulo?: string
  style?: StyleProp<ViewStyle>
}) {
  const bloqueado = !!disabled && !loading
  const cor = bloqueado ? colors.desabilitadoTexto : colors.marinho
  return (
    <Pressavel
      accessibilityRole="button"
      accessibilityLabel={rotulo}
      accessibilityState={{ disabled: bloqueado, busy: !!loading }}
      onPress={disabled || loading ? undefined : onPress}
      ativo={!disabled && !loading}
      cores
      hitSlop={(sizes.toque - sizes.seletor) / 2}
      style={[styles.contorno, ativo && styles.contornoAtivo, bloqueado && styles.buttonDisabled, style]}
    >
      <View style={[styles.contornoLinha, loading && styles.hidden]}>
        {icone ? <Ionicons name={icone} size={sizes.iconeComTexto - space.xs / 2} color={cor} /> : null}
        <Animated.Text style={[type.botaoContorno, transicaoCorTexto, styles.encolhe, { color: cor }]}>{titulo}</Animated.Text>
      </View>
      {loading ? (
        <View style={styles.buttonSpinner} pointerEvents="none">
          <ActivityIndicator color={cor} />
        </View>
      ) : null}
    </Pressavel>
  )
}

/** Data de um filtro: um campo tocável (como os do formulário) que abre o calendário do Android (De, Até). */
export function CampoData({ rotulo, data, onPress }: { rotulo: string; data: string; onPress: () => void }) {
  return (
    <Pressavel
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${rotulo} ${formatarData(data)}`}
      escala={motion.escala.cartao}
      style={styles.campoData}
    >
      <Ionicons name="calendar-outline" size={sizes.iconeComTexto} color={colors.marinho} />
      <View style={styles.encolhe}>
        <Text style={type.sobretitulo}>{rotulo}</Text>
        <Text style={[type.textoForte, tabular]}>{formatarData(data)}</Text>
      </View>
    </Pressavel>
  )
}

/**
 * Campo de escolha (Mês, Promotor, Motivo): o rótulo em cima e, embaixo, a caixa do campo com o valor e a seta. O toque
 * abre a lista de opções (PickerSheet).
 */
export function CampoEscolha({ rotulo, valor, onPress }: { rotulo: string; valor: string; onPress: () => void }) {
  return (
    <View style={{ gap: space.xs }}>
      <Text style={styles.label}>{rotulo}</Text>
      <Pressavel
        accessibilityRole="button"
        accessibilityLabel={`${rotulo}: ${valor}`}
        escala={motion.escala.cartao}
        onPress={onPress}
        style={styles.campoEscolha}
      >
        <Text style={[type.texto, styles.encolhe, { flex: 1 }]}>{valor}</Text>
        <Ionicons name="chevron-down" size={sizes.iconeComTexto} color={colors.textoSecundario} />
      </Pressavel>
    </View>
  )
}

/**
 * Abas sublinhadas (Liberações | Justificativas | Contestações | Tempos): faixa branca com a linha de baixo, a ativa em
 * marinho Bold com o traço verde embaixo e as outras em cinza SemiBold. Trocar é seco, como trocar de aba: o traço muda
 * de lugar sem deslizar. Até três abas dividem a largura (o rótulo encolhe para caber com a letra grande); com mais, a
 * faixa rola de lado, cada aba do tamanho do seu nome, e a ativa vem para a vista ao ser escolhida.
 */
export function AbasSublinhadas<T extends string>({
  options,
  value,
  onChange,
}: {
  /**
   * contador: pendentes da parte, no âmbar do "Aguardando você", ao lado do nome (some no zero). total: quantos itens a
   * parte tem, em cinza e sem fundo ("Por dia 15").
   */
  options: { value: T; label: string; contador?: number; total?: number }[]
  value: T
  onChange: (v: T) => void
}) {
  const rolavel = options.length > 3
  const rolagem = useRef<ComponentRef<typeof ScrollView>>(null)
  const posicoes = useRef<Record<string, { x: number; w: number }>>({})
  const [largura, setLargura] = useState(0)
  // A aba escolhida (por toque ou de fora, ex.: um aviso que abre Tempos) vem para a vista, com folga para a vizinha
  useEffect(() => {
    if (!rolavel) return
    const p = posicoes.current[value]
    if (!p || !largura) return
    rolagem.current?.scrollTo({ x: Math.max(0, p.x + p.w / 2 - largura / 2), animated: true })
  }, [value, rolavel, largura])

  const abas = options.map((o) => {
    const on = o.value === value
    const contador = o.contador && o.contador > 0 ? String(o.contador) : null
    const leitura = [o.label, contador ? `${contador} ${o.contador === 1 ? 'pendente' : 'pendentes'}` : null, o.total != null ? String(o.total) : null].filter(Boolean).join(', ')
    return (
      <Pressable
        key={o.value}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        accessibilityLabel={leitura}
        onPress={() => onChange(o.value)}
        onLayout={rolavel ? (e: LayoutChangeEvent) => (posicoes.current[o.value] = { x: e.nativeEvent.layout.x, w: e.nativeEvent.layout.width }) : undefined}
        style={({ pressed }) => [rolavel ? styles.abaRolavel : styles.aba, pressed && !on && styles.pressed]}
      >
        <View style={styles.abaLinha}>
          {/* O nome encolhe (e não o número) quando a aba aperta: texto grande, telas estreitas */}
          <Text
            style={[type.aba, !rolavel && styles.encolhe, on ? styles.abaTextoAtivo : styles.abaTexto]}
            numberOfLines={1}
            adjustsFontSizeToFit={!rolavel}
            minimumFontScale={0.7}
          >
            {o.label}
          </Text>
          {o.total != null ? <Text style={[type.selo, tabular, styles.abaTotal]}>{o.total}</Text> : null}
          {/* O número troca em fade quando muda (uma decisão); ao abrir a tela, não anima */}
          <LayoutAnimationConfig skipEntering skipExiting>
            {contador ? (
              <Animated.View key={contador} entering={entradaRotulo} exiting={saidaRotulo} style={[styles.abaContador, { backgroundColor: corContador.pendente.bg }]}>
                <Text style={[type.selo, tabular, { color: corContador.pendente.color }]} numberOfLines={1}>
                  {contador}
                </Text>
              </Animated.View>
            ) : null}
          </LayoutAnimationConfig>
        </View>
        {on ? <View style={styles.abaIndicador} /> : null}
      </Pressable>
    )
  })

  if (!rolavel) {
    return (
      <View style={styles.abas} accessibilityRole="tablist">
        {abas}
      </View>
    )
  }
  return (
    <View style={styles.abas} onLayout={(e) => setLargura(e.nativeEvent.layout.width)}>
      <ScrollView
        ref={rolagem}
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityRole="tablist"
        contentContainerStyle={styles.abasRolagem}
      >
        {abas}
      </ScrollView>
    </View>
  )
}

/**
 * Selo: fundo suave, texto forte, sem bolinha. `tone` usa as cores de status; `marinho` é o selo cheio (ex.:
 * "Próximo"); `outline` é o contorno marinho (ex.: "Pode contestar"). color/bg avulsos continuam aceitos.
 */
export function Badge({
  label,
  tone,
  marinho,
  outline,
  color,
  bg,
  ponto,
}: {
  label: string
  tone?: Tone
  marinho?: boolean
  outline?: boolean
  color?: string
  bg?: string
  /** Ponto na cor do texto antes do rótulo (ex.: "Em atendimento" no cartão "Agora") */
  ponto?: boolean
}) {
  const t = tone ? tones[tone] : null
  const fg = marinho ? colors.branco : outline ? colors.marinho : (t?.forte ?? color ?? colors.neutro)
  const background = marinho ? colors.marinho : outline ? 'transparent' : (t?.suave ?? bg ?? colors.neutroSuave)
  return (
    <View style={[styles.badge, { backgroundColor: background }, outline && styles.badgeOutline, ponto && styles.badgeComPonto]}>
      {ponto ? <View style={[styles.badgePonto, { backgroundColor: fg }]} /> : null}
      <Text style={[styles.badgeText, { color: fg }]}>{label}</Text>
    </View>
  )
}

/**
 * Andamento do dia: feito, justificado e em atendimento sobre o trilho (o resto é o que falta). São três camadas
 * sobrepostas que escalam a partir da esquerda: quando o número muda, a barra avança até o novo valor (300 ms).
 * `sobreMarinho`: a do topo do Meu dia, mais grossa e com as cores claras. `crescer`: na primeira abertura do Meu dia,
 * cresce do zero (700 ms, depois de 120 ms). Fora isso, abrir a tela não anima.
 */
export function ProgressBar({
  done,
  justified,
  inProgress,
  total,
  sobreMarinho,
  crescer,
}: {
  done: number
  justified: number
  inProgress: number
  total: number
  sobreMarinho?: boolean
  crescer?: boolean
}) {
  const { reduzido } = useMovimento()
  const fraction = (n: number) => (total > 0 ? Math.min(1, Math.max(0, n / total)) : 0)
  const cores = sobreMarinho ? colors.sobreMarinho : colors
  // De trás para a frente: cada camada vai do início da barra até o fim do seu segmento
  const layers = [
    { key: 'emAtendimento', color: cores.emAtendimento, f: fraction(done + justified + inProgress) },
    { key: 'justificado', color: cores.justificado, f: fraction(done + justified) },
    { key: 'feito', color: cores.feito, f: fraction(done) },
  ]
  // Multiplica as três camadas: de 0 a 1 só na primeira abertura; depois fica em 1
  const entrada = useSharedValue(crescer && !reduzido ? 0 : 1)
  useEffect(() => {
    if (entrada.get() < 1) {
      entrada.set(withDelay(motion.cascata.atraso, withTiming(1, tempo(motion.cascata.barra)), ReduceMotion.Never))
    }
  }, [entrada])
  return (
    <View
      style={[styles.progress, sobreMarinho && styles.progressTopo]}
      accessibilityRole="progressbar"
      accessibilityLabel={`${done} feitos, ${justified} justificados, ${inProgress} em atendimento de ${total}`}
    >
      {layers.map((l) => (
        <CamadaProgresso key={l.key} cor={l.color} fracao={l.f} entrada={entrada} reduzido={reduzido} />
      ))}
    </View>
  )
}

function CamadaProgresso({ cor, fracao, entrada, reduzido }: { cor: string; fracao: number; entrada: SharedValue<number>; reduzido: boolean }) {
  const valor = useSharedValue(fracao)
  useEffect(() => {
    valor.set(reduzido ? fracao : withTiming(fracao, tempo(motion.duracao.progresso)))
  }, [fracao, reduzido, valor])
  const estilo = useAnimatedStyle(() => ({ transform: [{ scaleX: valor.get() * entrada.get() }] }))
  return <Animated.View style={[styles.progressLayer, { backgroundColor: cor }, estilo]} />
}

/** Número em círculo (ordem no roteiro): marinho no próximo cliente, azul suave no atendimento aberto. */
export function NumberCircle({ n, tone = 'neutro' }: { n: number; tone?: 'marinho' | Tone }) {
  const t = tone === 'marinho' ? { forte: colors.branco, suave: colors.marinho } : tones[tone]
  return (
    <View style={[styles.numberCircle, { backgroundColor: t.suave }]}>
      <Text style={[styles.numberCircleText, { color: tone === 'marinho' ? colors.branco : t.forte }]}>{n}</Text>
    </View>
  )
}

/** Campo: rótulo acima, ajuda ou erro abaixo. Borda de 2px; em foco, 4px marinho (sem animação: é largura de borda). */
export function Field({
  label,
  hint,
  error,
  opcional,
  ...props
}: TextInputProps & { label?: string; hint?: string; error?: string | null; /** "Opcional" em cinza à direita do rótulo */ opcional?: boolean }) {
  const [focused, setFocused] = useState(false)
  // Dentro de uma folha: avisa quando ganha e perde o foco, para a folha ficar acima do teclado (ver Sheet)
  const folha = useContext(TecladoDaFolha)
  const campo = useRef<ComponentRef<typeof TextInput>>(null)
  return (
    <View style={{ gap: space.xs }}>
      {label ? (
        <View style={styles.rotuloCampo}>
          <Text style={[styles.label, styles.encolhe]}>{label}</Text>
          {opcional ? <Text style={type.secundario}>Opcional</Text> : null}
        </View>
      ) : null}
      <TextInput
        placeholderTextColor={colors.bordaCampo}
        selectionColor={colors.marinho}
        cursorColor={colors.marinho}
        {...props}
        ref={campo}
        onPressIn={(e) => {
          // Tocou de novo no campo que já tem o foco: no Android o teclado pode ter fechado pelo Voltar sem tirar o
          // foco, e volta agora. A folha sobe de novo e rola até o campo, para o teclado não cobrir.
          if (focused) folha?.focou(campo.current)
          props.onPressIn?.(e)
        }}
        onFocus={(e) => {
          setFocused(true)
          folha?.focou(campo.current)
          props.onFocus?.(e)
        }}
        onBlur={(e) => {
          setFocused(false)
          folha?.saiu()
          props.onBlur?.(e)
        }}
        style={[
          styles.input,
          props.multiline && styles.inputMultiline,
          error ? { borderColor: colors.naoFeito } : null,
          focused && styles.inputFocused,
          props.style,
        ]}
      />
      {error ? <Text style={styles.errorSmall}>{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  )
}

/**
 * Seletor (ex.: Pendentes / Auditadas / Todas). A pílula branca com borda marinho desliza até a opção escolhida; os
 * segmentos têm a mesma largura, então só a posição anima.
 */
export function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const { reduzido } = useMovimento()
  const [width, setWidth] = useState(0)
  const gap = space.xs / 2
  const active = options.findIndex((o) => o.value === value)
  const segment = width > 0 && options.length > 0 ? (width - gap * 2 - gap * (options.length - 1)) / options.length : 0
  // Medido uma vez (e de novo só se a largura mudar); até lá, o destaque fica no próprio segmento, sem pílula
  const pill = segment > 0 && active >= 0
  return (
    <View style={styles.segmented} accessibilityRole="tablist" onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {pill ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.segmentPill, { width: segment, transform: [{ translateX: active * (segment + gap) }] }, !reduzido && transicaoSeletor]}
        />
      ) : null}
      {options.map((o) => {
        const on = value === o.value
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.value)}
            style={[styles.segment, on && !pill && styles.segmentActive]}
          >
            <Animated.Text
              style={[styles.segmentText, transicaoCorTexto, on && styles.segmentTextActive]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
            >
              {o.label}
            </Animated.Text>
          </Pressable>
        )
      })}
    </View>
  )
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <View style={styles.sectionRow}>
      <Text style={[styles.sectionTitle, { flex: 1 }]}>{children}</Text>
      {right}
    </View>
  )
}

export function Muted({ children, style, ...props }: TextProps & { children: ReactNode }) {
  return (
    <Text {...props} style={[styles.muted, style]}>
      {children}
    </Text>
  )
}

export function LoadingView({ text }: { text?: string }) {
  return (
    <View style={styles.center}>
      <ActivityIndicator size="large" color={colors.marinho} />
      {text ? <Text style={[styles.muted, { marginTop: space.md }]}>{text}</Text> : null}
    </View>
  )
}

export function ErrorView({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={styles.center}>
      <Text style={[styles.sectionTitle, { textAlign: 'center' }]}>Não foi possível carregar</Text>
      <Text style={[styles.muted, { textAlign: 'center', marginVertical: space.md }]}>{message}</Text>
      {onRetry ? <Button title="Tentar de novo" onPress={onRetry} variant="secondary" /> : null}
    </View>
  )
}

/**
 * Aviso em faixa. O âmbar é só de Justificado e o azul só de Em atendimento, então: success = verde, danger =
 * vermelho, info = cinza com barra marinho, warning = cinza com barra vermelha. Quando surge com a tela já aberta,
 * desce 8 dp com fade.
 */
/**
 * Aviso dentro da tela: fundo suave no tom, o ícone do tom e o texto. Sem a barra lateral (pedido do usuário: "cara de
 * IA"). Entra descendo 8 dp quando surge depois de a tela abrir.
 */
export function Banner({ text, tone = 'info' }: { text: string; tone?: 'info' | 'warning' | 'danger' | 'success' }) {
  const { reduzido } = useMovimento()
  const map = {
    info: { cor: colors.marinho, fundo: colors.neutroSuave, icone: 'information-circle-outline' },
    warning: { cor: colors.aviso, fundo: colors.avisoSuave, icone: 'alert-circle-outline' },
    danger: { cor: colors.naoFeito, fundo: colors.naoFeitoSuave, icone: 'close-circle-outline' },
    success: { cor: colors.feito, fundo: colors.feitoSuave, icone: 'checkmark-circle-outline' },
  } as const
  const t = map[tone]
  return (
    <Animated.View entering={reduzido ? entradaFade : entradaAviso} style={[styles.banner, { backgroundColor: t.fundo }]}>
      <Ionicons name={t.icone} size={sizes.iconeComTexto} color={t.cor} style={styles.bannerIcone} />
      <Text style={[styles.bannerText, styles.encolhe]}>{text}</Text>
    </Animated.View>
  )
}

/**
 * Topo marinho de cada tela (o mesmo do Meu dia e do Atendimento): cantos de baixo arredondados, o voltar em círculo
 * quando dá para voltar, o título em branco e, à direita, um botão da tela. `children`: o que a tela quiser pôr no
 * topo (um seletor, um resumo). É o cabeçalho de todas as pilhas e abas (ver @/components/navigation).
 */
export function TopoTela({ titulo, onVoltar, direita, children }: { titulo: string; onVoltar?: () => void; direita?: ReactNode; children?: ReactNode }) {
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.topoTela, { paddingTop: insets.top + space.xs }]}>
      <View style={styles.topoTelaLinha}>
        {onVoltar ? (
          <Pressavel onPress={onVoltar} accessibilityRole="button" accessibilityLabel="Voltar" style={styles.topoVoltar}>
            <View style={styles.topoBotao}>
              <Ionicons name="chevron-back" size={sizes.iconeComTexto} color={colors.branco} />
            </View>
          </Pressavel>
        ) : null}
        <Text style={[styles.topoTitulo, styles.encolhe, { flex: 1 }]} numberOfLines={2} accessibilityRole="header">
          {titulo}
        </Text>
        {direita}
      </View>
      {children}
    </View>
  )
}

/** Etiqueta da marca (a mesma geometria da abertura do login): corpo verde com o furo, prateleiras e caixas em marinho. */
export function EtiquetaMarca() {
  const { x, y, w, h } = etiqueta.caixa
  return (
    <Svg
      width={sizes.etiquetaMarca.largura}
      height={sizes.etiquetaMarca.altura}
      viewBox={`${x} ${y} ${w} ${h}`}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Path d={etiqueta.corpo} fill={colors.verdeMarca} fillRule="evenodd" />
      {etiqueta.prateleiras.map((r, i) => (
        <Rect key={`p${i}`} x={r.x} y={r.y} width={r.w} height={r.h} rx={r.r} fill={colors.marinho} />
      ))}
      {etiqueta.caixas.map((r, i) => (
        <Rect key={`c${i}`} x={r.x} y={r.y} width={r.w} height={r.h} rx={r.r} fill={colors.marinho} />
      ))}
    </Svg>
  )
}

/**
 * Topo marinho com a marca (desenho do Codex: Gestão, Roteiros, Quilometragem, Trajeto, Dia do promotor): o canto de
 * baixo reto, o voltar em círculo quando dá para voltar, o título reto (Bold, sem itálico), o subtítulo e, à direita, a
 * etiqueta da marca ou um botão da tela (`direita`). `children`: o resumo da tela, abaixo do título. Com o voltar, o
 * título é um degrau menor (é o nome de alguém, não o da aba).
 */
export function TopoMarca({
  titulo,
  subtitulo,
  onVoltar,
  direita,
  children,
}: {
  titulo: string
  subtitulo?: string | null
  onVoltar?: () => void
  /** No lugar da etiqueta da marca (ex.: o botão de filtros) */
  direita?: ReactNode
  children?: ReactNode
}) {
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.topoMarca, { paddingTop: insets.top + space.md }]}>
      <View style={styles.topoMarcaLinha}>
        {onVoltar ? <BotaoTopo icone="chevron-back" rotulo="Voltar" onPress={onVoltar} /> : null}
        <View style={styles.topoMarcaTextos}>
          <Text style={[onVoltar ? type.tituloTopoMenor : type.tituloTopo, styles.encolhe]} numberOfLines={2} accessibilityRole="header">
            {titulo}
          </Text>
          {subtitulo ? <Text style={[type.subtituloTopo, tabular]}>{subtitulo}</Text> : null}
        </View>
        {direita === undefined ? <EtiquetaMarca /> : direita}
      </View>
      {children}
    </View>
  )
}

/** Botão redondo do topo marinho (atualizar, filtrar): círculo de 36 com 48 de toque. */
export function BotaoTopo({ icone, rotulo, onPress, disabled }: { icone: keyof typeof Ionicons.glyphMap; rotulo: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressavel onPress={onPress} disabled={disabled} ativo={!disabled} accessibilityRole="button" accessibilityLabel={rotulo} style={styles.topoVoltar}>
      <View style={styles.topoBotao}>
        <Ionicons name={icone} size={sizes.iconeComTexto} color={colors.branco} />
      </View>
    </Pressavel>
  )
}

/** Tom do contador de um cabeçalho: âmbar enquanto falta algo, verde quando está tudo feito, cinza para total. */
export type TomContador = 'pendente' | 'feito' | 'neutro'
const corContador: Record<TomContador, { color: string; bg: string }> = {
  pendente: { color: colors.aviso, bg: colors.avisoSuave },
  feito: { color: colors.feito, bg: colors.feitoSuave },
  neutro: { color: colors.neutro, bg: colors.neutroSuave },
}

/**
 * Cabeçalho de bloco (o das atividades extras): linha fina em cima, título forte e, à direita, o contador, que troca em
 * fade quando muda. `semLinha`: o primeiro bloco da tela, logo abaixo do topo.
 */
export function CabecalhoSecao({
  titulo,
  sobre,
  contador,
  tom = 'neutro',
  acao,
  semLinha,
  total,
}: {
  titulo: string
  /** Linha pequena acima do título ("3 clientes") */
  sobre?: string | null
  /** Quantos itens a lista tem, em cinza ao lado do título, sem fundo ("Trechos 8") */
  total?: number | null
  contador?: string | null
  tom?: TomContador
  /** Um link à direita, no lugar do contador ("Marcar o dia") */
  acao?: ReactNode
  semLinha?: boolean
}) {
  const c = corContador[tom]
  return (
    <View style={[styles.cabecalho, !semLinha && styles.cabecalhoLinha]}>
      <View style={styles.encolhe}>
        {sobre ? <Text style={type.sobretitulo}>{sobre}</Text> : null}
        <Text style={type.tituloBloco} accessibilityRole="header">
          {titulo}
          {total != null ? <Text style={[type.secundario, tabular]}>{`  ${total}`}</Text> : null}
        </Text>
      </View>
      {/* O contador troca em fade; ao montar e ao sair junto com a tela, não anima */}
      <LayoutAnimationConfig skipEntering skipExiting>
        {contador ? (
          <Animated.View key={contador} entering={entradaRotulo} exiting={saidaRotulo} style={[styles.contador, { backgroundColor: c.bg }]}>
            <Text style={[type.selo, tabular, { color: c.color }]}>{contador}</Text>
          </Animated.View>
        ) : null}
      </LayoutAnimationConfig>
      {acao}
    </View>
  )
}

/**
 * Barra fixa de baixo (a do Atendimento): branca, cantos de cima arredondados e sombra, com o botão da decisão da
 * tela. Some com o teclado aberto (o campo precisa do espaço; o botão volta quando o teclado fecha), a não ser com
 * `comTeclado`. `linha`: o andamento em cima do botão ("2 de 5 justificados").
 */
export function BarraFixa({ children, linha, comTeclado }: { children: ReactNode; linha?: ReactNode; comTeclado?: boolean }) {
  const insets = useSafeAreaInsets()
  const [teclado, setTeclado] = useState(false)
  useEffect(() => {
    if (comTeclado) return
    const abre = Keyboard.addListener('keyboardDidShow', () => setTeclado(true))
    const fecha = Keyboard.addListener('keyboardDidHide', () => setTeclado(false))
    return () => {
      abre.remove()
      fecha.remove()
    }
  }, [comTeclado])
  if (teclado) return null
  return (
    <View style={[styles.barraFixa, { paddingBottom: insets.bottom + space.md }]}>
      {linha}
      {children}
    </View>
  )
}

/** Link de texto do rodapé de um card ("Editar", "Ver foto"): marinho, com 48 de toque. */
export function LinkAcao({ titulo, onPress, perigo }: { titulo: string; onPress: () => void; perigo?: boolean }) {
  return (
    <Pressavel onPress={onPress} accessibilityRole="button" style={styles.linkAcao}>
      <Text style={[type.acaoTexto, perigo && { color: colors.naoFeito }]}>{titulo}</Text>
    </Pressavel>
  )
}

/**
 * Card padrão do app (o das atividades extras, aprovado em 14/12): quadrado do ícone no tom, a linha de cima, o título
 * forte e a descrição; `children` entra depois de uma linha fina (fotos, detalhes, a resposta); no rodapé, o status em
 * texto (âmbar, verde com ✓, vermelho ou cinza) e a ação (botão marinho ou link).
 *
 * Status que muda: o rodapé antigo sai em 120 ms e o novo entra; o card acompanha a mudança de altura com a transição
 * dos passos (200 ms), e quem está embaixo também, se tiver `layout`. Com movimento reduzido, só fade e cor.
 * Sem bolinha antes do status, sem caixa com barra lateral e sem selo com cara de botão.
 */
export function CartaoItem({
  icone,
  tomIcone = 'azul',
  inicio,
  sobre,
  titulo,
  subtitulo,
  descricao,
  extra,
  status,
  acao,
  destaque,
  selecionado,
  onPress,
  rotulo,
  entrada,
  valor,
  children,
}: {
  icone?: keyof typeof Ionicons.glyphMap
  tomIcone?: TomIcone
  /** No lugar do quadrado do ícone (a caixa de marcar do modo de seleção, o cadeado) */
  inicio?: ReactNode
  /** Linha de cima, pequena ("Check-in fora da cerca · 09:12") */
  sobre?: string | null
  titulo: string
  /** Logo abaixo do título, em cinza (o cliente da justificativa) */
  subtitulo?: string | null
  descricao?: string | null
  /** Depois da descrição, sem a linha fina (o link "Ver foto enviada", a resposta ao promotor) */
  extra?: ReactNode
  status?: { texto: string; tom: TomStatus } | null
  /** Botão (Button small) ou link (LinkAcao) à direita do status */
  acao?: ReactNode
  /** Borda vermelha: o que está barrando algo */
  destaque?: boolean
  /** Modo de seleção: marcado fica com a borda marinho e o fundo levemente tingido (a troca é só de cor) */
  selecionado?: boolean
  /** Card inteiro tocável (abre o detalhe) */
  onPress?: () => void
  /** Leitura do card inteiro quando ele é tocável */
  rotulo?: string
  /** Cascata da abertura da tela */
  entrada?: CSSAnimationProperties | null
  /** À direita do título, forte (o andamento "2 de 6" em Roteiros) */
  valor?: string | null
  children?: ReactNode
}) {
  const { reduzido } = useMovimento()
  const entra = reduzido ? entradaFade : entradaTroca
  const sai = reduzido ? saidaFade : saidaTroca
  const tom = tonsIcone[tomIcone]
  // O rodapé anima só quando o status troca com o card na tela: ao montar (linha nova, rolagem da lista) e ao sair (o
  // card removido) ele não anima, senão seguraria o card na tela até terminar
  const conteudo = (
    <LayoutAnimationConfig skipEntering skipExiting>
      <View style={styles.itemTopo}>
        {inicio ? (
          <View style={styles.itemInicio}>{inicio}</View>
        ) : icone ? (
          <View style={[styles.itemIcone, { backgroundColor: tom.fundo }]}>
            <Ionicons name={icone} size={sizes.iconeComTexto} color={tom.cor} />
          </View>
        ) : null}
        <View style={styles.itemTextos}>
          {sobre ? <Text style={type.sobretitulo}>{sobre}</Text> : null}
          <Text style={type.tituloAtividade}>{titulo}</Text>
          {subtitulo ? <Text style={type.secundario}>{subtitulo}</Text> : null}
        </View>
        {valor ? <Text style={[type.tituloAtividade, tabular, styles.itemValor]}>{valor}</Text> : null}
      </View>
      {descricao ? <Text style={type.secundario}>{descricao}</Text> : null}
      {extra}
      {children ? <View style={styles.itemParte}>{children}</View> : null}
      {status || acao ? (
        <Animated.View key={status?.texto ?? 'acao'} entering={entra} exiting={sai} style={[styles.itemParte, styles.itemRodape]}>
          {status ? (
            <View style={styles.itemStatus}>
              {status.tom === 'feito' ? <Ionicons name="checkmark" size={sizes.iconeComTexto} color={colors.feito} /> : null}
              <Text style={[type.rotulo, tabular, styles.encolhe, { color: coresStatus[status.tom] }]}>{status.texto}</Text>
            </View>
          ) : (
            <View />
          )}
          {acao}
        </Animated.View>
      ) : null}
    </LayoutAnimationConfig>
  )
  // O tocável já tem a transição do toque; a da borda fica só no card parado. Na seleção, o tocável troca também a cor
  // do fundo e da borda com transição.
  const caixa = [styles.item, destaque && styles.itemDestaque, selecionado && styles.itemSelecionado]
  const marcavel = selecionado !== undefined
  return (
    <Animated.View layout={reduzido ? undefined : transicaoItem} style={entrada}>
      {onPress ? (
        <Pressavel
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={rotulo}
          accessibilityState={marcavel ? { selected: !!selecionado } : undefined}
          escala={motion.escala.cartao}
          cores={marcavel}
          style={caixa}
        >
          {conteudo}
        </Pressavel>
      ) : (
        <Animated.View style={[caixa, transicaoBordaItem]}>{conteudo}</Animated.View>
      )}
    </Animated.View>
  )
}

/**
 * Lista de ações (o fim do Atendimento, a Conta): linhas de 52 dp numa caixa creme, cada uma com a seta ↗ do
 * protótipo. `icone`: um ícone antes do texto; `detalhe`: segunda linha pequena; `perigo`: texto vermelho (Sair).
 */
export function ListaAcoes({
  acoes,
  branca,
}: {
  /** valor: um número curto antes da seta ("3 promotores") */
  acoes: { titulo: string; onPress: () => void; detalhe?: string | null; valor?: string | null; icone?: keyof typeof Ionicons.glyphMap; perigo?: boolean; disabled?: boolean }[]
  /** Fundo branco (navegação para outra tela, ex.: o Detalhamento da Quilometragem), no lugar do creme das ações */
  branca?: boolean
}) {
  if (acoes.length === 0) return null
  return (
    <View style={[styles.lista, branca && styles.listaBranca]}>
      {acoes.map((a, i) => {
        const cor = a.disabled ? colors.desabilitadoTexto : a.perigo ? colors.naoFeito : colors.texto
        return (
          <Pressavel
            key={a.titulo}
            onPress={a.onPress}
            disabled={a.disabled}
            ativo={!a.disabled}
            escala={motion.escala.cartao}
            accessibilityRole="button"
            accessibilityState={{ disabled: !!a.disabled }}
            style={[styles.listaLinha, i > 0 && styles.listaDivisoria]}
          >
            {a.icone ? <Ionicons name={a.icone} size={sizes.iconeComTexto} color={a.perigo ? colors.naoFeito : colors.marinho} /> : null}
            <View style={[styles.encolhe, { flex: 1 }]}>
              <Text style={[type.texto, { color: cor }]}>{a.titulo}</Text>
              {a.detalhe ? <Text style={type.secundario}>{a.detalhe}</Text> : null}
            </View>
            {a.valor ? <Text style={[type.secundario, tabular]}>{a.valor}</Text> : null}
            <Ionicons name="arrow-forward" size={sizes.iconeComTexto} color={colors.textoSecundario} style={styles.setaDiagonal} />
          </Pressavel>
        )
      })}
    </View>
  )
}

/**
 * Estado da tela ou da lista (vazio, erro): o ícone num quadrado no tom, o título, uma linha explicando e, embaixo, a
 * ação (Alterar filtros, Tentar novamente, Voltar ao Meu dia). Erro: tom vermelho e ícone de sem conexão.
 */
export function EmptyState({
  title,
  text,
  icone,
  tomIcone = 'neutro',
  acao,
  compacto,
}: {
  title: string
  text?: string
  icone?: keyof typeof Ionicons.glyphMap
  tomIcone?: TomIcone
  acao?: ReactNode
  /** Menos espaço em cima e embaixo: dentro de uma folha ou abaixo de um mapa */
  compacto?: boolean
}) {
  const { reduzido } = useMovimento()
  const tom = tonsIcone[tomIcone]
  return (
    <Animated.View entering={reduzido ? entradaFade : entradaSurgir} style={[styles.estado, compacto && styles.estadoCompacto]}>
      {icone ? (
        <View style={[styles.vazioIcone, { backgroundColor: tom.fundo }]}>
          <Ionicons name={icone} size={sizes.icone} color={tom.cor} />
        </View>
      ) : null}
      <Text style={[type.tituloAtividade, { textAlign: 'center' }]}>{title}</Text>
      {text ? <Text style={[styles.muted, { textAlign: 'center', marginTop: space.xs }]}>{text}</Text> : null}
      {acao ? <View style={styles.estadoAcao}>{acao}</View> : null}
    </Animated.View>
  )
}

/** Ícone num quadrado de cantos suaves, no tom (as explicações da quilometragem, o aviso do almoço). */
export function IconeQuadro({ icone, tom = 'neutro', tamanho = sizes.iconeAcao }: { icone: keyof typeof Ionicons.glyphMap; tom?: TomIcone; tamanho?: number }) {
  const t = tonsIcone[tom]
  return (
    <View
      style={[styles.iconeQuadro, { width: tamanho, height: tamanho, backgroundColor: t.fundo }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Ionicons name={icone} size={sizes.iconeComTexto} color={t.cor} />
    </View>
  )
}

/**
 * Card de explicação (desenho do Codex): o ícone num quadrado no tom, o título forte e o texto, e uma ação embaixo se
 * houver ("Tentar novamente"). Para o que a tela precisa explicar no lugar (sem GPS no dia, quando o total fica pronto,
 * o almoço que começa no check-out); não é um aviso de faixa.
 */
export function CartaoInfo({
  icone,
  tom = 'neutro',
  titulo,
  texto,
  acao,
}: {
  icone: keyof typeof Ionicons.glyphMap
  tom?: TomIcone
  titulo: string
  texto?: string | null
  acao?: ReactNode
}) {
  return (
    <View style={styles.cartaoInfo}>
      <IconeQuadro icone={icone} tom={tom} />
      <View style={styles.cartaoInfoTextos}>
        <Text style={type.textoForte}>{titulo}</Text>
        {texto ? <Text style={styles.muted}>{texto}</Text> : null}
        {acao ? <View style={styles.cartaoInfoAcao}>{acao}</View> : null}
      </View>
    </View>
  )
}

/** Erro ao carregar: o estado vermelho com "Tentar novamente". `message`: o motivo vindo da API, se houver. */
export function ErroCarregar({ title, text, onRetry, compacto }: { title: string; text?: string; onRetry?: () => void; compacto?: boolean }) {
  return (
    <EmptyState
      icone="cloud-offline-outline"
      tomIcone="vermelho"
      title={title}
      text={text}
      compacto={compacto}
      acao={onRetry ? <Button title="Tentar novamente" icone="refresh" small onPress={onRetry} /> : null}
    />
  )
}

/**
 * Carregando: a linha "Buscando..." com o relógio e, embaixo, um card com linhas cinza no lugar do que vai chegar.
 * Parado de propósito (nada em loop); a linha de texto diz que está buscando. `semCard`: só a linha.
 */
export function Carregando({ texto, linhas = 4, comIcone = true, semCard }: { texto: string; linhas?: number; comIcone?: boolean; semCard?: boolean }) {
  return (
    <View style={styles.carregando} accessibilityRole="progressbar" accessibilityLabel={texto}>
      <View style={styles.carregandoLinha}>
        <Ionicons name="time-outline" size={sizes.iconePasso} color={colors.textoSecundario} />
        <Text style={[type.secundario, styles.encolhe]}>{texto}</Text>
      </View>
      {semCard ? null : <EsqueletoLista linhas={linhas} comIcone={comIcone} />}
    </View>
  )
}

/** As linhas cinza do carregando, num card (o mesmo da lista que vai chegar). */
export function EsqueletoLista({ linhas = 4, comIcone = true }: { linhas?: number; comIcone?: boolean }) {
  // Larguras diferentes de uma linha para outra, para não parecer uma grade
  const larguras = ['62%', '48%', '56%', '44%', '58%', '50%']
  return (
    <View style={styles.agrupada} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {Array.from({ length: linhas }, (_, i) => (
        <View key={i} style={[styles.esqueletoLinha, i > 0 && styles.listaDivisoria]}>
          {comIcone ? <View style={styles.esqueletoIcone} /> : null}
          <View style={styles.esqueletoTextos}>
            <View style={[styles.esqueletoBarra, { width: larguras[i % larguras.length] as `${number}%` }]} />
            <View style={[styles.esqueletoBarra, styles.esqueletoBarraFina, { width: larguras[(i + 3) % larguras.length] as `${number}%` }]} />
          </View>
          <View style={[styles.esqueletoBarra, styles.esqueletoValor]} />
        </View>
      ))}
    </View>
  )
}

/**
 * Lista agrupada (desenho do Codex): um card branco só, com as linhas separadas por uma linha fina, no lugar de um card
 * por item. Cada filho é uma linha; use LinhaAgrupada ou a sua própria.
 */
export function ListaAgrupada({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const itens = (Array.isArray(children) ? children : [children]).flat().filter(Boolean)
  return (
    <View style={[styles.agrupada, style]}>
      {itens.map((c, i) => (
        <View key={(c as { key?: string | null }).key ?? i} style={i > 0 ? styles.listaDivisoria : null}>
          {c}
        </View>
      ))}
    </View>
  )
}

/**
 * Linha da lista agrupada: o início (número, ✓, ícone), o título e a linha de baixo, e à direita o valor forte com a
 * linha pequena embaixo. Tocável quando tem onPress; `marcada`: o fundo levemente tingido (o trecho destacado, o
 * cliente em atendimento).
 */
export function LinhaAgrupada({
  inicio,
  titulo,
  subtitulo,
  corSubtitulo,
  valor,
  valorSub,
  corValor,
  marcada,
  corMarcada,
  onPress,
  rotulo,
}: {
  inicio?: ReactNode
  titulo: string
  subtitulo?: string | null
  corSubtitulo?: string
  valor?: string | null
  valorSub?: string | null
  corValor?: string
  marcada?: boolean
  corMarcada?: string
  onPress?: () => void
  rotulo?: string
}) {
  const conteudo = (
    <>
      {inicio ? <View style={styles.linhaInicio}>{inicio}</View> : null}
      <View style={styles.linhaTextos}>
        <Text style={type.textoForte}>{titulo}</Text>
        {subtitulo ? <Text style={[type.secundario, tabular, corSubtitulo ? { color: corSubtitulo } : null]}>{subtitulo}</Text> : null}
      </View>
      {valor || valorSub ? (
        <View style={styles.linhaValor}>
          {valor ? <Text style={[type.textoForte, tabular, styles.textoDireita, corValor ? { color: corValor } : null]}>{valor}</Text> : null}
          {valorSub ? <Text style={[type.secundario, tabular, styles.textoDireita]}>{valorSub}</Text> : null}
        </View>
      ) : null}
    </>
  )
  const fundo = marcada ? { backgroundColor: corMarcada ?? colors.selecionado } : null
  if (!onPress) return <View style={[styles.linhaAgrupada, fundo]}>{conteudo}</View>
  return (
    <Pressavel
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!marcada }}
      accessibilityLabel={rotulo}
      escala={motion.escala.cartao}
      cores
      style={[styles.linhaAgrupada, fundo]}
    >
      {conteudo}
    </Pressavel>
  )
}

export function PhotoThumb({ url, size = 96, label, onPress }: { url: string; size?: number; label?: string; onPress?: () => void }) {
  return (
    <Pressable accessibilityRole="imagebutton" onPress={onPress} style={{ width: size }}>
      <Image
        source={{ uri: resolveUrl(url) }}
        style={{ width: size, height: size, borderRadius: radius.sm, backgroundColor: colors.neutroSuave }}
        contentFit="cover"
        transition={150}
      />
      {label ? (
        <Text numberOfLines={1} style={[styles.muted, { marginTop: space.xs / 2 }]}>
          {label}
        </Text>
      ) : null}
    </Pressable>
  )
}

/** Mola sem passar do ponto, sem o corte do Reanimated (o movimento reduzido é decidido pelo app) */
const molaFolha = { ...motion.mola.folha, reduceMotion: ReduceMotion.Never }
const molaSoltar = { ...motion.mola.soltar, reduceMotion: ReduceMotion.Never }

/** Campo de uma folha avisando que ganhou ou perdeu o foco (ver Field e Sheet). */
const TecladoDaFolha = createContext<{ focou: (campo: ComponentRef<typeof TextInput> | null) => void; saiu: () => void } | null>(null)

/**
 * Folha que sobe de baixo, com título e "Fechar". O véu esmaece e a folha sobe com mola; fecha mais rápido do que abre.
 * Arrastar o topo (alça e título) para baixo também fecha: um puxão rápido basta, mesmo curto. Solta antes, ela volta
 * ao lugar. A lista da folha não arrasta, para não brigar com a rolagem. Com movimento reduzido, só o fade.
 *
 * Escrevendo num campo dela, no Android, a folha sobe para o alto da tela e o
 * teclado abre embaixo: lá o Modal ocupa a tela toda (edge-to-edge) e não encolhe com o teclado, e os avisos de teclado
 * não chegam de dentro dele, então sem isso o teclado cobria o campo. Se o campo ainda ficar na metade de baixo, a
 * folha rola até ele. No iOS, o KeyboardAvoidingView já sobe a folha junto com o teclado.
 *
 * Sem esses avisos, o app não sabe quando o teclado fecha pelo Voltar: o campo continua com o foco e a folha fica no
 * alto. Ela desce no primeiro gesto fora do campo: tocar fora da folha (que nesse estado não fecha), rolar a folha ou
 * puxar a alça para baixo. Tocar de novo no campo traz a folha e o campo de volta para cima do teclado (ver Field).
 */
export function Sheet({
  visible,
  title,
  onClose,
  flutuante,
  rolagemRef,
  children,
}: {
  visible: boolean
  title: string
  onClose: () => void
  /**
   * Folha flutuante (protótipo das atividades extras): solta das bordas, com os quatro cantos arredondados, título
   * maior e o X no lugar do "Fechar". Abre, fecha e arrasta igual à outra.
   */
  flutuante?: boolean
  /** Ref da rolagem da folha, para quem precisa rolar sozinho (ex.: a lista de arrastar chegando perto da borda) */
  rolagemRef?: AnimatedRef<Animated.ScrollView>
  children: ReactNode
}) {
  const insets = useSafeAreaInsets()
  // Escrevendo num campo da folha (só Android): ela fica no alto da tela. Nesse estado fecha em fade, e arrastar a
  // alça para baixo só faz a folha descer (não fecha).
  const [alto, setAlto] = useState(false)
  // Espaço no fim da rolagem enquanto escreve, para o campo que fica mais embaixo poder subir acima do teclado
  const [folga, setFolga] = useState(0)
  // Pedido de rolar até o campo, cumprido depois que a folha se arruma (ver o efeito abaixo)
  const [pedidoRolagem, setPedidoRolagem] = useState(0)
  const rolarAte = useRef<number | null>(null)
  const saidaFoco = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Campo da folha com o foco (só Android), para a folha poder tirá-lo e descer
  const campoFocado = useRef<ComponentRef<typeof TextInput> | null>(null)
  const folhaRef = useRef<ComponentRef<typeof View>>(null)
  const rolagemInterna = useAnimatedRef<Animated.ScrollView>()
  const rolagem = rolagemRef ?? rolagemInterna
  const deslocamento = useScrollOffset(rolagem)
  const altoRef = useRef(alto)
  useEffect(() => {
    altoRef.current = alto
  }, [alto])
  // A flutuante fica acima da borda de baixo: para sair inteira da tela, desce também essa margem
  const margemBaixo = flutuante ? insets.bottom + space.lg : 0
  const { height: screenHeight } = useWindowDimensions()
  // Altura da janela da folha (o Modal), medida; até lá, a da tela
  const [janela, setJanela] = useState(screenHeight)
  // Escrevendo, o topo da folha fica logo abaixo da barra de status
  const topoAlto = insets.top + space.sm
  const { reduzido } = useMovimento()
  const [mounted, setMounted] = useState(visible)
  // Altura medida da folha (vale com a letra a 130%), posição (0 = aberta) e opacidade
  const height = useSharedValue(0)
  // Quanto a folha sobe para o alto enquanto se escreve (somado à posição): o topo vai para `topoAlto`
  const subida = useSharedValue(0)
  const altoValor = useSharedValue(0)
  useEffect(() => {
    altoValor.set(alto ? 1 : 0)
  }, [alto, altoValor])
  // A folha continua presa embaixo; sobe o quanto falta para o topo chegar em `topoAlto`, e acompanha se ela mudar de
  // altura enquanto se escreve (ex.: a lista de busca). Sobe junto com o teclado, na curva da folha.
  useAnimatedReaction(
    () => (altoValor.get() ? topoAlto - (janela - height.get()) : 0),
    (alvo, antes) => {
      if (antes === null || alvo === antes) return
      subida.set(reduzido ? alvo : withTiming(alvo, tempo(motion.duracao.padrao, 'folha')))
    },
    [janela, topoAlto, reduzido],
  )
  const y = useSharedValue(screenHeight)
  const opacity = useSharedValue(0)
  const dragStart = useSharedValue(0)
  const measured = useRef(false)
  const leaving = useRef(false)
  const visibleRef = useRef(visible)
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])
  const encaixou = sentir.leve

  function enter() {
    leaving.current = false
    if (reduzido) {
      y.set(0)
      opacity.set(withTiming(1, tempo(motion.duracao.padrao)))
    } else {
      opacity.set(1)
      y.set(withSpring(0, molaFolha))
    }
  }

  /** Depois de sair: desmonta, ou volta se quem abriu não fechou (ex.: outro aviso na fila). */
  function afterLeave() {
    if (visibleRef.current) return enter()
    leaving.current = false
    measured.current = false
    opacity.set(0)
    y.set(screenHeight)
    // Fechou escrevendo: a próxima abre no lugar de sempre
    if (saidaFoco.current) clearTimeout(saidaFoco.current)
    saidaFoco.current = null
    rolarAte.current = null
    campoFocado.current = null
    setAlto(false)
    setFolga(0)
    subida.set(0)
    setMounted(false)
  }

  // Campos da folha (Field) avisam o foco. Só no Android: no iOS o KeyboardAvoidingView já cuida.
  const teclado = useMemo(
    () => ({
      focou(campo: ComponentRef<typeof TextInput> | null) {
        if (Platform.OS !== 'android') return
        // Trocou de um campo para outro: a folha não desce entre um e outro
        if (saidaFoco.current) clearTimeout(saidaFoco.current)
        saidaFoco.current = null
        campoFocado.current = campo
        const folha = folhaRef.current
        if (!campo || !folha) return setAlto(true)
        folha.measureInWindow((_fx, folhaY) => {
          campo.measureInWindow((_cx, campoY, _cw, campoAltura) => {
            // Onde o campo termina com a folha no alto (ela sobe inteira; o campo não muda de lugar dentro dela)
            const fimCampo = topoAlto + (campoY - folhaY) + campoAltura
            const limite = janela * sizes.limiteTeclado
            if (fimCampo > limite) {
              rolarAte.current = deslocamento.get() + fimCampo - limite + space.md
              setFolga(Math.round(janela * sizes.limiteTeclado))
              setPedidoRolagem((n) => n + 1)
            }
            setAlto(true)
          })
        })
      },
      saiu() {
        if (Platform.OS !== 'android') return
        if (saidaFoco.current) clearTimeout(saidaFoco.current)
        // Espera um instante: se outro campo da folha ganhar o foco logo em seguida, ela fica no alto
        saidaFoco.current = setTimeout(() => {
          saidaFoco.current = null
          // Fechando (ex.: tocou em Confirmar): some em fade onde está, sem descer
          if (leaving.current) return
          campoFocado.current = null
          setAlto(false)
          setFolga(0)
        }, motion.duracao.rapida)
      },
    }),
    [janela, topoAlto, deslocamento],
  )

  /** Escrevendo (folha no alto): tira o foco do campo e a folha desce já, sem esperar o aviso de saída do campo. */
  function baixar() {
    if (!altoRef.current) return
    if (saidaFoco.current) clearTimeout(saidaFoco.current)
    saidaFoco.current = null
    const campo = campoFocado.current
    campoFocado.current = null
    setAlto(false)
    setFolga(0)
    campo?.blur()
  }

  /** Toque fora da folha: escrevendo, o primeiro só faz a folha descer (o texto não se perde); senão, fecha. */
  function toqueFora() {
    if (altoRef.current) return baixar()
    onClose()
  }
  useEffect(
    () => () => {
      if (saidaFoco.current) clearTimeout(saidaFoco.current)
    },
    [],
  )
  // Rola até o campo depois que a folha ganhou a folga no fim (no quadro seguinte ao da mudança)
  useEffect(() => {
    const destino = rolarAte.current
    if (destino === null) return
    rolarAte.current = null
    const quadro = requestAnimationFrame(() => rolagem.current?.scrollTo({ y: destino, animated: !reduzido }))
    return () => cancelAnimationFrame(quadro)
  }, [pedidoRolagem]) // eslint-disable-line react-hooks/exhaustive-deps

  function leave() {
    leaving.current = true
    const done = (finished?: boolean) => {
      'worklet'
      if (finished) scheduleOnRN(afterLeave)
    }
    if (reduzido || altoRef.current) opacity.set(withTiming(0, tempo(motion.duracao.saida), done))
    else y.set(withTiming(height.get(), tempo(motion.duracao.padrao, 'folha'), done))
  }

  /** Arrastou para fechar: avisa quem abriu já no soltar; a folha termina de descer com a velocidade do dedo. */
  function closedByDrag() {
    leaving.current = true
    onCloseRef.current()
  }

  useEffect(() => {
    visibleRef.current = visible
    if (visible) {
      if (!mounted) setMounted(true) // entra quando a folha for medida (onLayout)
      else if (leaving.current && measured.current) enter() // reabriu no meio da saída
    } else if (mounted && !leaving.current) {
      if (measured.current) leave()
      else setMounted(false)
    }
    // enter/leave leem refs e valores compartilhados; só a abertura e a montagem disparam
  }, [visible, mounted]) // eslint-disable-line react-hooks/exhaustive-deps

  const drag = usePanGesture({
    enabled: !reduzido,
    activeOffsetY: [-space.sm, space.sm],
    failOffsetX: [-space.xl, space.xl],
    onActivate: () => {
      'worklet'
      cancelAnimation(y)
      dragStart.set(y.get())
    },
    onUpdate: (e) => {
      'worklet'
      const next = dragStart.get() + e.translationY
      // Para baixo acompanha o dedo; para cima resiste
      y.set(next >= 0 ? next : elastico(next, height.get()))
    },
    onDeactivate: (e) => {
      'worklet'
      const h = height.get()
      // Escrevendo (folha no alto): puxar para baixo não fecha, só desce a folha para o lugar de sempre. Ela sai de
      // onde o dedo soltou (a posição passa para a subida, que anima até zero quando o estado muda).
      if (altoValor.get()) {
        if (y.get() + projetar(e.velocityY) > sizes.toque) {
          cancelAnimation(subida)
          subida.set(subida.get() + y.get())
          y.set(0)
          scheduleOnRN(baixar)
        } else {
          y.set(withSpring(0, { ...molaSoltar, velocity: e.velocityY }))
        }
        return
      }
      if (y.get() + projetar(e.velocityY) > h * 0.4) {
        y.set(
          withSpring(h, { ...molaFolha, velocity: e.velocityY, overshootClamping: true }, (finished) => {
            if (finished) scheduleOnRN(afterLeave)
          }),
        )
        scheduleOnRN(closedByDrag)
      } else {
        const moved = Math.abs(y.get()) > space.xl
        y.set(withSpring(0, { ...molaSoltar, velocity: e.velocityY }))
        if (moved) scheduleOnRN(encaixou)
      }
    },
  })

  const veilStyle = useAnimatedStyle(() => {
    const h = height.get()
    const byPosition = h > 0 ? interpolate(y.get(), [0, h], [1, 0], Extrapolation.CLAMP) : 0
    return { opacity: byPosition * opacity.get() }
  })
  const sheetStyle = useAnimatedStyle(() => ({ opacity: opacity.get(), transform: [{ translateY: y.get() + subida.get() }] }))

  return (
    <Modal visible={mounted} animationType="none" transparent onRequestClose={onClose}>
      {/* No Android, o Modal é outra janela: os gestos precisam da raiz deles aqui dentro */}
      <GestureHandlerRootView
        style={{ flex: 1 }}
        onLayout={(e) => {
          const h = e.nativeEvent.layout.height
          if (h > 0 && h !== janela) setJanela(h)
        }}
      >
        <Animated.View style={[StyleSheet.absoluteFill, styles.sheetVeil, veilStyle]} />
        {/* Toque fora da folha, em qualquer lado (também abaixo dela, quando está no alto): fecha, ou só faz descer */}
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={toqueFora}
          accessibilityLabel={alto ? 'Fechar o teclado' : 'Fechar'}
        />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1 }}
          pointerEvents="box-none"
        >
          <View style={{ flex: 1 }} pointerEvents="none" />
          <Animated.View
            ref={folhaRef}
            style={[
              flutuante ? [styles.sheetFlutuante, { marginBottom: margemBaixo }] : [styles.sheet, { paddingBottom: insets.bottom + space.lg }],
              // Escrevendo, cabe entre o alto da tela e o fim dela (o que passa do teclado rola)
              alto ? { maxHeight: janela - topoAlto - margemBaixo } : null,
              sheetStyle,
            ]}
            onLayout={(e) => {
              const h = e.nativeEvent.layout.height + margemBaixo
              height.set(h)
              if (measured.current) return
              measured.current = true
              if (!visibleRef.current) return afterLeave()
              if (!reduzido) y.set(h)
              enter()
            }}
          >
            {/* Fundo que continua abaixo da folha: puxada para cima, não aparece um vão (a flutuante não encosta na borda) */}
            {flutuante ? null : (
              <View style={[styles.sheetBelow, { height: screenHeight }]} pointerEvents="none" />
            )}
            <GestureDetector gesture={drag}>
              {flutuante ? (
                <Animated.View style={styles.sheetTopoFlutuante}>
                  <Text style={[type.tituloBloco, { flex: 1 }]}>{title}</Text>
                  <Pressavel onPress={onClose} accessibilityRole="button" accessibilityLabel="Fechar" style={styles.sheetFecharToque}>
                    <View style={styles.sheetFechar}>
                      <Ionicons name="close" size={sizes.iconeComTexto} color={colors.marinho} />
                    </View>
                  </Pressavel>
                </Animated.View>
              ) : (
                <Animated.View style={styles.sheetTop}>
                  <View style={styles.sheetHandle} />
                  <View style={styles.sectionRow}>
                    <Text style={[styles.sectionTitle, { flex: 1 }]}>{title}</Text>
                    <TextAction title="Fechar" onPress={onClose} />
                  </View>
                </Animated.View>
              )}
            </GestureDetector>
            <Animated.ScrollView
              ref={rolagem}
              scrollEventThrottle={16}
              keyboardShouldPersistTaps="handled"
              // Rolar com o dedo enquanto escreve: o teclado fecha e a folha desce (a rolagem automática até o
              // campo não conta, não é arraste)
              onScrollBeginDrag={baixar}
              style={{ maxHeight: 520 }}
              contentContainerStyle={{ gap: space.sm, paddingTop: space.sm, paddingBottom: folga }}
            >
              <TecladoDaFolha.Provider value={teclado}>
                <LayoutAnimationConfig skipEntering>{children}</LayoutAnimationConfig>
              </TecladoDaFolha.Provider>
            </Animated.ScrollView>
          </Animated.View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  )
}

/** Lista de opções em folha inferior. */
export function PickerSheet<T extends string>({
  visible,
  title,
  options,
  value,
  onSelect,
  onClose,
}: {
  visible: boolean
  title: string
  options: { value: T; label: string; detail?: string }[]
  value?: T | null
  onSelect: (value: T) => void
  onClose: () => void
}) {
  return (
    <Sheet visible={visible} title={title} onClose={onClose}>
      {options.map((o) => (
        <Pressavel
          key={o.value}
          accessibilityRole="button"
          accessibilityState={{ selected: value === o.value }}
          escala={motion.escala.cartao}
          onPress={() => {
            onSelect(o.value)
            onClose()
          }}
          style={[styles.option, value === o.value && styles.optionActive]}
        >
          <Text style={styles.optionText}>{o.label}</Text>
          {o.detail ? <Text style={styles.muted}>{o.detail}</Text> : null}
        </Pressavel>
      ))}
    </Sheet>
  )
}

/** Opção com caixa de marcar, para listas de múltipla escolha. A caixa muda de cor e o ✓ entra crescendo de leve. */
export function CheckOption({
  label,
  detail,
  checked,
  onPress,
  radio,
}: {
  label: string
  detail?: string
  checked: boolean
  onPress: () => void
  /** Escolha única (motivo): o leitor de tela diz "botão de opção" */
  radio?: boolean
}) {
  const { reduzido } = useMovimento()
  return (
    <Pressavel
      accessibilityRole={radio ? 'radio' : 'checkbox'}
      accessibilityState={{ checked }}
      escala={motion.escala.cartao}
      onPress={onPress}
      style={[styles.option, styles.checkOption, checked && styles.optionActive]}
    >
      <Animated.View style={[styles.checkBox, transicaoCaixa, checked && styles.checkBoxOn]}>
        <LayoutAnimationConfig skipEntering skipExiting>
          {checked ? (
            <Animated.View entering={reduzido ? entradaRotulo : entradaCheck} exiting={saidaRotulo}>
              <Ionicons name="checkmark" size={sizes.iconeComTexto - 2} color={colors.branco} />
            </Animated.View>
          ) : null}
        </LayoutAnimationConfig>
      </Animated.View>
      <View style={{ flex: 1, gap: space.xs / 2 }}>
        <Text style={styles.optionText}>{label}</Text>
        {detail ? <Text style={styles.muted}>{detail}</Text> : null}
      </View>
    </Pressavel>
  )
}

const transicaoBolinha: Transicao = { transitionProperty: 'transform', transitionDuration: motion.duracao.rapida, transitionTimingFunction: curvasCss.saida }

/**
 * Botão liga/desliga (cerca, ordem e almoço do roteiro): pílula verde com "ON" quando ligado, cinza com "OFF" quando
 * desligado; a bolinha desliza (com movimento reduzido, só a cor muda). `rotulo`: o nome lido pelo leitor de tela.
 * `pequeno`: na linha de cada cliente. O toque tem 48 dp mesmo com a pílula menor.
 */
export function Interruptor({
  ligado,
  onChange,
  rotulo,
  desabilitado,
  pequeno,
}: {
  ligado: boolean
  onChange: (ligado: boolean) => void
  rotulo: string
  desabilitado?: boolean
  pequeno?: boolean
}) {
  const { reduzido } = useMovimento()
  const largura = pequeno ? 60 : 68
  const altura = pequeno ? 28 : 32
  const bolinha = altura - 6
  const folga = (sizes.toque - altura) / 2
  return (
    <Pressavel
      accessibilityRole="switch"
      accessibilityLabel={rotulo}
      accessibilityState={{ checked: ligado, disabled: !!desabilitado }}
      disabled={desabilitado}
      ativo={!desabilitado}
      hitSlop={{ top: folga, bottom: folga, left: space.xs, right: space.xs }}
      onPress={() => onChange(!ligado)}
      style={desabilitado ? estilosInterruptor.desabilitado : null}
    >
      <Animated.View
        style={[
          estilosInterruptor.pilula,
          { width: largura, height: altura, backgroundColor: ligado ? colors.feito : colors.desabilitadoFundo, justifyContent: ligado ? 'flex-start' : 'flex-end' },
          transicaoCaixa,
        ]}
      >
        <Text style={[type.selo, { color: ligado ? colors.branco : colors.desabilitadoTexto }]}>{ligado ? 'ON' : 'OFF'}</Text>
        <Animated.View
          style={[
            estilosInterruptor.bolinha,
            { width: bolinha, height: bolinha, transform: [{ translateX: ligado ? largura - bolinha - 3 : 3 }] },
            !reduzido && transicaoBolinha,
          ]}
        />
      </Animated.View>
    </Pressavel>
  )
}

const estilosInterruptor = StyleSheet.create({
  pilula: { flexDirection: 'row', alignItems: 'center', borderRadius: 999, paddingHorizontal: space.sm },
  bolinha: {
    position: 'absolute',
    top: 3,
    left: 0,
    borderRadius: 999,
    backgroundColor: colors.branco,
    shadowColor: colors.marinho,
    shadowOpacity: 0.25,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  desabilitado: { opacity: 0.55 },
})

/** Lista de múltipla escolha em folha inferior: cada toque marca ou desmarca na hora; a primeira opção desmarca todas. */
export function MultiPickerSheet<T extends string>({
  visible,
  title,
  allLabel,
  options,
  values,
  onChange,
  onClose,
}: {
  visible: boolean
  title: string
  allLabel: string
  options: { value: T; label: string; detail?: string }[]
  values: T[]
  onChange: (values: T[]) => void
  onClose: () => void
}) {
  return (
    <Sheet visible={visible} title={title} onClose={onClose}>
      <CheckOption label={allLabel} checked={values.length === 0} onPress={() => onChange([])} />
      {options.map((o) => {
        const checked = values.includes(o.value)
        return (
          <CheckOption
            key={o.value}
            label={o.label}
            detail={o.detail}
            checked={checked}
            onPress={() => onChange(checked ? values.filter((v) => v !== o.value) : [...values, o.value])}
          />
        )
      })}
    </Sheet>
  )
}

/** Folha com campo de texto (justificativas, observações). */
export function PromptSheet({
  visible,
  title,
  message,
  placeholder,
  minLength = 0,
  confirmLabel = 'Confirmar',
  confirmVariant = 'primary',
  onConfirm,
  onClose,
}: {
  visible: boolean
  title: string
  message?: string
  placeholder?: string
  minLength?: number
  confirmLabel?: string
  confirmVariant?: ButtonVariant
  onConfirm: (text: string) => Promise<void> | void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  // O título e o texto ficam parados enquanto a folha desce (quem chama pode limpar o item ao fechar)
  const [mostrado, setMostrado] = useState({ title, message })
  useEffect(() => {
    if (visible) setText('')
  }, [visible])
  useEffect(() => {
    if (visible) setMostrado({ title, message })
  }, [visible, title, message])
  const ok = text.trim().length >= minLength
  return (
    <Sheet visible={visible} title={mostrado.title} onClose={onClose} flutuante>
      {mostrado.message ? <Text style={styles.text}>{mostrado.message}</Text> : null}
      <Field
        value={text}
        onChangeText={setText}
        placeholder={placeholder}
        multiline
        hint={minLength > 0 ? `${text.trim().length}/${minLength} caracteres no mínimo` : 'Opcional'}
      />
      <Button
        title={confirmLabel}
        variant={confirmVariant}
        disabled={!ok}
        missing={ok ? null : `Escreva pelo menos ${minLength} caracteres`}
        loading={busy}
        onPress={async () => {
          setBusy(true)
          try {
            await onConfirm(text.trim())
          } finally {
            setBusy(false)
          }
        }}
      />
    </Sheet>
  )
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }, style]}>{children}</View>
}

/** Tempo que o aviso rápido fica na tela, se ninguém tocar nele (ms) */
const TOAST_VISIBLE = 4000

type ToastMessage = { id: number; title: string; text?: string }
const toastListeners = new Set<(t: ToastMessage) => void>()
let toastSeq = 0

/** Aviso rápido de que deu certo (ex.: check-out). Aparece no <ToastHost /> montado na tela. */
export function showToast(title: string, text?: string) {
  const toast = { id: ++toastSeq, title, text }
  for (const l of toastListeners) l(toast)
}

/**
 * Aviso rápido (toast): um por vez, acima da barra de abas (`bottom`). Sobe 8 dp com fade e sai pelo mesmo lado, mais
 * rápido; some sozinho ou com um toque. Não bloqueia nada: o resto da tela continua tocável.
 */
export function ToastHost({ bottom }: { bottom: number }) {
  const { reduzido } = useMovimento()
  const [toast, setToast] = useState<ToastMessage | null>(null)
  useEffect(() => {
    const listener = (t: ToastMessage) => setToast(t)
    toastListeners.add(listener)
    return () => {
      toastListeners.delete(listener)
    }
  }, [])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), TOAST_VISIBLE)
    return () => clearTimeout(timer)
  }, [toast])
  return (
    <View pointerEvents="box-none" style={[styles.toastArea, { bottom }]}>
      {toast ? (
        <Animated.View key={toast.id} entering={reduzido ? entradaFade : entradaAvisoRapido} exiting={reduzido ? saidaFade : saidaAvisoRapido}>
          <Pressable accessibilityRole="alert" accessibilityLiveRegion="polite" onPress={() => setToast(null)} style={styles.toast}>
            <View style={styles.toastIcon}>
              <Ionicons name="checkmark" size={sizes.iconeComTexto} color={colors.feito} />
            </View>
            <View style={{ flex: 1, gap: space.xs / 2 }}>
              <Text style={type.textoForte}>{toast.title}</Text>
              {toast.text ? <Text style={styles.muted}>{toast.text}</Text> : null}
            </View>
          </Pressable>
        </Animated.View>
      ) : null}
    </View>
  )
}

export const styles = StyleSheet.create({
  pressed: { opacity: 0.85 },
  hidden: { opacity: 0 },
  card: {
    backgroundColor: colors.superficie,
    borderRadius: radius.md,
    padding: space.lg,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    gap: space.sm,
  },
  // Borda grossa: o padding encolhe o mesmo tanto, para o conteúdo não pular de lugar
  cardProximo: { borderWidth: borders.destaque, borderColor: colors.marinho, padding: space.lg - (borders.destaque - borders.fina) },
  cardEmAtendimento: { borderWidth: borders.destaque, borderColor: colors.emAtendimento, padding: space.lg - (borders.destaque - borders.fina) },
  button: {
    minHeight: sizes.toque,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  buttonSmall: { paddingHorizontal: space.md },
  buttonDisabled: { backgroundColor: colors.desabilitadoFundo, borderColor: colors.desabilitadoFundo },
  buttonText: { ...type.botao, textAlign: 'center' },
  buttonLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm },
  buttonTextShrink: { flexShrink: 1 },
  buttonSpinner: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  textAction: { minHeight: sizes.toque, justifyContent: 'center', paddingHorizontal: space.xs },
  pair: { flexDirection: 'row', gap: space.sm },
  pairButton: { flex: 1 },
  // Botão de contorno: 44 de altura; ativo, a borda de 2 marinho, com o padding encolhendo a diferença
  contorno: {
    minHeight: sizes.seletor,
    borderRadius: radius.contorno,
    borderWidth: borders.fina,
    borderColor: colors.bordaContorno,
    backgroundColor: colors.superficie,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  contornoAtivo: { borderWidth: borders.campo, borderColor: colors.marinho, paddingHorizontal: space.md - (borders.campo - borders.fina) },
  contornoLinha: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs + space.xs / 2 },
  campoData: {
    flexGrow: 1,
    flexBasis: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: sizes.toque,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    backgroundColor: colors.superficie,
    borderRadius: radius.md,
    borderWidth: borders.campo,
    borderColor: colors.bordaCampo,
  },
  // Campo de escolha: a mesma caixa do campo de texto, com a seta à direita
  campoEscolha: {
    minHeight: sizes.toque,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderWidth: borders.campo,
    borderColor: colors.bordaCampo,
    backgroundColor: colors.superficie,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  abas: { flexDirection: 'row', backgroundColor: colors.superficie, borderBottomWidth: borders.fina, borderBottomColor: colors.divisoria },
  aba: { flex: 1, minHeight: sizes.toque, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.xs },
  // Faixa que rola: cada aba do tamanho do nome; sobrando espaço, elas crescem por igual
  abasRolagem: { flexGrow: 1 },
  abaRolavel: { flexGrow: 1, minHeight: sizes.toque, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.md },
  abaTotal: { color: colors.textoSecundario },
  abaLinha: { flexDirection: 'row', alignItems: 'center', gap: space.xs + space.xs / 2, maxWidth: '100%' },
  // O contador do "Aguardando você", mais justo para caber na aba
  abaContador: { paddingHorizontal: space.xs + space.xs / 2, paddingVertical: space.xs / 2, borderRadius: radius.etiqueta },
  abaTexto: { color: colors.textoSecundario },
  abaTextoAtivo: { fontFamily: fonts.bold, color: colors.marinho },
  // Traço da aba ativa: em cima da linha de baixo da faixa, com os cantos de cima arredondados
  abaIndicador: {
    position: 'absolute',
    bottom: -borders.fina,
    width: sizes.larguraIndicadorAba,
    height: sizes.indicadorAba,
    borderTopLeftRadius: sizes.indicadorAba,
    borderTopRightRadius: sizes.indicadorAba,
    backgroundColor: colors.indicadorAba,
  },
  badge: { paddingHorizontal: space.sm, paddingVertical: space.xs / 2, borderRadius: radius.sm, alignSelf: 'flex-start' },
  badgeOutline: { borderWidth: borders.fina, borderColor: colors.marinho },
  badgeComPonto: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 1 },
  badgePonto: { width: 6, height: 6, borderRadius: 3 },
  badgeText: { ...type.selo },
  progress: { flexDirection: 'row', height: space.sm, borderRadius: space.sm / 2, overflow: 'hidden', backgroundColor: colors.neutroSuave },
  progressTopo: { height: sizes.barraTopo, borderRadius: sizes.barraTopo / 2, backgroundColor: colors.sobreMarinho.trilho },
  progressLayer: { ...StyleSheet.absoluteFill, transformOrigin: 'left' },
  numberCircle: { width: space.xxl, height: space.xxl, borderRadius: space.xxl / 2, alignItems: 'center', justifyContent: 'center' },
  numberCircleText: { ...type.textoForte, ...tabular },
  label: { ...type.rotulo },
  input: {
    minHeight: sizes.toque,
    borderWidth: borders.campo,
    borderColor: colors.bordaCampo,
    backgroundColor: colors.superficie,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm + space.xs / 2,
    ...type.texto,
  },
  inputMultiline: { minHeight: sizes.toque * 2, textAlignVertical: 'top' },
  // Borda de 4px no foco: o padding encolhe a diferença, para o texto não mudar de lugar
  inputFocused: {
    borderWidth: borders.destaque,
    borderColor: colors.marinho,
    paddingHorizontal: space.md - (borders.destaque - borders.campo),
    paddingVertical: space.sm + space.xs / 2 - (borders.destaque - borders.campo),
  },
  hint: { ...type.secundario },
  errorSmall: { ...type.secundario, color: colors.naoFeito },
  segmented: { flexDirection: 'row', backgroundColor: colors.neutroSuave, borderRadius: radius.md, padding: space.xs / 2, gap: space.xs / 2 },
  segment: {
    flex: 1,
    minHeight: sizes.seletor - space.xs,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md - space.xs / 2,
    borderWidth: borders.campo,
    borderColor: 'transparent',
    paddingHorizontal: space.xs,
  },
  segmentActive: { backgroundColor: colors.superficie, borderColor: colors.marinho },
  // A pílula ocupa o lugar do segmento ativo (mesma altura, raio e borda)
  segmentPill: {
    position: 'absolute',
    top: space.xs / 2,
    bottom: space.xs / 2,
    left: space.xs / 2,
    borderRadius: radius.md - space.xs / 2,
    borderWidth: borders.campo,
    borderColor: colors.marinho,
    backgroundColor: colors.superficie,
  },
  segmentText: { ...type.selo, fontSize: type.secundario.fontSize, color: colors.textoSecundario },
  segmentTextActive: { color: colors.marinho },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, marginTop: space.sm },
  sectionTitle: { ...type.secao },
  title: { ...type.titulo },
  muted: { ...type.secundario },
  text: { ...type.texto },
  number: { ...tabular },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, backgroundColor: colors.fundo },
  banner: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, borderRadius: radius.md, padding: space.md },
  // Ícone no meio da primeira linha do texto
  bannerIcone: { marginTop: (type.texto.lineHeight - sizes.iconeComTexto) / 2 },
  bannerText: { ...type.texto },
  encolhe: { flexShrink: 1 },
  topoTela: {
    backgroundColor: colors.marinho,
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
    gap: space.sm,
    borderBottomLeftRadius: radius.topo,
    borderBottomRightRadius: radius.topo,
  },
  topoTelaLinha: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: sizes.toque },
  // 48 de toque com o círculo de 36 no meio; o voltar encosta na borda para o círculo alinhar com o texto de baixo
  topoVoltar: { width: sizes.toque, height: sizes.toque, alignItems: 'center', justifyContent: 'center', marginHorizontal: -space.xs },
  topoBotao: {
    width: sizes.botaoTopo,
    height: sizes.botaoTopo,
    borderRadius: sizes.botaoTopo / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.sobreMarinho.botao,
  },
  topoTitulo: { ...type.titulo, color: colors.branco },
  // Topo com a marca: canto de baixo reto (o conteúdo ou as abas encostam nele)
  topoMarca: { backgroundColor: colors.marinho, paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.md },
  topoMarcaLinha: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  topoMarcaTextos: { flex: 1, flexShrink: 1, gap: space.xs / 2 },
  cabecalho: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, marginTop: space.sm },
  cabecalhoLinha: { borderTopWidth: borders.fina, borderTopColor: colors.divisoria, paddingTop: space.lg },
  contador: { paddingHorizontal: space.sm + space.xs / 2, paddingVertical: space.xs, borderRadius: radius.md - space.xs / 2 },
  barraFixa: {
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    backgroundColor: colors.superficie,
    borderTopLeftRadius: radius.folha,
    borderTopRightRadius: radius.folha,
    ...elevated,
  },
  linkAcao: { minHeight: sizes.toque, justifyContent: 'center', paddingLeft: space.sm, marginVertical: -space.sm },
  // Card padrão: borda de 2 no destaque, com o padding encolhendo a diferença para o conteúdo não pular
  item: {
    backgroundColor: colors.superficie,
    borderRadius: radius.cartaoAtividade,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    padding: space.md + space.xs / 2,
    gap: space.sm,
  },
  itemDestaque: { borderWidth: borders.campo, borderColor: colors.naoFeito, padding: space.md + space.xs / 2 - (borders.campo - borders.fina) },
  itemTopo: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  itemIcone: { width: sizes.iconeAcao, height: sizes.iconeAcao, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  // A caixa de marcar (24) no alto, alinhada com a primeira linha do texto
  itemInicio: { minHeight: type.sobretitulo.lineHeight + type.tituloAtividade.lineHeight, justifyContent: 'center' },
  itemSelecionado: {
    borderWidth: borders.campo,
    borderColor: colors.marinho,
    backgroundColor: colors.selecionado,
    padding: space.md + space.xs / 2 - (borders.campo - borders.fina),
  },
  itemTextos: { flex: 1, gap: space.xs / 2 },
  itemParte: { borderTopWidth: borders.fina, borderTopColor: colors.divisoria, paddingTop: space.md - space.xs / 2, marginTop: space.xs / 2, gap: space.sm },
  itemRodape: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: space.sm, rowGap: space.xs },
  itemStatus: { flexDirection: 'row', alignItems: 'center', gap: space.xs, flexShrink: 1 },
  lista: {
    backgroundColor: colors.listaAcoes,
    borderRadius: radius.cartaoAtividade,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    overflow: 'hidden',
  },
  listaLinha: {
    minHeight: sizes.linhaLista,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md + space.xs / 2,
    paddingVertical: space.sm,
  },
  listaDivisoria: { borderTopWidth: borders.fina, borderTopColor: colors.divisoria },
  listaBranca: { backgroundColor: colors.superficie },
  rotuloCampo: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.md },
  iconeQuadro: { borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  cartaoInfo: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    padding: space.md + space.xs / 2,
    backgroundColor: colors.superficie,
    borderRadius: radius.cartaoAtividade,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
  },
  cartaoInfoTextos: { flex: 1, gap: space.xs / 2 },
  cartaoInfoAcao: { marginTop: space.xs, alignItems: 'flex-start' },
  itemValor: { marginLeft: 'auto', paddingLeft: space.sm },
  // Lista agrupada: um card branco, linhas separadas pela linha fina
  agrupada: {
    backgroundColor: colors.superficie,
    borderRadius: radius.cartaoAtividade,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    overflow: 'hidden',
  },
  linhaAgrupada: {
    minHeight: sizes.linhaAgrupada,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md + space.xs / 2,
    paddingVertical: space.sm + space.xs / 2,
    backgroundColor: colors.superficie,
  },
  linhaInicio: { minWidth: sizes.pontoPasso, alignItems: 'center' },
  linhaTextos: { flex: 1, flexShrink: 1, gap: space.xs / 2 },
  linhaValor: { alignItems: 'flex-end', gap: space.xs / 2, flexShrink: 0, maxWidth: '45%' },
  textoDireita: { textAlign: 'right' },
  // Estados de tela (vazio, erro) e o carregando
  estado: { alignItems: 'center', paddingVertical: space.xxl + space.sm, paddingHorizontal: space.lg },
  estadoCompacto: { paddingVertical: space.xl },
  estadoAcao: { marginTop: space.lg, alignItems: 'center' },
  carregando: { gap: space.md },
  carregandoLinha: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  esqueletoLinha: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: sizes.linhaAgrupada + space.sm, paddingHorizontal: space.md + space.xs / 2 },
  esqueletoIcone: { width: sizes.iconeAcao, height: sizes.iconeAcao, borderRadius: radius.md, backgroundColor: colors.esqueleto },
  esqueletoTextos: { flex: 1, gap: space.sm },
  esqueletoBarra: { height: space.md, borderRadius: space.md / 2, backgroundColor: colors.esqueleto },
  esqueletoBarraFina: { height: space.sm + space.xs / 2 },
  esqueletoValor: { width: space.xxl * 2 },
  // A seta → girada vira a ↗ do protótipo
  setaDiagonal: { transform: [{ rotate: '-45deg' }] },
  vazioIcone: {
    width: sizes.iconeEstado,
    height: sizes.iconeEstado,
    borderRadius: radius.cartaoAtividade,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.neutroSuave,
    marginBottom: space.md,
  },
  sheetVeil: { backgroundColor: colors.veu },
  sheet: {
    backgroundColor: colors.fundo,
    borderTopLeftRadius: radius.folha,
    borderTopRightRadius: radius.folha,
    paddingHorizontal: space.lg,
    ...elevated,
  },
  sheetBelow: { position: 'absolute', left: 0, right: 0, top: '100%', backgroundColor: colors.fundo },
  // Área de arrastar: alça e título
  sheetTop: { paddingTop: space.sm },
  sheetHandle: { alignSelf: 'center', width: space.xxl, height: space.xs, borderRadius: space.xs / 2, backgroundColor: colors.bordaCampo },
  sheetFlutuante: {
    backgroundColor: colors.superficie,
    borderRadius: radius.folhaFlutuante,
    marginHorizontal: space.lg,
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
    ...elevated,
  },
  // Título e X: o X tem 48 de toque, puxado para a borda para o quadrado alinhar com o conteúdo
  sheetTopoFlutuante: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingTop: space.sm, marginRight: -space.xs },
  sheetFecharToque: { width: sizes.toque, height: sizes.toque, alignItems: 'center', justifyContent: 'center' },
  sheetFechar: {
    width: sizes.botaoFechar,
    height: sizes.botaoFechar,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.botaoFechar,
  },
  option: {
    minHeight: sizes.toque,
    justifyContent: 'center',
    backgroundColor: colors.superficie,
    borderRadius: radius.md,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    padding: space.md,
    gap: space.xs / 2,
  },
  optionActive: { borderWidth: borders.campo, borderColor: colors.marinho, padding: space.md - (borders.campo - borders.fina) },
  optionText: { ...type.textoForte },
  checkOption: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  checkBox: {
    width: sizes.icone,
    height: sizes.icone,
    borderRadius: radius.sm,
    borderWidth: borders.campo,
    borderColor: colors.bordaCampo,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkBoxOn: { backgroundColor: colors.marinho, borderColor: colors.marinho },
  toastArea: { position: 'absolute', left: space.lg, right: space.lg },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: sizes.toque,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    backgroundColor: colors.superficie,
    ...elevated,
  },
  toastIcon: {
    width: sizes.icone + space.sm,
    height: sizes.icone + space.sm,
    borderRadius: (sizes.icone + space.sm) / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.feitoSuave,
  },
})
