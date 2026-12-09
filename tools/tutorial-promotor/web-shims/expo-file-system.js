import { photoFile } from './photo-registry'

/**
 * No app, `new File(uri)` é o arquivo da foto, anexado direto no formulário de envio. Aqui o construtor devolve o
 * próprio arquivo do navegador registrado para aquele endereço, então o envio segue igual.
 */
export class File {
  constructor(uri) {
    const file = photoFile(uri)
    if (!file) throw new Error(`Arquivo não encontrado: ${uri}`)
    return file
  }
}
