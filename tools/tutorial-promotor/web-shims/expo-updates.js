/** Atualização pela internet: na gravação o app aparece como instalado pelo APK, sem atualização pendente. */
export const isEnabled = true

export function useUpdates() {
  return {
    currentlyRunning: { isEmbeddedLaunch: true, isEmergencyLaunch: false },
    isUpdateAvailable: false,
    isUpdatePending: false,
    isChecking: false,
    isDownloading: false,
  }
}

export const checkForUpdateAsync = async () => ({ isAvailable: false })
export const fetchUpdateAsync = async () => ({ isNew: false })
export const reloadAsync = async () => {}
