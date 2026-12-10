/**
 * Agenda do dia gravado: o que acontece nos bastidores (pela API de teste) fica marcado por hora, e o roteiro de
 * captura manda acontecer, em ordem, tudo o que está marcado até a hora em que a gravação está.
 *
 * Serve aos tutoriais em que o celular gravado não é o do promotor: o dia da equipe corre aqui (veja bot.mjs) enquanto
 * o roteiro de captura usa o app na tela.
 */

/** Produtos que não aparecem em cada foto de depois (a ruptura que o promotor registra). Veja photos/make-photos.mjs. */
export const MISSING = { depois: ['Manteiga'], 'depois-3': ['Iogurte Natural'], 'depois-5': ['Requeijão'] }

export function createSchedule() {
  const entries = []
  let done = 0

  /** Marca uma ação para uma hora ("09:30"). Ações da mesma hora acontecem na ordem em que foram marcadas. */
  const plan = (time, run) => entries.push({ time, run, order: entries.length })

  /** Atendimento completo, em passos: fachada, antes, depois (produtos e ruptura), atividades e check-out. */
  function visit(bot, v, { open, antes, depois, checkout, facade, before = 'antes-2', after = 'depois-2', meters, onCheckout }) {
    plan(open, (t) => bot.checkin(v, t, { facade, meters }))
    plan(antes, (t) => bot.photo(v, t, 'ANTES', before))
    plan(depois, async (t) => {
      await bot.after(v, t, after, { missing: MISSING[after] ?? [] })
      await bot.required(v, t)
    })
    plan(checkout, async (t) => {
      const result = await bot.checkout(v, t)
      onCheckout?.(result)
    })
  }

  /** Faz acontecer, em ordem de hora, tudo o que está marcado até `time` e ainda não aconteceu. */
  async function runUntil(time) {
    for (;;) {
      const next = entries.filter((e) => !e.ran && e.time <= time).sort((a, b) => a.time.localeCompare(b.time) || a.order - b.order)[0]
      if (!next) return done
      next.ran = true
      try {
        await next.run(next.time)
      } catch (error) {
        throw new Error(`Bastidores do dia, ${next.time}: ${error.message}`)
      }
      done++
    }
  }

  /** Horas do que ainda não aconteceu (o roteiro de captura confere, no fim, que não sobrou nada). */
  const pending = () => entries.filter((e) => !e.ran).map((e) => e.time)

  return { plan, visit, runUntil, pending }
}
