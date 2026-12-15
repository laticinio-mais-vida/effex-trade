import Ionicons from '@expo/vector-icons/Ionicons'
import { Image } from 'expo-image'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react'
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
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
  return (
    <View style={{ flex: 1, backgroundColor: colors.fundo }}>
      <Animated.ScrollView
        ref={rolagemRef}
        scrollEventThrottle={16}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[padded && { padding: space.lg, gap: space.sm }, { paddingBottom: space.xxl + space.sm }]}
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} colors={[colors.marinho]} /> : undefined}
      >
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
 * Abas sublinhadas (Liberações | Justificativas | Contestações): faixa branca com a linha de baixo, abas da mesma
 * largura, a ativa em marinho Bold com o traço verde embaixo e as outras em cinza SemiBold. Trocar é seco, como trocar
 * de aba: o traço muda de lugar sem deslizar. Com a letra grande, o rótulo encolhe para caber.
 */
export function AbasSublinhadas<T extends string>({
  options,
  value,
  onChange,
}: {
  /** contador: pendentes da parte, no âmbar do "Aguardando você", ao lado do nome (some no zero) */
  options: { value: T; label: string; contador?: number }[]
  value: T
  onChange: (v: T) => void
}) {
  return (
    <View style={styles.abas} accessibilityRole="tablist">
      {options.map((o) => {
        const on = o.value === value
        const contador = o.contador && o.contador > 0 ? String(o.contador) : null
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={contador ? `${o.label}, ${contador} ${o.contador === 1 ? 'pendente' : 'pendentes'}` : o.label}
            onPress={() => onChange(o.value)}
            style={({ pressed }) => [styles.aba, pressed && !on && styles.pressed]}
          >
            <View style={styles.abaLinha}>
              {/* O nome encolhe (e não o número) quando a aba aperta: texto grande, telas estreitas */}
              <Text
                style={[type.aba, styles.encolhe, on ? styles.abaTextoAtivo : styles.abaTexto]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
              >
                {o.label}
              </Text>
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
      })}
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
  // Dentro de uma folha: avisa quando ganha e perde o foco, para a folha ficar acima do teclado (ver Sheet)
  const folha = useContext(TecladoDaFolha)
  const campo = useRef<ComponentRef<typeof TextInput>>(null)
  return (
    <View style={{ gap: space.xs }}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <TextInput
        placeholderTextColor={colors.bordaCampo}
        selectionColor={colors.marinho}
        cursorColor={colors.marinho}
        {...props}
        ref={campo}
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
}: {
  titulo: string
  /** Linha pequena acima do título ("3 clientes") */
  sobre?: string | null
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
}: {
  acoes: { titulo: string; onPress: () => void; detalhe?: string | null; icone?: keyof typeof Ionicons.glyphMap; perigo?: boolean; disabled?: boolean }[]
}) {
  if (acoes.length === 0) return null
  return (
    <View style={styles.lista}>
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
            <Ionicons name="arrow-forward" size={sizes.iconeComTexto} color={colors.textoSecundario} style={styles.setaDiagonal} />
          </Pressavel>
        )
      })}
    </View>
  )
}

/** Lista vazia: o ícone num quadrado neutro (opcional), o título e uma linha explicando. */
export function EmptyState({ title, text, icone }: { title: string; text?: string; icone?: keyof typeof Ionicons.glyphMap }) {
  const { reduzido } = useMovimento()
  return (
    <Animated.View
      entering={reduzido ? entradaFade : entradaSurgir}
      style={{ alignItems: 'center', paddingVertical: space.xxl + space.sm, paddingHorizontal: space.lg }}
    >
      {icone ? (
        <View style={styles.vazioIcone}>
          <Ionicons name={icone} size={sizes.icone} color={colors.neutro} />
        </View>
      ) : null}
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
  // Escrevendo num campo da folha (só Android): ela fica no alto da tela. Nesse estado fecha em fade e não arrasta.
  const [alto, setAlto] = useState(false)
  // Espaço no fim da rolagem enquanto escreve, para o campo que fica mais embaixo poder subir acima do teclado
  const [folga, setFolga] = useState(0)
  // Pedido de rolar até o campo, cumprido depois que a folha se arruma (ver o efeito abaixo)
  const [pedidoRolagem, setPedidoRolagem] = useState(0)
  const rolarAte = useRef<number | null>(null)
  const saidaFoco = useRef<ReturnType<typeof setTimeout> | null>(null)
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
          setAlto(false)
          setFolga(0)
        }, motion.duracao.rapida)
      },
    }),
    [janela, topoAlto, deslocamento],
  )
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
    enabled: !reduzido && !alto,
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
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel="Fechar" />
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
            <Animated.ScrollView
              ref={rolagem}
              scrollEventThrottle={16}
              keyboardShouldPersistTaps="handled"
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
  // A seta → girada vira a ↗ do protótipo
  setaDiagonal: { transform: [{ rotate: '-45deg' }] },
  vazioIcone: {
    width: sizes.toque,
    height: sizes.toque,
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
