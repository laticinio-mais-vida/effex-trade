import Ionicons from '@expo/vector-icons/Ionicons'
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native'
import Animated from 'react-native-reanimated'
import { Banner, Button, Sheet } from '@/components/ui'
import { ApiError, errorMessage } from '@/lib/api'
import { formatTime } from '@/lib/format'
import { entradaFade } from '@/lib/motion'
import { papi } from '@/lib/offline/promotor'
import { borders, colors, radius, sizes, space, tabular, type } from '@/lib/theme'
import type { RuptureInfo, Visit } from '@/lib/types'

/**
 * Confirmação de ruptura: produtos que o cliente compra (mix) e que não foram marcados em
 * nenhuma foto de depois. O promotor confirma que essa diferença é ruptura.
 *
 * Folha flutuante (é uma confirmação). Os produtos que faltam ficam numa caixa creme, um por linha, com a linha fina
 * entre eles. O conteúdo chega em fade quando a conferência volta da API.
 */
export function RuptureSheet({ visible, visitId, onClose, onConfirmed }: { visible: boolean; visitId: string; onClose: () => void; onConfirmed: (visit: Visit) => void }) {
  const [info, setInfo] = useState<RuptureInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setInfo(await papi<RuptureInfo>(`/promotor/visits/${visitId}/rupture`))
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    }
  }, [visitId])

  useEffect(() => {
    if (!visible) return
    setInfo(null)
    void load()
  }, [visible, load])

  async function confirm() {
    if (!info) return
    setBusy(true)
    try {
      const visit = await papi<Visit>(`/promotor/visits/${visitId}/rupture/confirm`, { body: { productIds: info.missing.map((p) => p.id) } })
      onConfirmed(visit)
    } catch (e) {
      if (e instanceof ApiError && e.code === 'LISTA_MUDOU') {
        await load()
        Alert.alert('A lista mudou', 'Os produtos das fotos de depois foram alterados. Confira a lista de novo antes de confirmar.')
      } else {
        Alert.alert('Ruptura não confirmada', errorMessage(e))
      }
    } finally {
      setBusy(false)
    }
  }

  const missing = info?.missing ?? []
  return (
    <Sheet visible={visible} title="Confirmar ruptura" onClose={onClose} flutuante>
      {error ? <Banner tone="danger" text={error} /> : null}
      {!info && !error ? <ActivityIndicator color={colors.marinho} style={estilos.carregando} /> : null}
      {info ? (
        <Animated.View entering={entradaFade} style={estilos.conteudo}>
          {info.confirmedAt ? (
            <View style={estilos.status}>
              <Ionicons name="checkmark" size={sizes.iconeComTexto} color={colors.feito} />
              <Text style={[type.rotulo, tabular, estilos.encolhe, { color: colors.feito }]}>Ruptura confirmada às {formatTime(info.confirmedAt)}</Text>
            </View>
          ) : null}
          {!info.hasMix ? (
            <Text style={type.texto}>Este cliente está sem mix (compras dos últimos 2 meses no ERP), então não há o que comparar. Confirme para seguir.</Text>
          ) : missing.length === 0 ? (
            <Text style={type.texto}>Todos os {info.mixSize} produtos que o cliente compra aparecem nas fotos de depois. Nenhuma ruptura.</Text>
          ) : (
            <>
              <Text style={type.texto}>
                {missing.length} de {info.mixSize} produtos que o cliente compra não aparecem nas fotos de depois:
              </Text>
              <View style={estilos.lista}>
                {missing.map((p, i) => (
                  <View key={p.id} style={[estilos.linha, i > 0 && estilos.divisoria]}>
                    <Text style={type.textoForte}>{p.name}</Text>
                    <Text style={[type.secundario, tabular]}>{p.code}</Text>
                  </View>
                ))}
              </View>
              <Text style={type.secundario}>Se algum estiver na gôndola, feche esta folha, abra a foto de depois em que ele aparece e use "Editar produtos".</Text>
            </>
          )}
          {info.hasMix ? <Text style={[type.secundario, tabular]}>Marcados nas fotos de depois: {info.identified.length} produto(s).</Text> : null}
          <Button
            title={missing.length > 0 ? 'Confirmo que são ruptura' : 'Confirmar'}
            variant={missing.length > 0 ? 'danger' : 'primary'}
            loading={busy}
            onPress={confirm}
          />
        </Animated.View>
      ) : null}
    </Sheet>
  )
}

const estilos = StyleSheet.create({
  carregando: { paddingVertical: space.xl },
  conteudo: { gap: space.sm },
  encolhe: { flexShrink: 1 },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  // A mesma caixa da lista de ações do Atendimento, sem a seta (só leitura)
  lista: {
    backgroundColor: colors.listaAcoes,
    borderRadius: radius.cartaoAtividade,
    borderWidth: borders.fina,
    borderColor: colors.divisoria,
    overflow: 'hidden',
  },
  linha: {
    minHeight: sizes.linhaLista,
    justifyContent: 'center',
    gap: space.xs / 2,
    paddingHorizontal: space.md + space.xs / 2,
    paddingVertical: space.sm,
  },
  divisoria: { borderTopWidth: borders.fina, borderTopColor: colors.divisoria },
})
