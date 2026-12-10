/** A redução da foto fica de fora na gravação: o app segue com a foto original (como faz quando a redução falha). */
export const SaveFormat = { JPEG: 'jpeg', PNG: 'png', WEBP: 'webp' }

export const ImageManipulator = {
  manipulate() {
    throw new Error('Redução de foto indisponível no navegador')
  },
}
