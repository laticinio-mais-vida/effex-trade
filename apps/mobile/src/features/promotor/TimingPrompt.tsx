import { useCallback, useEffect, useState } from 'react'
import { Alert, StyleSheet, Text, View } from 'react-native'
import Animated from 'react-native-reanimated'
import { Button, PromptSheet, Sheet } from '@/components/ui'
import { errorMessage } from '@/lib/api'
import { entradaFade, entradaTroca, saidaFade, saidaTroca, useMovimento } from '@/lib/motion'
import { papi } from '@/lib/offline/promotor'
import { space, type } from '@/lib/theme'
import { describeFlag, useTimingFlags } from '@/lib/timing'
import type { TimingFlag } from '@/lib/types'

/** Explicação do tempo: mínimo de caracteres */
const MINIMO = 5

/**
 * Aviso de tempo acima do normal, logo depois do check-out (ou da chegada no cliente seguinte). Fica na raiz do módulo do
 * promotor para continuar na tela mesmo depois de voltar da tela do atendimento. O promotor pode justificar na hora (o
 * supervisor vê) ou deixar para depois, na aba "Meu tempo". As duas folhas são flutuantes (formulário curto).
 */
export function TimingPrompt() {
  const { reduzido } = useMovimento()
  const [queue, setQueue] = useState<TimingFlag[]>([])
  const [justifying, setJustifying] = useState(false)
  useTimingFlags(useCallback((flags) => setQueue((q) => [...q, ...flags]), []))
  const current = queue[0]
  // O aviso continua na folha enquanto ela desce (a fila já andou)
  const [shown, setShown] = useState(current)
  useEffect(() => {
    if (current) setShown(current)
  }, [current])
  const next = () => {
    setJustifying(false)
    setQueue((q) => q.slice(1))
  }

  return (
    <>
      <Sheet visible={!!current && !justifying} title="Tempo acima do normal" onClose={next} flutuante>
        {shown ? (
          <>
            {/* Mais de um aviso na fila: o texto do próximo troca no lugar, em fade */}
            <Animated.View key={shown.id} entering={reduzido ? entradaFade : entradaTroca} exiting={reduzido ? saidaFade : saidaTroca}>
              <Text style={type.texto}>{describeFlag(shown)}</Text>
            </Animated.View>
            <Text style={type.secundario}>Se teve um motivo (ex.: esperando o gerente), explique: o seu supervisor vai ver. Ou faça depois, na aba Meu tempo.</Text>
            <View style={estilos.par}>
              <Button title="Depois" variant="secondary" onPress={next} style={estilos.metade} />
              <Button title="Justificar" onPress={() => setJustifying(true)} style={estilos.metade} />
            </View>
          </>
        ) : null}
      </Sheet>
      <PromptSheet
        visible={!!current && justifying}
        title="Explique o tempo"
        message={current ? describeFlag(current) : undefined}
        placeholder="Ex.: esperei o gerente conferir o pedido"
        minLength={MINIMO}
        confirmLabel="Enviar"
        onConfirm={async (text) => {
          try {
            await papi(`/promotor/time-flags/${current!.id}/justify`, { body: { text } })
            next()
          } catch (e) {
            Alert.alert('Não foi possível enviar', errorMessage(e))
          }
        }}
        onClose={() => setJustifying(false)}
      />
    </>
  )
}


const estilos = StyleSheet.create({
  // Depois à esquerda, Justificar à direita (a positiva fica à direita, como no par de decisão)
  par: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  metade: { flex: 1 },
})
