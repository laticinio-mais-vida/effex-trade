import Ionicons from '@expo/vector-icons/Ionicons'
import { useEffect, useRef, useState, type ComponentRef } from 'react'
import { Modal, Pressable, StyleSheet, Text, useWindowDimensions, View, type LayoutRectangle } from 'react-native'
import Animated, { Extrapolation, interpolate, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { Pressavel } from '@/components/ui'
import { tempo, useMovimento } from '@/lib/motion'
import { colors, elevatedBotao, motion, radius, sizes, space, tones, type } from '@/lib/theme'

/** Uma ação da caixa. `travada`: aparece apagada, com o motivo no lugar do texto, e não abre nada. */
export type AcaoCaixa = {
  chave: string
  titulo: string
  texto: string
  icone: keyof typeof Ionicons.glyphMap
  /** Cor do ícone: verde (incluir), âmbar (almoço), vermelho (encerrar, que também pinta o título) ou marinho */
  tom: 'feito' | 'justificado' | 'naoFeito' | 'marinho'
  travada?: boolean
  onPress: () => void
}

const cx = motion.caixa
const LADO = sizes.botaoCaixa

/**
 * Caixa de ferramentas do Meu dia: as ações raras ("Outras ações") num botão no canto, em vez de um bloco no fim da
 * lista. Ao tocar, o próprio botão cresce para a esquerda e para cima e vira o painel: a barra marinho de baixo ganha
 * o título e o ✕, e as ações aparecem em cima. Fechar (✕, tocar fora ou voltar do Android) faz o caminho de volta, mais
 * rápido. Escolher uma ação fecha na hora e abre a tela dela, sem animação no caminho.
 *
 * O painel fica num Modal (cobre também a barra de abas) e começa exatamente em cima do botão, que foi medido na tela.
 * Largura e altura animam só nesta caixa, que está solta (posição absoluta) e tem o conteúdo em tamanho fixo por
 * dentro: nada mais da tela é recalculado. Interrompível: fechar no meio da abertura volta de onde está.
 * Com movimento reduzido, o painel só aparece e some em fade. Sem ações, o botão não aparece.
 */
export function CaixaFerramentas({ acoes }: { acoes: AcaoCaixa[] }) {
  const { reduzido } = useMovimento()
  const { width } = useWindowDimensions()
  const largura = Math.min(width - space.lg * 2, sizes.larguraCaixa)
  const botao = useRef<ComponentRef<typeof View>>(null)
  const [aberta, setAberta] = useState(false)
  // Onde o botão está na tela e o tamanho da janela do Modal (os dois ocupam a tela inteira)
  const [ancora, setAncora] = useState<LayoutRectangle | null>(null)
  const [raiz, setRaiz] = useState<{ width: number; height: number } | null>(null)
  // 0 = botão, 1 = painel; a opacidade do conteúdo; a do painel inteiro (só no movimento reduzido); a altura medida
  const p = useSharedValue(0)
  const conteudo = useSharedValue(0)
  const opacidade = useSharedValue(1)
  const altura = useSharedValue<number>(LADO)
  const medida = useRef(false)
  const fechando = useRef(false)
  // Ação escolhida: roda depois que o Modal fechou, para a tela nova (ou o Alert do almoço) não abrir por baixo dele
  const depois = useRef<(() => void) | null>(null)

  // As ações sumiram com a caixa aberta (o dia mudou numa atualização): fecha, para não reabrir sozinha depois
  const semAcoes = acoes.length === 0
  useEffect(() => {
    if (semAcoes && aberta) setAberta(false)
  }, [semAcoes, aberta])

  useEffect(() => {
    if (aberta || !depois.current) return
    const acao = depois.current
    depois.current = null
    acao()
  }, [aberta])

  function abrir() {
    botao.current?.measureInWindow((x, y, w, h) => {
      setAncora({ x, y, width: w, height: h })
      fechando.current = false
      medida.current = false
      if (reduzido) {
        opacidade.set(0)
        p.set(1)
        conteudo.set(1)
      } else {
        opacidade.set(1)
        p.set(0)
        conteudo.set(0)
      }
      setAberta(true)
    })
  }

  /** O painel mediu a própria altura (vale com a letra a 130%): agora cresce. */
  function medir(h: number) {
    altura.set(h)
    if (medida.current || fechando.current) return
    medida.current = true
    if (reduzido) {
      opacidade.set(withTiming(1, tempo(cx.fadeEntra)))
    } else {
      p.set(withTiming(1, tempo(cx.abre)))
      conteudo.set(withDelay(cx.atrasoConteudo, withTiming(1, tempo(cx.conteudo))))
    }
  }

  function desmontar() {
    fechando.current = false
    setAberta(false)
  }

  function fechar() {
    if (fechando.current) return
    fechando.current = true
    const fim = (terminou?: boolean) => {
      'worklet'
      if (terminou) scheduleOnRN(desmontar)
    }
    if (reduzido) {
      opacidade.set(withTiming(0, tempo(cx.fadeSai), fim))
    } else {
      conteudo.set(withTiming(0, tempo(cx.conteudoSai)))
      p.set(withTiming(0, tempo(cx.fecha), fim))
    }
  }

  function escolher(acao: AcaoCaixa) {
    depois.current = acao.onPress
    fechando.current = true
    setAberta(false)
  }

  const caixaEstilo = useAnimatedStyle(() => ({
    width: interpolate(p.get(), [0, 1], [LADO, largura]),
    height: interpolate(p.get(), [0, 1], [LADO, altura.get()]),
    borderRadius: interpolate(p.get(), [0, 1], [radius.caixa, radius.caixaAberta]),
    opacity: opacidade.get(),
  }))
  const veuEstilo = useAnimatedStyle(() => ({ opacity: p.get() * opacidade.get() }))
  const conteudoEstilo = useAnimatedStyle(() => ({ opacity: conteudo.get() }))
  // A grade sai girando e o ✕ entra girando, no ritmo do painel (no movimento reduzido o ✕ já está lá)
  const gradeEstilo = useAnimatedStyle(() => ({
    opacity: interpolate(p.get(), [0, 0.5], [1, 0], Extrapolation.CLAMP),
    transform: [{ rotate: `${p.get() * cx.giro}deg` }, { scale: interpolate(p.get(), [0, 1], [1, motion.escala.entrada]) }],
  }))
  const fecharEstilo = useAnimatedStyle(() => ({
    opacity: interpolate(p.get(), [0.5, 1], [0, 1], Extrapolation.CLAMP),
    transform: [{ rotate: `${(p.get() - 1) * cx.giro}deg` }, { scale: interpolate(p.get(), [0, 1], [motion.escala.entrada, 1]) }],
  }))

  if (acoes.length === 0) return null

  return (
    <>
      {/* O botão do canto (medido aqui, sem a escala do toque) */}
      <View ref={botao} collapsable={false} style={estilos.lugarBotao}>
        <Pressavel
          accessibilityRole="button"
          accessibilityLabel="Outras ações"
          accessibilityState={{ expanded: aberta }}
          onPress={abrir}
          style={[estilos.botao, elevatedBotao]}
        >
          <Ionicons name="grid" size={sizes.iconeComTexto} color={colors.sobreMarinho.feito} />
        </Pressavel>
      </View>

      <Modal visible={aberta} transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={fechar}>
        <View style={{ flex: 1 }} onLayout={(e) => setRaiz(e.nativeEvent.layout)}>
          <Animated.View style={[StyleSheet.absoluteFill, estilos.veu, veuEstilo]}>
            <Pressable style={StyleSheet.absoluteFill} onPress={fechar} accessibilityLabel="Fechar outras ações" />
          </Animated.View>
          {raiz && ancora ? (
            <Animated.View
              accessibilityViewIsModal
              style={[
                estilos.caixa,
                elevatedBotao,
                { right: raiz.width - ancora.x - ancora.width, bottom: raiz.height - ancora.y - ancora.height },
                caixaEstilo,
              ]}
            >
              {/* Conteúdo em tamanho fixo, preso ao canto de baixo à direita: a caixa só revela mais ou menos dele */}
              <View style={[estilos.dentro, { width: largura }]} onLayout={(e) => medir(e.nativeEvent.layout.height)}>
                <Animated.View style={[estilos.lista, conteudoEstilo]}>
                  {acoes.map((a, i) => (
                    <LinhaAcao key={a.chave} acao={a} primeira={i === 0} onPress={() => escolher(a)} />
                  ))}
                </Animated.View>
                <View style={estilos.barra}>
                  <Animated.Text style={[estilos.barraTitulo, conteudoEstilo]} numberOfLines={1}>
                    Outras ações
                  </Animated.Text>
                  <Pressable onPress={fechar} accessibilityRole="button" accessibilityLabel="Fechar outras ações" style={estilos.barraBotao}>
                    <Animated.View style={[estilos.barraIcone, gradeEstilo]}>
                      <Ionicons name="grid" size={sizes.iconeComTexto} color={colors.sobreMarinho.feito} />
                    </Animated.View>
                    <Animated.View style={[estilos.barraIcone, fecharEstilo]}>
                      <Ionicons name="close" size={sizes.icone} color={colors.branco} />
                    </Animated.View>
                  </Pressable>
                </View>
              </View>
            </Animated.View>
          ) : null}
        </View>
      </Modal>
    </>
  )
}

function LinhaAcao({ acao, primeira, onPress }: { acao: AcaoCaixa; primeira: boolean; onPress: () => void }) {
  const perigo = acao.tom === 'naoFeito'
  const cor = acao.travada
    ? { forte: colors.neutro, suave: colors.neutroSuave }
    : acao.tom === 'marinho'
      ? { forte: colors.marinho, suave: colors.acaoNeutra }
      : tones[acao.tom]
  const conteudo = (
    <>
      <View style={[estilos.icone, { backgroundColor: cor.suave }]}>
        <Ionicons name={acao.travada ? 'lock-closed-outline' : acao.icone} size={sizes.iconeComTexto} color={cor.forte} />
      </View>
      <View style={estilos.textos}>
        <Text style={[type.textoForte, perigo && { color: colors.naoFeito }, acao.travada && { color: colors.desabilitadoTexto }]}>{acao.titulo}</Text>
        <Text style={type.secundario}>{acao.texto}</Text>
      </View>
      {acao.travada ? null : <Ionicons name="arrow-forward" size={sizes.iconeComTexto} color={perigo ? colors.naoFeito : colors.textoSecundario} />}
    </>
  )
  const estilo = [estilos.linha, !primeira && estilos.linhaDivisoria]
  if (acao.travada) {
    return (
      <View style={estilo} accessible accessibilityRole="button" accessibilityState={{ disabled: true }} accessibilityLabel={`${acao.titulo}. ${acao.texto}`}>
        {conteudo}
      </View>
    )
  }
  return (
    <Pressavel accessibilityRole="button" accessibilityLabel={`${acao.titulo}. ${acao.texto}`} onPress={onPress} escala={motion.escala.cartao} style={estilo}>
      {conteudo}
    </Pressavel>
  )
}

const estilos = StyleSheet.create({
  lugarBotao: { position: 'absolute', right: space.lg, bottom: space.lg, width: LADO, height: LADO },
  botao: {
    width: LADO,
    height: LADO,
    borderRadius: radius.caixa,
    backgroundColor: colors.marinho,
    alignItems: 'center',
    justifyContent: 'center',
  },
  veu: { backgroundColor: colors.veu },
  caixa: { position: 'absolute', overflow: 'hidden', backgroundColor: colors.marinho },
  dentro: { position: 'absolute', right: 0, bottom: 0 },
  lista: { backgroundColor: colors.superficie, paddingVertical: space.xs },
  linha: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: sizes.linhaAcao,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    backgroundColor: colors.superficie,
  },
  linhaDivisoria: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divisoria },
  icone: { width: sizes.iconeAcao, height: sizes.iconeAcao, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  textos: { flex: 1, gap: space.xs / 2 },
  barra: { height: LADO, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.marinho },
  barraTitulo: { ...type.textoForte, color: colors.branco, flex: 1, paddingLeft: space.lg },
  barraBotao: { width: LADO, height: LADO, alignItems: 'center', justifyContent: 'center' },
  barraIcone: { position: 'absolute' },
})
