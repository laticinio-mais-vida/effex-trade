import { useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Button, CampoData, CampoEscolha, CheckOption, IconeQuadro, Pressavel, Sheet, TextAction, styles } from '@/components/ui'
import { addDays, formatKm, todayLocal } from '@/lib/format'
import { pickDate } from '@/lib/pickDate'
import { borders, colors, motion, radius, sizes, space, tabular, type, type TomIcone } from '@/lib/theme'
import type Ionicons from '@expo/vector-icons/Ionicons'
import { kmTotals, MAX_DAYS, presetsPeriodo, useKmAba, type FiltrosKm } from './km'

/**
 * Filtros da quilometragem (desenho do Codex): o período em atalhos (Hoje, Últimos 7 dias, Este mês), as datas De e
 * Até lado a lado e o promotor. Nada muda até "Aplicar filtros": fechar no X descarta o rascunho.
 */
export function FolhaFiltrosKm({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { filtros, aplicar, promotores } = useKmAba()
  const [rascunho, setRascunho] = useState<FiltrosKm>(filtros)
  const [escolhendo, setEscolhendo] = useState(false)
  // Cada vez que abre, parte do que está valendo
  useEffect(() => {
    if (!visible) return
    setRascunho(filtros)
    setEscolhendo(false)
  }, [visible, filtros])

  const hoje = todayLocal()
  const presets = presetsPeriodo(hoje)
  const { from, to } = rascunho

  // As duas datas andam juntas: De depois de Até puxa o Até, e o período nunca passa de 31 dias
  function escolherDe() {
    pickDate(from, (d) => {
      let fim = to
      if (d > fim) fim = d
      else if (addDays(d, MAX_DAYS - 1) < fim) fim = addDays(d, MAX_DAYS - 1)
      setRascunho((r) => ({ ...r, from: d, to: fim }))
    })
  }
  function escolherAte() {
    pickDate(to, (d) => {
      let inicio = from
      if (d < inicio) inicio = d
      else if (addDays(d, -(MAX_DAYS - 1)) > inicio) inicio = addDays(d, -(MAX_DAYS - 1))
      setRascunho((r) => ({ ...r, from: inicio, to: d }))
    })
  }

  return (
    <Sheet visible={visible} title="Filtros" onClose={onClose} flutuante>
      <View style={estilos.bloco}>
        <Text style={type.textoForte}>Período</Text>
        <View style={estilos.atalhos} accessibilityRole="radiogroup">
          {presets.map((p) => {
            const on = p.from === from && p.to === to
            return (
              <Pressavel
                key={p.chave}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                escala={motion.escala.cartao}
                cores
                onPress={() => setRascunho((r) => ({ ...r, from: p.from, to: p.to }))}
                style={[estilos.atalho, on && estilos.atalhoOn]}
              >
                <Text style={[type.rotulo, on ? estilos.atalhoTextoOn : null]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
                  {p.rotulo}
                </Text>
              </Pressavel>
            )
          })}
        </View>
        <View style={estilos.datas}>
          <CampoData rotulo="De" data={from} onPress={escolherDe} />
          <CampoData rotulo="Até" data={to} onPress={escolherAte} />
        </View>
      </View>

      {promotores.length > 0 ? (
        <View style={estilos.bloco}>
          <CampoEscolha rotulo="Promotor" valor={rascunho.promotor?.name ?? 'Todos'} onPress={() => setEscolhendo((e) => !e)} />
          {escolhendo ? (
            <View style={estilos.opcoes}>
              {[{ id: '', name: 'Todos' }, ...promotores].map((p) => (
                <CheckOption
                  key={p.id || 'todos'}
                  radio
                  label={p.name}
                  checked={(rascunho.promotor?.id ?? '') === p.id}
                  onPress={() => {
                    setRascunho((r) => ({ ...r, promotor: p.id ? p : null }))
                    setEscolhendo(false)
                  }}
                />
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      <Button
        title="Aplicar filtros"
        onPress={() => {
          aplicar(rascunho)
          onClose()
        }}
      />
    </Sheet>
  )
}

const explicacoes: { icone: keyof typeof Ionicons.glyphMap; tom: TomIcone; titulo: string; texto: string }[] = [
  {
    icone: 'map-outline',
    tom: 'azul',
    titulo: 'Entre clientes',
    texto:
      'O menor percurso de carro da localização cadastrada de um cliente até a do seguinte, na ordem das visitas. O almoço e as saídas no meio do expediente não aumentam o total: o trecho conta direto de um cliente ao outro.',
  },
  {
    icone: 'home-outline',
    tom: 'verde',
    titulo: 'Ida e volta de casa',
    texto:
      'Com a casa do promotor marcada no cadastro, entram o menor percurso da casa até o primeiro cliente e do último cliente até a casa. É sempre calculado, porque o GPS só liga no primeiro check-in.',
  },
  {
    icone: 'navigate-outline',
    tom: 'gps',
    titulo: 'GPS para comparação',
    texto:
      'O caminho que o celular registrou entre um cliente e o seguinte. Não altera o total: serve para conferir. A diferença para o calculado mostra desvios, voltas e trânsito, e deixa de fora os trechos com almoço. O mapa mostra só o que o GPS registrou.',
  },
  {
    icone: 'time-outline',
    tom: 'ambar',
    titulo: 'Quando o total fica pronto',
    texto: 'Alguns minutos depois que o promotor encerra o dia. Até lá o dia aparece como "a calcular" e fica fora dos totais.',
  },
]

/**
 * Como o km é contado (folha flutuante): a conta do período com os números de agora (entre clientes + casa = total) e
 * as partes explicadas, cada uma com o seu ícone (as três da conta e quando o total do dia fica pronto).
 */
export function FolhaAjudaKm({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { query, dias } = useKmAba()
  const t = query.data ? kmTotals(dias) : null
  return (
    <Sheet visible={visible} title="Como o km é contado" onClose={onClose} flutuante>
      <View style={estilos.conta}>
        {t ? (
          <>
            <LinhaConta rotulo="Entre clientes" valor={formatKm(t.days ? t.routeKm : null)} />
            <LinhaConta rotulo="Ida e volta de casa" valor={formatKm(t.homeKm)} />
            <View style={estilos.contaDivisoria} />
            <LinhaConta rotulo="Total" valor={formatKm(t.days ? t.totalKm : null)} forte />
          </>
        ) : query.error ? (
          <View style={estilos.contaEstado}>
            <Text style={type.textoForte}>Os valores não carregaram</Text>
            <TextAction title="Tentar novamente" onPress={query.refresh} />
          </View>
        ) : (
          <View style={estilos.contaEstado}>
            <Text style={type.secundario}>Carregando os valores…</Text>
          </View>
        )}
      </View>
      {explicacoes.map((e) => (
        <View key={e.titulo} style={estilos.explicacao}>
          <IconeQuadro icone={e.icone} tom={e.tom} />
          <View style={estilos.explicacaoTextos}>
            <Text style={type.textoForte}>{e.titulo}</Text>
            <Text style={styles.muted}>{e.texto}</Text>
          </View>
        </View>
      ))}
      <Button title="Entendi" onPress={onClose} />
    </Sheet>
  )
}

function LinhaConta({ rotulo, valor, forte }: { rotulo: string; valor: string; forte?: boolean }) {
  return (
    <View style={estilos.contaLinha}>
      <Text style={[forte ? type.textoForte : type.texto, estilos.contaRotulo]}>{rotulo}</Text>
      <Text style={[forte ? estilos.contaTotal : type.texto, tabular]}>{valor}</Text>
    </View>
  )
}

const estilos = StyleSheet.create({
  bloco: { gap: space.md },
  atalhos: { flexDirection: 'row', gap: space.sm },
  // Atalho do período: creme da folha; o escolhido no verde do "feito" com a borda verde
  atalho: {
    flex: 1,
    minHeight: sizes.toque,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
    borderWidth: borders.fina,
    borderColor: colors.botaoFechar,
    backgroundColor: colors.botaoFechar,
  },
  atalhoOn: { backgroundColor: colors.feitoSuave, borderColor: colors.feito },
  atalhoTextoOn: { color: colors.feito },
  datas: { flexDirection: 'row', gap: space.sm },
  opcoes: { gap: space.sm },
  conta: { backgroundColor: colors.listaAcoes, borderRadius: radius.cartaoAtividade, padding: space.md, gap: space.sm },
  contaLinha: { flexDirection: 'row', alignItems: 'baseline', gap: space.md },
  contaRotulo: { flex: 1, flexShrink: 1 },
  contaTotal: { ...type.tituloAtividade, ...tabular },
  contaDivisoria: { height: borders.fina, backgroundColor: colors.divisoria },
  contaEstado: { minHeight: 96, alignItems: 'center', justifyContent: 'center', gap: space.xs },
  explicacao: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  explicacaoTextos: { flex: 1, gap: space.xs / 2 },
})
