import * as Battery from 'expo-battery'
import * as Haptics from 'expo-haptics'
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { Platform } from 'react-native'
import {
  cubicBezier,
  Easing,
  ReduceMotion,
  useReducedMotion,
  withTiming,
  type EntryExitAnimationFunction,
  type WithTimingConfig,
} from 'react-native-reanimated'
import { motion } from '@/lib/theme'

// Base do movimento do app: curvas prontas, movimento reduzido, entradas e saídas e o retorno tátil. Os valores vêm
// de `motion` em @/lib/theme.

type Curva = keyof typeof motion.curva

const bezier = (c: Curva) => {
  const [x1, y1, x2, y2] = motion.curva[c]
  return { easing: Easing.bezier(x1, y1, x2, y2), css: cubicBezier(x1, y1, x2, y2) }
}
const saida = bezier('saida')
const movimento = bezier('movimento')
const folha = bezier('folha')
const empurrao = bezier('empurrao')

/** Curvas para withTiming e para as entradas e saídas. */
export const curvas = { saida: saida.easing, movimento: movimento.easing, folha: folha.easing, empurrao: empurrao.easing }

/** Curvas para as transições CSS do Reanimated (transitionTimingFunction). */
export const curvasCss = { saida: saida.css, movimento: movimento.css, folha: folha.css, empurrao: empurrao.css }


/**
 * Quem decide o movimento reduzido é o app (useMovimento), não o Reanimated: por isso toda animação daqui roda com
 * ReduceMotion.Never, e a versão reduzida já vem sem deslocamento e com o fade.
 */
export function tempo(duracao: number, curva: Curva = 'saida'): WithTimingConfig {
  'worklet'
  return { duration: duracao, easing: curvas[curva], reduceMotion: ReduceMotion.Never }
}

const MovimentoContext = createContext({ reduzido: false })

/**
 * Movimento reduzido: "Remover animações" ligado no Android ou economia de bateria ligada. Fica uma vez na raiz do app,
 * para não abrir uma consulta à bateria por componente.
 */
export function MovimentoProvider({ children }: { children: ReactNode }) {
  const sistema = useReducedMotion()
  const bateria = Battery.useLowPowerMode()
  const value = useMemo(() => ({ reduzido: sistema || bateria }), [sistema, bateria])
  return <MovimentoContext value={value}>{children}</MovimentoContext>
}

/** `reduzido`: sem deslocamento, escala nem mola; ficam opacidade e cor. */
export function useMovimento() {
  return useContext(MovimentoContext)
}

/**
 * Onde um arrasto pararia se o dedo continuasse desacelerando (forma de decaimento exponencial da Apple). Assim um
 * puxão rápido e curto vale tanto quanto um arrasto longo.
 */
export function projetar(velocidade: number, desaceleracao = 0.998) {
  'worklet'
  return ((velocidade / 1000) * desaceleracao) / (1 - desaceleracao)
}

/** Resistência além do limite: quanto mais se puxa, menos o elemento acompanha (em vez de parar seco). */
export function elastico(excesso: number, dimensao: number, constante = 0.55) {
  'worklet'
  return (excesso * dimensao * constante) / (dimensao + constante * Math.abs(excesso))
}

// Entradas e saídas (layout animations). Ficam fora dos componentes, como pede o Reanimated.

const d = motion.deslocamento.entrada

/** Aviso (faixa) entrando: desce 8 dp com fade. */
export const entradaAviso: EntryExitAnimationFunction = () => {
  'worklet'
  const cfg = tempo(motion.duracao.padrao)
  return {
    initialValues: { opacity: 0, transform: [{ translateY: -d }] },
    animations: { opacity: withTiming(1, cfg), transform: [{ translateY: withTiming(0, cfg) }] },
  }
}

/** Conteúdo que surge de baixo (lista vazia, aviso rápido): sobe 8 dp com fade. */
export const entradaSurgir: EntryExitAnimationFunction = () => {
  'worklet'
  const cfg = tempo(motion.duracao.padrao)
  return {
    initialValues: { opacity: 0, transform: [{ translateY: d }] },
    animations: { opacity: withTiming(1, cfg), transform: [{ translateY: withTiming(0, cfg) }] },
  }
}

/** Movimento reduzido: só o fade. */
export const entradaFade: EntryExitAnimationFunction = () => {
  'worklet'
  return { initialValues: { opacity: 0 }, animations: { opacity: withTiming(1, tempo(motion.duracao.padrao)) } }
}

export const saidaFade: EntryExitAnimationFunction = () => {
  'worklet'
  return { initialValues: { opacity: 1 }, animations: { opacity: withTiming(0, tempo(motion.duracao.saida)) } }
}

/** Aviso rápido (toast) entrando: sobe 8 dp com fade, um pouco mais calmo que o resto (250 ms). */
export const entradaAvisoRapido: EntryExitAnimationFunction = () => {
  'worklet'
  const cfg = tempo(motion.duracao.aviso)
  return {
    initialValues: { opacity: 0, transform: [{ translateY: d }] },
    animations: { opacity: withTiming(1, cfg), transform: [{ translateY: withTiming(0, cfg) }] },
  }
}

/** Aviso rápido saindo: desce pelo mesmo lado por onde entrou, mais rápido (150 ms). */
export const saidaAvisoRapido: EntryExitAnimationFunction = () => {
  'worklet'
  const cfg = tempo(motion.duracao.saida)
  return {
    initialValues: { opacity: 1, transform: [{ translateY: 0 }] },
    animations: { opacity: withTiming(0, cfg), transform: [{ translateY: withTiming(d, cfg) }] },
  }
}

/** Rótulo de botão que troca ("Tirar foto" → "Enviando...") e ✓ que aparece. */
export const entradaRotulo: EntryExitAnimationFunction = () => {
  'worklet'
  return { initialValues: { opacity: 0 }, animations: { opacity: withTiming(1, tempo(motion.duracao.rapida)) } }
}

export const saidaRotulo: EntryExitAnimationFunction = () => {
  'worklet'
  return { initialValues: { opacity: 1 }, animations: { opacity: withTiming(0, tempo(motion.duracao.rapidaSaida)) } }
}

/** ✓ da caixa de marcar: cresce de 0,9 com fade. */
export const entradaCheck: EntryExitAnimationFunction = () => {
  'worklet'
  const cfg = tempo(motion.duracao.toque)
  return {
    initialValues: { opacity: 0, transform: [{ scale: motion.escala.entrada }] },
    animations: { opacity: withTiming(1, cfg), transform: [{ scale: withTiming(1, cfg) }] },
  }
}

/**
 * Retorno tátil: um por evento, no mesmo instante do visual e nunca como único retorno. No Android usa o do próprio
 * sistema (respeita a configuração do celular); antes do Android 11, que não tem Confirmar/Rejeitar, cai na vibração.
 */
function tocar(android: Haptics.AndroidHaptics, reserva: () => Promise<void>) {
  const falhou = () => reserva().catch(() => {})
  if (Platform.OS === 'android') Haptics.performAndroidHapticsAsync(android).catch(falhou)
  else void falhou()
}

export const sentir = {
  /** Deu certo (check-out concluído, app liberado) */
  sucesso: () => tocar(Haptics.AndroidHaptics.Confirm, () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  /** Foi recusado (check-out não realizado) */
  erro: () => tocar(Haptics.AndroidHaptics.Reject, () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
  /** Algo encaixou (folha que volta ao lugar) */
  leve: () => tocar(Haptics.AndroidHaptics.Context_Click, () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
}
