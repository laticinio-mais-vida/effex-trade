/**
 * Diagnóstico do push ao supervisor (Firebase): mostra em que ponto a corrente quebra e manda uma notificação de teste.
 * Confere, na ordem: a conta de serviço no servidor, o usuário, os celulares registrados dele e o envio ao FCM.
 * Com o login de um promotor, testa quem recebe os avisos dele (o supervisor ou, sem supervisor, os administradores).
 * Não muda nada no banco, exceto tirar da lista um celular cujo token o Firebase recusar (o mesmo que o envio normal faz).
 *
 * Uso: npm run testar-push -- LOGIN
 * No servidor: docker exec effex_api npm run testar-push -- LOGIN
 */
import { prisma } from '../src/db'
import { pushEnabled, pushProjectId, recipientsFor, sendPush } from '../src/services/push'

/** Projeto do google-services.json do app (apps/mobile): a conta de serviço precisa ser do mesmo. */
const APP_PROJECT = 'effex-trade'

const login = process.argv[2]?.trim().toLowerCase()

async function main() {
  if (!login) throw new Error('Informe o login: npm run testar-push -- LOGIN')

  console.log('1. Conta de serviço do Firebase no servidor')
  if (!pushEnabled()) {
    console.log('   FALHA: push desligado. Falta o FCM_SERVICE_ACCOUNT no api.env (ou o JSON está incompleto/ilegível, veja o erro acima).')
    console.log('   Veja docs/app_android.md, "Push ao supervisor", passo 3. Depois: docker compose up -d api')
    process.exitCode = 1
    return
  }
  const project = pushProjectId()
  console.log(`   ok: projeto "${project}"`)
  if (project !== APP_PROJECT) {
    console.log(`   ATENÇÃO: o app foi gerado com o projeto "${APP_PROJECT}". Conta de serviço de outro projeto: o FCM recusa (SENDER_ID_MISMATCH).`)
  }

  console.log(`2. Usuário "${login}"`)
  const user = await prisma.user.findUnique({ where: { login }, select: { id: true, name: true, role: true, active: true, supervisorId: true } })
  if (!user) throw new Error(`Login "${login}" não existe.`)
  console.log(`   ${user.name} (${user.role}${user.active ? '' : ', INATIVO'})`)
  let targets = [user.id]
  if (user.role === 'PROMOTOR') {
    targets = await recipientsFor(user.id)
    const names = await prisma.user.findMany({ where: { id: { in: targets } }, select: { login: true, name: true } })
    console.log(`   Avisos deste promotor vão para: ${names.map((u) => `${u.name} (${u.login})`).join(', ') || 'ninguém'}${user.supervisorId ? '' : ' (sem supervisor: administradores)'}`)
  }

  if (!targets.length) {
    console.log('   FALHA: ninguém recebe os avisos deste promotor (sem supervisor e sem administrador ativo).')
    process.exitCode = 1
    return
  }

  console.log('3. Celulares registrados (só de usuários ativos, como no envio)')
  const devices = await prisma.pushDevice.findMany({
    where: { userId: { in: targets }, user: { active: true } },
    select: { userId: true, createdAt: true, lastSeenAt: true, user: { select: { login: true } } },
    orderBy: { lastSeenAt: 'desc' },
  })
  for (const d of devices) {
    console.log(`   ${d.user.login}: registrado em ${d.createdAt.toISOString()}, última abertura do app ${d.lastSeenAt.toISOString()}`)
  }
  if (!devices.length) {
    console.log('   FALHA: nenhum celular registrado. O celular só se registra quando o supervisor abre o app com o APK que tem o')
    console.log('   Firebase (build 6 em diante) e permite as notificações. Confira no celular: versão do app, permissão de notificação.')
    process.exitCode = 1
    return
  }

  console.log('4. Envio de teste ao Firebase')
  const report = await sendPush(targets, { title: 'Teste do EFFEX Trade', body: 'Se você está vendo isto, o push ao supervisor funciona.', screen: 'index' })
  if (report.skipped) console.log(`   FALHA: ${report.skipped}`)
  for (const d of report.devices) {
    const label = d.status === 'ok' ? 'ok: aceito pelo Firebase' : d.status === 'gone' ? 'token recusado, celular removido da lista' : 'recusado'
    console.log(`   ${label}${d.detail ? ` (${d.detail})` : ''}`)
  }
  if (!report.devices.some((d) => d.status === 'ok')) process.exitCode = 1
  else {
    console.log('   Aceito pelo Firebase: se não aparecer no celular em 1 minuto, o problema está no aparelho (notificações do app,')
    console.log('   canal "Avisos da equipe" desligado, economia de bateria). Veja docs/app_android.md, "Push ao supervisor".')
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
