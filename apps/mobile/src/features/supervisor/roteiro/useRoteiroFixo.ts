import { useRef, useState } from 'react'
import { Alert } from 'react-native'
import { showToast } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { addDays, formatShortDay, todayLocal } from '@/lib/format'
import { sendDecision } from '@/lib/offline/decisions'
import { upcomingWeekdays, weekdayOf } from '@/lib/routeFrequency'
import type { Client, RouteDay, RouteWeek, TodayRouteUpdate, VisitModule } from '@/lib/types'
import { useQuery } from '@/lib/useQuery'
import { corpoDoDia, listNames, trocarDia } from './campos'

/** Visita só numa data (POST /supervisor/promotores/:id/scheduled-visits), para cada cliente marcado. */
export type Agendamento = { date: string; note?: string; modules: VisitModule[]; activity?: { title: string; requiresPhoto: boolean } }
/** feitos: gravados; guardados: sem internet, ficaram no celular para enviar depois; falhas: recusados, com o motivo */
export type ResultadoAgenda = { feitos: Client[]; guardados: Client[]; falhas: { client: Client; message: string }[] }

/**
 * Roteiro fixo de um promotor (GET /admin/routes/:id, o mesmo do painel) e tudo o que grava nele, para o dia de hoje e
 * para os outros dias da semana do Dia do promotor: as gravações saem uma de cada vez, na ordem dos toques, cada uma com
 * os dias inteiros (PUT /admin/routes/:id); enquanto houver alguma no ar, a tela mostra o que já mudou (`atual`) e só
 * recarrega quando a última termina, chamando `depoisDeGravar` (o dia de hoje recarrega junto). `aviso`: o que a última
 * mudança fez, inclusive no dia de hoje do app do promotor.
 */
export function useRoteiroFixo(promotorId: string, depoisDeGravar?: () => void) {
  const hoje = todayLocal()
  const amanha = addDays(hoje, 1)
  const diaDeHoje = weekdayOf(hoje)
  const query = useQuery(() => api<RouteWeek>(`/admin/routes/${promotorId}`), [promotorId])
  const fila = useRef<Promise<unknown>>(Promise.resolve())
  const noAr = useRef(0)
  const atual = useRef<RouteWeek | null>(null)
  if (noAr.current === 0) atual.current = query.data
  const depois = useRef(depoisDeGravar)
  depois.current = depoisDeGravar
  /** Botões gravando agora (a chave de cada um) */
  const [gravando, setGravando] = useState<string[]>([])
  const [aviso, setAviso] = useState<string | null>(null)

  /** "hoje", "amanhã" ou "em qui 24/12" */
  const quando = (date: string) => (date === hoje ? 'hoje' : date === amanha ? 'amanhã' : `em ${formatShortDay(date, hoje)}`)

  /** Uma gravação de cada vez, na ordem; quando a última termina (com erro ou não), recarrega o que está gravado. */
  function enfileirar<T>(fazer: () => Promise<T>): Promise<T> {
    noAr.current += 1
    const vez = fila.current.then(fazer)
    fila.current = vez.catch(() => undefined)
    return vez.finally(() => {
      noAr.current -= 1
      if (noAr.current === 0) {
        void query.reload()
        depois.current?.()
      }
    })
  }

  /** Grava os dias da semana informados como estão em `dados`. */
  const gravarDias = (dados: RouteWeek, dias: number[]) =>
    enfileirar(() =>
      api<{ today: TodayRouteUpdate | null }>(`/admin/routes/${promotorId}`, {
        method: 'PUT',
        body: { days: dados.weekdays.filter((w) => dias.includes(w.weekday)).map(corpoDoDia) },
      }),
    ).then((r) => r.today)

  /** O que dizer depois de gravar: o que mudou no app do promotor hoje ou a partir de quando vale. */
  function avisoDoSalvo(t: TodayRouteUpdate | null, dias: number[], oQue = 'Salvo') {
    const nomes = (l: { name: string }[]) => listNames(l.map((x) => x.name))
    const ficam =
      t && !t.closed && t.kept.length > 0 && dias.includes(diaDeHoje)
        ? ` Continuam hoje como estão (já atendidos, em atendimento ou visita pontual): ${nomes(t.kept)}.`
        : ''
    const hojeMudou =
      t && !t.closed
        ? [
            t.added.length ? `incluídos ${nomes(t.added)}` : null,
            t.removed.length ? `retirados ${nomes(t.removed)}` : null,
            t.changed.length ? `nova estrutura de atendimento em ${nomes(t.changed)}` : null,
            t.reordered ? 'os clientes por atender seguem a nova ordem' : null,
            t.dayRules ? 'cerca, ordem e almoço do dia atualizados' : null,
            t.rules.length ? `cerca ou ordem mudada em ${nomes(t.rules)}` : null,
          ].filter(Boolean)
        : []
    if (hojeMudou.length > 0) return `${oQue}. Hoje, no app do promotor: ${hojeMudou.join('; ')}.${ficam}`
    if (dias.length !== 1) return `${oQue}.${ficam}`
    const encerrado = t?.closed && dias[0] === diaDeHoje ? ' O promotor já encerrou o roteiro de hoje.' : ''
    const desde = upcomingWeekdays(dias[0]!, amanha, 1)[0]!
    return `${oQue}: vale a partir de ${formatShortDay(desde, hoje).toLowerCase()}.${encerrado}${ficam}`
  }

  /** Mudança feita numa folha: grava e mostra na tela; com erro, lança para a folha mostrar o motivo. */
  async function salvar(dias: number[], muda: (d: RouteWeek) => RouteWeek, oQue?: string) {
    const base = atual.current
    if (!base) throw new Error('O roteiro ainda está carregando. Tente de novo.')
    const dados = muda(base)
    const t = await gravarDias(dados, dias)
    atual.current = dados
    query.setData(dados)
    setAviso(avisoDoSalvo(t, dias, oQue))
    showToast('Roteiro salvo', oQue)
  }

  /** Botões (cerca, ordem, almoço) de um dia da semana: já aparecem mudados enquanto gravam; com erro, a recarga devolve o gravado. */
  function mudarNaHora(chave: string, weekday: number, muda: (w: RouteDay) => RouteDay) {
    const base = atual.current
    if (!base) return
    const dados = trocarDia(base, weekday, muda)
    atual.current = dados
    query.setData(dados)
    setGravando((g) => [...g, chave])
    gravarDias(dados, [weekday])
      .then((t) => setAviso(avisoDoSalvo(t, [weekday])))
      .catch((e) => Alert.alert('Não foi possível salvar', errorMessage(e)))
      .finally(() => setGravando((g) => g.filter((x) => x !== chave)))
  }

  /** Tira o cliente só numa data; nas outras semanas ele continua. Sendo hoje, sai também do dia do promotor. */
  async function pular(c: { id: string; name: string }, date: string) {
    const res = await enfileirar(() => api<{ today: TodayRouteUpdate | null }>(`/admin/routes/${promotorId}/skips`, { method: 'POST', body: { clientId: c.id, date } }))
    const texto =
      date === hoje && res.today && !res.today.closed
        ? `${c.name} saiu do roteiro de hoje. Nas outras semanas continua.`
        : `${c.name} fica fora do roteiro ${quando(date)}. Nas outras semanas continua.`
    setAviso(texto)
    showToast('Roteiro salvo', texto)
  }

  function desfazerPulo(c: { name: string }, s: RouteWeek['skips'][number]) {
    enfileirar(() => api(`/admin/routes/${promotorId}/skips/${s.id}`, { method: 'DELETE' }))
      .then(() => setAviso(`${c.name} volta ao roteiro ${quando(s.date)}.`))
      .catch((e) => Alert.alert('Não foi possível desfazer', errorMessage(e)))
  }

  /** Grava só a localização do cliente (a mesma alteração do cadastro em Clientes), separada do roteiro. */
  async function ajustarLocal(c: { id: string; name: string }, ponto: { latitude: number; longitude: number }) {
    await enfileirar(() => api(`/admin/clients/${c.id}`, { method: 'PATCH', body: { latitude: ponto.latitude, longitude: ponto.longitude } }))
    setAviso(`Localização de ${c.name} atualizada: a cerca do check-in já vale no ponto novo.`)
    showToast('Localização salva', c.name)
  }

  /**
   * Visita só numa data para cada cliente, um de cada vez (na data de hoje, cada um entra no fim da lista do promotor).
   * Sem internet, fica guardada no celular e sai sozinha quando a conexão voltar, como antes no Dia do promotor.
   */
  function agendar(lista: Client[], input: Agendamento): Promise<ResultadoAgenda> {
    return enfileirar(async () => {
      const res: ResultadoAgenda = { feitos: [], guardados: [], falhas: [] }
      for (const client of lista) {
        try {
          const r = await sendDecision(
            `/supervisor/promotores/${promotorId}/scheduled-visits`,
            { body: { clientId: client.id, ...input } },
            { label: `Visita pontual · ${client.name}`, refs: [] },
          )
          ;(r.queued ? res.guardados : res.feitos).push(client)
        } catch (e) {
          res.falhas.push({ client, message: errorMessage(e) })
        }
      }
      return res
    })
  }

  return { query, atual, hoje, quando, gravando, aviso, setAviso, enfileirar, salvar, mudarNaHora, pular, desfazerPulo, ajustarLocal, agendar }
}

export type RoteiroFixo = ReturnType<typeof useRoteiroFixo>
