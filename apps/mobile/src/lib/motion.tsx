import * as Battery from 'expo-battery'
import * as Haptics from 'expo-haptics'
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Platform } from 'react-native'
import {
  cubicBezier,
  Easing,
  LinearTransition,
  ReduceMotion,
  useReducedMotion,
  withDelay,
  withTiming,
  type CSSAnimationKeyframes,
  type CSSAnimationProperties,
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

// Troca no lugar (check-out no Meu dia): o conteúdo antigo sai em 120 ms e só então o novo entra (o atraso de entrada
// é a duração da saída). Com movimento reduzido, as mesmas trocas sem deslocamento.

const tr = motion.troca

/** Conteúdo antigo saindo: só fade. */
export const saidaTroca: EntryExitAnimationFunction = () => {
  'worklet'
  return { initialValues: { opacity: 1 }, animations: { opacity: withTiming(0, tempo(tr.sai)) } }
}

/** Conteúdo novo entrando no lugar do antigo: fade, depois que o antigo saiu. */
export const entradaTroca: EntryExitAnimationFunction = () => {
  'worklet'
  return { initialValues: { opacity: 0 }, animations: { opacity: withDelay(tr.sai, withTiming(1, tempo(tr.entra)), ReduceMotion.Never) } }
}

/** Etapa seguinte de um fluxo (bloqueio de justificativas): vem 24 dp da direita, com fade, em 200 ms. */
export const entradaPelaDireita: EntryExitAnimationFunction = () => {
  'worklet'
  const cfg = tempo(motion.duracao.padrao)
  return {
    initialValues: { opacity: 0, transform: [{ translateX: motion.deslocamento.etapa }] },
    animations: { opacity: withTiming(1, cfg), transform: [{ translateX: withTiming(0, cfg) }] },
  }
}

/** Etapa anterior voltando: vem 24 dp da esquerda, com fade, em 200 ms. */
export const entradaPelaEsquerda: EntryExitAnimationFunction = () => {
  'worklet'
  const cfg = tempo(motion.duracao.padrao)
  return {
    initialValues: { opacity: 0, transform: [{ translateX: -motion.deslocamento.etapa }] },
    animations: { opacity: withTiming(1, cfg), transform: [{ translateX: withTiming(0, cfg) }] },
  }
}

/** Barra de decisão que aparece (uma seleção começou): sobe 16 dp com fade em 200 ms. */
export const entradaBarra: EntryExitAnimationFunction = () => {
  'worklet'
  const cfg = tempo(motion.duracao.padrao)
  return {
    initialValues: { opacity: 0, transform: [{ translateY: motion.deslocamento.barra }] },
    animations: { opacity: withTiming(1, cfg), transform: [{ translateY: withTiming(0, cfg) }] },
  }
}

/** Barra de decisão saindo (a seleção acabou): desce 16 dp com fade em 150 ms. */
export const saidaBarra: EntryExitAnimationFunction = () => {
  'worklet'
  const cfg = tempo(motion.duracao.saida)
  return {
    initialValues: { opacity: 1, transform: [{ translateY: 0 }] },
    animations: { opacity: withTiming(0, cfg), transform: [{ translateY: withTiming(motion.deslocamento.barra, cfg) }] },
  }
}

/** Conteúdo novo do "Agora": entra subindo 8 dp. */
export const entradaTrocaSubindo: EntryExitAnimationFunction = () => {
  'worklet'
  const cfg = tempo(tr.entra)
  return {
    initialValues: { opacity: 0, transform: [{ translateY: tr.subidaAgora }] },
    animations: {
      opacity: withDelay(tr.sai, withTiming(1, cfg), ReduceMotion.Never),
      transform: [{ translateY: withDelay(tr.sai, withTiming(0, cfg), ReduceMotion.Never) }],
    },
  }
}

/** Número do topo: o antigo sai para cima... */
export const saidaNumero: EntryExitAnimationFunction = () => {
  'worklet'
  const cfg = tempo(tr.sai)
  return {
    initialValues: { opacity: 1, transform: [{ translateY: 0 }] },
    animations: { opacity: withTiming(0, cfg), transform: [{ translateY: withTiming(-tr.subidaNumero, cfg) }] },
  }
}

/** ...e o novo entra de baixo. */
export const entradaNumero: EntryExitAnimationFunction = () => {
  'worklet'
  const cfg = tempo(tr.numeroEntra)
  return {
    initialValues: { opacity: 0, transform: [{ translateY: tr.subidaNumero }] },
    animations: {
      opacity: withDelay(tr.sai, withTiming(1, cfg), ReduceMotion.Never),
      transform: [{ translateY: withDelay(tr.sai, withTiming(0, cfg), ReduceMotion.Never) }],
    },
  }
}

/** ✓ do cliente que acabou de virar "Feito": cresce de 0,9 enquanto a linha nova aparece. */
export const entradaCheckFeito: EntryExitAnimationFunction = () => {
  'worklet'
  return {
    initialValues: { transform: [{ scale: motion.escala.entrada }] },
    animations: { transform: [{ scale: withDelay(tr.sai, withTiming(1, tempo(tr.check)), ReduceMotion.Never) }] },
  }
}

/**
 * Quem está em volta de uma troca (as linhas de baixo, quando uma linha muda de altura) acompanha em vez de pular.
 * Com movimento reduzido, nada de transição de lugar: as telas passam `undefined`.
 */
export const transicaoLugar = LinearTransition.duration(tr.entra).easing(curvas.saida).reduceMotion(ReduceMotion.Never)

/**
 * Passos do Atendimento: quando um passo vira "feito" e o próximo abre em cartão, a lista fecha (ou abre) o espaço em
 * vez de pular. Com movimento reduzido, a tela passa `undefined`.
 */
export const transicaoPasso = LinearTransition.duration(motion.atendimento.lugar).easing(curvas.movimento).reduceMotion(ReduceMotion.Never)

/**
 * Cascata das listas das outras telas: na primeira vez que a tela abre na sessão do app, as primeiras linhas sobem uma
 * a uma (a mesma do Meu dia: 380 ms, 12 dp, 40 ms entre elas, só as 8 primeiras). Voltar para a tela, atualizar ou
 * trocar de seletor não repete. `chave`: o nome da tela; `pronto`: os dados chegaram.
 */
const cascatasTocadas = new Set<string>()
export function useCascataLista(chave: string, pronto: boolean) {
  const { reduzido } = useMovimento()
  const cz = motion.cascata
  const [ativa, setAtiva] = useState(() => !cascatasTocadas.has(chave))
  useEffect(() => {
    if (!pronto || !ativa) return
    cascatasTocadas.add(chave)
    const fim = setTimeout(() => setAtiva(false), cz.atraso + cz.tetoIntervalo + cz.linha + 200)
    return () => clearTimeout(fim)
  }, [chave, pronto, ativa, cz])
  return (i: number): CSSAnimationProperties | null =>
    ativa && pronto && i < cz.linhas ? cascata(cz.atraso + Math.min(i * cz.intervalo, cz.tetoIntervalo), cz.linha, cz.subidaLinha, reduzido) : null
}

// Cascata da primeira abertura (CSS animation do Reanimated: toca uma vez quando a peça monta). Os quadros-chave
// ficam prontos aqui, um objeto por subida, para a animação não recomeçar quando a tela redesenha.
const quadrosFade: CSSAnimationKeyframes = { from: { opacity: 0 }, to: { opacity: 1 } }
const quadrosSubir = new Map<number, CSSAnimationKeyframes>()
function quadros(subida: number) {
  if (subida === 0) return quadrosFade
  let q = quadrosSubir.get(subida)
  if (!q) {
    q = { from: { opacity: 0, transform: [{ translateY: subida }] }, to: { opacity: 1, transform: [{ translateY: 0 }] } }
    quadrosSubir.set(subida, q)
  }
  return q
}

/**
 * Peça que entra na cascata: sobe `subida` dp com fade, depois de `atraso` ms (antes disso fica invisível). Com
 * movimento reduzido, só o fade.
 */
export function cascata(atraso: number, duracao: number, subida: number, reduzido: boolean): CSSAnimationProperties {
  return {
    animationName: quadros(reduzido ? 0 : subida),
    animationDuration: duracao,
    animationDelay: atraso,
    animationTimingFunction: curvasCss.saida,
    animationFillMode: 'backwards',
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
  /** Passou de uma vaga para outra (cartão arrastado na lista) */
  selecao: () => tocar(Haptics.AndroidHaptics.Segment_Tick, () => Haptics.selectionAsync()),
}
