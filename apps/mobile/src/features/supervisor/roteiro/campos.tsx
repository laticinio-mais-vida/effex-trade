import { DateTimePickerAndroid } from '@react-native-community/datetimepicker'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { CheckOption, Field, Muted, Pressavel, Segmented, styles } from '@/components/ui'
import { formatShortDay, MODULE_ORDER, moduleLabels } from '@/lib/format'
import { DAYS_INTERVAL, intervalError, nextVisits, upcomingWeekdays, WEEK_ORDER, weekdayName, weekOfMonthLabel, WEEKS_SKIPPED } from '@/lib/routeFrequency'
import { borders, colors, radius, sizes, space, type as typeScale } from '@/lib/theme'
import type { Frequency, FrequencyType, RouteDay, RouteWeek, VisitModule } from '@/lib/types'

/** Peças da edição do roteiro fixo no app do supervisor, as mesmas do painel (apps/admin/src/pages/Routes.tsx). */

/** "toda quarta", "todo sábado" */
export const todo = (d: number) => `${d === 0 || d === 6 ? 'todo' : 'toda'} ${weekdayName[d]}`
export const Todo = (d: number) => todo(d).charAt(0).toUpperCase() + todo(d).slice(1)
/** "da quarta", "do sábado" */
export const doDia = (d: number) => `${d === 0 || d === 6 ? 'do' : 'da'} ${weekdayName[d]}`
/** "nas próximas quartas", "nos próximos sábados" */
export const nasProximas = (d: number) => `${d === 0 || d === 6 ? 'nos próximos' : 'nas próximas'} ${weekdayName[d]}s`
export const listNames = (names: string[]) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`)
export const WEEKLY: Frequency = { type: 'SEMANAL', interval: null, startDate: null }
export const onlyActivities = (modules: VisitModule[]) => modules.length === 1 && modules[0] === 'ATIVIDADES'
export const sameFrequency = (a: Frequency, b: Frequency) => a.type === b.type && a.interval === b.interval && a.startDate === b.startDate
/** Frequência de um cliente em cada dia da semana em que ele está (ou entra). */
export type DiasFrequencia = Partial<Record<number, Frequency>>

/** Troca um dia da semana nos dados da tela. */
export const trocarDia = (d: RouteWeek, weekday: number, muda: (w: RouteDay) => RouteDay): RouteWeek => ({
  ...d,
  weekdays: d.weekdays.map((w) => (w.weekday === weekday ? muda(w) : w)),
})

/** O dia como o PUT do roteiro espera: tudo o que cada cliente tem nele, para nada mudar sem querer. */
export const corpoDoDia = (w: RouteDay) => ({
  weekday: w.weekday,
  rules: w.rules,
  items: w.clients.map((c) => ({ clientId: c.id, frequency: c.frequency, modules: c.modules, geofence: c.geofence, routeOrder: c.routeOrder })),
})

/** "Salvador - BA" ou "BA (todas as cidades)" */
export const areaNome = (a: { state: string; city: string | null }) => (a.city ? `${a.city} - ${a.state}` : `${a.state} (todas as cidades)`)

/** O que falta para a frequência valer, ou null. */
export function frequencyProblem(f: Frequency) {
  if (f.type === 'SEMANAL') return null
  if (!f.startDate) return 'Escolha a primeira visita.'
  return intervalError(f.type, f.interval)
}

/** Etapas do atendimento: no roteiro fixo valem as atividades cadastradas; na visita pontual, a escrita na hora. */
const moduleHelp: Record<VisitModule, string> = {
  FOTOS: 'Fotos de antes e depois e confirmação de ruptura',
  ATIVIDADES: 'As atividades extras do cliente, na recorrência de cada uma',
  ESTOQUE: 'Contagem feita fora do app: o promotor só confirma que fez',
}
const moduleHelpPontual: Record<VisitModule, string> = { ...moduleHelp, ATIVIDADES: 'A atividade que você escreve abaixo (e as já cadastradas para o cliente)' }

/**
 * Estrutura do atendimento em qualquer combinação (pelo menos uma etapa). `pontual`: visita só numa data, em que a
 * atividade extra é escrita na hora.
 */
export function EstruturaCampos({ value, onChange, pontual }: { value: VisitModule[]; onChange: (m: VisitModule[]) => void; pontual?: boolean }) {
  const toggle = (m: VisitModule) => {
    const next = MODULE_ORDER.filter((x) => (x === m ? !value.includes(m) : value.includes(x)))
    if (next.length > 0) onChange(next)
  }
  return (
    <>
      <Text style={styles.label}>Estrutura do atendimento</Text>
      {MODULE_ORDER.map((m) => (
        <CheckOption key={m} label={moduleLabels[m]} detail={(pontual ? moduleHelpPontual : moduleHelp)[m]} checked={value.includes(m)} onPress={() => toggle(m)} />
      ))}
      {onlyActivities(value) ? (
        <Muted>
          {pontual
            ? 'Só com atividade extra: escreva abaixo a atividade que o promotor vai fazer.'
            : 'Só com atividade extra: o cliente entra no roteiro apenas nos dias em que houver atividade para fazer.'}
        </Muted>
      ) : null}
    </>
  )
}

/**
 * Frequência num dia da semana, como no painel: semanal, quinzenal, mensal ou outra (pulando X semanas ou de X em X
 * dias); fora do semanal, a primeira visita e as próximas datas.
 */
export function FrequenciaCampos({ weekday, hoje, value, onChange }: { weekday: number; hoje: string; value: Frequency; onChange: (f: Frequency) => void }) {
  const outra = value.type === 'DIAS' || value.type === 'SEMANAS'
  const inicios = upcomingWeekdays(weekday, hoje)
  // A primeira visita já gravada (pode ter passado) continua entre as opções
  if (value.startDate && !inicios.includes(value.startDate)) inicios.unshift(value.startDate)
  const comTipo = (type: FrequencyType): Frequency => {
    if (type === 'SEMANAL') return WEEKLY
    const inicial = type === 'DIAS' ? DAYS_INTERVAL.initial : type === 'SEMANAS' ? WEEKS_SKIPPED.initial : null
    return { type, interval: value.type === type ? value.interval : inicial, startDate: value.startDate ?? inicios[0]! }
  }
  const problema = frequencyProblem(value)
  return (
    <>
      <Text style={styles.label}>Frequência</Text>
      <Segmented<'SEMANAL' | 'QUINZENAL' | 'MENSAL' | 'OUTRA'>
        options={[
          { value: 'SEMANAL', label: 'Semanal' },
          { value: 'QUINZENAL', label: 'Quinzenal' },
          { value: 'MENSAL', label: 'Mensal' },
          { value: 'OUTRA', label: 'Outra' },
        ]}
        value={outra ? 'OUTRA' : (value.type as 'SEMANAL' | 'QUINZENAL' | 'MENSAL')}
        onChange={(v) => onChange(comTipo(v === 'OUTRA' ? (outra ? value.type : 'SEMANAS') : v))}
      />
      {outra ? (
        <>
          <Segmented<'SEMANAS' | 'DIAS'>
            options={[
              { value: 'SEMANAS', label: 'Pulando semanas' },
              { value: 'DIAS', label: 'De X em X dias' },
            ]}
            value={value.type as 'SEMANAS' | 'DIAS'}
            onChange={(t) => onChange(comTipo(t))}
          />
          <Field
            label={value.type === 'DIAS' ? 'De quantos em quantos dias' : 'Quantas semanas pular entre as visitas'}
            value={value.interval == null ? '' : String(value.interval)}
            onChangeText={(t) => {
              const n = t.replace(/\D/g, '').slice(0, 2)
              onChange({ ...value, interval: n ? Number(n) : null })
            }}
            keyboardType="number-pad"
            maxLength={2}
            error={intervalError(value.type, value.interval)}
            hint={
              value.type === 'DIAS'
                ? 'Quando cair em outro dia da semana, o cliente entra no fim da lista daquele dia; no domingo, passa para a segunda.'
                : `Ex.: pulando ${WEEKS_SKIPPED.initial} semanas, o cliente é atendido uma semana sim e ${WEEKS_SKIPPED.initial} não.`
            }
          />
        </>
      ) : null}
      {value.type === 'SEMANAL' ? (
        <Muted>{Todo(weekday)}.</Muted>
      ) : (
        <>
          <Text style={styles.label}>Primeira visita</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
            {inicios.map((d) => (
              <DateChip key={d} label={formatShortDay(d, hoje)} active={d === value.startDate} onPress={() => onChange({ ...value, startDate: d })} />
            ))}
          </ScrollView>
          {problema ? null : (
            <Muted>
              {value.type === 'MENSAL' && value.startDate ? `Toda ${weekOfMonthLabel(weekday, value.startDate)}. ` : ''}
              Próximas visitas:{' '}
              {nextVisits(weekday, value, hoje)
                .map((x) => formatShortDay(x, hoje).toLowerCase())
                .join(', ')}
              .
            </Muted>
          )}
        </>
      )}
    </>
  )
}

/**
 * Dias da semana com a caixa de marcar e, em cada dia marcado, a frequência (o "Em quais dias?" do painel).
 * `bloqueado`: o dia não pode ser marcado (ex.: todos os clientes escolhidos já estão nele); `nota`: linha pequena.
 */
export function DiasComFrequencia({
  dias,
  hoje,
  onAlternar,
  onFrequencia,
  bloqueado,
  nota,
}: {
  dias: DiasFrequencia
  hoje: string
  onAlternar: (d: number) => void
  onFrequencia: (d: number, f: Frequency) => void
  bloqueado?: (d: number) => boolean
  nota?: (d: number) => string | null
}) {
  return (
    <View style={estilos.dias}>
      {WEEK_ORDER.map((d) => {
        const f = dias[d]
        const preso = !!bloqueado?.(d)
        const nome = weekdayName[d]!.charAt(0).toUpperCase() + weekdayName[d]!.slice(1)
        return (
          <View key={d} style={[estilos.dia, f && estilos.diaMarcado]}>
            <View style={preso ? estilos.preso : null} pointerEvents={preso ? 'none' : 'auto'}>
              <CheckOption label={nome} detail={nota?.(d) ?? undefined} checked={!!f} onPress={() => onAlternar(d)} />
            </View>
            {f ? (
              <View style={estilos.diaFrequencia}>
                <FrequenciaCampos weekday={d} hoje={hoje} value={f} onChange={(v) => onFrequencia(d, v)} />
              </View>
            ) : null}
          </View>
        )
      })}
    </View>
  )
}

/** Data ou dia da semana para escolher (visita pontual, primeira visita, data para tirar): o escolhido com a borda marinho. */
export function DateChip({ label, active, disabled, onPress }: { label: string; active: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressavel
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      ativo={!disabled}
      onPress={onPress}
      style={[estilos.chip, active && estilos.chipAtivo, disabled && estilos.chipDesligado]}
    >
      <Text style={[typeScale.rotulo, { color: active ? colors.marinho : colors.textoSecundario }]}>{label}</Text>
    </Pressavel>
  )
}

/** Seletor de data do Android a partir de `minimo` (o `pickDate` do app não deixa passar de hoje). Devolve AAAA-MM-DD. */
export function escolherData(atual: string, minimo: string, onPick: (date: string) => void) {
  DateTimePickerAndroid.open({
    value: new Date(`${atual}T12:00:00`),
    minimumDate: new Date(`${minimo}T00:00:00`),
    mode: 'date',
    onChange: (event, picked) => {
      if (event.type !== 'set' || !picked) return
      const d = `${picked.getFullYear()}-${String(picked.getMonth() + 1).padStart(2, '0')}-${String(picked.getDate()).padStart(2, '0')}`
      onPick(d < minimo ? minimo : d)
    },
  })
}

const estilos = StyleSheet.create({
  dias: { gap: space.sm },
  dia: { gap: space.sm },
  diaMarcado: { paddingBottom: space.sm },
  diaFrequencia: { gap: space.sm, paddingLeft: space.md, borderLeftWidth: borders.campo, borderLeftColor: colors.divisoria, marginLeft: space.sm },
  preso: { opacity: 0.45 },
  chip: {
    minHeight: sizes.toque,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: borders.campo,
    borderColor: colors.bordaCampo,
    backgroundColor: colors.superficie,
  },
  chipAtivo: { borderColor: colors.marinho },
  chipDesligado: { opacity: 0.4 },
})
