import { createContext, useContext } from 'react'

/**
 * Pendentes de cada parte da Gestão, contados pelas abas do supervisor (a mesma consulta do contador da aba de baixo):
 * as abas do topo da Gestão mostram cada número e atualizam junto quando o supervisor decide algo.
 */
export type PendentesGestao = { liberacoes: number; justificativas: number; contestacoes: number; tempos: number }

export const PendentesGestaoContext = createContext<PendentesGestao | null>(null)

/** Os pendentes de cada parte; null fora das abas do supervisor. */
export const usePendentesGestao = () => useContext(PendentesGestaoContext)
