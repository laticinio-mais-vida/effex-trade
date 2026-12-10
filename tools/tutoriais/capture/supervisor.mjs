/**
 * Roteiro de captura do tutorial do supervisor: usa o app de verdade (compilado para navegador) como o supervisor, num
 * dia em que a equipe trabalha de verdade pela API de teste (team-day.mjs), e tira o print de cada tela, com a posição
 * dos elementos que o vídeo destaca. Tudo o que o supervisor decide (aprovar, negar, aceitar, dar ciente) é feito na
 * tela, toque por toque.
 *
 * Recria os dados de demonstração num banco só da gravação, sobe a API de teste com o relógio controlado e grava tudo
 * em out/supervisor/capture. Antes: Postgres local no ar, app compilado em out/mobile-web/dist e fotos em out/photos
 * (veja o README).
 * Uso: node capture/supervisor.mjs
 */
import path from 'node:path'
import { folders } from '../tutorials.mjs'
import { openPhone, startServer, ROOT, TILE_HOST } from './harness.mjs'
import { createKit, prepareDatabase, reseed, sql, startApi } from './kit.mjs'
import { createTeamDay } from './team-day.mjs'

// O dia da equipe (team-day.mjs) conta com o histórico que os dados de demonstração criam para uma quarta-feira
const DAY = '2026-12-09'
const DIST = process.env.TUTORIAL_DIST ?? path.join(ROOT, 'out', 'mobile-web', 'dist')
const OUT = folders('supervisor').capture
const at = (time) => `${DAY}T${time}:00-03:00`

/** O que o supervisor escreve nas telas. */
const WRITES = {
  approve: 'Pode seguir com o atendimento.',
  deny: 'Fotografe ao menos a gôndola principal. Se não deixarem, me ligue.',
  refuse: 'O motivo marcado não combina com a explicação. Conversar com a promotora.',
  contestDeny: 'Nesse caso, afaste-se mais ou tire duas fotos. A gôndola inteira precisa aparecer.',
  photoReject: 'Gôndola desorganizada e com buracos. Arrume os produtos e tire a foto de novo.',
  auditWrong: 'A gôndola está completa e organizada. A foto deveria ser aprovada.',
  grant: 'A localização deste cliente está errada no cadastro. Pode abrir o atendimento normalmente.',
  extraVisit: 'O cliente pediu uma visita para organizar a gôndola de iogurtes.',
}

/**
 * Casa de cada promotor (pontos inventados): os dados de demonstração não trazem, e sem ela a quilometragem fica sem a
 * ida e a volta de casa. O supervisor só vê o km; onde a casa fica não aparece no app.
 */
const HOMES = { promotor1: [-12.962, -38.448], promotor2: [-12.979, -38.477], promotor3: [-12.93, -38.43] }

prepareDatabase()
reseed(DAY)
// antes de a API subir: é na subida que ela calcula o km dos dias anteriores, já com a ida e a volta de casa
for (const [login, [lat, lng]] of Object.entries(HOMES)) sql(`update "User" set "addressLat" = ${lat}, "addressLng" = ${lng} where login = '${login}'`)
const api = await startApi(at('07:30'))
const server = await startServer({ dist: DIST })
const phone = await openPhone({ startAt: at('11:10') })
const kit = createKit(phone, OUT)
const { page, text, button, alertBox, alertButton, tap, clock, snap } = kit

const stage = (name) => console.log(`etapa: ${name}`)
/** Só o que está à vista: as abas que não estão abertas continuam montadas na página, escondidas. */
const visible = (locator) => locator.filter({ visible: true })
const shown = (value, exact = true) => visible(text(value, exact)).first()
/** Campo de texto pelo rótulo que fica em cima dele. */
const field = (label) => visible(text(label)).last().locator('xpath=..').locator('input, textarea')
/** Folha, visualizador de foto ou outra tela que abre por cima (a de cima, se houver mais de uma). */
const modal = () => page.locator('[aria-modal="true"]').last()
const inModal = (name) => modal().getByRole('button', { name, exact: true })
/** Opção de um seletor do alto da tela ("Liberações | Justificativas | Contestações"). */
const option = (name) => visible(page.getByRole('tab', { name, exact: true }))
/** Linha de lista ou cartão que se toca, pelo texto que só ele tem. */
const row = (hint) => visible(page.getByRole('button').filter({ hasText: hint })).first()
const blur = () => page.evaluate(() => document.activeElement?.blur())
/**
 * O endereço do servidor aparece na tela de login e na aba Conta. Ele não interessa ao supervisor e não precisa
 * circular num vídeo: some do print, junto com o botão de trocar de servidor.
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

/** Volta para a tela anterior, pela seta do cabeçalho. */
async function back() {
  const arrow = visible(page.getByRole('button', { name: /Voltar|Go back|back/i }))
  if (await arrow.count()) await tap(arrow.last(), 800)
  else {
    await page.goBack()
    await page.waitForTimeout(800)
  }
}

/**
 * Abre o app de novo (como quem volta a ele mais tarde). Os avisos de "chegou coisa nova" comparam com o que o app viu
 * na consulta anterior; reabrindo, a contagem recomeça daqui, e o próximo aviso é o do que acontecer depois.
 */
async function reopen() {
  const counted = page.waitForResponse((response) => response.url().includes('/supervisor/summary') && response.ok())
  await page.reload()
  await counted
  await page.waitForTimeout(600)
}

/** Cartão de um pedido de liberação que está aguardando: o que tem o nome do promotor e o botão Aprovar. */
const requestCard = (promotor) =>
  visible(page.locator('div').filter({ hasText: promotor }).filter({ has: page.getByRole('button', { name: 'Aprovar', exact: true }) })).last()

/**
 * Espera o aviso (diálogo) com este título. O app do supervisor consulta as novidades a cada 45 segundos de relógio de
 * verdade; por isso a espera pode passar de um minuto.
 */
async function dialog(title, timeout = 80_000) {
  await alertBox().filter({ hasText: title }).waitFor({ timeout })
  await page.waitForTimeout(400)
}

/**
 * Espera o mapa do trajeto receber todos os azulejos que pediu. Sem fundo o print não serve: quase sempre é a rede
 * desta máquina que não deixa chegar ao OpenStreetMap (os azulejos já baixados ficam em out/tiles e não dependem disso).
 */
async function mapReady() {
  let quiet = 0
  for (let attempt = 0; attempt < 200 && !phone.tiles.failed; attempt++) {
    await page.waitForTimeout(250)
    quiet = phone.tiles.pending === 0 && phone.tiles.loaded > 0 ? quiet + 1 : 0
    // um segundo sem pedido a caminho: os azulejos chegaram; mais um instante para o app desenhar
    if (quiet >= 4) return page.waitForTimeout(400)
  }
  const missing = server.tiles.failed.slice(0, 3).join(', ')
  throw new Error(`O mapa ficou sem fundo: não consegui os azulejos de ${TILE_HOST}${missing ? ` (${missing}...)` : ''}. A rede desta máquina alcança esse endereço?`)
}

/** Nenhum aviso pode ter sobrado na tela (o roteiro espera cada aviso no lugar dele). */
async function noAlerts() {
  if (await alertBox().count()) throw new Error(`Aviso inesperado na tela: ${(await alertBox().first().innerText()).replace(/\s+/g, ' ').slice(0, 160)}`)
}

let failed = false
try {
  const team = await createTeamDay({ day: DAY, at })
  const { J, A, L } = team
  await team.runUntil('11:09')

  // ---------- Entrar ----------
  stage('entrar')
  await phone.goto('/')
  await text('Promotoria de vendas').waitFor()
  await clock(at('11:10'))
  await hideServer()
  await snap('login-vazio')
  await page.getByPlaceholder('seu.login').fill('supervisor')
  await page.locator('input[type=password]').fill('123456')
  await blur()
  await hideServer()
  await snap('login-preenchido')
  await tap(button('Entrar'))
  await shown('Aguardando você', false).waitFor()

  // ---------- Visão geral: as cinco abas ----------
  stage('visao-geral')
  await page.waitForTimeout(700)
  await snap('gestao', { tall: true })
  await tabTo('Fotos')
  await shown('foto(s)', false).waitFor()
  await snap('fotos-visao')
  await tabTo('Equipe')
  await shown('Promotores · hoje').waitFor()
  await snap('equipe-visao', { tall: true })
  await tabTo('Tempos')
  await shown('visitas feitas', false).waitFor()
  await snap('tempos-visao', { tall: true })
  await tabTo('Km')
  await shown('Por dia').waitFor()
  await snap('km-visao', { tall: 1800 })
  await tabTo('Conta')
  await shown('Sair').waitFor()
  await hideServer()
  await snap('conta-visao', { tall: true })
  await tabTo('Gestão')
  await shown('Aguardando você (2)').waitFor()

  // ---------- Liberações: o pedido que chega com o app aberto ----------
  stage('pedido-novo')
  await clock(at('11:13'))
  await reopen()
  await shown('Aguardando você (2)').waitFor()
  await team.runUntil('11:17') // João abre o atendimento fora da cerca
  await clock(at('11:17'))
  // o aviso vem na próxima consulta do app, e a lista por trás se atualiza sozinha a cada meio minuto
  await dialog('Pedido de liberação')
  await shown('Aguardando você (3)').waitFor({ timeout: 45_000 })
  await snap('pedido-aviso')
  await tap(alertButton('OK'), 600)
  await snap('liberacoes-3', { tall: true })

  // ---------- Liberações: aprovar e negar ----------
  stage('decidir-pedidos')
  await clock(at('11:19'))
  await tap(requestCard('João Santos').getByRole('button', { name: 'Aprovar e mudar a localização do cliente' }), 900)
  await shown('Aprovar e mudar a localização').waitFor()
  await snap('aprovar-mudar')
  await tap(visible(text('Fechar')).last(), 700)
  await tap(requestCard('João Santos').getByRole('button', { name: 'Aprovar', exact: true }), 900)
  await shown('Aprovar liberação').waitFor()
  await snap('aprovar-vazio')
  await page.getByPlaceholder('Observação para o promotor (opcional)').fill(WRITES.approve)
  await blur()
  await snap('aprovar-nota')
  await tap(inModal('Aprovar'), 1200)
  await shown('Aguardando você (2)').waitFor()
  await snap('liberacoes-aprovado', { tall: true })

  await clock(at('11:22'))
  await tap(requestCard('Lucas Oliveira').getByRole('button', { name: 'Aprovar', exact: true }), 900)
  await shown('Aprovar liberação').waitFor()
  await snap('ordem-aprovar')
  await tap(inModal('Aprovar'), 1200)
  await shown('Aguardando você (1)').waitFor()
  await snap('liberacoes-ordem', { tall: true })

  await clock(at('11:25'))
  await tap(requestCard('Ana Ribeiro').getByRole('button', { name: 'Negar', exact: true }), 900)
  await shown('Negar liberação').waitFor()
  await snap('negar-vazio')
  await page.getByPlaceholder('Explique ao promotor o motivo').fill(WRITES.deny)
  await blur()
  await snap('negar-motivo')
  await tap(inModal('Negar'), 1200)
  await shown('Aguardando você (0)').waitFor()
  await snap('liberacoes-decididas', { tall: true })

  // ---------- Alerta: almoço acima do limite ----------
  stage('alerta-almoco')
  await team.runUntil('13:36')
  await clock(at('13:38'))
  await reopen()
  await dialog('Almoço acima do limite', 30_000)
  await shown('Alertas (1)').waitFor()
  await page.waitForTimeout(500)
  await snap('almoco-aviso')
  await tap(alertButton('OK'), 600)
  await snap('almoco-alerta', { tall: true })
  await clock(at('13:40'))
  await tap(visible(button('Ciente')).first(), 1200)
  await shown('Alertas (1)').waitFor({ state: 'hidden' })
  await snap('almoco-ciente', { tall: true })

  // ---------- Justificativas ----------
  stage('justificativas')
  await clock(at('13:42'))
  await tap(option('Justificativas'), 1200)
  await shown('justificativa(s).', false).waitFor()
  await snap('just-lista', { tall: true })
  // só as enviadas depois do dia do roteiro: as três do Lucas, de quando ele esteve doente
  await tap(option('Depois do dia'), 1000)
  await shown('3 justificativa(s).', false).waitFor()
  await snap('just-tardias', { tall: true })
  await tap(shown('Selecionar todas desta tela (3)'), 500)
  await shown('3 selecionada(s)').waitFor()
  await snap('just-tardias-marcadas', { tall: true })
  await clock(at('13:44'))
  await tap(visible(button('Aceitar')).last(), 900)
  await shown('Aceitar 3 justificativa(s)').waitFor()
  await snap('just-aceitar')
  await tap(inModal('Aceitar'), 1200)
  await alertBox().waitFor()
  await snap('just-aceitas')
  await tap(alertButton('OK'), 900)
  await snap('just-tardias-fim', { tall: true })
  await tap(option('Todas').last(), 1000)
  await shown('4 justificativa(s).', false).waitFor()
  await snap('just-restantes', { tall: true })
  // uma recusada, dos dados de demonstração: o motivo marcado é "Problema com veículo", e a explicação fala de outra coisa
  await clock(at('13:46'))
  const refused = row(/Mercado Federação · 08\/12\/2026/)
  const refusedText = (await refused.innerText()).replace(/\s+/g, ' ')
  if (!refusedText.includes('Problema com veículo') || !refusedText.includes('Gerente não liberou'))
    throw new Error(`A justificativa a recusar mudou nos dados de demonstração: ${refusedText}`)
  await tap(refused, 400)
  await shown('1 selecionada(s)').waitFor()
  await snap('just-recusar-marcada', { tall: true })
  // o print esticado devolve a lista ao começo: a justificativa marcada volta para o meio da tela, e fica à vista
  // atrás da folha de recusar
  await refused.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await page.waitForTimeout(300)
  await tap(visible(button('Recusar')).last(), 900)
  await shown('Recusar 1 justificativa(s)').waitFor()
  await snap('just-recusar-vazio')
  await page.getByPlaceholder('Observação (opcional)').fill(WRITES.refuse)
  await blur()
  await snap('just-recusar')
  await tap(inModal('Recusar'), 1200)
  await alertBox().waitFor()
  await snap('just-recusadas')
  await tap(alertButton('OK'), 900)
  await snap('just-fim', { tall: true })

  // ---------- Contestações ----------
  stage('contestacoes')
  await clock(at('13:48'))
  await tap(option('Contestações'), 1200)
  await shown('contestação(ões).', false).waitFor()
  await snap('contest-lista', { tall: true })
  await tap(row('O requeijão está em falta'), 1500)
  await shown('Contestação de Lucas Oliveira').waitFor()
  await snap('contest-aberta')
  await tap(inModal('Aceitar'), 700)
  await alertBox().waitFor()
  await snap('contest-aceitar')
  await tap(alertButton('Aceitar').last(), 1500)
  // decidida a primeira, a próxima abre sozinha
  await shown('Contestação de Ana Ribeiro').waitFor()
  await clock(at('13:50'))
  await snap('contest-proxima')
  await tap(inModal('Negar'), 900)
  await field('Por que a reprovação continua?').waitFor()
  await blur()
  await snap('contest-negar-vazio')
  await field('Por que a reprovação continua?').fill(WRITES.contestDeny)
  await blur()
  await snap('contest-negar')
  await tap(inModal('Negar'), 1500)
  await shown('Nenhuma contestação esperando').waitFor()
  await snap('contest-fim', { tall: true })

  // ---------- Fotos: avaliar ----------
  stage('fotos')
  await clock(at('13:53'))
  await tabTo('Fotos')
  await shown('foto(s)', false).waitFor()
  await page.waitForTimeout(600)
  await snap('fotos-lista', { tall: 2300 })
  await tap(row('Promotor'), 900)
  await shown('Filtrar por promotor').waitFor()
  await snap('fotos-filtro')
  await tap(visible(text('Fechar')).last(), 700)
  await tap(row(`${J[4].client.name}`), 1500)
  await inModal('Aprovar').waitFor()
  await page.waitForTimeout(700)
  await snap('foto-aberta')
  await tap(inModal('Aprovar'), 1500)
  // aprovada a primeira, a próxima abre sozinha: a foto ruim da Ana
  await visible(modal().getByText(A[2].client.name, { exact: true })).first().waitFor()
  await clock(at('13:55'))
  await page.waitForTimeout(700)
  await snap('foto-ruim')
  await tap(inModal('Reprovar'), 900)
  await field('Por que a foto está reprovada?').waitFor()
  await blur()
  await snap('foto-reprovar-vazio')
  await field('Por que a foto está reprovada?').fill(WRITES.photoReject)
  await blur()
  await snap('foto-reprovar')
  await tap(inModal('Reprovar'), 1500)
  await inModal('Aprovar').waitFor()
  await page.waitForTimeout(700)
  await snap('foto-seguinte')
  await tap(visible(text('Fechar')).last(), 900)
  await snap('fotos-lista-depois', { tall: 2300 })
  await tap(option('Auditadas'), 1200)
  await shown('Você: Aprovada').waitFor()
  await snap('fotos-auditadas', { tall: 1800 })
  await tap(option('Pendentes'), 900)

  // ---------- Fotos: conferir o vendedor ----------
  stage('vendedores')
  await team.runUntil('14:00')
  await clock(at('14:01'))
  await tap(option('Vendedores'), 1200)
  await shown('auditoria(s) de vendedores', false).waitFor()
  await page.waitForTimeout(600)
  await snap('vend-lista', { tall: 2300 })
  await tap(row(J[0].client.name), 1500)
  await inModal('Correta').waitFor()
  await page.waitForTimeout(700)
  await snap('vend-aberta')
  await tap(inModal('Correta'), 1500)
  await visible(modal().getByText(A[1].client.name, { exact: true })).first().waitFor()
  await clock(at('14:03'))
  await page.waitForTimeout(700)
  await snap('vend-reprovada')
  await tap(inModal('Incorreta'), 900)
  await visible(modal().getByText('O que o vendedor errou?', { exact: false })).first().waitFor()
  await blur()
  await snap('vend-incorreta-vazio')
  await modal().locator('textarea, input').first().fill(WRITES.auditWrong)
  await blur()
  await snap('vend-incorreta')
  await tap(inModal('Marcar incorreta'), 1500)
  await inModal('Correta').waitFor()
  await page.waitForTimeout(700)
  await snap('vend-seguinte')
  await tap(visible(text('Fechar')).last(), 900)
  await snap('vend-lista-depois', { tall: 2300 })

  // ---------- Equipe ----------
  stage('equipe')
  await team.runUntil('14:08')
  await clock(at('14:10'))
  await tabTo('Equipe')
  await shown('Sem sinal').waitFor()
  await page.waitForTimeout(500)
  await snap('equipe', { tall: true })

  // ---------- Dia do promotor ----------
  stage('dia-do-promotor')
  await clock(at('14:12'))
  await tap(row('Lucas Oliveira'), 1500)
  await shown('Toque num cliente para conceder uma liberação.').waitFor()
  await snap('dia', { tall: true })
  // liberação direta: a cerca de um cliente que ele ainda vai atender
  await tap(row(L[5].client.name), 1000)
  await shown(`Liberar: ${L[5].client.name}`).waitFor()
  await snap('dia-liberar', { tall: true })
  await tap(visible(modal().getByText('Liberar cerca eletrônica do cliente', { exact: true })).first(), 700)
  await field('Observação para o promotor').waitFor()
  await snap('dia-liberar-tipo', { tall: true })
  await field('Observação para o promotor').fill(WRITES.grant)
  await blur()
  await snap('dia-liberar-nota', { tall: true })
  await tap(inModal('Conceder liberação'), 1200)
  await alertBox().waitFor()
  await snap('dia-liberada')
  await tap(alertButton('OK'), 900)
  await snap('dia-depois', { tall: true })
  // mudar a ordem dos clientes que faltam (só mostra: não aplica)
  await clock(at('14:14'))
  await tap(visible(button('Alterar ordem')).first(), 1000)
  await shown('Alterar ordem dos pendentes').waitFor()
  await snap('dia-ordem', { tall: true })
  await tap(modal().getByRole('button', { name: 'Descer' }).first(), 600)
  await snap('dia-ordem-mudada', { tall: true })
  await tap(visible(text('Fechar')).last(), 800)
  // visita pontual: um cliente de fora do roteiro, amanhã
  await clock(at('14:15'))
  await tap(visible(button('Incluir visita pontual')).first(), 1200)
  await shown('Visita pontual').waitFor()
  await snap('pontual')
  await tap(modal().getByRole('button').filter({ hasText: 'Amanhã' }), 500)
  await snap('pontual-dia')
  await modal().getByPlaceholder('Nome ou cidade do cliente').fill('Ipitanga')
  await modal().getByRole('button').filter({ hasText: 'Mercado Ipitanga' }).first().waitFor()
  await page.waitForTimeout(900)
  await blur()
  await snap('pontual-busca', { tall: true })
  await tap(modal().getByRole('button').filter({ hasText: 'Mercado Ipitanga' }).first(), 900)
  await field('Recado para o promotor').waitFor()
  await snap('pontual-cliente', { tall: true })
  await field('Recado para o promotor').fill(WRITES.extraVisit)
  await blur()
  await snap('pontual-recado', { tall: true })
  await tap(inModal('Agendar para amanhã'), 1200)
  await alertBox().waitFor()
  await snap('pontual-incluida')
  await tap(alertButton('OK'), 900)
  await shown('Visitas pontuais agendadas').waitFor()
  await snap('dia-pontual', { tall: true })
  await back()
  await shown('Promotores · hoje').waitFor()

  // ---------- Tempos: o aviso de um desvio novo ----------
  stage('tempos')
  await clock(at('14:18'))
  await reopen()
  await shown('Promotores · hoje').waitFor()
  await team.runUntil('14:20') // João fecha o último cliente: uma hora de deslocamento até ele
  await clock(at('14:21'))
  await dialog('Tempo fora da média')
  await snap('tempos-aviso')
  await tap(alertButton('OK'), 600)
  await snap('equipe-depois', { tall: true })
  await tabTo('Tempos')
  await shown('visitas feitas', false).waitFor()
  await page.waitForTimeout(600)
  await snap('tempos', { tall: true })
  await tap(row('João Santos'), 900)
  await snap('tempos-joao', { tall: true })
  await clock(at('14:23'))
  await tap(visible(button('Ciente')).first(), 1200)
  await snap('tempos-ciente', { tall: true })
  // os cartões abrem e fecham um a um: os outros dois promotores são abertos sem fechar o primeiro
  await tap(row('Ana Ribeiro'), 900)
  await snap('tempos-ana', { tall: true })
  await tap(row('Lucas Oliveira'), 900)
  await snap('tempos-todos', { tall: true })

  // ---------- Km: a quilometragem da equipe e o trajeto de um dia ----------
  stage('km')
  await clock(at('14:24'))
  await tabTo('Km')
  await shown('Por dia').waitFor()
  await page.waitForTimeout(700)
  await snap('km', { tall: true })
  // tocar no cartão de um promotor filtra os dias dele
  await tap(visible(page.getByRole('button').filter({ hasText: /^João Santos/ }).filter({ hasText: 'média de' })).first(), 900)
  await shown('Promotor: João Santos').waitFor()
  await snap('km-joao', { tall: true })
  // o dia calculado mais recente (ontem): os de hoje ainda estão a calcular
  await clock(at('14:25'))
  await tap(visible(page.getByRole('button').filter({ hasText: /Pela rota .* trechos/ })).first(), 1500)
  await shown('Trechos').waitFor()
  await mapReady()
  await snap('trajeto', { tall: true })
  // tocar num trecho destaca e enquadra ele no mapa
  await tap(visible(page.getByRole('button').filter({ hasText: /^3\. / })).first(), 1200)
  await shown('Mostrar o dia inteiro').waitFor()
  await mapReady()
  await snap('trajeto-trecho', { tall: true })
  await tap(button('Mostrar o dia inteiro'), 900)
  await back()
  await shown('Promotor: João Santos').waitFor()
  // o trajeto também abre pela tela do dia do promotor, na aba Equipe
  await tabTo('Equipe')
  await shown('Promotores · hoje').waitFor()
  await page.waitForTimeout(500)
  await snap('equipe-km', { tall: true })
  await tap(row('João Santos'), 1500)
  await shown('Ver trajeto e km do dia').waitFor()
  await snap('dia-joao', { tall: true })
  await back()
  await shown('Promotores · hoje').waitFor()

  // ---------- Conta ----------
  stage('conta')
  await clock(at('14:26'))
  await tabTo('Conta')
  await shown('Sair').waitFor()
  await hideServer()
  await snap('conta', { tall: true })
  await noAlerts()

  const left = team.pending()
  if (left.length) console.log(`Ficou sem acontecer no dia da equipe: ${left.join(', ')}`)
  console.log(`Mapa: ${server.tiles.served} azulejos entregues, ${server.tiles.downloaded} baixados agora`)
  console.log(`Captura concluída: ${Object.keys(kit.manifest.shots).length} prints em ${OUT}`)
} catch (error) {
  failed = true
  console.error('ERRO na captura:', error)
  await page.screenshot({ path: path.join(OUT, '_erro.png') }).catch(() => {})
} finally {
  // O navegador só deixa vibrar depois de um toque na página; logo depois de reabrir o app, a vibração do aviso é
  // barrada e vira uma linha de erro do navegador, que não é um problema do app.
  const errors = [...new Set(phone.errors)].filter((message) => !message.startsWith('Blocked call to navigator.vibrate'))
  if (errors.length) console.log('Erros do app:', errors.slice(0, 12))
  if (phone.outside.length) console.log('PEDIDOS PARA FORA DO SERVIDOR LOCAL:', [...new Set(phone.outside)].slice(0, 12))
  await phone.close()
  server.close()
  api.kill()
}
if (failed) process.exit(1)
