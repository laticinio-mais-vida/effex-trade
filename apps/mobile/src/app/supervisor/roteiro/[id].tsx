import Ionicons from '@expo/vector-icons/Ionicons'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { Alert, StyleSheet, Text, View } from 'react-native'
import { Banner, CabecalhoSecao, Carregando, EmptyState, ErroCarregar, Interruptor, ListaAgrupada, Screen, Segmented, TopoMarca } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { frequencyLabel, WEEK_ORDER, weekdayName, weekdayOf, weekdayShort } from '@/lib/routeFrequency'
import { borders, colors, radius, sizes, space, tabular, type as typeScale } from '@/lib/theme'
import type { RouteDayRules, RouteWithRules } from '@/lib/types'
import { useQuery } from '@/lib/useQuery'

type DiaRoteiro = RouteWithRules['weekdays'][number]
type ClienteRoteiro = DiaRoteiro['clients'][number]
/** O que a mudança fez no dia de hoje do promotor (null: o dia de hoje ainda não foi gerado) */
type Hoje = { closed: boolean; dayRules: boolean; rules: { id: string; name: string }[] } | null

/** "toda quarta", "todo sábado" */
const todo = (d: number) => `${d === 0 || d === 6 ? 'todo' : 'toda'} ${weekdayName[d]}`
/** "da próxima quarta", "do próximo sábado" */
const aPartirDe = (d: number) => `${d === 0 || d === 6 ? 'do próximo' : 'da próxima'} ${weekdayName[d]}`

/**
 * Cerca, ordem e almoço do roteiro fixo de um promotor (os mesmos botões de Roteiros no painel). Em cada dia da semana:
 * a cerca eletrônica, a ordem do roteiro e o almoço automático; em cada cliente do dia, a cerca e a ordem. Ligado =
 * a regra vale. Cada toque grava na hora e, sendo o dia de hoje, já vale no app do promotor. Os clientes e a ordem
 * deles continuam mudando no painel (a visita com recorrência inclui pelo Dia do promotor).
 */
export default function RoteiroFixo() {
  const router = useRouter()
  const { id, nome } = useLocalSearchParams<{ id: string; nome?: string }>()
  const query = useQuery(() => api<RouteWithRules>(`/supervisor/promotores/${id}/route`), [id])
  const [escolhido, setEscolhido] = useState<number | null>(null)
  /** Botões gravando agora (a chave de cada um) */
  const [gravando, setGravando] = useState<string[]>([])
  const [aviso, setAviso] = useState<string | null>(null)

  const titulo = query.data?.promotor.name ?? nome ?? 'Roteiro fixo'
  const voltar = router.canGoBack() ? () => router.back() : undefined
  const topo = <TopoMarca titulo={titulo} subtitulo="Cerca, ordem e almoço do roteiro" onVoltar={voltar} />
  if (query.loading && !query.data) {
    return (
      <Screen padded={false}>
        {topo}
        <View style={estilos.corpo}>
          <Carregando texto="Buscando o roteiro fixo…" linhas={5} />
        </View>
      </Screen>
    )
  }
  if (query.error && !query.data) {
    return (
      <Screen padded={false} refreshing={query.refreshing} onRefresh={query.refresh}>
        {topo}
        <View style={estilos.corpo}>
          <ErroCarregar title="Não foi possível abrir o roteiro" text="Confira sua conexão e tente de novo." onRetry={query.refresh} />
        </View>
      </Screen>
    )
  }

  const data = query.data!
  const hoje = weekdayOf(data.today)
  const dia = escolhido ?? hoje
  const wd = data.weekdays.find((w) => w.weekday === dia)!
  const ctx = data.rulesContext
  const ordemEmRegras = ctx.orderWeekdays.includes(dia)
  const ordemNoDia = wd.rules.routeOrder && ordemEmRegras
  const tudoLigado = wd.rules.geofence && wd.rules.routeOrder && wd.rules.autoLunch

  /** Troca só o dia mostrado nos dados da tela (o botão já aparece mudado enquanto grava). */
  const mudarDia = (d: RouteWithRules, muda: (w: DiaRoteiro) => DiaRoteiro): RouteWithRules => ({
    ...d,
    weekdays: d.weekdays.map((w) => (w.weekday === dia ? muda(w) : w)),
  })

  async function gravar(chave: string, caminho: string, corpo: object, muda: (w: DiaRoteiro) => DiaRoteiro) {
    query.setData((d) => (d ? mudarDia(d, muda) : d))
    setGravando((g) => [...g, chave])
    setAviso(null)
    try {
      const res = await api<{ today: Hoje }>(caminho, { method: 'PUT', body: corpo })
      setAviso(
        dia !== hoje
          ? `Salvo: vale a partir ${aPartirDe(dia)}.`
          : res.today?.closed
            ? 'Salvo. O promotor já encerrou o roteiro de hoje: vale a partir da próxima semana.'
            : 'Salvo: já vale hoje no app do promotor (ele vê ao atualizar a tela).',
      )
    } catch (e) {
      // O botão volta ao que está gravado (recarregar só aqui: depois de um acerto, recarregar no meio de outro toque
      // faria o outro botão piscar de volta)
      Alert.alert('Não foi possível salvar', errorMessage(e))
      void query.reload()
    } finally {
      setGravando((g) => g.filter((x) => x !== chave))
    }
  }

  const mudarRegraDoDia = (mudanca: Partial<RouteDayRules>) =>
    gravar(`dia-${Object.keys(mudanca)[0]}`, `/supervisor/promotores/${data.promotor.id}/route-days/${dia}/rules`, mudanca, (w) => ({
      ...w,
      rules: { ...w.rules, ...mudanca },
    }))

  const mudarRegraDoCliente = (c: ClienteRoteiro, mudanca: Partial<Pick<ClienteRoteiro, 'geofence' | 'routeOrder'>>) =>
    gravar(
      `${c.id}-${Object.keys(mudanca)[0]}`,
      `/supervisor/promotores/${data.promotor.id}/route-days/${dia}/clients/${c.id}/rules`,
      mudanca,
      (w) => ({ ...w, clients: w.clients.map((x) => (x.id === c.id ? { ...x, ...mudanca } : x)) }),
    )

  const ocupado = (chave: string) => gravando.includes(chave)

  return (
    <Screen padded={false} refreshing={query.refreshing} onRefresh={query.refresh}>
      {topo}
      <View style={estilos.corpo}>
        <Segmented
          options={WEEK_ORDER.map((d) => ({ value: String(d), label: weekdayShort[d]! }))}
          value={String(dia)}
          onChange={(v) => {
            setEscolhido(Number(v))
            setAviso(null)
          }}
        />
        <Text style={typeScale.secundario}>
          {dia === hoje
            ? `Hoje é ${weekdayName[dia]}: o que mudar aqui já vale no app do promotor.`
            : `O que mudar aqui vale a partir ${aPartirDe(dia)}.`}
        </Text>
        {aviso ? <Banner tone="success" text={aviso} /> : null}

        {wd.clients.length > 0 || !tudoLigado ? (
          <View style={estilos.regras} accessibilityRole="summary">
            <Text style={typeScale.rotulo}>Cerca eletrônica, ordem e almoço: {todo(dia)}</Text>
            <LinhaRegra
              icone="location-outline"
              titulo="Cerca eletrônica"
              texto={
                wd.rules.geofence
                  ? `O promotor só faz o check-in e o check-out a até ${ctx.geofenceRadiusMeters} m do cliente.`
                  : 'Check-in e check-out de qualquer lugar, em todos os clientes do dia.'
              }
            >
              <Interruptor
                ligado={wd.rules.geofence}
                desabilitado={ocupado('dia-geofence')}
                onChange={(v) => void mudarRegraDoDia({ geofence: v })}
                rotulo={`Cerca eletrônica ${todo(dia)}`}
              />
            </LinhaRegra>
            <LinhaRegra
              icone="list-outline"
              titulo="Ordem de atendimento"
              texto={
                !ordemEmRegras
                  ? 'Desligada em Regras neste dia da semana: o promotor atende na sequência que preferir.'
                  : ordemNoDia
                    ? 'O promotor atende os clientes na ordem do roteiro.'
                    : 'O promotor atende os clientes na sequência que preferir.'
              }
            >
              <Interruptor
                ligado={ordemNoDia}
                desabilitado={!ordemEmRegras || ocupado('dia-routeOrder')}
                onChange={(v) => void mudarRegraDoDia({ routeOrder: v })}
                rotulo={`Ordem de atendimento ${todo(dia)}`}
              />
            </LinhaRegra>
            <LinhaRegra
              icone="restaurant-outline"
              titulo="Almoço automático"
              texto={
                ctx.autoLunchHour <= 0
                  ? 'Sem almoço automático em Regras.'
                  : wd.rules.autoLunch
                    ? `Depois das ${ctx.autoLunchHour}h, o almoço começa sozinho no check-out de quem ainda não fez a pausa.`
                    : 'O almoço não começa sozinho: o promotor inicia a pausa.'
              }
            >
              <Interruptor
                ligado={wd.rules.autoLunch && ctx.autoLunchHour > 0}
                desabilitado={ctx.autoLunchHour <= 0 || ocupado('dia-autoLunch')}
                onChange={(v) => void mudarRegraDoDia({ autoLunch: v })}
                rotulo={`Almoço automático ${todo(dia)}`}
              />
            </LinhaRegra>
          </View>
        ) : null}

        <CabecalhoSecao titulo="Clientes do dia" total={wd.clients.length > 0 ? wd.clients.length : null} />
        {wd.clients.length === 0 ? (
          <EmptyState
            compacto
            icone="calendar-outline"
            title="Nenhum cliente fixo neste dia"
            text="Os clientes do roteiro fixo entram pelo painel (Roteiros) ou pela visita com recorrência, no Dia do promotor."
          />
        ) : (
          <ListaAgrupada>
            {wd.clients.map((c, i) => {
              const cercaLigada = c.geofence && wd.rules.geofence && !c.geofenceExempt
              return (
                <View key={c.id} style={estilos.cliente}>
                  <Text style={[estilos.numero, tabular]}>{i + 1}</Text>
                  <View style={estilos.clienteTextos}>
                    <Text style={typeScale.textoForte}>{c.name}</Text>
                    <Text style={typeScale.secundario}>{[c.city, frequencyLabel(dia, c.frequency)].filter(Boolean).join(' · ')}</Text>
                    {c.geofenceExempt ? <Text style={typeScale.secundario}>Dispensado da cerca no cadastro do cliente</Text> : null}
                  </View>
                  <View style={estilos.clienteBotoes}>
                    <View style={estilos.clienteBotao}>
                      <Text style={typeScale.secundario}>Cerca</Text>
                      <Interruptor
                        pequeno
                        ligado={cercaLigada}
                        desabilitado={!wd.rules.geofence || c.geofenceExempt || ocupado(`${c.id}-geofence`)}
                        onChange={(v) => void mudarRegraDoCliente(c, { geofence: v })}
                        rotulo={`Cerca eletrônica em ${c.name}`}
                      />
                    </View>
                    <View style={estilos.clienteBotao}>
                      <Text style={typeScale.secundario}>Ordem</Text>
                      <Interruptor
                        pequeno
                        ligado={c.routeOrder && ordemNoDia}
                        desabilitado={!ordemNoDia || ocupado(`${c.id}-routeOrder`)}
                        onChange={(v) => void mudarRegraDoCliente(c, { routeOrder: v })}
                        rotulo={`Ordem de atendimento em ${c.name}`}
                      />
                    </View>
                  </View>
                </View>
              )
            })}
          </ListaAgrupada>
        )}
        {wd.clients.length > 0 ? (
          <Text style={typeScale.secundario}>
            Cerca desligada no cliente: check-in e check-out de qualquer lugar nele. Ordem desligada: ele é atendido a qualquer momento, sem travar os
            demais. A lista e a ordem dos clientes mudam no painel, em Roteiros.
          </Text>
        ) : null}
      </View>
    </Screen>
  )
}

/** Um botão do dia: ícone, nome e o que ele faz agora, com o botão à direita. */
function LinhaRegra({ icone, titulo, texto, children }: { icone: keyof typeof Ionicons.glyphMap; titulo: string; texto: string; children: ReactNode }) {
  return (
    <View style={estilos.regra}>
      <Ionicons name={icone} size={sizes.iconeComTexto} color={colors.marinho} style={estilos.regraIcone} />
      <View style={estilos.regraTextos}>
        <Text style={typeScale.textoForte}>{titulo}</Text>
        <Text style={typeScale.secundario}>{texto}</Text>
      </View>
      {children}
    </View>
  )
}

const estilos = StyleSheet.create({
  corpo: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.md },
  regras: {
    gap: space.md,
    padding: space.md + space.xs,
    borderRadius: radius.md,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    backgroundColor: colors.listaAcoes,
  },
  regra: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  regraIcone: { alignSelf: 'flex-start', marginTop: 1 },
  regraTextos: { flex: 1, gap: space.xs / 2 },
  cliente: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm, paddingHorizontal: space.md },
  numero: { ...typeScale.indicador, width: 24, textAlign: 'center' },
  clienteTextos: { flex: 1, gap: space.xs / 2 },
  clienteBotoes: { gap: space.xs },
  clienteBotao: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: space.sm },
})
