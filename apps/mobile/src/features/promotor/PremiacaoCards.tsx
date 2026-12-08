import { useState } from 'react'
import { Text, View } from 'react-native'
import { Card, Muted, SectionTitle, Sheet, styles } from '@/components/ui'
import { formatDate } from '@/lib/format'
import { colors, space, type } from '@/lib/theme'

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
const pctText = (p: number | null) => (p === null ? '—' : `${(Math.floor(p * 10) / 10).toString().replace('.', ',')}%`)

type Which = 'roteiro' | 'fotos'

/**
 * Cards de premiação da tela inicial: "Meus ganhos" e um card por critério (toque abre os detalhes). Conta até ontem e
 * já desconta o que não vale. Não mostra decisão de justificativa nenhuma: só o total fora da conta.
 */
export function PremiacaoCards({ data }: { data: PremiacaoView | null }) {
  const [open, setOpen] = useState<Which | null>(null)
  if (!data) return null // sem dado ou rota com erro: os cards simplesmente não aparecem

  if (data.newMonth) {
    return (
      <>
        <SectionTitle>Premiação do mês</SectionTitle>
        <Card>
          <Muted>Seus números do mês aparecem a partir de amanhã.</Muted>
        </Card>
      </>
    )
  }

  const progress = data.max.total > 0 ? Math.min(1, data.current / data.max.total) : 0

  return (
    <>
      <SectionTitle>Premiação do mês</SectionTitle>
      <Card>
        <Muted>Meus ganhos</Muted>
        <Text style={[type.titulo, styles.number]}>{money(data.current)}</Text>
        <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.divisoria, overflow: 'hidden' }}>
          <View style={{ width: `${progress * 100}%`, flex: 1, backgroundColor: colors.feito }} />
        </View>
        <Muted>
          Batendo as metas: {money(data.max.total)} · contado até {formatDate(data.through)}
        </Muted>
      </Card>

      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <CriterioCard
          title="Roteiro"
          pct={data.route.pct}
          tierMin={data.route.tierMin}
          prize={data.route.prize}
          empty={data.route.total === 0 ? 'Sem visitas contadas ainda' : null}
          onPress={() => setOpen('roteiro')}
        />
        <CriterioCard
          title="Fotos"
          pct={data.photos.pct}
          tierMin={data.photos.tierMin}
          prize={data.photos.prize}
          empty={data.photos.evaluated === 0 ? 'Aguardando as primeiras avaliações' : null}
          onPress={() => setOpen('fotos')}
        />
      </View>

      <Sheet visible={open !== null} title={open === 'roteiro' ? 'Roteiro' : 'Fotos'} onClose={() => setOpen(null)}>
        {open ? <Detail which={open} data={data} /> : null}
      </Sheet>
    </>
  )
}

function CriterioCard({ title, pct, tierMin, prize, empty, onPress }: { title: string; pct: number | null; tierMin: number | null; prize: number; empty: string | null; onPress: () => void }) {
  return (
    <Card onPress={onPress} style={{ flex: 1 }}>
      <Muted>{title}</Muted>
      {empty ? (
        <Muted>{empty}</Muted>
      ) : (
        <>
          <Text style={[type.titulo, styles.number]}>{pctText(pct)}</Text>
          <Text style={[type.textoForte, { color: tierMin === null ? colors.naoFeito : colors.feito }]}>{tierMin === null ? 'Sem prêmio ainda' : `${money(prize)} · faixa ${tierMin}%`}</Text>
        </>
      )}
    </Card>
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
        const current = tierMin === t.min
        return (
          <View key={t.min} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 }}>
            <Text style={[styles.text, current && { fontWeight: '700', color: colors.marinho }]}>
              {current ? '▶ ' : ''}a partir de {t.min}%
            </Text>
            <Text style={[styles.text, styles.number, current && { fontWeight: '700', color: colors.marinho }]}>{money(t.value)}</Text>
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
