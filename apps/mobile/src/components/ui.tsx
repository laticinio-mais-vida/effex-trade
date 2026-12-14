import Ionicons from '@expo/vector-icons/Ionicons'
import { Image } from 'expo-image'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ActivityIndicator,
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
  type CSSTransitionProperties,
  Extrapolation,
  interpolate,
  LayoutAnimationConfig,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import { resolveUrl } from '@/lib/config'
import {
  curvasCss,
  elastico,
  entradaAviso,
  entradaAvisoRapido,
  entradaCheck,
  entradaFade,
  entradaRotulo,
  entradaSurgir,
  projetar,
  saidaAvisoRapido,
  saidaFade,
  saidaRotulo,
  sentir,
  tempo,
  useMovimento,
} from '@/lib/motion'
import { borders, colors, elevated, motion, radius, sizes, space, tabular, tones, type, type Tone } from '@/lib/theme'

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

export function Screen({
  children,
  refreshing,
  onRefresh,
  padded = true,
  footer,
}: {
  children: ReactNode
  refreshing?: boolean
  onRefresh?: () => void
  padded?: boolean
  footer?: ReactNode
}) {
  return (
    <View style={{ flex: 1, backgroundColor: colors.fundo }}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[padded && { padding: space.lg, gap: space.sm }, { paddingBottom: space.xxl + space.sm }]}
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} colors={[colors.marinho]} /> : undefined}
      >
        {/* O que já está na tela quando ela abre não anima; só o que surge depois (ex.: um aviso novo) */}
        <LayoutAnimationConfig skipEntering>{children}</LayoutAnimationConfig>
      </ScrollView>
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
 * approve/reject: decisões, na cor do resultado. exit: ação rara destrutiva (Sair). text: ação de texto.
 * Os nomes antigos continuam valendo: success = approve, danger = reject, ghost = text.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'approve' | 'reject' | 'exit' | 'text' | 'success' | 'danger' | 'ghost'

const buttonPalette: Record<'primary' | 'secondary' | 'approve' | 'reject' | 'exit', { bg: string; fg: string; border: string; borderWidth: number }> = {
  primary: { bg: colors.marinho, fg: colors.branco, border: colors.marinho, borderWidth: 0 },
  secondary: { bg: colors.superficie, fg: colors.marinho, border: colors.marinho, borderWidth: borders.botao },
  approve: { bg: colors.feito, fg: colors.branco, border: colors.feito, borderWidth: 0 },
  reject: { bg: colors.naoFeito, fg: colors.branco, border: colors.naoFeito, borderWidth: 0 },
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

/** Par de decisão: lado a lado, na cor do resultado. Negativa à esquerda, positiva à direita. */
export function DecisionPair({ negative, positive }: { negative: DecisionButton; positive: DecisionButton }) {
  return (
    <View style={styles.pair}>
      <Button variant="reject" {...negative} style={{ flex: 1 }} />
      <Button variant="approve" {...positive} style={{ flex: 1 }} />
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
export function Field({ label, hint, error, ...props }: TextInputProps & { label?: string; hint?: string; error?: string | null }) {
  const [focused, setFocused] = useState(false)
  return (
    <View style={{ gap: space.xs }}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <TextInput
        placeholderTextColor={colors.bordaCampo}
        selectionColor={colors.marinho}
        cursorColor={colors.marinho}
        {...props}
        onFocus={(e) => {
          setFocused(true)
          props.onFocus?.(e)
        }}
        onBlur={(e) => {
          setFocused(false)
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
            <Animated.Text style={[styles.segmentText, transicaoCorTexto, on && styles.segmentTextActive]} numberOfLines={1}>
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
export function Banner({ text, tone = 'info' }: { text: string; tone?: 'info' | 'warning' | 'danger' | 'success' }) {
  const { reduzido } = useMovimento()
  const map = {
    info: [colors.marinho, colors.neutroSuave],
    warning: [colors.naoFeito, colors.neutroSuave],
    danger: [colors.naoFeito, colors.naoFeitoSuave],
    success: [colors.feito, colors.feitoSuave],
  } as const
  const [bar, bg] = map[tone]
  return (
    <Animated.View entering={reduzido ? entradaFade : entradaAviso} style={[styles.banner, { backgroundColor: bg, borderLeftColor: bar }]}>
      <Text style={styles.bannerText}>{text}</Text>
    </Animated.View>
  )
}

export function EmptyState({ title, text }: { title: string; text?: string }) {
  const { reduzido } = useMovimento()
  return (
    <Animated.View
      entering={reduzido ? entradaFade : entradaSurgir}
      style={{ alignItems: 'center', paddingVertical: space.xxl + space.sm, paddingHorizontal: space.lg }}
    >
      <Text style={[styles.sectionTitle, { textAlign: 'center' }]}>{title}</Text>
      {text ? <Text style={[styles.muted, { textAlign: 'center', marginTop: space.sm }]}>{text}</Text> : null}
    </Animated.View>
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

/**
 * Folha que sobe de baixo, com título e "Fechar". O véu esmaece e a folha sobe com mola; fecha mais rápido do que abre.
 * Arrastar o topo (alça e título) para baixo também fecha: um puxão rápido basta, mesmo curto. Solta antes, ela volta
 * ao lugar. A lista da folha não arrasta, para não brigar com a rolagem. Com movimento reduzido, só o fade.
 */
export function Sheet({
  visible,
  title,
  onClose,
  flutuante,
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
  children: ReactNode
}) {
  const insets = useSafeAreaInsets()
  // A flutuante fica acima da borda de baixo: para sair inteira da tela, desce também essa margem
  const margemBaixo = flutuante ? insets.bottom + space.lg : 0
  const { height: screenHeight } = useWindowDimensions()
  const { reduzido } = useMovimento()
  const [mounted, setMounted] = useState(visible)
  // Altura medida da folha (vale com a letra a 130%), posição (0 = aberta) e opacidade
  const height = useSharedValue(0)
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
    setMounted(false)
  }

  function leave() {
    leaving.current = true
    const done = (finished?: boolean) => {
      'worklet'
      if (finished) scheduleOnRN(afterLeave)
    }
    if (reduzido) opacity.set(withTiming(0, tempo(motion.duracao.saida), done))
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
  const sheetStyle = useAnimatedStyle(() => ({ opacity: opacity.get(), transform: [{ translateY: y.get() }] }))

  return (
    <Modal visible={mounted} animationType="none" transparent onRequestClose={onClose}>
      {/* No Android, o Modal é outra janela: os gestos precisam da raiz deles aqui dentro */}
      <GestureHandlerRootView style={{ flex: 1 }}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.sheetVeil, veilStyle]} />
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel="Fechar" />
          <Animated.View
            style={[
              flutuante ? [styles.sheetFlutuante, { marginBottom: margemBaixo }] : [styles.sheet, { paddingBottom: insets.bottom + space.lg }],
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
            {flutuante ? null : <View style={[styles.sheetBelow, { height: screenHeight }]} />}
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
            <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 520 }} contentContainerStyle={{ gap: space.sm, paddingTop: space.sm }}>
              <LayoutAnimationConfig skipEntering>{children}</LayoutAnimationConfig>
            </ScrollView>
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
export function CheckOption({ label, detail, checked, onPress }: { label: string; detail?: string; checked: boolean; onPress: () => void }) {
  const { reduzido } = useMovimento()
  return (
    <Pressavel
      accessibilityRole="checkbox"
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
  useEffect(() => {
    if (visible) setText('')
  }, [visible])
  const ok = text.trim().length >= minLength
  return (
    <Sheet visible={visible} title={title} onClose={onClose}>
      {message ? <Text style={styles.text}>{message}</Text> : null}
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
  banner: { borderLeftWidth: borders.destaque, borderRadius: radius.sm, padding: space.md },
  bannerText: { ...type.texto },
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
    borderLeftWidth: borders.destaque,
    borderLeftColor: colors.feito,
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
