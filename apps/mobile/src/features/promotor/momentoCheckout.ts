// Momento do check-out (plano de motion, 2A.2): o atendimento avisa aqui e volta na hora; o Meu dia, quando recebe o
// dia atualizado com esse cliente "Feito", mostra o aviso e o retorno tátil, junto com a troca na lista.

/** Depois disso o aviso perde o sentido (ex.: o promotor foi para outra aba e só voltou ao Meu dia bem depois). */
const VALIDADE = 30_000

let pendente: { visitId: string; em: number } | null = null

/** O check-out deu certo: o Meu dia mostra o momento quando o dia atualizado chegar. */
export function avisarCheckout(visitId: string) {
  pendente = { visitId, em: Date.now() }
}

/** O cliente que acabou de ter check-out, se ainda vale mostrar o momento. */
export function checkoutPendente() {
  if (pendente && Date.now() - pendente.em > VALIDADE) pendente = null
  return pendente?.visitId ?? null
}

export function limparCheckout() {
  pendente = null
}
