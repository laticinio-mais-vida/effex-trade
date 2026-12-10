/**
 * Relógio controlado para a API durante a gravação do tutorial (carregado com `node --import`).
 *
 * O dia do tutorial precisa parecer um dia de trabalho de verdade (check-in às 08h, almoço ao meio-dia), mas a captura
 * das telas leva poucos minutos. Este arquivo troca o `Date` do processo por um que soma um deslocamento, e abre uma
 * porta de controle para o script de captura mudar a hora:
 *
 *   FAKE_NOW=2026-12-09T06:30:00-03:00   hora inicial (opcional)
 *   FAKE_CLOCK_PORT=3399                 porta de controle (opcional; sem ela, só vale o FAKE_NOW)
 *
 *   GET http://localhost:3399/set?iso=2026-12-09T08:07:00-03:00   muda a hora
 *   GET http://localhost:3399/now                                 hora atual do relógio
 *
 * Só para banco de teste: nunca carregue isto em produção.
 */
import http from 'node:http'

const RealDate = Date
let offset = 0
if (process.env.FAKE_NOW) {
  const target = RealDate.parse(process.env.FAKE_NOW)
  if (Number.isNaN(target)) throw new Error(`FAKE_NOW inválido: ${process.env.FAKE_NOW}`)
  offset = target - RealDate.now()
}

globalThis.Date = new Proxy(RealDate, {
  construct(target, args, newTarget) {
    return Reflect.construct(target, args.length === 0 ? [RealDate.now() + offset] : args, newTarget)
  },
  apply() {
    return new RealDate(RealDate.now() + offset).toString()
  },
  get(target, prop, receiver) {
    if (prop === 'now') return () => RealDate.now() + offset
    return Reflect.get(target, prop, receiver)
  },
})

const port = Number(process.env.FAKE_CLOCK_PORT ?? 0)
if (port > 0) {
  http
    .createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      if (url.pathname === '/set') {
        const target = RealDate.parse(url.searchParams.get('iso') ?? '')
        if (Number.isNaN(target)) {
          res.writeHead(400).end('iso inválido')
          return
        }
        offset = target - RealDate.now()
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ now: new RealDate(RealDate.now() + offset).toISOString() }))
    })
    .listen(port, '127.0.0.1')
    .unref()
}
