import Ionicons from '@expo/vector-icons/Ionicons'
import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Badge, Card, Muted, Pressavel, SectionTitle, Sheet, styles } from '@/components/ui'
import { formatDate } from '@/lib/format'
import { borders, colors, fonts, motion, radius, sizes, space, type } from '@/lib/theme'

export type Tier = { min: number; value: number }

/** Resposta de GET /promotor/premiacao: só os números do próprio promotor, mês corrente até ontem. */
export type PremiacaoView = {
  month: string
  through: string
  newMonth: boolean
  tiers: { fotos: Tier[]; roteiro: Tier[] }
  max: { fotos: number; roteiro: number; total: number }
  current: number
  photos: { total: number; evaluated: number; approved: number; pct: number | null; tierMin: number | null; prize: number; next: Tier | null }
  route: { total: number; done: number; outOfCount: number; pct: number | null; tierMin: number | null; prize: number; next: Tier | null }
}

const money = (n: number) => `R$ ${n.toFixed(2).replace('.', ',')}`
/** Valor da faixa, curto: "R$ 50" (com centavos só quando houver) */
const moneyShort = (n: number) => (Number.isInteger(n) ? `R$ ${n}` : money(n))
const pctText = (p: number | null) => (p === null ? '—' : `${(Math.floor(p * 10) / 10).toString().replace('.', ',')}%`)

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
/** AAAA-MM -> "dezembro" */
const nomeDoMes = (month: string) => MESES[Number(month.slice(5, 7)) - 1] ?? ''

type Which = 'roteiro' | 'fotos'
type EstadoFaixa = 'alcancada' | 'atual' | 'proxima' | 'futura'

/**
 * Premiação na tela inicial: um card só. No alto, quanto já ganhou de quanto é possível e até que dia está contado; em
 * cada critério (Roteiro e Fotos), a porcentagem, o prêmio de agora e as faixas em degraus (as alcançadas em verde, a
 * atual com contorno, a próxima tracejada). Tocar num critério abre os detalhes, com quanto falta para a próxima faixa.
 * Conta até ontem e já desconta o que não vale. Não mostra decisão de justificativa nenhuma: só o total fora da conta.
 * Sem animação: o valor muda uma vez por dia.
 */
export function PremiacaoCards({ data }: { data: PremiacaoView | null }) {
  const [open, setOpen] = useState<Which | null>(null)
  if (!data) return null // sem dado ou rota com erro: os cards simplesmente não aparecem

  if (data.newMonth) {
    return (
      <>
        <SectionTitle>Premiação de {nomeDoMes(data.month)}</SectionTitle>
        <Card>
          <Muted>Seus números do mês aparecem a partir de amanhã.</Muted>
        </Card>
      </>
    )
  }

  const progress = data.max.total > 0 ? Math.min(1, data.current / data.max.total) : 0

  return (
    <>
      <Card style={estilos.card}>
        <View style={estilos.cabeca}>
          <Text style={[type.secao, estilos.encolhe]} accessibilityRole="header">
            Premiação de {nomeDoMes(data.month)}
          </Text>
          <Badge label={`até ${formatDate(data.through).slice(0, 5)}`} tone="neutro" />
        </View>
        <View style={estilos.valor}>
          <Text style={type.destaque}>{money(data.current)}</Text>
          <Muted>de {money(data.max.total)} possíveis</Muted>
        </View>
        <View style={estilos.trilho}>
          <View style={[estilos.preenchido, { width: `${progress * 100}%` }]} />
        </View>

        <Criterio
          titulo="Roteiro"
          icone="map-outline"
          pct={data.route.pct}
          tierMin={data.route.tierMin}
          prize={data.route.prize}
          next={data.route.next}
          tiers={data.tiers.roteiro}
          vazio={data.route.total === 0 ? 'Sem visitas contadas ainda' : null}
          onPress={() => setOpen('roteiro')}
        />
        <Criterio
          titulo="Fotos"
          icone="camera-outline"
          pct={data.photos.pct}
          tierMin={data.photos.tierMin}
          prize={data.photos.prize}
          next={data.photos.next}
          tiers={data.tiers.fotos}
          vazio={data.photos.evaluated === 0 ? 'Aguardando as primeiras avaliações' : null}
          onPress={() => setOpen('fotos')}
        />
      </Card>

      <Sheet visible={open !== null} title={open === 'roteiro' ? 'Roteiro' : 'Fotos'} onClose={() => setOpen(null)}>
        {open ? <Detail which={open} data={data} /> : null}
      </Sheet>
    </>
  )
}

function estadoDaFaixa(t: Tier, tierMin: number | null, next: Tier | null): EstadoFaixa {
  if (tierMin !== null && t.min === tierMin) return 'atual'
  if (tierMin !== null && t.min < tierMin) return 'alcancada'
  if (next && t.min === next.min) return 'proxima'
  return 'futura'
}

function Criterio({
  titulo,
  icone,
  pct,
  tierMin,
  prize,
  next,
  tiers,
  vazio,
  onPress,
}: {
  titulo: string
  icone: keyof typeof Ionicons.glyphMap
  pct: number | null
  tierMin: number | null
  prize: number
  next: Tier | null
  tiers: Tier[]
  vazio: string | null
  onPress: () => void
}) {
  const ordenadas = [...tiers].sort((a, b) => a.min - b.min)
  // Sem prêmio ainda fica em âmbar, não em vermelho: é o mês em andamento, não um erro
  const sub = vazio ?? (tierMin === null ? 'Sem prêmio ainda' : `${money(prize)} · faixa de ${tierMin}%`)
  const subCor = vazio ? colors.textoSecundario : tierMin === null ? colors.justificado : colors.feito
  return (
    <Pressavel
      accessibilityRole="button"
      accessibilityLabel={`${titulo}: ${pctText(pct)}. ${sub}. Ver as faixas de prêmio`}
      onPress={onPress}
      escala={motion.escala.cartao}
      style={estilos.criterio}
    >
      <View style={estilos.criterioLinha}>
        <View style={estilos.icone}>
          <Ionicons name={icone} size={sizes.iconeComTexto} color={colors.marinho} />
        </View>
        <View style={estilos.criterioTextos}>
          <Text style={type.textoForte}>{titulo}</Text>
          <Text style={[type.selo, { color: subCor }]}>{sub}</Text>
        </View>
        <Text style={type.indicador}>{pctText(pct)}</Text>
        <Ionicons name="chevron-forward" size={sizes.iconeComTexto} color={colors.bordaCampo} />
      </View>
      {ordenadas.length > 0 ? (
        <View style={estilos.faixas}>
          {ordenadas.map((t) => (
            <Faixa key={t.min} tier={t} estado={estadoDaFaixa(t, tierMin, next)} />
          ))}
        </View>
      ) : null}
    </Pressavel>
  )
}

function Faixa({ tier, estado }: { tier: Tier; estado: EstadoFaixa }) {
  const ganhou = estado === 'alcancada' || estado === 'atual'
  const cor = ganhou ? colors.feito : colors.textoSecundario
  return (
    <View style={[estilos.faixa, estilosFaixa[estado]]}>
      <View style={estilos.faixaTopo}>
        {ganhou ? <Ionicons name="checkmark" size={type.selo.fontSize} color={cor} /> : null}
        <Text style={[type.selo, styles.number, { color: cor }]}>{tier.min}%</Text>
      </View>
      <Text style={[type.seloLeve, styles.number, { color: cor }]}>{moneyShort(tier.value)}</Text>
    </View>
  )
}

function Detail({ which, data }: { which: Which; data: PremiacaoView }) {
  const isRoute = which === 'roteiro'
  const pct = isRoute ? data.route.pct : data.photos.pct
  const tierMin = isRoute ? data.route.tierMin : data.photos.tierMin
  const next = isRoute ? data.route.next : data.photos.next
  const tiers = [...data.tiers[which]].sort((a, b) => a.min - b.min)

  return (
    <>
      {isRoute ? (
        <>
          <Text style={type.textoForte}>
            {data.route.done} de {data.route.total} visitas feitas
          </Text>
          {data.route.outOfCount > 0 ? <Muted>{data.route.outOfCount} visita(s) fora da conta</Muted> : null}
        </>
      ) : (
        <>
          <Text style={type.textoForte}>
            {data.photos.approved} aprovadas de {data.photos.evaluated} avaliadas
          </Text>
          <Muted>{data.photos.total - data.photos.evaluated > 0 ? `${data.photos.total - data.photos.evaluated} foto(s) aguardando avaliação.` : 'Todas as fotos já foram avaliadas.'}</Muted>
        </>
      )}

      <Text style={[type.textoForte, { marginTop: space.sm }]}>Faixas de prêmio</Text>
      {tiers.map((t) => {
        const atual = tierMin === t.min
        const ganhou = tierMin !== null && t.min <= tierMin
        const destaque = atual ? estilos.detalheAtualTexto : null
        return (
          <View key={t.min} style={[estilos.detalheFaixa, atual && estilos.detalheAtual]}>
            <View style={estilos.detalheEsquerda}>
              <Ionicons name={ganhou ? 'checkmark-circle' : 'ellipse-outline'} size={sizes.iconeComTexto} color={ganhou ? colors.feito : colors.bordaCampo} />
              {/* "Você está aqui" vai na linha de baixo: na mesma linha, com faixas altas (100%), batia no valor */}
              <View style={estilos.detalheTextos}>
                <Text style={[styles.text, styles.number, destaque]}>a partir de {t.min}%</Text>
                {atual ? <Text style={[type.selo, { color: colors.feito }]}>Você está aqui</Text> : null}
              </View>
            </View>
            <Text style={[styles.text, styles.number, destaque, estilos.detalheValor]}>{money(t.value)}</Text>
          </View>
        )
      })}

      {pct === null ? null : next ? (
        <Muted>
          Faltam {pctText(next.min - pct)} para a faixa de {next.min}%: mais {money(next.value - (isRoute ? data.route.prize : data.photos.prize))}.
        </Muted>
      ) : (
        <Muted>Você está na maior faixa. Parabéns!</Muted>
      )}
    </>
  )
}

const estilosFaixa = StyleSheet.create({
  alcancada: { backgroundColor: colors.feitoSuave },
  atual: { backgroundColor: colors.feitoSuave, borderColor: colors.feito },
  proxima: { borderColor: colors.bordaCampo, borderStyle: 'dashed' },
  futura: { backgroundColor: colors.neutroSuave },
})

const estilos = StyleSheet.create({
  card: { gap: space.md },
  cabeca: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: space.sm },
  encolhe: { flexShrink: 1 },
  valor: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: space.sm },
  trilho: { height: space.sm, borderRadius: space.xs, backgroundColor: colors.neutroSuave, overflow: 'hidden' },
  preenchido: { height: '100%', backgroundColor: colors.feito },
  criterio: { gap: space.sm, paddingTop: space.md, borderTopWidth: borders.fina, borderTopColor: colors.divisoria },
  criterioLinha: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  criterioTextos: { flex: 1, gap: space.xs / 2 },
  icone: {
    width: sizes.iconeAcao,
    height: sizes.iconeAcao,
    borderRadius: radius.md,
    backgroundColor: colors.acaoNeutra,
    alignItems: 'center',
    justifyContent: 'center',
  },
  faixas: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs + 2 },
  faixa: {
    flexGrow: 1,
    flexBasis: sizes.faixaPremio,
    minWidth: sizes.faixaPremio,
    alignItems: 'center',
    paddingVertical: space.xs,
    paddingHorizontal: space.xs,
    borderRadius: radius.md,
    borderWidth: borders.fina,
    borderColor: 'transparent',
  },
  faixaTopo: { flexDirection: 'row', alignItems: 'center', gap: space.xs / 2 },
  detalheFaixa: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    paddingVertical: space.sm,
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
  },
  detalheAtual: { backgroundColor: colors.feitoSuave },
  // O texto da esquerda encolhe e quebra linha (letra a 130%); o valor da direita nunca encolhe
  detalheEsquerda: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  detalheTextos: { flexShrink: 1 },
  detalheValor: { flexShrink: 0 },
  detalheAtualTexto: { fontFamily: fonts.bold, color: colors.feito },
})
