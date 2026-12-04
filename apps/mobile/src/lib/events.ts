import { useEffect } from 'react'

type Listener = () => void
const listeners = new Set<Listener>()

/** Avisa as abas que algo mudou (ex.: auditoria feita) para atualizar os contadores. */
export function emitBadgesChanged() {
  for (const l of listeners) l()
}

/** A API recusou uma ação porque há cliente de dia anterior sem justificativa: o dia é recarregado e a trava aparece. */
const lateListeners = new Set<Listener>()
export function emitLateJustificationRequired() {
  for (const l of lateListeners) l()
}

export function useLateJustificationRequired(listener: Listener) {
  useEffect(() => {
    lateListeners.add(listener)
    return () => {
      lateListeners.delete(listener)
    }
  }, [listener])
}

export function useBadgesChanged(listener: Listener) {
  useEffect(() => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [listener])
}
