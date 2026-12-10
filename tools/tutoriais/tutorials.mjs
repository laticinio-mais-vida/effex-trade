/**
 * Os tutoriais que esta pasta gera e onde fica o material de cada um.
 *
 * Cada tutorial tem o seu roteiro de captura (capture/<tutorial>.mjs), as suas falas e cenas (video/<tutorial>/) e a
 * sua pasta de saída (out/<tutorial>/). O app compilado, as fotos de cena e o banco da gravação servem a todos.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = path.dirname(fileURLToPath(import.meta.url))
export const REPO = path.resolve(ROOT, '../..')
export const OUT = path.join(ROOT, 'out')
export const TUTORIALS = ['promotor', 'supervisor', 'vendedor']

/** Pastas de saída de um tutorial: prints, narração e vídeo. */
export function folders(id) {
  if (!TUTORIALS.includes(id)) {
    const script = process.argv[1] ? path.relative(ROOT, process.argv[1]) : 'video/plan.mjs'
    throw new Error(`Diga de qual tutorial: ${TUTORIALS.join(' ou ')}. Por exemplo: node ${script} ${TUTORIALS[0]}`)
  }
  const base = path.join(OUT, id)
  return { base, capture: path.join(base, 'capture'), narration: path.join(base, 'narration'), video: path.join(base, 'video') }
}
