/** Fotos "tiradas" durante a gravação: o endereço da imagem (blob:) aponta para o arquivo que vai no envio. */
const files = new Map()

export function registerPhoto(file) {
  const uri = URL.createObjectURL(file)
  files.set(uri, file)
  return uri
}

export function photoFile(uri) {
  return files.get(uri)
}
