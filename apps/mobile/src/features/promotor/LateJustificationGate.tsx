import { useEffect, useState, type ReactNode } from 'react'
import { Alert, Modal, StyleSheet, Text, View } from 'react-native'
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated'
import {
  Banner,
  BarraFixa,
  Button,
  CabecalhoSecao,
  CheckOption,
  ErrorView,
  Field,
  LinkAcao,
  ListaAcoes,
  LoadingView,
  Screen,
  TextAction,
  TopoTela,
} from '@/components/ui'
import { useDay } from '@/features/promotor/DayContext'
import { ReasonOptions } from '@/features/promotor/ReasonOptions'
import { ApiError, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { formatLongDate } from '@/lib/format'
import { entradaFade, entradaPelaDireita, entradaPelaEsquerda, saidaFade, sentir, transicaoPasso, useMovimento } from '@/lib/motion'
import { flushOutbox, useOutbox } from '@/lib/offline/outbox'
import { papi } from '@/lib/offline/promotor'
import { colors, space, tabular, type } from '@/lib/theme'
import { useQuery } from '@/lib/useQuery'

type LateVisit = { id: string; position: number; client: { id: string; name: string; city: string | null } }

type LateList = {
  count: number
  days: { date: string; visits: LateVisit[] }[]
  reasons: { id: string; label: string }[]
  justificationMinLength: number
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// Troca de etapa (plano de motion, 2A.4 item 7): a etapa nova entra com opacidade e 24 dp vindo da direita (ao voltar,
// da esquerda), em 200 ms, curva de saída (entradaPelaDireita/entradaPelaEsquerda). A antiga sai na hora. Com
// movimento reduzido, só o fade.

/**
 * Trava da justificativa: enquanto houver cliente de dia anterior sem atendimento e sem justificativa, o app do promotor
 * mostra só esta tela, por cima de todas as outras (a API também recusa as outras ações).
 */
export function LateJustificationGate() {
  const { day } = useDay()
  const outbox = useOutbox()
  const locked = !!day?.lateJustifications && day.lateJustifications > 0
  if (!locked) return null
  // O promotor trabalhou sem internet e os registros ainda estão subindo: para o servidor, os clientes desses dias seguem
  // "não atendidos" até o envio chegar. Em vez de pedir justificativa do que foi atendido, o app espera o envio
  const waiting = outbox.ops.filter((op) => op.status === 'pending' && op.path !== '/promotor/late-justifications').length
  if (waiting > 0) return <SendingGate waiting={waiting} online={outbox.online} sending={outbox.sending} />
  return <LateJustificationScreen />
}

/** Espera do envio: no mesmo visual da trava (topo marinho, o aviso e a barra de decisão embaixo). */
function SendingGate({ waiting, online, sending }: { waiting: number; online: boolean; sending: boolean }) {
  const [busy, setBusy] = useState(false)
  return (
    <Modal visible animationType="fade" statusBarTranslucent onRequestClose={() => {}}>
      <View style={estilos.tela}>
        <TopoTela titulo="Enviando seus registros" />
        <View style={estilos.envio}>
          <Banner
            tone={online ? 'info' : 'warning'}
            text={`${plural(waiting, 'registro feito', 'registros feitos')} sem internet ainda ${waiting === 1 ? 'não chegou' : 'não chegaram'} ao servidor. ${
              online ? 'O envio é automático e leva poucos minutos.' : 'Sem internet agora: procure sinal para o envio começar.'
            }`}
          />
          <Text style={type.secundario}>
            Enquanto o envio não termina, o servidor ainda não sabe dos clientes que você atendeu nos dias anteriores. Assim que terminar, o app é liberado.
          </Text>
        </View>
        <BarraFixa>
          <Button
            title={busy || sending ? 'Enviando...' : 'Enviar agora'}
            loading={busy}
            disabled={sending && !busy}
            onPress={async () => {
              setBusy(true)
              try {
                await flushOutbox()
              } finally {
                setBusy(false)
              }
            }}
          />
        </BarraFixa>
      </View>
    </Modal>
  )
}

/**
 * Em duas etapas: o promotor marca os clientes que ficaram sem atendimento pelo mesmo motivo (um só, o dia inteiro ou
 * todos de uma vez, ex.: ficou sem celular a semana toda) e escreve o motivo e o texto, que valem para os marcados. Cada
 * envio grava só os marcados; a lista diminui até esvaziar e o app ser liberado.
 *
 * Visual: o topo marinho (na etapa do motivo, com o voltar), os clientes na seleção padrão do app e a barra branca de
 * decisão embaixo. A barra fica parada na troca de etapa: só o rótulo do botão troca.
 */
function LateJustificationScreen() {
  const { reduzido } = useMovimento()
  const { reload: reloadDay } = useDay()
  const { logout } = useAuth()
  const query = useQuery(() => papi<LateList>('/promotor/late-justifications'))
  const data = query.data
  const [selected, setSelected] = useState<string[]>([])
  const [writing, setWriting] = useState(false)
  const [reasonId, setReasonId] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<{ justified: number; remaining: number } | null>(null)

  // A lista esvaziou (justificado em outro aparelho, ou o supervisor tirou o cliente do roteiro): libera o app
  const emptied = data?.count === 0
  useEffect(() => {
    if (emptied) void reloadDay()
  }, [emptied, reloadDay])

  // Marcados que saíram da lista ao recarregar deixam de contar
  useEffect(() => {
    if (!data) return
    const ids = new Set(data.days.flatMap((d) => d.visits.map((v) => v.id)))
    setSelected((prev) => prev.filter((id) => ids.has(id)))
  }, [data])

  const ready = !!data && !emptied
  const etapa = ready && writing && selected.length > 0 ? 'motivo' : 'clientes'
  const voltar = () => setWriting(false)
  // Linhas que saem da lista depois de um envio: esmaecem e as de baixo sobem (com movimento reduzido, só o fade)
  const lugar = reduzido ? undefined : transicaoPasso

  async function submit() {
    if (!reasonId) return
    setBusy(true)
    setError(null)
    try {
      const res = await papi<{ justified: number; remaining: number }>('/promotor/late-justifications', {
        body: { justifications: selected.map((visitId) => ({ visitId, reasonId, text: text.trim() })) },
      })
      setSelected([])
      setReasonId(null)
      setText('')
      setWriting(false)
      setSent(res)
      if (res.remaining === 0) {
        await reloadDay()
        // O retorno tátil sai junto com o aviso de que o app está liberado
        sentir.sucesso()
        Alert.alert('Pronto', 'Justificativas enviadas. O app está liberado.')
      } else {
        await query.reload()
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === 'JUSTIFICATIVA_CURTA') {
        setError(e.message)
      } else if (e instanceof ApiError && e.code === 'ROTEIRO_MUDOU') {
        setWriting(false)
        await query.reload()
        await reloadDay()
        Alert.alert('A lista mudou', `${e.message} Confira os clientes marcados e envie de novo.`)
      } else {
        Alert.alert('Não foi possível enviar', errorMessage(e))
      }
    } finally {
      setBusy(false)
    }
  }

  let conteudo: ReactNode
  let rodape: ReactNode = null
  if (query.loading && !data) conteudo = <LoadingView text="Carregando os clientes pendentes..." />
  else if (query.error && !data) conteudo = <ErrorView message={query.error} onRetry={query.refresh} />
  else if (!data || emptied) conteudo = <LoadingView />
  else {
    const min = data.justificationMinLength
    const chosen = new Set(selected)
    const allIds = data.days.flatMap((d) => d.visits.map((v) => v.id))
    const allChosen = allIds.every((id) => chosen.has(id))
    const mark = (ids: string[], on: boolean) => {
      const set = new Set(ids)
      setSelected((prev) => (on ? [...prev.filter((id) => !set.has(id)), ...ids] : prev.filter((id) => !set.has(id))))
    }

    if (etapa === 'motivo') {
      const ok = !!reasonId && text.trim().length >= min
      const byDay = data.days.map((d) => ({ date: d.date, count: d.visits.filter((v) => chosen.has(v.id)).length })).filter((d) => d.count > 0)
      conteudo = (
        <Screen>
          <CabecalhoSecao semLinha titulo={`Justificar ${plural(selected.length, 'cliente', 'clientes')}`} />
          <View style={estilos.dias}>
            {byDay.map((d) => (
              <Text key={d.date} style={[type.secundario, tabular]}>
                {formatLongDate(d.date)}: {plural(d.count, 'cliente', 'clientes')}
              </Text>
            ))}
          </View>
          <Text style={type.secundario}>O motivo e o texto valem para todos os clientes marcados.</Text>
          <Text style={[type.rotulo, estilos.rotuloMotivo]}>Motivo</Text>
          <ReasonOptions reasons={data.reasons} value={reasonId} onChange={setReasonId} />
          <Field
            label="O que aconteceu"
            value={text}
            onChangeText={setText}
            multiline
            placeholder="Ex.: fiquei sem celular e não consegui usar o app"
            error={error}
            hint={`${text.trim().length}/${min} caracteres no mínimo`}
          />
        </Screen>
      )
      rodape = (
        <Button
          title={`Enviar justificativa (${plural(selected.length, 'cliente', 'clientes')})`}
          onPress={submit}
          loading={busy}
          disabled={!ok}
          missing={!reasonId ? 'Escolha o motivo' : `Explique com pelo menos ${min} caracteres`}
        />
      )
    } else {
      conteudo = (
        <Screen refreshing={query.refreshing} onRefresh={query.refresh}>
          <Banner
            tone="danger"
            text={`${data.count === 1 ? '1 cliente de dia anterior ficou' : `${data.count} clientes de dias anteriores ficaram`} sem atendimento e sem justificativa. Justifique para continuar usando o app.`}
          />
          {sent ? (
            <Banner tone="success" text={`${plural(sent.justified, 'justificativa enviada', 'justificativas enviadas')}. Faltam ${plural(sent.remaining, 'cliente', 'clientes')}.`} />
          ) : null}
          <Text style={type.secundario}>
            Marque os clientes que ficaram sem atendimento pelo mesmo motivo: um só, o dia inteiro ou todos. Os de outro motivo você justifica em seguida.
          </Text>
          {allIds.length > 1 ? (
            <TextAction title={allChosen ? 'Desmarcar todos' : `Marcar todos (${allIds.length})`} onPress={() => setSelected(allChosen ? [] : allIds)} style={estilos.marcarTodos} />
          ) : null}

          {data.days.map((d, i) => {
            const dayIds = d.visits.map((v) => v.id)
            const dayChosen = dayIds.every((id) => chosen.has(id))
            return (
              <Animated.View key={d.date} layout={lugar} exiting={saidaFade} style={estilos.dia}>
                {/* O cabeçalho de bloco do app, com "Marcar o dia" no lugar do contador */}
                <CabecalhoSecao
                  semLinha={i === 0}
                  sobre={plural(d.visits.length, 'cliente', 'clientes')}
                  titulo={formatLongDate(d.date)}
                  acao={
                    data.days.length > 1 && d.visits.length > 1 ? (
                      <LinkAcao titulo={dayChosen ? 'Desmarcar o dia' : 'Marcar o dia'} onPress={() => mark(dayIds, !dayChosen)} />
                    ) : null
                  }
                />
                {d.visits.map((v) => (
                  <Animated.View key={v.id} layout={lugar} exiting={saidaFade}>
                    <CheckOption
                      label={`${v.position}. ${v.client.name}`}
                      detail={v.client.city ?? undefined}
                      checked={chosen.has(v.id)}
                      onPress={() => mark([v.id], !chosen.has(v.id))}
                    />
                  </Animated.View>
                ))}
              </Animated.View>
            )
          })}

          <Animated.View layout={lugar} style={estilos.sair}>
            <ListaAcoes acoes={[{ titulo: 'Sair da conta', icone: 'log-out-outline', perigo: true, onPress: () => void logout() }]} />
          </Animated.View>
        </Screen>
      )
      rodape = (
        <Button
          title={selected.length > 0 ? `Justificar ${plural(selected.length, 'cliente marcado', 'clientes marcados')}` : 'Justificar os clientes marcados'}
          icone="arrow-forward"
          iconeDepois
          onPress={() => {
            setError(null)
            setWriting(true)
          }}
          disabled={selected.length === 0}
          missing="Marque ao menos um cliente"
        />
      )
    }
  }

  return (
    // Modal em tela cheia: cobre as abas e segura o botão voltar do Android, que só volta da etapa do motivo para a lista
    <Modal visible animationType="fade" statusBarTranslucent onRequestClose={voltar}>
      <View style={estilos.tela}>
        <TopoTela titulo="Justificativas pendentes" onVoltar={etapa === 'motivo' ? voltar : undefined} />
        {/* Ao abrir, a primeira etapa não anima (o Modal já entra em fade); só a troca de etapa */}
        <LayoutAnimationConfig skipEntering>
          <Animated.View
            key={etapa}
            entering={reduzido ? entradaFade : etapa === 'motivo' ? entradaPelaDireita : entradaPelaEsquerda}
            style={estilos.etapa}
          >
            {/* A etapa que sai some na hora: as linhas não esmaecem por cima da que entra */}
            <LayoutAnimationConfig skipExiting>{conteudo}</LayoutAnimationConfig>
          </Animated.View>
        </LayoutAnimationConfig>
        {rodape ? <BarraFixa>{rodape}</BarraFixa> : null}
      </View>
    </Modal>
  )
}

const estilos = StyleSheet.create({
  tela: { flex: 1, backgroundColor: colors.fundo },
  etapa: { flex: 1 },
  envio: { flex: 1, padding: space.lg, gap: space.md },
  dias: { gap: space.xs / 2 },
  // "Motivo" com o mesmo respiro de um rótulo de campo em relação ao que vem antes
  rotuloMotivo: { marginTop: space.sm },
  // O texto do link alinhado com a margem da tela
  marcarTodos: { alignSelf: 'flex-start', marginLeft: -space.xs },
  dia: { gap: space.sm },
  sair: { marginTop: space.lg },
})
