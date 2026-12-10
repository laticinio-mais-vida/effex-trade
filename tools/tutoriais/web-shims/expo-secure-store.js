/** Token guardado no localStorage do navegador (no celular fica no cofre do aparelho). */
export const AFTER_FIRST_UNLOCK = 0

export async function getItemAsync(key) {
  return globalThis.localStorage.getItem(`secure.${key}`)
}

export async function setItemAsync(key, value) {
  globalThis.localStorage.setItem(`secure.${key}`, value)
}

export async function deleteItemAsync(key) {
  globalThis.localStorage.removeItem(`secure.${key}`)
}
