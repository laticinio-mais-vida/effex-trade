import Ionicons from '@expo/vector-icons/Ionicons'
import { useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, View, type AccessibilityActionEvent } from 'react-native'
import { GestureDetector, usePanGesture, type PanGestureActiveEvent } from 'react-native-gesture-handler'
import Animated, {
  cancelAnimation,
  measure,
  ReduceMotion,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useFrameCallback,
  useScrollOffset,
  useSharedValue,
  withSpring,
  withTiming,
  type AnimatedRef,
  type SharedValue,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { elastico, entradaRotulo, saidaRotulo, sentir, tempo, useMovimento } from '@/lib/motion'
import { borders, colors, elevated, motion, radius, sizes, space, tabular, type } from '@/lib/theme'

type Item = { id: string; title: string; subtitle?: string | null }
/** Onde a linha está na lista (y, sem o deslocamento do arrastar) e a altura dela, medidas com onLayout. */
type Medida = { y: number; h: number }
type Medidas = Record<string, Medida>

/** Espaço entre as linhas (o mesmo do estilo da lista): entra na conta das vagas. */
const GAP = space.sm

// Tempos, escala e rolagem automática do arrastar (motion.arrastar no theme.ts); a mola de assentar é a
// motion.mola.assentar, com a velocidade do dedo
const { arrastar } = motion
const MOLA_ASSENTAR = { ...motion.mola.assentar, reduceMotion: ReduceMotion.Never }

// Sombra do cartão levantado: a de `elevated`, acendendo enquanto ele sobe
const SOMBRA_OPACIDADE = typeof elevated.shadowOpacity === 'number' ? elevated.shadowOpacity : 0
const SOMBRA_ELEVACAO = elevated.elevation ?? 0

/** Topo (dp) da vaga `indice` de uma ordem, somando as alturas medidas de quem vem antes; null se falta medir alguém. */
function topoDaVaga(ordem: string[], m: Medidas, indice: number) {
  'worklet'
  let topo = 0
  for (let k = 0; k < indice; k++) {
    const o = m[ordem[k]!]
    if (!o) return null
    topo += o.h + GAP
  }
  return topo
}

/** Quanto a rolagem automática acelera (0 a 1) com o dedo a `distancia` dp da borda. */
function intensidade(distancia: number) {
  'worklet'
  return Math.min(1, Math.max(0, 1 - distancia / arrastar.faixaRolagem))
}

type Contexto = {
  medidas: SharedValue<Medidas>
  /** A ordem que está na tela: muda ao vivo enquanto o cartão é arrastado; o React só recebe a final, ao soltar. */
  ordemViva: SharedValue<string[]>
  ordemAntes: SharedValue<string[]>
  /** Id do cartão levantado (um por vez). */
  ativo: SharedValue<string | null>
  topoInicio: SharedValue<number>
  translacao: SharedValue<number>
  dedoAbs: SharedValue<number>
  /** Topo do cartão levantado na lista (dp). */
  dedoY: SharedValue<number>
  rolagemY: SharedValue<number>
  rolagemInicio: SharedValue<number>
  rolagemAtual: SharedValue<number>
  reposicionar: () => void
  aoLevantar: () => void
  aoSoltar: (ordem: string[], mudou: boolean) => void
}

/**
 * Lista para propor uma nova ordem arrastando o cliente até a vaga desejada. O número de cada um é a posição na ordem
 * proposta; todos os cartões ficam com o contorno padrão, sem marcar quem mudou de lugar.
 *
 * Arrastar: segurar o cartão (250 ms) ou pegar pela alça à direita (na hora) levanta o cartão (cresce 3%, ganha
 * sombra, um retorno tátil). Ele segue o dedo 1:1 e os outros deslizam para abrir a vaga (200 ms, curva movimento),
 * com um tique a cada vaga. Ao soltar, assenta com mola e a ordem nova vai para `onChange` uma vez. As vagas saem das
 * alturas medidas de cada linha (texto grande também). Com `rolagem` (o ref do contêiner que rola), segurar o cartão
 * perto da borda de cima ou de baixo rola a tela. Enquanto ninguém está segurando um cartão, a rolagem da tela e o
 * arrastar da folha seguem normais.
 *
 * Leitor de tela: cada linha tem as ações Mover para cima, para baixo, para o início e para o fim.
 *
 * Movimento reduzido: sem escala nem mola, e os outros trocam de vaga sem deslizar; o cartão segurado continua seguindo
 * o dedo (é manipulação direta).
 */
export function ReorderList({
  items,
  order,
  onChange,
  rolagem,
}: {
  items: Item[]
  order: string[]
  onChange: (order: string[]) => void
  /** Ref (useAnimatedRef) do ScrollView onde a lista está, para a rolagem automática. Sem ele, a lista não rola sozinha. */
  rolagem?: AnimatedRef<Animated.ScrollView>
}) {
  const { reduzido } = useMovimento()
  const byId = new Map(items.map((i) => [i.id, i]))

  // As linhas ficam no layout na ordem em que a lista abriu e quem as põe na vaga é o deslocamento (translateY): assim
  // a ordem nova chegando do React não move o layout e nada pisca. Só recomeça se mudarem os clientes da lista.
  const conjunto = [...order].sort().join('\n')
  const [base, setBase] = useState({ conjunto, ids: order })
  if (base.conjunto !== conjunto) setBase({ conjunto, ids: order })

  const listaRef = useAnimatedRef<Animated.View>()
  const medidasJs = useRef<Medidas>({})
  const medidas = useSharedValue<Medidas>({})
  const ordemViva = useSharedValue(order)
  const ordemAntes = useSharedValue(order)
  const ativo = useSharedValue<string | null>(null)
  const topoInicio = useSharedValue(0)
  const translacao = useSharedValue(0)
  const dedoAbs = useSharedValue(0)
  const dedoY = useSharedValue(0)
  const rolagemY = useScrollOffset(rolagem)
  const rolagemInicio = useSharedValue(0)
  const rolagemAtual = useSharedValue(0)

  // A ordem do React (a que já valia, a das ações do leitor de tela, a do reabrir) manda na tela quando ninguém arrasta
  useEffect(() => {
    if (ativo.get() === null) ordemViva.set(order)
  }, [order, ativo, ordemViva])

  function medir(id: string, y: number, h: number) {
    const atual = medidasJs.current[id]
    if (atual && atual.y === y && atual.h === h) return
    medidasJs.current = { ...medidasJs.current, [id]: { y, h } }
    medidas.set(medidasJs.current)
  }

  /** Põe o cartão levantado sob o dedo e, se ele passou da metade do vizinho, troca de vaga (os outros deslizam). */
  const reposicionar = () => {
    'worklet'
    const id = ativo.get()
    if (id === null) return
    const m = medidas.get()
    const proprio = m[id]
    if (!proprio) return
    const ordem = ordemViva.get()
    const resto = ordem.filter((x) => x !== id)
    // Topo da última vaga: daí para baixo (e acima da primeira) o cartão resiste em vez de sair da lista
    const ultimo = topoDaVaga(resto, m, resto.length)
    if (ultimo === null) return
    const bruto = topoInicio.get() + translacao.get() + rolagemAtual.get() - rolagemInicio.get()
    const topo = bruto < 0 ? elastico(bruto, proprio.h) : bruto > ultimo ? ultimo + elastico(bruto - ultimo, proprio.h) : bruto
    dedoY.set(topo)
    let acumulado = 0
    let vaga = 0
    for (; vaga < resto.length; vaga++) {
      const passo = m[resto[vaga]!]!.h + GAP
      if (topo < acumulado + passo / 2) break
      acumulado += passo
    }
    if (ordem[vaga] !== id) {
      const nova = resto.slice()
      nova.splice(vaga, 0, id)
      ordemViva.set(nova)
      scheduleOnRN(sentir.selecao)
    }
  }

  // Rolagem automática: só roda enquanto há um cartão levantado (liga no levantar, desliga no soltar)
  const autoRolagem = useFrameCallback((quadro) => {
    'worklet'
    if (!rolagem || ativo.get() === null) return
    const caixa = measure(rolagem)
    const lista = measure(listaRef)
    if (!caixa || !lista) return
    const dedo = dedoAbs.get()
    const fimCaixa = caixa.pageY + caixa.height
    // Só rola enquanto ainda há lista escondida para aquele lado
    const sobe = lista.pageY < caixa.pageY ? intensidade(dedo - caixa.pageY) : 0
    const desce = lista.pageY + lista.height > fimCaixa ? intensidade(fimCaixa - dedo) : 0
    const direcao = desce - sobe
    if (direcao === 0) return
    const atual = rolagemAtual.get()
    const proximo = Math.max(0, atual + (direcao * arrastar.velocidadeRolagem * (quadro.timeSincePreviousFrame ?? 16)) / 1000)
    if (proximo === atual) return
    rolagemAtual.set(proximo)
    scrollTo(rolagem, 0, proximo, false)
    reposicionar()
  }, false)

  function aoLevantar() {
    sentir.leve()
    if (rolagem) autoRolagem.setActive(true)
  }

  function aoSoltar(nova: string[], mudou: boolean) {
    sentir.leve()
    autoRolagem.setActive(false)
    if (mudou) onChange(nova)
  }

  /** Leitor de tela: leva o cliente para a vaga `destino` (o leitor não arrasta). */
  function moverPara(id: string, destino: number) {
    const atual = order.indexOf(id)
    const alvo = Math.max(0, Math.min(order.length - 1, destino))
    if (atual < 0 || alvo === atual) return
    const next = order.filter((x) => x !== id)
    next.splice(alvo, 0, id)
    onChange(next)
  }

  const ctx: Contexto = {
    medidas,
    ordemViva,
    ordemAntes,
    ativo,
    topoInicio,
    translacao,
    dedoAbs,
    dedoY,
    rolagemY,
    rolagemInicio,
    rolagemAtual,
    reposicionar,
    aoLevantar,
    aoSoltar,
  }

  return (
    <Animated.View ref={listaRef} style={estilos.lista}>
      {base.ids.map((id) => {
        const item = byId.get(id)
        const indice = order.indexOf(id)
        if (!item || indice < 0) return null
        return (
          <Linha
            key={id}
            item={item}
            indice={indice}
            total={order.length}
            reduzido={reduzido}
            ctx={ctx}
            onMedir={medir}
            onMover={moverPara}
          />
        )
      })}
    </Animated.View>
  )
}

function Linha({
  item,
  indice,
  total,
  reduzido,
  ctx,
  onMedir,
  onMover,
}: {
  item: Item
  indice: number
  total: number
  reduzido: boolean
  ctx: Contexto
  onMedir: (id: string, y: number, h: number) => void
  onMover: (id: string, destino: number) => void
}) {
  const { id } = item
  const n = indice + 1
  const { medidas, ordemViva, ordemAntes, ativo, topoInicio, translacao, dedoAbs, dedoY, rolagemY, rolagemInicio, rolagemAtual, reposicionar, aoLevantar, aoSoltar } = ctx
  /** Deslocamento da linha até a vaga dela (quando não está na mão). */
  const y = useSharedValue(0)
  /** 0 = na lista, 1 = levantado: escala e sombra. */
  const levantar = useSharedValue(0)

  // Mudou a vaga (outro cartão passou por ela) ou a altura de alguém: desliza até o lugar novo
  useAnimatedReaction(
    () => {
      const m = medidas.get()
      const proprio = m[id]
      if (!proprio) return null
      const ordem = ordemViva.get()
      const i = ordem.indexOf(id)
      if (i < 0) return null
      const topo = topoDaVaga(ordem, m, i)
      return topo === null ? null : topo - proprio.y
    },
    (alvo, anterior) => {
      if (alvo === null || alvo === anterior || ativo.get() === id) return
      if (anterior === null || reduzido) y.set(alvo)
      else y.set(withTiming(alvo, tempo(motion.duracao.padrao, 'movimento')))
    },
  )

  const estilo = useAnimatedStyle(() => {
    const proprio = medidas.get()[id]
    const segurado = ativo.get() === id
    const l = levantar.get()
    return {
      zIndex: segurado || l > 0 ? 1 : 0,
      shadowOpacity: SOMBRA_OPACIDADE * l,
      elevation: SOMBRA_ELEVACAO * l,
      transform: [
        { translateY: segurado && proprio ? dedoY.get() - proprio.y : y.get() },
        { scale: reduzido ? 1 : 1 + (arrastar.escala - 1) * l },
      ],
    }
  })

  // Os mesmos três momentos para segurar o cartão e para pegar pela alça, em funções nomeadas (o plugin dos worklets
  // não aceita espalhar um objeto nos hooks de gesto)
  const aoAtivar = (e: PanGestureActiveEvent) => {
    'worklet'
    if (ativo.get() !== null) return
    const proprio = medidas.get()[id]
    if (!proprio) return
    cancelAnimation(y)
    const topo = proprio.y + y.get()
    ativo.set(id)
    ordemAntes.set(ordemViva.get())
    topoInicio.set(topo)
    dedoY.set(topo)
    translacao.set(0)
    dedoAbs.set(e.absoluteY)
    const r = rolagemY.get()
    rolagemInicio.set(r)
    rolagemAtual.set(r)
    levantar.set(reduzido ? 1 : withTiming(1, tempo(motion.duracao.rapida)))
    scheduleOnRN(aoLevantar)
  }
  const aoMover = (e: PanGestureActiveEvent) => {
    'worklet'
    if (ativo.get() !== id) return
    translacao.set(e.translationY)
    dedoAbs.set(e.absoluteY)
    reposicionar()
  }
  const aoDesativar = (e: PanGestureActiveEvent) => {
    'worklet'
    if (ativo.get() !== id) return
    const m = medidas.get()
    const proprio = m[id]!
    const ordem = ordemViva.get()
    const alvo = (topoDaVaga(ordem, m, ordem.indexOf(id)) ?? topoInicio.get()) - proprio.y
    // Sai da mão onde está e vai para a vaga
    y.set(dedoY.get() - proprio.y)
    ativo.set(null)
    if (reduzido) {
      y.set(alvo)
      levantar.set(0)
    } else {
      y.set(withSpring(alvo, { ...MOLA_ASSENTAR, velocity: e.velocityY }))
      levantar.set(withTiming(0, tempo(motion.duracao.padrao)))
    }
    const antes = ordemAntes.get()
    scheduleOnRN(aoSoltar, ordem, ordem.some((x, i) => x !== antes[i]))
  }
  const segurar = usePanGesture({ activateAfterLongPress: arrastar.espera, onActivate: aoAtivar, onUpdate: aoMover, onDeactivate: aoDesativar })
  const alca = usePanGesture({ minDistance: 0, onActivate: aoAtivar, onUpdate: aoMover, onDeactivate: aoDesativar })

  const acoes = [
    indice > 0 && { name: 'moverCima', label: 'Mover para cima' },
    indice < total - 1 && { name: 'moverBaixo', label: 'Mover para baixo' },
    indice > 0 && { name: 'moverInicio', label: 'Mover para o início' },
    indice < total - 1 && { name: 'moverFim', label: 'Mover para o fim' },
  ].filter((a) => !!a)

  function acaoAcessivel(e: AccessibilityActionEvent) {
    const destinos: Record<string, number> = { moverCima: indice - 1, moverBaixo: indice + 1, moverInicio: 0, moverFim: total - 1 }
    const destino = destinos[e.nativeEvent.actionName]
    if (destino !== undefined) onMover(id, destino)
  }

  return (
    <Animated.View
      style={[estilos.levantavel, estilo]}
      onLayout={(e) => onMedir(id, e.nativeEvent.layout.y, e.nativeEvent.layout.height)}
      accessible
      accessibilityHint="Segure e arraste para mudar a posição"
      accessibilityActions={acoes}
      onAccessibilityAction={acaoAcessivel}
    >
      <GestureDetector gesture={segurar}>
        <View style={estilos.item}>
          <View style={estilos.numero}>
            <Animated.View key={n} entering={entradaRotulo} exiting={saidaRotulo} style={estilos.numeroCamada}>
              <Text style={estilos.numeroTexto}>{n}</Text>
            </Animated.View>
          </View>
          <View style={estilos.textos}>
            <Text style={type.tituloAtividade}>{item.title}</Text>
            {item.subtitle ? <Text style={type.secundario}>{item.subtitle}</Text> : null}
          </View>
          <GestureDetector gesture={alca}>
            <View style={estilos.alca} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              <Ionicons name="reorder-three" size={sizes.icone} color={colors.textoSecundario} />
            </View>
          </GestureDetector>
        </View>
      </GestureDetector>
    </Animated.View>
  )
}

const estilos = StyleSheet.create({
  lista: { gap: GAP },
  // Quem sobe e ganha sombra: o fundo e o canto do cartão, para a sombra do Android ter o contorno dele
  levantavel: {
    borderRadius: radius.cartaoAtividade,
    backgroundColor: colors.superficie,
    shadowColor: elevated.shadowColor,
    shadowRadius: elevated.shadowRadius,
    shadowOffset: elevated.shadowOffset,
  },
  // O card padrão, mais baixo, com o contorno fino de todos os cartões
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.superficie,
    borderRadius: radius.cartaoAtividade,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    paddingVertical: space.sm,
    paddingLeft: space.md + space.xs / 2,
    paddingRight: space.xs,
  },
  // Número em círculo (o mesmo do Meu dia); o antigo e o novo se sobrepõem no fade
  numero: {
    width: space.xxl,
    height: space.xxl,
    borderRadius: space.xxl / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.neutroSuave,
  },
  numeroCamada: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  numeroTexto: { ...type.textoForte, ...tabular, color: colors.neutro },
  textos: { flex: 1, flexShrink: 1, gap: space.xs / 2 },
  // Alça de arrastar: 48 dp de toque
  alca: { width: sizes.toque, height: sizes.toque, alignItems: 'center', justifyContent: 'center' },
})
