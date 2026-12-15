import { Stack, useFocusEffect } from 'expo-router'
import { useCallback, useMemo, useState } from 'react'
import { stackOptions, useStackAnimation } from '@/components/navigation'
import { FolhaAjudaKm, FolhaFiltrosKm } from '@/features/supervisor/KmFolhas'
import { KmAbaContexto, type FiltrosKm, type KmAba } from '@/features/supervisor/km'
import { api } from '@/lib/api'
import { addDays, todayLocal } from '@/lib/format'
import type { KmSummary } from '@/lib/types'
import { useQuery } from '@/lib/useQuery'

/**
 * Aba Km: o resumo da quilometragem e, por cima, o detalhamento (por promotor e por dia), numa pilha dentro da aba
 * (a barra de abas continua embaixo; tocar na aba volta ao resumo). Os filtros, a busca e as duas folhas (Filtros e
 * Como o km é contado) ficam aqui, para as duas telas usarem os mesmos.
 */
export default function KmLayout() {
  const animation = useStackAnimation()
  const [filtros, setFiltros] = useState<FiltrosKm>(() => ({ from: addDays(todayLocal(), -6), to: todayLocal(), promotor: null }))
  const [folha, setFolha] = useState<'filtros' | 'ajuda' | null>(null)
  const { from, to } = filtros
  const query = useQuery(() => api<KmSummary>(`/supervisor/km?from=${from}&to=${to}`), [from, to])
  const reload = query.reload

  // O km é gravado alguns minutos depois que o promotor encerra o dia: ao voltar para a aba, busca de novo
  useFocusEffect(
    useCallback(() => {
      void reload()
    }, [reload]),
  )

  const todos = query.data?.days
  const promotores = useMemo(() => {
    const porId = new Map((todos ?? []).map((d) => [d.promotor.id, d.promotor]))
    return [...porId.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  }, [todos])
  const promotorId = filtros.promotor?.id
  const dias = useMemo(() => (todos ?? []).filter((d) => !promotorId || d.promotor.id === promotorId), [todos, promotorId])

  const km = useMemo<KmAba>(
    () => ({
      filtros,
      aplicar: setFiltros,
      query,
      dias,
      promotores,
      abrirFiltros: () => setFolha('filtros'),
      abrirAjuda: () => setFolha('ajuda'),
    }),
    [filtros, query, dias, promotores],
  )

  return (
    <KmAbaContexto.Provider value={km}>
      <Stack screenOptions={{ ...stackOptions, animation, headerShown: false }} />
      <FolhaFiltrosKm visible={folha === 'filtros'} onClose={() => setFolha(null)} />
      <FolhaAjudaKm visible={folha === 'ajuda'} onClose={() => setFolha(null)} />
    </KmAbaContexto.Provider>
  )
}
