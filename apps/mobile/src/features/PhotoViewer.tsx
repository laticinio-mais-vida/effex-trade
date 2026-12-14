import { Image } from 'expo-image'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Modal, ScrollView, StyleSheet, useWindowDimensions, View, type ScrollViewInstance } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { BotaoTopo } from '@/components/ui'
import { resolveUrl } from '@/lib/config'
import { colors, elevated, motion, radius, sizes, space } from '@/lib/theme'

type ViewerState = {
  typing: boolean
  setTyping: (on: boolean) => void
  scroll: RefObject<ScrollViewInstance | null>
  /** O painel monta a folha (ViewerInfo) e o rodapé (ViewerFooter) por conta própria */
  slots: boolean
}

const ViewerContext = createContext<ViewerState>({ typing: false, setTyping: () => {}, scroll: { current: null }, slots: false })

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
  const thumb = Math.round(Math.min(150, height * 0.17))
  const photoStyle = typing ? { height: thumb } : estilos.fotoCheia
  return (
    <Modal visible={visible} animationType="fade" onRequestClose={onClose}>
      <ViewerContext.Provider value={{ typing, setTyping, scroll, slots: !!slots }}>
        <View style={[estilos.tela, { paddingTop: insets.top }]}>
          <View style={estilos.topo}>
            <BotaoTopo icone="close" rotulo="Fechar" onPress={onClose} />
          </View>
          {url ? <Image source={{ uri: resolveUrl(url) }} style={photoStyle} contentFit="contain" transition={motion.duracao.rapida} /> : <View style={photoStyle} />}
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
