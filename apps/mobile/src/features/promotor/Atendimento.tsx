import Ionicons from '@expo/vector-icons/Ionicons'
import { Image } from 'expo-image'
import type { ReactNode } from 'react'
import { ActivityIndicator, StyleSheet, Text, View, type ViewStyle } from 'react-native'
import Animated, { type CSSAnimationProperties, type CSSTransitionProperties } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Button, PhotoThumb, Pressavel, styles } from '@/components/ui'
import {
  curvasCss,
  entradaCheckFeito,
  entradaFade,
  entradaRotulo,
  entradaTroca,
  entradaTrocaSubindo,
  saidaFade,
  saidaRotulo,
  saidaTroca,
  transicaoPasso,
  useMovimento,
} from '@/lib/motion'
import { borders, colors, elevated, motion, radius, sizes, space, type } from '@/lib/theme'
import type { Photo } from '@/lib/types'

// Peças da tela de Atendimento (repaginada da 2A.3): o topo marinho, a barra de passos, a linha do tempo, as
// miniaturas (com a foto que ainda está enviando), as atividades extras, a lista de ações e a barra fixa de baixo.

const at = motion.atendimento
/** Espaço entre um passo e o próximo: a linha que liga os círculos atravessa esse espaço */
const vaoPassos = space.md
/** Título da linha alinhado ao meio do círculo do passo */
const alinhaTitulo = (sizes.pontoPasso - type.textoForte.lineHeight) / 2

export type EstadoPasso = 'done' | 'current' | 'todo'

type Transicao = CSSTransitionProperties<ViewStyle>
// Segmento da barra enchendo da esquerda e ficando verde quando o passo é feito; com movimento reduzido, só a cor
const transicaoSegmento: Transicao = {
  transitionProperty: ['transform', 'backgroundColor'],
  transitionDuration: [at.segmento, at.segmento],
  transitionTimingFunction: [curvasCss.saida, 'ease'],
}
const transicaoSegmentoCor: Transicao = { transitionProperty: 'backgroundColor', transitionDuration: at.segmento, transitionTimingFunction: 'ease' }
// Linha até o próximo passo ficando verde (é cor: vale também com movimento reduzido)
const transicaoLinha: Transicao = { transitionProperty: 'backgroundColor', transitionDuration: at.linha, transitionTimingFunction: 'ease' }

/**
 * Topo marinho: voltar, de onde vem o cliente ("Atendimento · 5º do roteiro") e o conteúdo da tela (nome, lugar,
 * passo e barra). O fundo não anima, porque a tela já chega deslizando; só o conteúdo entra em fade.
 */
export function TopoAtendimento({
  sobre,
  onVoltar,
  entrada,
  children,
}: {
  sobre: string
  onVoltar: () => void
  entrada?: CSSAnimationProperties | null
  children?: ReactNode
}) {
  const insets = useSafeAreaInsets()
  return (
    <View style={[estilos.topo, { paddingTop: insets.top + space.xs }]}>
      <View style={estilos.topoLinha}>
        <Pressavel onPress={onVoltar} accessibilityRole="button" accessibilityLabel="Voltar" style={estilos.voltar}>
          <View style={estilos.voltarCirculo}>
            <Ionicons name="chevron-back" size={sizes.iconeComTexto} color={colors.branco} />
          </View>
        </Pressavel>
        <Text style={estilos.topoSobre} numberOfLines={2}>
          {sobre}
        </Text>
      </View>
      {children ? <Animated.View style={[estilos.topoConteudo, entrada]}>{children}</Animated.View> : null}
    </View>
  )
}

/** Barra do topo: um segmento por passo, verde claro nos feitos, branco no atual e só o trilho nos que faltam. */
export function BarraPassos({ estados }: { estados: EstadoPasso[] }) {
  const { reduzido } = useMovimento()
  return (
    <View style={estilos.segmentos} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {estados.map((e, i) => (
        <View key={i} style={estilos.segmento}>
          <Animated.View
            style={[
              estilos.segmentoCheio,
              { backgroundColor: e === 'done' ? colors.sobreMarinho.feito : colors.branco, transform: [{ scaleX: e === 'todo' ? 0 : 1 }] },
              reduzido ? transicaoSegmentoCor : transicaoSegmento,
            ]}
          />
        </View>
      ))}
    </View>
  )
}

/** Lista dos passos: o espaço entre eles é o que a linha de um círculo ao outro atravessa. */
export function LinhaDoTempo({ children }: { children: ReactNode }) {
  return <View style={estilos.linhaDoTempo}>{children}</View>
}

/**
 * Um passo na linha do tempo. Feito: ✓ verde, título e resumo (tocar abre a foto ou a confirmação) e, ao lado, a ação
 * "+ outra". Atual: número em marinho e cartão com borda marinho. Que falta: apagado.
 *
 * Quando o passo muda de estado, o conteúdo antigo sai em 120 ms e o novo entra (o ✓ crescendo de 0,9; o cartão do
 * passo novo subindo 8 dp); a linha até o próximo fica verde, e a lista acompanha a mudança de altura.
 */
export function PassoLinha({
  n,
  estado,
  titulo,
  detalhe,
  bandeira,
  ultimo,
  aoTocarFeito,
  acaoFeito,
  conteudoFeito,
  entrada,
  children,
}: {
  n: number
  estado: EstadoPasso
  titulo: string
  detalhe?: string
  /** Check-out: bandeira no lugar do número */
  bandeira?: boolean
  /** O último passo não tem linha para baixo */
  ultimo?: boolean
  aoTocarFeito?: () => void
  acaoFeito?: ReactNode
  conteudoFeito?: ReactNode
  /** Cascata da abertura da tela */
  entrada?: CSSAnimationProperties | null
  /** Controles do passo atual (e dos que faltam, sem a sequência obrigatória) */
  children?: ReactNode
}) {
  const { reduzido } = useMovimento()
  const feito = estado === 'done'
  const atual = estado === 'current'
  const sai = reduzido ? saidaFade : saidaTroca
  const corMarca = atual ? colors.branco : colors.neutro
  return (
    <Animated.View layout={reduzido ? undefined : transicaoPasso}>
      <Animated.View style={[estilos.passo, entrada]}>
        <View style={estilos.coluna} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {ultimo ? null : (
            <Animated.View style={[estilos.linha, { backgroundColor: feito ? colors.linhaPasso.feita : colors.linhaPasso.aFazer }, transicaoLinha]} />
          )}
          <Animated.View
            key={estado}
            entering={reduzido ? entradaFade : entradaTroca}
            exiting={sai}
            style={[estilos.ponto, feito ? estilos.pontoFeito : atual ? estilos.pontoAtual : estilos.pontoAFazer]}
          >
            {feito ? (
              <Animated.View entering={reduzido ? undefined : entradaCheckFeito}>
                <Ionicons name="checkmark" size={sizes.iconePasso} color={colors.feito} />
              </Animated.View>
            ) : bandeira ? (
              <Ionicons name="flag-outline" size={sizes.iconePasso} color={corMarca} />
            ) : (
              <Text style={[type.numeroPasso, { color: corMarca }]}>{n}</Text>
            )}
          </Animated.View>
        </View>

        <Animated.View
          key={estado}
          entering={reduzido ? entradaFade : atual ? entradaTrocaSubindo : entradaTroca}
          exiting={sai}
          style={estilos.conteudo}
        >
          {feito ? (
            <>
              <View style={estilos.feitoLinha}>
                <Pressavel
                  onPress={aoTocarFeito}
                  disabled={!aoTocarFeito}
                  ativo={!!aoTocarFeito}
                  escala={motion.escala.cartao}
                  accessibilityRole={aoTocarFeito ? 'button' : undefined}
                  accessibilityLabel={`Passo ${n}, feito: ${titulo}${detalhe ? `. ${detalhe}` : ''}`}
                  style={estilos.feitoToque}
                >
                  <Text style={type.textoForte}>{titulo}</Text>
                  {detalhe ? <Text style={[type.secundario, styles.number]}>{detalhe}</Text> : null}
                </Pressavel>
                {acaoFeito ? <View style={estilos.acaoFeito}>{acaoFeito}</View> : null}
              </View>
              {conteudoFeito}
            </>
          ) : atual ? (
            <View style={[styles.card, estilos.cartaoAtual]}>
              <Text style={type.secao} accessibilityLabel={`Passo ${n}, agora: ${titulo}`}>
                {titulo}
              </Text>
              {detalhe ? <Text style={type.secundario}>{detalhe}</Text> : null}
              {children}
            </View>
          ) : (
            <View style={estilos.aFazer}>
              <Text style={estilos.tituloAFazer} accessibilityLabel={`Passo ${n}: ${titulo}`}>
                {titulo}
              </Text>
              {detalhe ? <Text style={type.secundario}>{detalhe}</Text> : null}
              {children}
            </View>
          )}
        </Animated.View>
      </Animated.View>
    </Animated.View>
  )
}

/**
 * Miniaturas de um passo. `enviando`: a foto que acabou de ser tirada aparece na hora no fim da fila, apagada e com o
 * spinner, até a do servidor chegar no mesmo lugar (ou o envio falhar); as duas trocam em fade. `adicionar`: o quadro
 * tracejado "+" no fim, para tirar mais uma.
 */
export function Miniaturas({
  fotos,
  tamanho,
  rotulo,
  enviando,
  adicionar,
  onAbrir,
}: {
  fotos: Photo[]
  tamanho: number
  rotulo?: (foto: Photo) => string | undefined
  enviando?: string | null
  adicionar?: { texto: string; onPress: () => void } | null
  onAbrir: (foto: Photo) => void
}) {
  if (fotos.length === 0 && !enviando && !adicionar) return null
  return (
    <Animated.View exiting={saidaFade} style={estilos.miniaturas}>
      {fotos.map((f) => (
        <PhotoThumb key={f.id} url={f.url} size={tamanho} label={rotulo?.(f)} onPress={() => onAbrir(f)} />
      ))}
      {enviando ? (
        <MiniaturaEnviando uri={enviando} tamanho={tamanho} />
      ) : adicionar ? (
        <Pressavel accessibilityRole="button" accessibilityLabel={adicionar.texto} onPress={adicionar.onPress} style={[estilos.adicionar, { width: tamanho, height: tamanho }]}>
          <Ionicons name="add" size={sizes.icone} color={colors.marinho} />
        </Pressavel>
      ) : null}
    </Animated.View>
  )
}

/** Foto enviando: entra em 160 ms e sai em 150 ms (quando a do servidor chega por baixo ou o envio falha). */
function MiniaturaEnviando({ uri, tamanho }: { uri: string; tamanho: number }) {
  return (
    <Animated.View entering={entradaRotulo} exiting={saidaFade} accessible accessibilityLabel="Enviando foto" style={{ width: tamanho, height: tamanho }}>
      <Image source={{ uri }} style={[estilos.fotoEnviando, { width: tamanho, height: tamanho }]} contentFit="cover" />
      <View style={estilos.enviandoMarca}>
        <View style={estilos.enviandoCirculo}>
          <ActivityIndicator size="small" color={colors.branco} />
        </View>
      </View>
    </Animated.View>
  )
}

/** Check-in demorando: explica a espera do GPS embaixo do botão (fade de 200 ms; some antes de a câmera abrir). */
export function AvisoGps() {
  return (
    <Animated.Text entering={entradaFade} exiting={saidaFade} accessibilityLiveRegion="polite" style={[styles.muted, estilos.avisoGps]}>
      Buscando localização precisa…
    </Animated.Text>
  )
}

// Atividades extras (protótipo do usuário, 14/12): cabeçalho com contador, um card por atividade e a lista de ações
// do fim da tela. Concluída: a resposta em texto comum e "✓ Concluída às HH:MM" com um link à direita.

/** Tom do contador: âmbar enquanto falta alguma, verde quando todas foram feitas, cinza no cliente já encerrado. */
export type TomContador = 'pendente' | 'feito' | 'neutro'

const corContador: Record<TomContador, { color: string; bg: string }> = {
  pendente: { color: colors.atividade.pendente, bg: colors.atividade.pendenteSuave },
  feito: { color: colors.feito, bg: colors.feitoSuave },
  neutro: { color: colors.neutro, bg: colors.neutroSuave },
}

/** Cabeçalho: linha fina em cima, o título e o contador (que troca em fade quando uma atividade é feita). */
export function TituloAtividades({ contador, tom }: { contador: string; tom: TomContador }) {
  const c = corContador[tom]
  return (
    <View style={estilos.blocoTitulo}>
      <Text style={[type.tituloBloco, estilos.encolhe]} accessibilityRole="header">
        Atividades extras
      </Text>
      <Animated.View key={contador} entering={entradaRotulo} exiting={saidaRotulo} style={[estilos.contador, { backgroundColor: c.bg }]}>
        <Text style={[type.selo, styles.number, { color: c.color }]}>{contador}</Text>
      </Animated.View>
    </View>
  )
}

/** Pendente; falta (o check-out foi barrado por ela); feita; não feita (cliente já encerrado). */
export type EstadoAtividade = 'pendente' | 'falta' | 'feita' | 'naoFeita'

// Borda do card ficando vermelha quando o check-out é barrado por ele (é cor: vale com movimento reduzido)
const transicaoBorda: Transicao ={ transitionProperty: 'borderColor', transitionDuration: motion.duracao.padrao, transitionTimingFunction: 'ease' }

/**
 * Card de uma atividade extra: o ícone do tipo (foto ou resposta), a linha de cima, o título e a descrição; feita, a
 * resposta; no rodapé, o status e a ação (botão marinho com seta) ou o link ("Editar", "Ver foto").
 *
 * Quando a atividade é feita, o rodapé antigo sai em 120 ms e o novo entra, a resposta aparece e o card cresce com a
 * mesma transição de 200 ms dos passos (os de baixo acompanham). Com movimento reduzido, só fade e cor.
 */
export function CardAtividade({
  foto,
  sobre,
  titulo,
  descricao,
  resposta,
  estado,
  hora,
  acao,
  link,
}: {
  /** Atividade de foto (ícone da câmera) ou de resposta escrita */
  foto: boolean
  sobre: string
  titulo: string
  descricao?: string | null
  resposta?: string | null
  estado: EstadoAtividade
  /** Hora da conclusão (HH:MM) */
  hora?: string
  acao?: { titulo: string; onPress: () => void; loading?: boolean; disabled?: boolean } | null
  link?: { titulo: string; onPress: () => void } | null
}) {
  const { reduzido } = useMovimento()
  const entra = reduzido ? entradaFade : entradaTroca
  const sai = reduzido ? saidaFade : saidaTroca
  const feita = estado === 'feita'
  const falta = estado === 'falta'
  return (
    <Animated.View layout={reduzido ? undefined : transicaoPasso}>
      <Animated.View style={[estilos.atividade, falta && estilos.atividadeFalta, transicaoBorda]}>
        <View style={estilos.atividadeTopo}>
          <View style={[estilos.atividadeIcone, { backgroundColor: foto ? colors.atividade.fotoFundo : colors.atividade.respostaFundo }]}>
            <Ionicons
              name={foto ? 'camera-outline' : 'document-text-outline'}
              size={sizes.iconeComTexto}
              color={foto ? colors.atividade.fotoIcone : colors.atividade.respostaIcone}
            />
          </View>
          <View style={estilos.atividadeTextos}>
            <Text style={type.sobretitulo}>{sobre}</Text>
            <Text style={type.tituloAtividade}>{titulo}</Text>
          </View>
        </View>
        {descricao ? <Text style={type.secundario}>{descricao}</Text> : null}

        {feita && resposta ? (
          <Animated.View entering={entra} exiting={sai} style={estilos.atividadeParte}>
            <Text style={type.sobretitulo}>Sua resposta</Text>
            <Text style={type.texto}>{resposta}</Text>
          </Animated.View>
        ) : null}

        <Animated.View key={estado} entering={entra} exiting={sai} style={[estilos.atividadeParte, estilos.atividadeRodape]}>
          {feita ? (
            <View style={estilos.atividadeStatus}>
              <Ionicons name="checkmark" size={sizes.iconeComTexto} color={colors.feito} />
              <Text style={[type.rotulo, styles.number, { color: colors.feito }]}>{hora ? `Concluída às ${hora}` : 'Concluída'}</Text>
            </View>
          ) : (
            <Text style={[type.rotulo, estilos.encolhe, { color: falta ? colors.naoFeito : estado === 'naoFeita' ? colors.textoSecundario : colors.atividade.pendente }]}>
              {falta ? 'Falta para o check-out' : estado === 'naoFeita' ? 'Não feita' : 'Pendente'}
            </Text>
          )}
          {acao ? (
            <Button
              title={acao.titulo}
              onPress={acao.onPress}
              loading={acao.loading}
              disabled={acao.disabled}
              icone="arrow-forward"
              iconeDepois
              small
            />
          ) : link ? (
            <Pressavel onPress={link.onPress} accessibilityRole="button" style={estilos.atividadeLink}>
              <Text style={type.acaoTexto}>{link.titulo}</Text>
            </Pressavel>
          ) : null}
        </Animated.View>
      </Animated.View>
    </Animated.View>
  )
}

/** Ações do fim do Atendimento (Justificar, Pedir troca, Remover extra) numa lista, cada linha com a seta ↗. */
export function ListaAcoes({ acoes }: { acoes: { titulo: string; onPress: () => void; perigo?: boolean; disabled?: boolean }[] }) {
  if (acoes.length === 0) return null
  return (
    <View style={estilos.lista}>
      {acoes.map((a, i) => (
        <Pressavel
          key={a.titulo}
          onPress={a.onPress}
          disabled={a.disabled}
          ativo={!a.disabled}
          escala={motion.escala.cartao}
          accessibilityRole="button"
          accessibilityState={{ disabled: !!a.disabled }}
          style={[estilos.listaLinha, i > 0 && estilos.listaDivisoria]}
        >
          <Text style={[type.texto, estilos.encolhe, { color: a.disabled ? colors.desabilitadoTexto : a.perigo ? colors.naoFeito : colors.texto }]}>{a.titulo}</Text>
          <Ionicons name="arrow-forward" size={sizes.iconeComTexto} color={colors.textoSecundario} style={estilos.setaDiagonal} />
        </Pressavel>
      ))}
    </View>
  )
}

/** Barra fixa de baixo: em que passo está, quanto falta e o botão do passo atual. */
export function BarraAtendimento({ passo, faltam, children }: { passo: string; faltam: string; children: ReactNode }) {
  const insets = useSafeAreaInsets()
  return (
    <View style={[estilos.barra, { paddingBottom: insets.bottom + space.md }]}>
      <View style={estilos.barraLinha}>
        <Text style={[type.rotulo, styles.number]}>{passo}</Text>
        <Text style={[type.secundario, styles.number]}>{faltam}</Text>
      </View>
      {children}
    </View>
  )
}

const estilos = StyleSheet.create({
  topo: {
    backgroundColor: colors.marinho,
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
    gap: space.xs,
    borderBottomLeftRadius: radius.topo,
    borderBottomRightRadius: radius.topo,
  },
  topoLinha: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  // 48 dp de toque com o círculo menor no meio; puxado para a borda para o círculo alinhar com o texto de baixo
  voltar: { width: sizes.toque, height: sizes.toque, alignItems: 'center', justifyContent: 'center', marginLeft: -space.sm },
  voltarCirculo: {
    width: sizes.botaoTopo,
    height: sizes.botaoTopo,
    borderRadius: sizes.botaoTopo / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.sobreMarinho.botao,
  },
  topoSobre: { ...type.secundario, color: colors.sobreMarinhoTexto, flex: 1 },
  topoConteudo: { gap: space.xs },
  segmentos: { flexDirection: 'row', gap: space.xs, marginTop: space.xs },
  segmento: {
    flex: 1,
    height: sizes.segmentoPasso,
    borderRadius: sizes.segmentoPasso / 2,
    overflow: 'hidden',
    backgroundColor: colors.sobreMarinho.trilho,
  },
  segmentoCheio: { ...StyleSheet.absoluteFill, transformOrigin: 'left' },
  linhaDoTempo: { gap: vaoPassos },
  passo: { flexDirection: 'row', gap: space.md },
  coluna: { width: sizes.pontoPasso },
  // Do círculo até 4 dp antes do círculo do próximo passo, atravessando o espaço entre os dois
  linha: {
    position: 'absolute',
    left: (sizes.pontoPasso - sizes.linhaPasso) / 2,
    width: sizes.linhaPasso,
    top: sizes.pontoPasso + space.xs,
    bottom: -(vaoPassos - space.xs),
    borderRadius: sizes.linhaPasso / 2,
  },
  ponto: {
    width: sizes.pontoPasso,
    height: sizes.pontoPasso,
    borderRadius: sizes.pontoPasso / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pontoFeito: { backgroundColor: colors.feitoSuave },
  pontoAtual: { backgroundColor: colors.marinho },
  pontoAFazer: { borderWidth: borders.campo, borderColor: colors.linhaPasso.aFazer },
  conteudo: { flex: 1, gap: space.sm },
  feitoLinha: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  feitoToque: { flex: 1, minHeight: sizes.toque, paddingTop: alinhaTitulo },
  // "+ outra" (48 de toque) com o texto na altura do título
  acaoFeito: { marginTop: -(sizes.toque - sizes.pontoPasso) / 2 },
  // Borda de 2: o padding encolhe a diferença para a borda fina
  cartaoAtual: { borderWidth: borders.campo, borderColor: colors.marinho, padding: space.md - (borders.campo - borders.fina) },
  aFazer: { minHeight: sizes.pontoPasso, paddingTop: alinhaTitulo, gap: space.sm },
  tituloAFazer: { ...type.textoForte, color: colors.textoSecundario },
  miniaturas: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  adicionar: {
    borderWidth: borders.campo,
    borderStyle: 'dashed',
    borderColor: colors.bordaCampo,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fotoEnviando: { borderRadius: radius.sm, backgroundColor: colors.neutroSuave, opacity: at.fotoEnviando },
  enviandoMarca: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  enviandoCirculo: {
    width: sizes.icone + space.sm,
    height: sizes.icone + space.sm,
    borderRadius: (sizes.icone + space.sm) / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.veu,
  },
  avisoGps: { textAlign: 'center' },
  encolhe: { flexShrink: 1 },
  blocoTitulo: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    borderTopWidth: borders.fina,
    borderTopColor: colors.divisoria,
    paddingTop: space.lg,
    marginTop: space.sm,
  },
  contador: { paddingHorizontal: space.sm + space.xs / 2, paddingVertical: space.xs, borderRadius: radius.md - space.xs / 2 },
  // Borda de 2 quando falta para o check-out: o padding encolhe a diferença, para o conteúdo não pular
  atividade: {
    backgroundColor: colors.superficie,
    borderRadius: radius.cartaoAtividade,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    padding: space.md + space.xs / 2,
    gap: space.sm,
  },
  atividadeFalta: { borderWidth: borders.campo, borderColor: colors.naoFeito, padding: space.md + space.xs / 2 - (borders.campo - borders.fina) },
  atividadeTopo: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  atividadeIcone: { width: sizes.iconeAcao, height: sizes.iconeAcao, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  atividadeTextos: { flex: 1, gap: space.xs / 2 },
  // Resposta e rodapé: cada um depois de uma linha fina
  atividadeParte: { borderTopWidth: borders.fina, borderTopColor: colors.divisoria, paddingTop: space.md - space.xs / 2, marginTop: space.xs / 2, gap: space.xs / 2 },
  atividadeRodape: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: space.sm, rowGap: space.xs },
  atividadeStatus: { flexDirection: 'row', alignItems: 'center', gap: space.xs, flexShrink: 1 },
  // Link do rodapé com 48 de toque; o texto fica alinhado à direita do card
  atividadeLink: { minHeight: sizes.toque, justifyContent: 'center', paddingLeft: space.sm, marginVertical: -space.sm },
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
    justifyContent: 'space-between',
    gap: space.sm,
    paddingHorizontal: space.md + space.xs / 2,
    paddingVertical: space.sm,
  },
  listaDivisoria: { borderTopWidth: borders.fina, borderTopColor: colors.divisoria },
  // A seta → girada vira a ↗ do protótipo
  setaDiagonal: { transform: [{ rotate: '-45deg' }] },
  barra: {
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    backgroundColor: colors.superficie,
    borderTopLeftRadius: radius.folha,
    borderTopRightRadius: radius.folha,
    ...elevated,
  },
  barraLinha: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', columnGap: space.sm },
})
