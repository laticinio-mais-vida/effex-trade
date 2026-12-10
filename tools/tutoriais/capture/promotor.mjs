/**
 * Roteiro de captura do tutorial do promotor: usa o app de verdade (compilado para navegador) como um promotor ao longo
 * de um dia de trabalho e tira o print de cada tela, com a posição dos elementos que o vídeo destaca.
 *
 * Recria os dados de demonstração num banco só da gravação, sobe a API de teste com o relógio controlado e grava tudo
 * em out/promotor/capture. Antes: Postgres local no ar, app compilado em out/mobile-web/dist e fotos em out/photos
 * (veja o README).
 * Uso: node capture/promotor.mjs
 */
import path from 'node:path'
import { folders } from '../tutorials.mjs'
import { openPhone, startServer, ROOT } from './harness.mjs'
import { apiAs, createKit, prepareDatabase, reseed, sql, startApi } from './kit.mjs'

const DAY = process.env.TUTORIAL_DAY ?? '2026-12-09'
const DIST = process.env.TUTORIAL_DIST ?? path.join(ROOT, 'out', 'mobile-web', 'dist')
const OUT = folders('promotor').capture
const photo = (name) => path.join(ROOT, 'out', 'photos', `${name}.jpg`)
const at = (time) => `${DAY}T${time}:00-03:00`

prepareDatabase()
reseed(DAY)
const api = await startApi(at('07:38'))
const server = await startServer({ dist: DIST })
const phone = await openPhone({ startAt: at('07:40') })
// TUTORIAL_FROM=<etapa>: roda o dia inteiro, mas só tira os prints a partir dessa etapa (para ajustar o fim do roteiro
// sem esperar os prints do começo). Os prints anteriores que já estão em out/promotor/capture são mantidos.
const FROM = process.env.TUTORIAL_FROM ?? null
const kit = createKit(phone, OUT, { keep: !!FROM })
const { page, text, button, alertBox, alertButton, tap, clock } = kit
let recording = !FROM
function stage(name) {
  if (name === FROM) recording = true
  console.log(`etapa: ${name}`)
}
const snap = (name, options) => (recording ? kit.snap(name, options) : page.waitForTimeout(150))

/** Posição do GPS a poucos metros do cliente (ou longe, para o exemplo da cerca eletrônica). */
const near = (client, meters = 18) => ({ latitude: client.latitude + meters / 111_320, longitude: client.longitude, accuracy: 6 })
/** Campo de texto pelo rótulo que fica em cima dele. */
const field = (label) => text(label).last().locator('xpath=..').locator('input, textarea')
const barButton = (name) => button(name).last()
/**
 * O endereço do servidor aparece na tela de login e na aba Conta. Ele não interessa ao promotor e não precisa circular
 * num vídeo: some do print, junto com o botão de trocar de servidor. (Para mostrar, é só tirar as chamadas abaixo.)
 */
const hideServer = () =>
  page.evaluate(() => {
    for (const el of document.querySelectorAll('[dir="auto"], [role="button"]')) {
      const text = (el.textContent ?? '').trim()
      if (text.startsWith('Servidor:') || text === 'Alterar servidor') el.style.display = 'none'
    }
  })

const blur = () => page.evaluate(() => document.activeElement?.blur())

/** Volta para a tela anterior, pela seta do cabeçalho. */
async function back() {
  const arrow = page.getByRole('button', { name: /Voltar|Go back|back/i })
  if (await arrow.count()) await tap(arrow.last(), 800)
  else {
    await page.goBack()
    await page.waitForTimeout(800)
  }
}

/** Troca de aba, pela barra de baixo. */
async function tabTo(name) {
  const byRole = page.getByRole('tab', { name: new RegExp(name) })
  await tap((await byRole.count()) ? byRole.last() : text(name).last(), 900)
}

async function camera(name, trigger) {
  phone.camera.next = photo(name)
  await tap(trigger, 900)
}

/** Marca na lista os produtos que aparecem na foto de depois (todos, menos os de `missing`). */
async function markProducts(missing = []) {
  const options = page.getByRole('checkbox')
  const count = await options.count()
  for (let i = 0; i < count; i++) {
    const label = await options.nth(i).innerText()
    if (!missing.some((name) => label.includes(name))) await tap(options.nth(i), 100)
  }
}

/** Fotos de antes e de depois, produtos e ruptura, sem parar para os prints (clientes que o vídeo não detalha). */
async function quickPhotos({ antesAt, depoisAt, antes = 'antes-2', depois = 'depois-2' }) {
  await clock(at(antesAt))
  await camera(antes, barButton('Tirar foto de antes'))
  await barButton('Tirar foto de depois').waitFor()
  await clock(at(depoisAt))
  await camera(depois, barButton('Tirar foto de depois'))
  await text('Produtos na foto de depois').waitFor()
  await markProducts()
  await tap(button('Enviar foto de depois'), 900)
  await barButton('Conferir e confirmar ruptura').waitFor()
  await tap(barButton('Conferir e confirmar ruptura'))
  await text('Confirmar ruptura').waitFor()
  await tap(page.getByRole('button', { name: /^Confirm/ }).last(), 900)
}

/** Check-out: toca no botão, confirma o alerta e volta para "Meu dia". */
async function checkout(time, shot) {
  await clock(at(time))
  await tap(barButton('Fazer check-out'), 900)
  await alertBox().waitFor()
  if (shot) await snap(shot)
  await tap(alertButton('OK'), 900)
  await text('Clientes do dia').waitFor()
}

/** Faz as atividades obrigatórias que ainda travam o check-out (clientes que o vídeo não detalha). */
async function finishRequired() {
  for (let i = 0; i < 4; i++) {
    await page.waitForTimeout(400)
    if (await barButton('Fazer check-out').isVisible()) return
    if (await barButton('Fotografar atividade').isVisible()) await camera('ponta', barButton('Fotografar atividade'))
    else if (await barButton('Concluir atividade').isVisible()) {
      await tap(barButton('Concluir atividade'))
      await field('Observação / resposta').fill('Combinado com o gerente da loja.')
      await tap(button('Concluir atividade').last(), 900)
    } else if (await barButton('Confirmar que fiz a contagem').isVisible()) {
      await tap(barButton('Confirmar que fiz a contagem'))
      await tap(alertButton('Confirmar'), 900)
    }
  }
}

/** Atendimento inteiro, sem prints: abre pelo cartão "Agora", fotos, ruptura, atividades obrigatórias e check-out. */
async function quickVisit(client, { fachada, openAt, antesAt, depoisAt, checkoutAt, fromList = false }) {
  await phone.setGeo(near(client))
  await clock(at(openAt))
  if (fromList) {
    // cliente extra não aparece no cartão "Agora": abre pela lista
    await tap(text(client.name).last())
    await camera(fachada, button('Abrir atendimento (foto da fachada)'))
  } else {
    await camera(fachada, button('Abrir atendimento'))
  }
  await barButton('Tirar foto de antes').waitFor()
  await quickPhotos({ antesAt, depoisAt })
  await finishRequired()
  await checkout(checkoutAt)
  await dismissTiming()
}

/** Dispensa o aviso de tempo acima do normal quando ele aparece fora do exemplo do tutorial. */
async function dismissTiming() {
  await page.waitForTimeout(500)
  if (await text('Tempo acima do normal').isVisible()) {
    console.log('aviso de tempo dispensado')
    await tap(button('Depois'))
  }
}

try {
  await phone.goto('/')
  await text('Promotoria de vendas').waitFor()
  const loginField = page.getByPlaceholder('seu.login')
  const passwordField = page.locator('input[type=password]')

  // ---------- Trava: outro promotor, com clientes de dias anteriores sem atendimento e sem justificativa ----------
  // (gravada antes, para o relógio do celular marcar o começo do dia; no vídeo ela aparece perto do fim)
  stage('trava')
  const lockKey = `key = 'justificationLockFrom'`
  const lockBefore = sql(`select value from "Setting" where ${lockKey}`)
  sql(`update "Setting" set value = '"2026-12-05"' where ${lockKey}`)
  await loginField.fill('promotor3')
  await passwordField.fill('123456')
  await tap(button('Entrar'), 1500)
  await text('sem atendimento e sem justificativa', false).waitFor()
  await snap('trava', { tall: true })
  await tap(page.getByRole('button', { name: /^Marcar todos/ }))
  await snap('trava-marcados', { tall: true })
  await tap(page.getByRole('button', { name: /^Justificar \d+ clientes? marcados?/ }))
  await field('O que aconteceu').waitFor()
  await snap('trava-motivo-vazio', { tall: true })
  await tap(page.getByRole('radio').filter({ hasText: 'Problema de saúde' }))
  await field('O que aconteceu').fill('Passei mal e fui ao médico. Avisei a supervisão por telefone.')
  await blur()
  await snap('trava-motivo', { tall: true })
  await tap(page.getByRole('button', { name: /^Enviar justificativa/ }), 1500)
  await alertBox().waitFor()
  await snap('trava-pronto')
  await tap(alertButton('OK'), 1200)
  await text('Clientes do dia').waitFor()
  await snap('trava-liberado', { tall: true })
  await tabTo('Conta')
  await tap(button('Sair'))
  await tap(alertButton('Sair').last(), 1200)
  await text('Promotoria de vendas').waitFor()
  sql(`update "Setting" set value = '${lockBefore}' where ${lockKey}`)

  // ---------- Entrar ----------
  stage('entrar')
  await clock(at('07:52'))
  await hideServer()
  await snap('login-vazio')
  await loginField.fill('promotor1')
  await passwordField.fill('123456')
  await blur()
  await hideServer()
  await snap('login-preenchido')
  await tap(button('Entrar'))
  await text('Clientes do dia').waitFor()

  const promotor = await apiAs('promotor1')
  const clients = (await promotor('/promotor/day')).visits.map((v) => v.client)
  await phone.setGeo(near(clients[0]))

  // ---------- Meu dia ----------
  stage('meudia')
  await snap('meudia-inicio', { tall: true })
  await tap(page.getByRole('button').filter({ hasText: 'Fotos' }))
  await text('Faixas de prêmio').waitFor()
  await snap('premiacao-fotos')
  await tap(text('Fechar').last())
  await tap(text('Alterar ordem'))
  await text('Use as setas para propor', false).waitFor()
  await snap('ordem', { tall: true })
  await back()
  await text('Clientes do dia').waitFor()

  // ---------- Cliente 1: atendimento completo ----------
  stage('cliente1')
  await clock(at('08:02'))
  await tap(text(clients[0].name).last())
  await button('Abrir atendimento (foto da fachada)').waitFor()
  await snap('visita1-pendente', { tall: true })
  await camera('fachada-1', button('Abrir atendimento (foto da fachada)'))
  await barButton('Tirar foto de antes').waitFor()
  await snap('visita1-aberta', { tall: true })

  await clock(at('08:04'))
  await camera('antes', barButton('Tirar foto de antes'))
  await barButton('Tirar foto de depois').waitFor()
  await snap('visita1-antes', { tall: true })

  await clock(at('08:05'))
  await tap(barButton('Tirar foto de depois'))
  await alertBox().waitFor()
  await snap('alerta-confira')
  await tap(alertButton('Cancelar'))

  await clock(at('08:36'))
  await camera('depois', barButton('Tirar foto de depois'))
  await text('Produtos na foto de depois').waitFor()
  await snap('picker-vazio', { tall: true })
  await markProducts(['Manteiga'])
  await snap('picker-marcado', { tall: true })
  await tap(button('Enviar foto de depois'), 900)
  await barButton('Conferir e confirmar ruptura').waitFor()
  await snap('visita1-depois', { tall: true })

  await clock(at('08:38'))
  await tap(barButton('Conferir e confirmar ruptura'))
  await text('Confirmar ruptura').waitFor()
  await snap('ruptura-sheet')
  await tap(page.getByRole('button', { name: /^Confirm/ }).last(), 900)
  await snap('visita1-ruptura', { tall: true })

  // Atividades extras: uma com foto, outra com resposta
  await clock(at('08:41'))
  await camera('preco', button('Fotografar atividade'))
  await text('Feita').first().waitFor()
  await snap('visita1-atividade-foto', { tall: true })
  await clock(at('08:43'))
  await tap(button('Concluir atividade'))
  await field('Observação / resposta').waitFor()
  await snap('atividade-sheet-vazio')
  await field('Observação / resposta').fill('O gerente liberou meia ilha a partir de segunda-feira.')
  await snap('atividade-sheet')
  await tap(button('Concluir atividade').last(), 900)
  await snap('visita1-atividades', { tall: true })

  // Vencimento
  await clock(at('08:46'))
  await tap(button('+ Vencimento'))
  await text('Foto: Vencimento').waitFor()
  await snap('vencimento-vazio')
  await tap(text('Toque para escolher o produto'))
  await text('Produto com vencimento').waitFor()
  await snap('vencimento-produtos')
  await tap(text('Iogurte Morango 170g').last())
  await field('Validade').fill('18122026')
  await field('Quantidade').fill('6')
  await blur()
  await snap('vencimento-preenchido')
  await camera('vencimento', button('Abrir câmera'))
  await text('Foto: Vencimento').waitFor({ state: 'hidden' })
  await snap('visita1-vencimento', { tall: true })

  // Foto ampliada (carimbo de data, cliente e promotor)
  await tap(page.getByRole('img').last())
  await page.waitForTimeout(800)
  await snap('foto-ampliada')
  await tap(text('Fechar').last())

  await checkout('08:52', 'alerta-finalizado')
  await dismissTiming()
  await snap('meudia-apos1', { tall: true })

  // ---------- Cliente 2: deslocamento demorado, atividade obrigatória ----------
  stage('cliente2')
  await phone.setGeo(near(clients[1]))
  await clock(at('09:58'))
  await camera('fachada-2', button('Abrir atendimento'))
  await barButton('Tirar foto de antes').waitFor()
  await snap('visita2-aberta', { tall: true })
  await quickPhotos({ antesAt: '10:00', depoisAt: '10:28' })
  await page.waitForTimeout(500)
  await snap('visita2-obrigatoria', { tall: true })
  await clock(at('10:33'))
  await camera('ponta', barButton('Fotografar atividade'))
  await barButton('Fazer check-out').waitFor()
  await snap('visita2-pronta', { tall: true })
  await checkout('10:38')
  // O deslocamento até este cliente passou do normal: o app avisa logo depois do check-out
  await text('Tempo acima do normal').waitFor({ timeout: 5000 })
  await snap('tempo-aviso')
  await tap(button('Justificar'))
  await text('Explique o tempo').waitFor()
  await snap('tempo-explicar-vazio')
  await page.getByPlaceholder('Ex.: esperei o gerente conferir o pedido').fill('Trânsito parado por causa de um acidente na avenida.')
  await snap('tempo-explicar')
  await tap(button('Enviar'), 900)
  await snap('meudia-apos2', { tall: true })

  // ---------- Cliente 3: loja fechada, justificar ----------
  stage('cliente3')
  await phone.setGeo(near(clients[2]))
  await clock(at('10:55'))
  await tap(text(clients[2].name).last())
  await button('Abrir atendimento (foto da fachada)').waitFor()
  await snap('visita3-pendente', { tall: true })
  await tap(text('Justificar não atendimento'))
  await text('Explique o que aconteceu').waitFor()
  await snap('justificar-vazio', { tall: true })
  await tap(text('Loja fechada'))
  await field('Explique o que aconteceu').fill('Loja fechada para balanço. Reabre amanhã, às 8h.')
  await blur()
  await snap('justificar-preenchido', { tall: true })
  await tap(button('Registrar justificativa'), 1200)
  await snap('visita3-justificada', { tall: true })
  await back()
  await text('Clientes do dia').waitFor()
  await snap('meudia-apos3', { tall: true })

  // ---------- Cliente 4: fora da cerca eletrônica, liberação do supervisor ----------
  stage('cliente4')
  await phone.setGeo(near(clients[3], 320))
  await clock(at('11:15'))
  await tap(button('Abrir atendimento'))
  await alertBox().waitFor()
  await snap('cerca-alerta')
  phone.camera.next = photo('fachada-4')
  await tap(alertButton('Abrir mesmo assim'), 1500)
  await alertBox().waitFor()
  await snap('cerca-aberto')
  await tap(alertButton('OK'))
  await barButton('Tirar foto de antes').waitFor()
  await snap('visita4-cerca', { tall: true })
  await clock(at('11:17'))
  await camera('antes-2', barButton('Tirar foto de antes'))
  await barButton('Tirar foto de depois').waitFor()
  await tap(text('Não consigo fazer as fotos: pedir dispensa'))
  await button('Enviar pedido ao supervisor').waitFor()
  await snap('pedido-dispensa', { tall: true })
  await back()
  await barButton('Tirar foto de depois').waitFor()
  await back()
  await text('Clientes do dia').waitFor()
  await snap('meudia-cerca', { tall: true })
  await tabTo('Liberações')
  await text('Pedidos de hoje ao supervisor', false).waitFor()
  await snap('liberacoes-pendente', { tall: true })

  // O supervisor aprova no painel dele (aqui, direto pela API de teste)
  const supervisor = await apiAs('supervisor')
  const waiting = (await supervisor('/supervisor/requests')).find((r) => r.type === 'CHECKIN_FORA_CERCA' && r.status === 'PENDENTE')
  await clock(at('11:24'))
  await supervisor(`/supervisor/requests/${waiting.id}/decide`, { approve: true, note: 'Pode seguir. Vou corrigir o endereço do cliente.' })
  await clock(at('11:25'))
  await alertBox().waitFor()
  await snap('liberacao-alerta')
  await tap(alertButton('OK'))
  await snap('liberacoes-aprovada', { tall: true })
  await tabTo('Meu dia')
  await tap(button('Continuar atendimento'))
  await barButton('Tirar foto de depois').waitFor()
  await snap('visita4-liberada', { tall: true })
  await clock(at('11:46'))
  await camera('depois-2', barButton('Tirar foto de depois'))
  await text('Produtos na foto de depois').waitFor()
  await markProducts()
  await tap(button('Enviar foto de depois'), 900)
  await tap(barButton('Conferir e confirmar ruptura'))
  await text('Confirmar ruptura').waitFor()
  await tap(page.getByRole('button', { name: /^Confirm/ }).last(), 900)
  await finishRequired()
  await checkout('11:53')
  await dismissTiming()

  // ---------- Almoço ----------
  stage('almoco')
  await clock(at('12:02'))
  await snap('meudia-antes-almoco', { tall: true })
  await tap(button('Iniciar almoço'))
  await alertBox().waitFor()
  await snap('almoco-alerta')
  await tap(alertButton('Iniciar almoço').last(), 1200)
  await text('Em almoço desde', false).waitFor()
  await snap('meudia-almoco', { tall: true })
  await phone.setGeo(near(clients[4]))
  await clock(at('12:58'))
  await camera('fachada-5', button('Abrir atendimento (volta do almoço)'))
  await alertBox().waitFor()
  await snap('almoco-volta')
  await tap(alertButton('OK'))
  await barButton('Tirar foto de antes').waitFor()
  await quickPhotos({ antesAt: '13:00', depoisAt: '13:31' })
  await finishRequired()
  await checkout('13:37')
  await dismissTiming()

  // ---------- Cliente 6 ----------
  stage('cliente6')
  await quickVisit(clients[5], { fachada: 'fachada-6', openAt: '13:55', antesAt: '13:57', depoisAt: '14:27', checkoutAt: '14:33' })

  // ---------- Cliente extra ----------
  stage('extra')
  await clock(at('14:36'))
  await snap('meudia-todos', { tall: true })
  const inRoute = new Set(clients.map((c) => c.id))
  const extra = (await promotor('/promotor/clients')).find((c) => !inRoute.has(c.id) && c.latitude != null)
  console.log('cliente extra:', extra.name)
  await tap(button('+ Incluir cliente extra'))
  await page.getByPlaceholder('Nome ou cidade do cliente').waitFor()
  await snap('extra-busca', { tall: true })
  await page.getByPlaceholder('Nome ou cidade do cliente').fill(extra.name.split(' ').slice(-1)[0])
  await blur()
  await page.waitForTimeout(900)
  await snap('extra-resultado')
  await tap(text(extra.name).last())
  await alertBox().waitFor()
  await snap('extra-alerta')
  await tap(alertButton('Incluir'), 1200)
  await text('Clientes do dia').waitFor()
  await snap('meudia-extra', { tall: true })
  await quickVisit(extra, { fachada: 'fachada-7', openAt: '14:52', antesAt: '14:54', depoisAt: '15:22', checkoutAt: '15:28', fromList: true })

  // ---------- Encerrar o roteiro ----------
  stage('encerrar')
  await clock(at('15:32'))
  await snap('meudia-fim', { tall: true })
  await tap(button('Encerrar roteiro'))
  await text('Tudo certo').waitFor()
  await snap('encerrar')
  await tap(barButton('Encerrar roteiro'), 1500)
  await alertBox().waitFor()
  await snap('encerrar-alerta')
  await tap(alertButton('OK'), 900)
  await text('Clientes do dia').waitFor()
  await snap('meudia-encerrado', { tall: true })

  // ---------- Outras abas ----------
  stage('abas')
  await tabTo('Meu tempo')
  await text('Desvios do padrão', false).waitFor()
  await snap('tempo-aba', { tall: true })
  await tabTo('Recusadas')
  await text('Suas fotos reprovadas', false).waitFor()
  await page.waitForTimeout(600)
  await snap('recusadas', { tall: true })
  await tap(page.getByRole('button').filter({ hasText: 'Pode contestar' }), 1200)
  await button('Contestar esta foto').waitFor()
  await snap('recusada-foto')
  await tap(button('Contestar esta foto'))
  await field('Por que a foto está certa?').waitFor()
  await snap('contestar-vazio')
  await field('Por que a foto está certa?').fill('Conferi a foto e ela mostra o que foi pedido. Peço que avaliem de novo.')
  await blur()
  await snap('contestar-preenchido')
  await tap(button('Enviar contestação'), 1500)
  await snap('contestar-enviada')
  await tap(text('Fechar').last())
  await snap('recusadas-depois', { tall: true })
  await tabTo('Conta')
  await text('Rastreamento').waitFor()
  await hideServer()
  await snap('conta', { tall: true })
  await tap(button('Sair'))
  await alertBox().waitFor()
  await snap('sair-alerta')
  await tap(alertButton('Sair').last(), 1200)
  await text('Promotoria de vendas').waitFor()

} catch (error) {
  console.error('ERRO NA CAPTURA:', String(error).slice(0, 800))
  await page.screenshot({ path: path.join(OUT, '_erro.png') })
  process.exitCode = 1
} finally {
  if (phone.errors.length) console.log('erros do app:', phone.errors.slice(0, 8))
  if (phone.outside.length) console.log('PEDIDOS PARA FORA:', phone.outside.slice(0, 8))
  console.log(`${Object.keys(kit.manifest.shots).length} prints em ${OUT}`)
  await phone.close()
  server.close()
  api.kill()
}
