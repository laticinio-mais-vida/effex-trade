/**
 * Roteiro de captura do tutorial do vendedor: usa o app de verdade (compilado para navegador) como o vendedor, num dia
 * em que os promotores trabalham de verdade pela API de teste (vendor-day.mjs), e tira o print de cada tela, com a
 * posição dos elementos que o vídeo destaca. As avaliações que o vídeo mostra (aprovar, reprovar, corrigir) são feitas
 * na tela, toque por toque.
 *
 * Recria os dados de demonstração num banco só da gravação, sobe a API de teste com o relógio controlado e grava tudo
 * em out/vendedor/capture. Antes: Postgres local no ar, app compilado em out/mobile-web/dist e fotos em out/photos
 * (veja o README).
 * Uso: node capture/vendedor.mjs
 */
import path from 'node:path'
import { folders } from '../tutorials.mjs'
import { openPhone, startServer, ROOT } from './harness.mjs'
import { createKit, prepareDatabase, reseed, startApi } from './kit.mjs'
import { createVendorDay } from './vendor-day.mjs'

// O mesmo dia dos outros tutoriais: uma quarta-feira, com o histórico que os dados de demonstração criam para ela
const DAY = '2026-12-09'
const DIST = process.env.TUTORIAL_DIST ?? path.join(ROOT, 'out', 'mobile-web', 'dist')
const OUT = folders('vendedor').capture
const at = (time) => `${DAY}T${time}:00-03:00`

/** O que o vendedor escreve nas telas. */
const WRITES = {
  reject: 'Gôndola desorganizada: produtos tombados e espaços vazios nas prateleiras.',
  fix: 'Foto tirada muito de perto: não mostra a gôndola inteira.',
}

prepareDatabase()
reseed(DAY)
const api = await startApi(at('07:30'))
const server = await startServer({ dist: DIST })
const phone = await openPhone({ startAt: at('10:40') })
const kit = createKit(phone, OUT)
const { page, text, button, tap, clock, snap } = kit

const stage = (name) => console.log(`etapa: ${name}`)
/** Só o que está à vista: a aba que não está aberta continua montada na página, escondida. */
const visible = (locator) => locator.filter({ visible: true })
const shown = (value, exact = true) => visible(text(value, exact)).first()
/** Campo de texto pelo rótulo que fica em cima dele. */
const field = (label) => visible(text(label)).last().locator('xpath=..').locator('input, textarea')
/** Folha, visualizador de foto ou outra tela que abre por cima (a de cima, se houver mais de uma). */
const modal = () => page.locator('[aria-modal="true"]').last()
const inModal = (name) => modal().getByRole('button', { name, exact: true })
/** Opção de uma folha de filtro (as opções são caixas de marcar). */
const check = (label) => modal().getByRole('checkbox').filter({ hasText: label }).first()
const close = () => tap(visible(text('Fechar')).last(), 800)
/** Opção do seletor do alto da tela ("Pendentes | Auditadas | Todas"). */
const option = (name) => visible(page.getByRole('tab', { name, exact: true }))
/** Botão de filtro, pelo texto que ele mostra (o nome do filtro ou, com um filtro aplicado, o que foi escolhido). */
const chip = (label) => visible(page.getByRole('button').filter({ hasText: new RegExp(`^${label}`) })).first()
/** Cartão de uma foto na lista, pelo cliente (o primeiro é o da foto mais recente). */
const row = (clientName) => visible(page.getByRole('button').filter({ hasText: new RegExp(`^${clientName}`) })).first()
/** Cliente do primeiro cartão da lista (o da foto mais recente). */
const firstClient = async () => (await visible(page.getByRole('button').filter({ hasText: 'Promotor:' })).first().innerText()).split('\n')[0].trim()
/** Espera o visualizador mostrar a foto deste cliente (depois de uma decisão, a foto seguinte abre sozinha). */
const viewing = (clientName) => visible(modal().getByText(clientName, { exact: true })).first().waitFor()
const blur = () => page.evaluate(() => document.activeElement?.blur())
/**
 * O endereço do servidor aparece na tela de login e na aba Conta. Ele não interessa ao vendedor e não precisa circular
 * num vídeo: some do print, junto com o botão de trocar de servidor.
 */
const hideServer = () =>
  page.evaluate(() => {
    for (const el of document.querySelectorAll('[dir="auto"], [role="button"]')) {
      const content = (el.textContent ?? '').trim()
      if (content.startsWith('Servidor:') || content === 'Alterar servidor') el.style.display = 'none'
    }
  })

/** Troca de aba, pela barra de baixo. */
async function tabTo(name) {
  await tap(visible(page.getByRole('tab', { name: new RegExp(`${name}(?!\\p{L})`, 'u') })).last(), 900)
}

/**
 * Busca a fila outra vez, com as fotos que chegaram. No aparelho, o vendedor puxa a lista para baixo; o navegador não
 * tem esse gesto, então aqui o app é aberto de novo, que busca a fila do mesmo jeito.
 */
async function refresh() {
  const loaded = page.waitForResponse((response) => response.url().includes('/audit/photos') && response.ok())
  await page.reload()
  await loaded
  await page.waitForTimeout(700)
}

let failed = false
try {
  const day = await createVendorDay({ day: DAY, at })
  const { J, A, L } = day
  await day.runUntil('10:39')

  // ---------- Entrar ----------
  stage('entrar')
  await phone.goto('/')
  await text('Promotoria de vendas').waitFor()
  await clock(at('10:40'))
  await hideServer()
  await snap('login-vazio')
  await page.getByPlaceholder('seu.login').fill('vendedor1')
  await page.locator('input[type=password]').fill('123456')
  await blur()
  await hideServer()
  await snap('login-preenchido')
  await tap(button('Entrar'))
  await shown('foto(s)', false).waitFor()

  // ---------- A fila de fotos ----------
  stage('fila')
  await row(J[1].client.name).waitFor()
  await page.waitForTimeout(800)
  await snap('fila', { tall: 2300 })

  // ---------- Aprovar: a foto mais recente está boa ----------
  stage('aprovar')
  await clock(at('10:41'))
  await tap(row(J[1].client.name), 1500)
  await inModal('Aprovar').waitFor()
  await page.waitForTimeout(700)
  await snap('foto-boa')
  await tap(inModal('Aprovar'), 1500)

  // ---------- Reprovar: aprovada a primeira, a seguinte abre sozinha, e está ruim ----------
  stage('reprovar')
  await viewing(L[2].client.name)
  await clock(at('10:42'))
  await page.waitForTimeout(700)
  await snap('foto-ruim')
  await tap(inModal('Reprovar'), 900)
  await field('Por que a foto está reprovada?').waitFor()
  await blur()
  await snap('reprovar-vazio')
  await field('Por que a foto está reprovada?').fill(WRITES.reject)
  await blur()
  await clock(at('10:43'))
  await snap('reprovar')
  await tap(inModal('Reprovar'), 1500)
  await viewing(A[1].client.name)
  await inModal('Aprovar').waitFor()
  await page.waitForTimeout(700)
  await snap('foto-seguinte')
  await close()
  await snap('fila-depois', { tall: 2300 })

  // ---------- Filtros ----------
  stage('filtros')
  await clock(at('10:45'))
  await tap(chip('Período'), 900)
  await shown('Filtrar por período').waitFor()
  await snap('periodo')
  // o período livre só vale depois de "Aplicar período": aqui a folha é fechada sem aplicar
  await tap(check('Período livre'), 700)
  await field('De').waitFor()
  await blur()
  await snap('periodo-livre', { tall: true })
  await close()
  await tap(chip('Promotor'), 900)
  await shown('Filtrar por promotor').waitFor()
  await snap('filtro-promotor')
  await tap(check('Ana Ribeiro'), 900)
  await snap('filtro-promotor-ana')
  await close()
  await chip('Ana Ribeiro').waitFor()
  await page.waitForTimeout(600)
  await snap('fila-ana', { tall: 2300 })
  await tap(chip('Ana Ribeiro'), 900)
  await shown('Filtrar por promotor').waitFor()
  await tap(check('Todos os promotores'), 900)
  await snap('filtro-promotor-todos')
  await close()
  await chip('Promotor').waitFor()
  await page.waitForTimeout(600)
  await snap('fila-sem-filtro', { tall: 2300 })

  // ---------- Auditadas: rever e corrigir uma avaliação ----------
  stage('auditadas')
  await clock(at('10:47'))
  await tap(option('Auditadas'), 1200)
  await shown('Você: Aprovada').waitFor()
  await page.waitForTimeout(600)
  await snap('auditadas', { tall: 2300 })
  // a foto aprovada cedo, tirada de perto demais: o vendedor abre e avalia de novo
  await tap(row(A[0].client.name), 1500)
  await viewing(A[0].client.name)
  await inModal('Reprovar').waitFor()
  await page.waitForTimeout(700)
  await snap('aud-aberta')
  await tap(inModal('Reprovar'), 900)
  await field('Por que a foto está reprovada?').waitFor()
  await blur()
  await snap('aud-reprovar-vazio')
  await field('Por que a foto está reprovada?').fill(WRITES.fix)
  await blur()
  await clock(at('10:48'))
  await snap('aud-reprovar')
  await tap(inModal('Reprovar'), 1500)
  // em Auditadas, decidida uma foto, abre a seguinte da lista
  await viewing(J[0].client.name)
  await page.waitForTimeout(700)
  await snap('aud-seguinte')
  await close()
  await snap('auditadas-depois', { tall: 2300 })

  // ---------- Todas ----------
  stage('todas')
  await clock(at('10:49'))
  await tap(option('Todas'), 1200)
  await shown('foto(s)', false).waitFor()
  await page.waitForTimeout(800)
  await snap('todas', { tall: 2300 })
  await tap(option('Pendentes'), 1200)
  await row(A[1].client.name).waitFor()

  // ---------- Mais tarde: fotos novas e a conferência do supervisor ----------
  stage('mais-tarde')
  await day.runUntil('14:00')
  await clock(at('14:05'))
  // o contador da aba se atualiza sozinho, a cada minuto de relógio de verdade; a lista continua a de antes
  await page.waitForResponse((response) => response.url().includes('/audit/summary') && response.ok(), { timeout: 75_000 })
  await page.waitForTimeout(600)
  if ((await firstClient()) !== A[1].client.name) throw new Error('A lista se atualizou sozinha: o print de antes de puxar a tela perdeu o sentido')
  await snap('fila-antes', { tall: 2300 })
  await refresh()
  // a foto mais recente agora é a do último atendimento do João
  if ((await firstClient()) !== J[3].client.name) throw new Error(`A fila não trouxe as fotos novas: a primeira é de ${await firstClient()}`)
  await page.waitForTimeout(300)
  await snap('fila-tarde', { tall: 2300 })

  stage('conferencia')
  await clock(at('14:06'))
  await tap(option('Auditadas'), 1200)
  await shown('Você: Aprovada').waitFor()
  await page.waitForTimeout(600)
  await snap('auditadas-tarde', { tall: 2300 })
  await tap(row(J[1].client.name), 1500)
  await viewing(J[1].client.name)
  await visible(modal().getByText('Conferida por', { exact: false })).first().waitFor()
  await page.waitForTimeout(700)
  await snap('conf-correta')
  await close()
  await clock(at('14:07'))
  await tap(row(L[0].client.name), 1500)
  await viewing(L[0].client.name)
  await visible(modal().getByText('Conferida por', { exact: false })).first().waitFor()
  await page.waitForTimeout(700)
  await snap('conf-incorreta')
  await close()

  // ---------- Conta ----------
  stage('conta')
  await clock(at('14:08'))
  await tabTo('Conta')
  await shown('Sair').waitFor()
  await hideServer()
  await snap('conta', { tall: true })

  const left = day.pending()
  if (left.length) console.log(`Ficou sem acontecer nos bastidores do dia: ${left.join(', ')}`)
  console.log(`Captura concluída: ${Object.keys(kit.manifest.shots).length} prints em ${OUT}`)
} catch (error) {
  failed = true
  console.error('ERRO na captura:', error)
  await page.screenshot({ path: path.join(OUT, '_erro.png') }).catch(() => {})
} finally {
  if (phone.errors.length) console.log('Erros do app:', [...new Set(phone.errors)].slice(0, 12))
  if (phone.outside.length) console.log('PEDIDOS PARA FORA DO SERVIDOR LOCAL:', [...new Set(phone.outside)].slice(0, 12))
  await phone.close()
  server.close()
  api.kill()
}
if (failed) process.exit(1)
