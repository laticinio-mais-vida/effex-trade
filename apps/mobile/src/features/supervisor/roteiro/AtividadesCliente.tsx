import { useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { Banner, Button, CampoData, CheckOption, Field, LinkAcao, Muted, Segmented, styles, TextAction } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { addDays } from '@/lib/format'
import { colors, space, type as typeScale } from '@/lib/theme'
import type { ClientTask, TaskRecurrence } from '@/lib/types'
import { useQuery } from '@/lib/useQuery'
import { escolherData } from './campos'

/** Atividades extras do cliente com este promotor, como em Roteiros no painel (ClientTasks e o TaskForm com o atalho). */

const RECORRENCIAS: TaskRecurrence[] = ['TODA_VISITA', 'PONTUAL', 'SEMANAL', 'QUINZENAL', 'MENSAL']
const recorrenciaNome: Record<TaskRecurrence, string> = {
  TODA_VISITA: 'Toda visita',
  PONTUAL: 'Uma vez (pontual)',
  SEMANAL: 'Semanal',
  QUINZENAL: 'Quinzenal',
  MENSAL: 'Mensal',
}
const recorrenciaAjuda: Record<TaskRecurrence, string> = {
  TODA_VISITA: 'Aparece em todas as visitas ao cliente dentro do período.',
  PONTUAL: 'Feita uma vez em cada cliente; depois de concluída não aparece mais.',
  SEMANAL: 'Uma vez por semana (segunda a domingo) em cada cliente.',
  QUINZENAL: 'Uma vez a cada duas semanas em cada cliente, contadas a partir da semana de início.',
  MENSAL: 'Uma vez por mês em cada cliente.',
}

/** Atividades ativas que valem para o cliente com este promotor (as do cliente e as de todos), com o atalho para cadastrar outra. */
export function AtividadesCliente({ clientId, promotorId, hoje, onNova }: { clientId: string; promotorId: string; hoje: string; onNova: () => void }) {
  const query = useQuery(() => api<ClientTask[]>('/admin/tasks'), [clientId])
  const tarefas = (query.data ?? []).filter(
    (t) =>
      t.active &&
      !t.scheduledVisitId &&
      (!t.endDate || t.endDate >= hoje) &&
      (t.clientId === null || t.clientId === clientId) &&
      (t.promotorId === null || t.promotorId === promotorId),
  )
  return (
    <View style={estilos.bloco}>
      <Text style={styles.label}>Atividades extras deste cliente</Text>
      {query.loading && !query.data ? (
        <ActivityIndicator color={colors.marinho} style={{ alignSelf: 'flex-start' }} />
      ) : query.error && !query.data ? (
        <Muted>Não foi possível carregar as atividades: {query.error}</Muted>
      ) : tarefas.length === 0 ? (
        <Muted>Nenhuma atividade ativa para este cliente.</Muted>
      ) : (
        tarefas.map((t) => (
          <View key={t.id} style={estilos.tarefa}>
            <Text style={typeScale.textoForte}>{t.title}</Text>
            <Text style={typeScale.secundario}>
              {[
                recorrenciaNome[t.recurrence],
                t.clientId === null ? 'todos os clientes' : null,
                t.promotorId === null ? 'todos os promotores' : null,
                t.requiresPhoto ? 'com foto' : null,
                t.required ? 'obrigatória' : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </View>
        ))
      )}
      <LinkAcao titulo="Nova atividade para este cliente" onPress={onNova} />
    </View>
  )
}

/**
 * Nova atividade extra já com o cliente e este promotor (pode valer para todos os promotores). Começa hoje, semanal e
 * sem data de fim, como o atalho do painel.
 */
export function NovaAtividade({
  cliente,
  promotor,
  hoje,
  onCriada,
  onVoltar,
}: {
  cliente: { id: string; name: string }
  promotor: { id: string; name: string }
  hoje: string
  onCriada: (titulo: string) => void
  onVoltar: () => void
}) {
  const [titulo, setTitulo] = useState('')
  const [instrucoes, setInstrucoes] = useState('')
  const [paraTodos, setParaTodos] = useState(false)
  const [recorrencia, setRecorrencia] = useState<TaskRecurrence>('SEMANAL')
  const [inicio, setInicio] = useState(hoje)
  const [fim, setFim] = useState<string | null>(null)
  const [foto, setFoto] = useState(true)
  const [obrigatoria, setObrigatoria] = useState(false)
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const pronta = titulo.trim().length >= 3

  async function criar() {
    setBusy(true)
    setErro(null)
    try {
      await api('/admin/tasks', {
        method: 'POST',
        body: {
          title: titulo.trim(),
          description: instrucoes.trim() || null,
          clientId: cliente.id,
          promotorId: paraTodos ? null : promotor.id,
          startDate: inicio,
          endDate: fim,
          recurrence: recorrencia,
          requiresPhoto: foto,
          required: obrigatoria,
          active: true,
        },
      })
      onCriada(titulo.trim())
    } catch (e) {
      setErro(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Muted>Atividade extra em {cliente.name}. O promotor faz no atendimento, na recorrência escolhida.</Muted>
      <Field label="Título" value={titulo} onChangeText={setTitulo} placeholder="Ex.: Montar ponta de gôndola da campanha" maxLength={200} />
      <Field label="Instruções para o promotor" value={instrucoes} onChangeText={setInstrucoes} multiline placeholder="Opcional" maxLength={2000} />
      <Text style={styles.label}>Promotor</Text>
      <Segmented<'um' | 'todos'>
        options={[
          { value: 'um', label: `Só ${promotor.name.split(' ')[0]}` },
          { value: 'todos', label: 'Todos os promotores' },
        ]}
        value={paraTodos ? 'todos' : 'um'}
        onChange={(v) => setParaTodos(v === 'todos')}
      />
      <Text style={styles.label}>Recorrência</Text>
      {RECORRENCIAS.map((r) => (
        <CheckOption key={r} radio label={recorrenciaNome[r]} detail={recorrenciaAjuda[r]} checked={recorrencia === r} onPress={() => setRecorrencia(r)} />
      ))}
      <CampoData rotulo="Início" data={inicio} onPress={() => escolherData(inicio, hoje, (d) => {
        setInicio(d)
        if (fim && fim < d) setFim(d)
      })} />
      <Text style={styles.label}>Fim</Text>
      <Segmented<'sem' | 'data'>
        options={[
          { value: 'sem', label: 'Sem data de fim' },
          { value: 'data', label: 'Até uma data' },
        ]}
        value={fim ? 'data' : 'sem'}
        onChange={(v) => setFim(v === 'data' ? addDays(inicio, 30) : null)}
      />
      {fim ? <CampoData rotulo="Fim" data={fim} onPress={() => escolherData(fim, inicio, setFim)} /> : null}
      <CheckOption
        label="Exige foto"
        detail="A atividade é concluída com a foto; sem foto, o promotor marca como feita e pode deixar uma observação."
        checked={foto}
        onPress={() => setFoto((v) => !v)}
      />
      <CheckOption label="Obrigatória" detail="O promotor não encerra o atendimento sem concluí-la." checked={obrigatoria} onPress={() => setObrigatoria((v) => !v)} />
      {erro ? <Banner tone="danger" text={erro} /> : null}
      <Button title="Criar atividade" loading={busy} disabled={!pronta} missing={!pronta ? 'Escreva o título (pelo menos 3 letras).' : null} onPress={() => void criar()} />
      <TextAction title="Voltar" onPress={onVoltar} />
    </>
  )
}

const estilos = StyleSheet.create({
  bloco: { gap: space.sm },
  tarefa: { gap: space.xs / 2 },
})
