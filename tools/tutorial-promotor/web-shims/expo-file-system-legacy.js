/** Usado só pela atualização do APK, que não existe no navegador. */
export const cacheDirectory = null

const unavailable = async () => {
  throw new Error('Indisponível no navegador')
}

export const createDownloadResumable = () => ({ downloadAsync: unavailable })
export const deleteAsync = async () => {}
export const getContentUriAsync = unavailable
export const getInfoAsync = async () => ({ exists: false })
export const makeDirectoryAsync = async () => {}
