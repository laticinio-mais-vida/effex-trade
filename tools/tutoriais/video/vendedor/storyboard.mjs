/**
 * Roteiro de cenas do tutorial do vendedor: o que aparece na tela enquanto cada fala toca. A ordem deste arquivo é a
 * ordem do vídeo. As falas estão em narration.mjs; os prints (e os textos que servem de alvo para quadros e setas), em
 * out/vendedor/capture.
 *
 * As fotos de dias anteriores vêm dos dados de demonstração e mudam de uma gravação para outra (quantas são, de quais
 * clientes, quem já avaliou). Por isso os alvos da lista são apontados pela posição (as fotos do dia gravado ficam
 * sempre no alto, na ordem em que foram tiradas) ou pelo que o cartão tem, e não pelo nome do cliente.
 */
import { T, btn, card, has, raw, role, union } from '../director.mjs'

export default function storyboard(d) {
  // ---------- alvos que se repetem ----------
  const rect = (el, what) => {
    if (!el) throw new Error(`Print "${d.top.name}": não achei ${what}`)
    return raw(el.x, el.y, el.w, el.h)
  }
  /** Só a parte escrita de um texto alinhado à esquerda (o bloco dele ocupa a largura toda do cartão). */
  const inked = (el, perChar, what) => {
    if (!el) throw new Error(`Print "${d.top.name}": não achei ${what}`)
    return raw(el.x, el.y, Math.min(el.w, el.t.length * perChar), el.h)
  }
  const els = () => d.top.shot.els
  const tabs = () => els().filter((e) => e.r === 'tab')
  /** Aba da barra de baixo, pelo nome (o texto dela pode vir com o contador na frente: "32 Avaliação"). */
  const tab = (name) => rect(tabs().filter((e) => e.t.endsWith(name)).pop(), `a aba "${name}"`)
  /** Opção do seletor do alto da tela ("Pendentes | Auditadas | Todas"). */
  const opt = (name) => rect(tabs().find((e) => e.t === name), `a opção "${name}"`)
  /** A barra de baixo inteira. */
  const bar = () => rect(els().filter((e) => e.r === 'tablist').pop(), 'a barra de abas')
  /** Contador da aba Avaliação (a bolinha com o número). */
  const badge = () => rect(els().find((e) => /^\d+$/.test(e.t ?? '') && e.h < 24 && e.y > d.top.shot.height - 80), 'o contador da aba')
  /** Linha com a quantidade de fotos e o período ("33 foto(s) · últimos 7 dias"). */
  const count = () => inked(els().find((e) => e.t?.includes('foto(s)')), 6.2, 'a contagem de fotos')
  /** Opção de uma folha de filtro (caixa de marcar), pelo texto (a marcada traz o sinal de visto antes do texto). */
  const check = (label) => rect(els().find((e) => e.r === 'checkbox' && e.t.includes(label)), `a opção "${label}"`)

  /** Cartões de foto da lista, de cima para baixo. */
  const rows = () => els().filter((e) => e.r === 'button' && e.w > 370 && e.h > 100)
  const photoRow = (n) => rect(rows()[n], `a ${n + 1}ª foto da lista`)
  /** Textos de dentro do n-ésimo cartão, na ordem: cliente, tipo e data, data, promotor e, depois, as etiquetas. */
  const inRow = (n) => {
    const r = rows()[n]
    return r ? els().filter((e) => !e.r && e.t && e.x > r.x + 100 && e.y >= r.y && e.y + e.h <= r.y + r.h) : []
  }
  const client = (n) => inked(inRow(n)[0], 9.8, `o cliente da ${n + 1}ª foto`)
  /** A palavra do tipo da foto ("Depois", "Fachada"...): o começo da linha, até a data. */
  const kind = (n) => {
    const [, line, date] = inRow(n)
    if (!line || !date) throw new Error(`Print "${d.top.name}": não achei o tipo da ${n + 1}ª foto`)
    return raw(line.x, line.y, date.x - line.x - 11, line.h)
  }
  const when = (n) => rect(inRow(n)[2], `a data da ${n + 1}ª foto`)
  const promoter = (n) => inked(inRow(n)[3], 7.0, `o promotor da ${n + 1}ª foto`)
  /** Etiquetas do cartão: a primeira é a do vendedor ("Pendente", "Você: Aprovada"); as outras, de quem mais avaliou. */
  const tags = (n) => inRow(n).slice(4)
  const mine = (n) => rect(tags(n)[0], `a etiqueta da ${n + 1}ª foto`)
  /** Primeiro cartão da lista em que outra pessoa já avaliou a foto. */
  const othersRow = () => {
    const n = rows().findIndex((_, i) => tags(i).length > 1)
    if (n < 0) throw new Error(`Print "${d.top.name}": nenhuma foto da lista tem a avaliação de outra pessoa`)
    return n
  }

  /** A foto aberta: fica no meio da área dela, de pé (3 por 4), com faixas pretas dos lados. */
  const photo = () => {
    const r = d.find(role('img'))
    const w = Math.min(r.w, r.h * 0.75)
    return raw(r.x + (r.w - w) / 2, r.y, w, r.h)
  }
  /** Linhas do painel da foto aberta, de cima para baixo: cliente, tipo com data e promotor, produtos... */
  const panel = () => {
    const img = d.find(role('img'))
    return els().filter((e) => !e.r && e.t && e.w > 300 && e.y > img.y + img.h)
  }

  const frame = { pad: 3, radius: 14 } // cartão
  const chip = { pad: 5, radius: 9 } // etiqueta
  const seg = { pad: 3, radius: 10 } // opção de seletor
  const option = { pad: 2, radius: 12 } // opção de folha de filtro

  // ---------- abertura ----------
  d.intro('abertura.ola', 'login-vazio', { listCue: 'você vai aprender' })

  // ---------- 1. Entrar ----------
  d.chapter('entrar', null, { card: false })
  d.beat('entrar.login', (s) => {
    s.at('digite o seu login')
    // o formulário ocupa só o meio da tela: depois de mostrar o celular inteiro, o vídeo chega mais perto dele
    d.focus(union(role('img'), btn('Entrar')), 1.25)
    d.tap(role('field', 0))
    d.screen('login-preenchido', 'fade')
    d.box(union(T('Login'), role('field', 1)), { pad: 8 })
    s.at('toque em Entrar')
    d.clear()
    d.point(btn('Entrar'), { from: 'bottom', len: 64, label: 'Toque em Entrar' })
    s.end()
    d.clear()
    d.tap(btn('Entrar'))
    d.focus(null, 1, { d: 0.5 })
    d.screen('fila', 'fade')
  })
  d.beat('entrar.abas', (s) => {
    s.at('duas abas')
    d.box(bar(), { label: 'As duas abas', pos: 'top', pad: 0, radius: 10 })
    s.at('Avaliação, com')
    d.clear()
    d.box(tab('Avaliação'), { label: 'As fotos dos seus clientes', pos: 'top', pad: 0, radius: 10 })
    s.at('e Conta')
    d.clear()
    d.box(tab('Conta'), { label: 'Os seus dados', pos: 'top', pad: 0, radius: 10 })
    s.at('O número')
    d.clear()
    d.box(badge(), { label: 'Fotos esperando por você', pos: 'top', pad: 4, radius: 14 })
  })

  // ---------- 2. Fotos pendentes ----------
  d.chapter('pendentes', () => d.screen('fila'))
  d.beat('pendentes.lista', (s) => {
    s.at('abre em Pendentes')
    d.box(opt('Pendentes'), seg)
    s.at('com as fotos')
    d.clear()
    d.box(union(photoRow(0), photoRow(2)), frame)
    s.at('Cada cartão')
    d.clear()
    d.focus(photoRow(1), 1.22)
    d.box(photoRow(0), frame)
    s.at('o cliente')
    d.clear()
    d.box(client(0), { pad: 5 })
    s.at('o tipo da foto')
    d.clear()
    d.box(kind(0), chip)
    s.at('a data')
    d.clear()
    d.box(when(0), chip)
    s.at('e o promotor')
    d.clear()
    d.box(promoter(0), { pad: 5 })
  })
  d.beat('pendentes.regra', (s) => {
    d.focus(null, 1, { d: 0.5 })
    s.at('as fotos de depois')
    for (const n of [0, 1, 2, 3]) d.box(kind(n), chip)
    s.at('dos últimos sete dias')
    d.clear()
    d.box(count(), { pad: 6 })
  })
  d.beat('pendentes.outros', (s) => {
    // desce até a primeira foto que outra pessoa já avaliou (os dados de demonstração decidem qual é)
    const n = othersRow()
    d.scrollTo(photoRow(n))
    d.box(photoRow(n), frame)
    s.at('a decisão dela')
    d.clear()
    for (const tag of tags(n).slice(1)) d.box(rect(tag), chip)
    s.end()
    d.wait(0.7)
    d.clear()
    d.scrollTo(0)
  })

  // ---------- 3. Avaliar uma foto ----------
  d.chapter('avaliar', () => d.screen('fila'))
  d.beat('avaliar.abrir', (s) => {
    d.box(photoRow(0), frame)
    d.wait(0.8)
    d.clear()
    d.tap(photoRow(0))
    d.screen('foto-boa', 'fade')
    s.at('o cliente')
    d.box(inked(panel()[0], 9.8, 'o cliente da foto aberta'), { pad: 5 })
    s.at('a data')
    d.clear()
    d.box(inked(panel()[1], 6.7, 'a linha de data da foto aberta'), { pad: 5 })
    s.at('os produtos')
    d.clear()
    d.box(has('Produtos marcados pelo promotor'), { pad: 6 })
  })
  d.beat('avaliar.aprovar', (s) => {
    d.box(photo(), { pad: 2, radius: 6 })
    s.at('toque em Aprovar')
    d.clear()
    d.box(btn('Aprovar'), { pad: 4 })
    s.at('A foto seguinte')
    d.clear()
    d.tap(btn('Aprovar'))
    d.screen('foto-ruim', 'fade')
  })
  d.beat('avaliar.reprovar', (s) => {
    d.box(photo(), { pad: 2, radius: 6 })
    s.at('Toque em Reprovar')
    d.clear()
    d.box(btn('Reprovar'), { pad: 4 })
    d.wait(0.6)
    d.clear()
    d.tap(btn('Reprovar'))
    d.screen('reprovar-vazio', 'fade')
    s.at('escreva o motivo')
    d.tap(role('field'))
    d.screen('reprovar', 'fade')
    d.box(role('field'), { pad: 4 })
  })
  d.beat('avaliar.promotor', (s) => {
    d.box(role('field'), { pad: 4 })
    s.end()
    d.clear()
    d.box(btn('Reprovar'), { pad: 4 })
    d.wait(0.7)
    d.clear()
    d.tap(btn('Reprovar'))
    d.screen('foto-seguinte', 'fade')
  })
  d.beat('avaliar.fechar', (s) => {
    s.at('toque em Fechar')
    d.box(btn('Fechar'), { pad: 0, radius: 10 })
    s.end()
    d.clear()
    d.tap(btn('Fechar'))
    d.screen('fila-depois', 'fade')
    d.wait(0.6)
  })

  // ---------- 4. Filtros ----------
  d.chapter('filtros', () => d.screen('fila-depois'))
  d.beat('filtros.periodo', (s) => {
    d.box(union(btn('Período'), btn('Promotor'), btn('Tipo')), { pad: 4 })
    s.at('Em Período')
    d.clear()
    d.box(btn('Período'), { pad: 4 })
    d.wait(0.6)
    d.clear()
    d.tapInto(btn('Período'), 'periodo', 'sheet')
    s.at('os últimos sete dias')
    d.box(check('Últimos 7 dias'), option)
    s.at('pelo mês atual')
    d.clear()
    d.box(check('Mês atual'), option)
    s.at('pelo mês anterior')
    d.clear()
    d.box(check('Mês anterior'), option)
    s.at('por um período livre')
    d.clear()
    // marcado o período livre, a folha cresce: aparecem as duas datas e o botão de aplicar
    d.tap(check('Período livre'))
    d.screen('periodo-livre', 'fade')
    s.at('com a data de início')
    d.box(union(T('De'), role('field', 1)), { pad: 6 })
    s.end()
    d.clear()
    d.box(btn('Aplicar período'), { pad: 4 })
    d.wait(1.1)
    d.clear()
    // a folha é fechada sem aplicar: o período continua o de antes
    d.tap(btn('Fechar'))
    d.screen('fila-depois', 'unsheet', { clock: '10:45' })
  })
  d.beat('filtros.outros', (s) => {
    d.box(btn('Cliente'), { pad: 4 })
    s.at('Promotor')
    d.box(btn('Promotor'), { pad: 4 })
    s.at('e Tipo')
    d.box(btn('Tipo'), { pad: 4 })
    s.at('marque')
    d.clear()
    d.tapInto(btn('Promotor'), 'filtro-promotor', 'sheet', { clock: '10:45' })
    d.wait(0.5)
    d.tap(check('Ana Ribeiro'))
    d.screen('filtro-promotor-ana', 'cut')
    d.box(check('Ana Ribeiro'), option)
    s.at('A lista passa')
    d.clear()
    d.tap(btn('Fechar'))
    d.screen('fila-ana', 'unsheet')
    d.box(btn('Ana Ribeiro'), { pad: 4 })
    d.box(count(), { pad: 6 })
    s.end()
    d.wait(0.5)
  })
  d.beat('filtros.limpar', (s) => {
    d.tapInto(btn('Ana Ribeiro'), 'filtro-promotor-ana', 'sheet')
    s.at('marque a primeira')
    d.box(check('Todos os promotores'), option)
    s.end()
    d.clear()
    d.tap(check('Todos os promotores'))
    d.screen('filtro-promotor-todos', 'cut')
    d.wait(0.6)
    d.tap(btn('Fechar'))
    d.screen('fila-sem-filtro', 'unsheet')
    d.wait(0.5)
  })

  // ---------- 5. Auditadas e Todas ----------
  d.chapter('auditadas', () => d.screen('fila-sem-filtro'))
  d.beat('auditadas.lista', (s) => {
    d.tap(opt('Auditadas'))
    d.screen('auditadas', 'fade')
    d.box(opt('Auditadas'), seg)
    s.at('com a sua decisão')
    d.clear()
    for (const n of [0, 1, 2, 3]) d.box(mine(n), chip)
    s.end()
    d.wait(0.9)
  })
  d.beat('auditadas.mudar', (s) => {
    // a terceira foto do dia (de cima para baixo) é a que foi aprovada cedo, tirada de perto demais
    s.at('abra a foto')
    d.box(photoRow(2), frame)
    d.wait(0.7)
    d.clear()
    d.tap(photoRow(2))
    d.screen('aud-aberta', 'fade')
    s.at('Esta foto foi aprovada')
    d.box(card(T('Sua auditoria')), frame)
    s.at('mas não mostra')
    d.clear()
    d.box(photo(), { pad: 2, radius: 6 })
    s.at('toque em Reprovar')
    d.clear()
    d.box(btn('Reprovar'), { pad: 4 })
    d.wait(0.6)
    d.clear()
    d.tap(btn('Reprovar'))
    d.screen('aud-reprovar-vazio', 'fade')
    s.at('escreva o motivo')
    d.tap(role('field'))
    d.screen('aud-reprovar', 'fade')
    d.box(role('field'), { pad: 4 })
    s.end()
    d.wait(0.4)
    d.clear()
    d.tap(btn('Reprovar'))
    // em Auditadas, decidida a foto, abre a seguinte da lista
    d.screen('aud-seguinte', 'fade')
  })
  d.beat('auditadas.vale', (s) => {
    d.wait(0.3)
    d.tap(btn('Fechar'))
    d.screen('auditadas-depois', 'fade')
    s.at('substitui a anterior')
    d.box(mine(2), { ...chip, label: 'A nova decisão', pos: 'right' })
  })
  d.beat('auditadas.todas', (s) => {
    d.tap(opt('Todas'))
    d.screen('todas', 'fade')
    d.box(opt('Todas'), seg)
    s.at('de qualquer tipo')
    d.clear()
    for (const n of [0, 1, 2, 3]) d.box(kind(n), chip)
    s.at('avaliadas ou não')
    d.clear()
    for (const n of [0, 1, 2, 3]) d.box(mine(n), chip)
    s.end()
    d.wait(0.4)
    d.clear()
    // de volta à fila, para o capítulo seguinte
    d.tap(opt('Pendentes'))
    d.screen('fila-sem-filtro', 'fade', { clock: '10:49' })
  })

  // ---------- 6. Fotos novas ----------
  d.chapter('novas', () => d.screen('fila-sem-filtro', 'cut', { clock: '10:49' }))
  d.beat('novas.lista', (s) => {
    d.lapse('Mais tarde', '14:05')
    // a lista continua a da manhã; só o contador da aba mudou
    d.screen('fila-antes', 'fade')
    s.at('o número sobre a aba')
    d.box(badge(), { label: 'Chegaram fotos novas', pos: 'top', pad: 4, radius: 14 })
    s.at('puxe a tela')
    d.clear()
    // o gesto: o dedo desce pela lista (pelo lado direito dos cartões, onde não há texto)
    d.arrow({ x: 346, y: 336 }, { x: 346, y: 548 }, { bend: 0, d: 0.6 })
    d.note('Puxe a tela para baixo', 266, 566, { align: 'top' })
    s.end()
    d.clear()
    d.screen('fila-tarde', 'fade')
    d.box(union(photoRow(0), photoRow(2)), { ...frame, label: 'As fotos novas', pos: 'bottom' })
    d.wait(1.6)
  })

  // ---------- 7. Conferência do supervisor ----------
  d.chapter('conferencia', () => d.screen('fila-tarde'))
  d.beat('conferencia.correta', (s) => {
    s.at('abra a foto')
    d.tap(opt('Auditadas'))
    d.screen('auditadas-tarde', 'fade')
    d.box(photoRow(0), frame)
    d.wait(0.7)
    d.clear()
    d.tap(photoRow(0))
    d.screen('conf-correta', 'fade')
    s.at('conferida como correta')
    d.box(card(T('Sua auditoria')), frame)
    s.at('e não pode mais')
    d.clear()
    d.box(card(has('Sua auditoria já foi conferida')), frame)
  })
  d.beat('conferencia.incorreta', (s) => {
    // a quinta foto do dia é a que foi reprovada cedo e contestada pelo promotor
    d.tap(btn('Fechar'))
    d.screen('auditadas-tarde', 'fade')
    d.tapInto(photoRow(4), 'conf-incorreta', 'fade')
    s.at('fica como incorreta')
    d.box(card(T('Sua auditoria')), frame)
    s.at('Aqui, o promotor')
    d.clear()
    d.box(has('Conferida por'), { pad: 6 })
    s.end()
    d.wait(0.8)
  })

  // ---------- 8. Conta ----------
  d.chapter('conta', () => d.screen('auditadas-tarde', 'cut', { clock: '14:08' }))
  d.beat('conta.conta', (s) => {
    d.box(tab('Conta'), { pad: 0, radius: 10 })
    d.wait(0.6)
    d.clear()
    d.tap(tab('Conta'))
    d.screen('conta', 'tab')
    s.at('troca a senha')
    d.box(card(T('Senha atual')), frame)
    s.at('confere a versão')
    d.clear()
    d.box(card(btn('Buscar atualização')), frame)
    s.at('sai da conta')
    d.clear()
    d.box(btn('Sair'), { pad: 4 })
  })

  // ---------- fecho ----------
  d.outro('resumo.resumo', [
    { cue: 'avalie as fotos', text: 'Avalie as fotos pendentes' },
    { cue: 'ao reprovar', text: 'Ao reprovar, escreva o motivo com clareza' },
    { cue: 'corrija a avaliação', text: 'Corrija a avaliação, se mudar de ideia' },
    { cue: 'acompanhe a conferência', text: 'Acompanhe a conferência do supervisor' },
  ])
}
