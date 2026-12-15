import { motion } from './theme'

// Este arquivo não importa nada do React Native: roda também fora do app (prévia da abertura no computador).

type Curva = keyof typeof motion.curva

/**
 * A curva como função (0 a 1 → 0 a 1), para calcular a posição de cada peça a partir de um relógio só (abertura do
 * login). Roda na thread da interface e também no JavaScript. Busca por bisseção: estável mesmo nas curvas fortes.
 */
export function curvaFn(curva: Curva) {
  const [x1, y1, x2, y2] = motion.curva[curva]
  const cx = 3 * x1
  const bx = 3 * (x2 - x1) - cx
  const ax = 1 - cx - bx
  const cy = 3 * y1
  const by = 3 * (y2 - y1) - cy
  const ay = 1 - cy - by
  return (p: number) => {
    'worklet'
    if (p <= 0) return 0
    if (p >= 1) return 1
    let baixo = 0
    let alto = 1
    let u = p
    for (let i = 0; i < 24; i++) {
      const x = ((ax * u + bx) * u + cx) * u
      if (Math.abs(x - p) < 1e-5) break
      if (x < p) baixo = u
      else alto = u
      u = (baixo + alto) / 2
    }
    return ((ay * u + by) * u + cy) * u
  }
}
