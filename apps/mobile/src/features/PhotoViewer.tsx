import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons'
import { Image } from 'expo-image'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { ActivityIndicator, Modal, ScrollView, StyleSheet, Text, useWindowDimensions, View, type ScrollViewInstance } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { BotaoContorno, BotaoTopo } from '@/components/ui'
import { resolveUrl } from '@/lib/config'
import { colors, elevated, motion, radius, sizes, space, type } from '@/lib/theme'

/** A foto do visualizador: ainda carregando, carregada ou com erro (sem internet, arquivo que não abre). */
export type EstadoFoto = 'carregando' | 'ok' | 'erro'

type ViewerState = {
  typing: boolean
  setTyping: (on: boolean) => void
  scroll: RefObject<ScrollViewInstance | null>
  /** O painel monta a folha (ViewerInfo) e o rodapé (ViewerFooter) por conta própria */
  slots: boolean
  foto: EstadoFoto
}

const ViewerContext = createContext<ViewerState>({ typing: false, setTyping: () => {}, scroll: { current: null }, slots: false, foto: 'carregando' })

/** Motivo que bloqueia a decisão enquanto a foto não abriu (o par de decisão mostra embaixo) */
export const MOTIVO_FOTO = 'Carregue a foto para conferir'

/**
 * Estado da foto aberta no visualizador, para o painel de decisão: com erro, os botões ficam bloqueados até a foto
 * carregar (ninguém decide sem ver a foto).
 */
export function useEstadoFoto() {
  return useContext(ViewerContext).foto
}

/**
 * Enquanto `on` (ex.: escrevendo a justificativa), o visualizador encolhe a foto e leva o painel para o alto da tela,
 * para o teclado abrir abaixo da caixa de texto. No Android o Modal ocupa a tela toda (edge-to-edge) e não encolhe
 * quando o teclado abre, então sem isso o teclado cobria a caixa, que fica na parte de baixo.
 */
export function useViewerTyping(on: boolean) {
  const { setTyping } = useContext(ViewerContext)
  useEffect(() => {
    setTyping(on)
    return () => setTyping(false)
  }, [on, setTyping])
}

/** Folha creme com os dados da foto (rola), com os cantos de cima arredondados. Escrevendo, ocupa a tela e volta ao topo. */
export function ViewerInfo({ children }: { children: ReactNode }) {
  const { typing, scroll, slots } = useContext(ViewerContext)
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  // Ao começar a escrever, o painel volta ao topo: a caixa de texto fica logo abaixo da foto pequena
  useEffect(() => {
    if (typing) scroll.current?.scrollTo({ y: 0, animated: false })
  }, [typing, scroll])
  return (
    <ScrollView
      ref={scroll}
      style={[estilos.folha, typing ? estilos.folhaCheia : { maxHeight: slots ? '38%' : '48%' }]}
      // Escrevendo, sobra espaço embaixo para rolar o painel por cima do teclado (o resto fica atrás dele)
      contentContainerStyle={[
        estilos.folhaConteudo,
        { paddingBottom: typing ? Math.round(height * 0.5) : slots ? space.lg : insets.bottom + space.lg },
      ]}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  )
}

/**
 * Botões de decisão fixos no rodapé: a barra branca do Atendimento (cantos de cima arredondados, sombra), sobre o creme
 * da folha de dados. Somem enquanto se escreve: aí os botões ficam junto da caixa, no alto.
 */
export function ViewerFooter({ children }: { children: ReactNode }) {
  const { typing } = useContext(ViewerContext)
  const insets = useSafeAreaInsets()
  if (typing) return null
  return (
    <View style={estilos.rodapeFundo}>
      <View style={[estilos.rodape, { paddingBottom: insets.bottom + space.md }]}>{children}</View>
    </View>
  )
}

/**
 * Foto inteira sobre fundo preto, com a folha creme de dados embaixo. Com `slots`, o painel usa ViewerInfo e
 * ViewerFooter (foto maior e decisão no rodapé fixo); sem, o conteúdo vai inteiro na folha.
 *
 * Fechar é o botão redondo do topo (o mesmo do topo marinho). Quando a foto troca com o visualizador aberto, só a foto
 * troca, em fade (o da própria imagem): o quadro, o botão e a folha ficam parados.
 *
 * Enquanto a foto carrega, um indicador discreto no meio. Se ela não carregar: a foto cortada, o aviso e "Tentar de
 * novo", que pede a imagem outra vez. O estado vai para o painel por useEstadoFoto.
 */
export function PhotoViewer({
  url,
  visible,
  onClose,
  children,
  slots,
}: {
  url: string | null
  visible: boolean
  onClose: () => void
  children?: ReactNode
  slots?: boolean
}) {
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const [typing, setTyping] = useState(false)
  const scroll = useRef<ScrollViewInstance>(null)
  // O estado vale para a foto (e a tentativa) em que foi visto: trocou de foto, volta a "carregando" sem efeito extra
  const [visto, setVisto] = useState<{ chave: string; foto: EstadoFoto } | null>(null)
  const [tentativa, setTentativa] = useState(0)
  const chave = `${url ?? ''}#${tentativa}`
  const foto: EstadoFoto = visto?.chave === chave ? visto.foto : 'carregando'
  const thumb = Math.round(Math.min(150, height * 0.17))
  const photoStyle = typing ? { height: thumb } : estilos.fotoCheia
  return (
    <Modal visible={visible} animationType="fade" onRequestClose={onClose}>
      <ViewerContext.Provider value={{ typing, setTyping, scroll, slots: !!slots, foto }}>
        <View style={[estilos.tela, { paddingTop: insets.top }]}>
          <View style={estilos.topo}>
            <BotaoTopo icone="close" rotulo="Fechar" onPress={onClose} />
          </View>
          <View style={photoStyle}>
            {url ? (
              <Image
                // Tentar de novo monta a imagem outra vez, e ela pede o arquivo de novo
                key={tentativa}
                source={{ uri: resolveUrl(url) }}
                style={StyleSheet.absoluteFill}
                contentFit="contain"
                transition={motion.duracao.rapida}
                onLoad={() => setVisto({ chave, foto: 'ok' })}
                onError={() => setVisto({ chave, foto: 'erro' })}
                accessibilityIgnoresInvertColors
              />
            ) : null}
            {url && foto === 'carregando' ? (
              <View style={estilos.sobreFoto} pointerEvents="none">
                <ActivityIndicator color={colors.sobreMarinhoTexto} accessibilityLabel="Carregando a foto" />
              </View>
            ) : null}
            {url && foto === 'erro' ? (
              <View style={estilos.sobreFoto}>
                {typing ? null : (
                  <>
                    <MaterialCommunityIcons name="image-off-outline" size={sizes.iconeGrande} color={colors.sobreMarinhoTexto} />
                    <View style={estilos.erroTextos}>
                      <Text style={[type.textoForte, estilos.erroTitulo]}>Não foi possível carregar a foto.</Text>
                      <Text style={[type.secundario, estilos.erroTexto]}>Confira a internet e tente de novo.</Text>
                    </View>
                  </>
                )}
                <BotaoContorno titulo="Tentar de novo" icone="refresh" onPress={() => setTentativa((t) => t + 1)} />
              </View>
            ) : null}
          </View>
          {children ? slots ? children : <ViewerInfo>{children}</ViewerInfo> : null}
        </View>
      </ViewerContext.Provider>
    </Modal>
  )
}

const estilos = StyleSheet.create({
  tela: { flex: 1, backgroundColor: colors.preto },
  // O botão de fechar à direita, alinhado com a margem das telas (o círculo fica onde fica no topo marinho)
  topo: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', minHeight: sizes.toque, paddingHorizontal: space.lg },
  fotoCheia: { flex: 1 },
  // Indicador e aviso de erro no meio da área da foto
  sobreFoto: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.lg },
  erroTextos: { alignItems: 'center', gap: space.xs },
  erroTitulo: { color: colors.branco, textAlign: 'center' },
  erroTexto: { color: colors.sobreMarinhoTexto, textAlign: 'center' },
  folha: { backgroundColor: colors.fundo, borderTopLeftRadius: radius.folha, borderTopRightRadius: radius.folha },
  folhaCheia: { flex: 1 },
  folhaConteudo: { padding: space.lg, gap: space.sm },
  // Creme atrás dos cantos arredondados da barra, para eles não mostrarem o preto
  rodapeFundo: { backgroundColor: colors.fundo },
  rodape: {
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    backgroundColor: colors.superficie,
    borderTopLeftRadius: radius.folha,
    borderTopRightRadius: radius.folha,
    ...elevated,
  },
})
