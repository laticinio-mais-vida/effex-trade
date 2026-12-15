import { buildApp } from './app'
import { prisma } from './db'
import { env } from './env'
import { purgeClientOps } from './lib/client-ops'
import { todayIn } from './lib/dates'
import { checkLunchAlerts } from './services/alerts'
import { pushEnabled } from './services/push'
import { computePendingGpsKm } from './services/gps-km'
import { ensureWorkDaysForAll } from './services/workdays'

const app = await buildApp()

/** Congela o roteiro do dia de todos os promotores (para que "não feito" apareça mesmo se o promotor não abrir o app). */
async function generateToday() {
  try {
    await ensureWorkDaysForAll(todayIn())
  } catch (error) {
    app.log.error(error, 'falha ao gerar jornadas do dia')
  }
}
await generateToday()
const timer = setInterval(generateToday, 15 * 60_000)
// Alertas ao supervisor (almoço acima do limite) são conferidos a cada minuto
const alertTimer = setInterval(() => checkLunchAlerts().catch((error) => app.log.error(error, 'falha ao conferir alertas')), 60_000)
// Km percorrido (GPS) das jornadas encerradas: calculado uma vez e gravado (também na subida, para as que ficaram pendentes)
const computeGpsKm = () =>
  computePendingGpsKm()
    .then((saved) => saved > 0 && app.log.info(`km percorrido (GPS) calculado em ${saved} jornada(s)`))
    .catch((error) => app.log.error(error, 'falha ao calcular o km percorrido'))
const gpsTimer = setInterval(computeGpsKm, 5 * 60_000)
// Registro das ações enviadas pelo app (envio repetido não duplica): os antigos são apagados uma vez por dia
const purgeOps = () => purgeClientOps().catch((error) => app.log.error(error, 'falha ao apagar os registros antigos de ações do app'))
const opsTimer = setInterval(purgeOps, 24 * 60 * 60_000)

app.log.info(pushEnabled() ? 'push ao supervisor: ligado (Firebase)' : 'push ao supervisor: desligado (sem FCM_SERVICE_ACCOUNT)')
await app.listen({ port: env.port, host: env.host })
void computeGpsKm()
void purgeOps()

const shutdown = async () => {
  clearInterval(timer)
  clearInterval(alertTimer)
  clearInterval(gpsTimer)
  clearInterval(opsTimer)
  await app.close()
  await prisma.$disconnect()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
