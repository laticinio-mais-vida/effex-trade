/**
 * Texto da narração do tutorial do vendedor, fala por fala. Cada fala tem um nome (usado pelo roteiro em storyboard.mjs
 * para saber o que mostrar enquanto ela toca) e pertence a um capítulo.
 *
 * O texto é enviado a um serviço de voz sintética: não escreva aqui nome de empresa, do aplicativo, de pessoas ou de
 * clientes. Números e siglas vão por extenso, do jeito que devem ser lidos.
 */

/** Título da abertura (só aparece escrito; `accent` é a palavra em destaque). */
export const cover = { title: 'Tutorial do', accent: 'vendedor', sub: 'Como usar o aplicativo para avaliar as fotos dos promotores' }

export const chapters = [
  {
    id: 'abertura',
    title: null,
    lines: {
      ola: 'Olá! Neste vídeo, você vai aprender a usar o aplicativo como vendedor, para avaliar as fotos que os promotores tiram nos seus clientes.',
    },
  },
  {
    id: 'entrar',
    title: 'Entrar',
    lines: {
      login: 'Para entrar, digite o seu login e a sua senha e toque em Entrar.',
      abas: 'O aplicativo do vendedor tem duas abas: Avaliação, com as fotos dos seus clientes, e Conta, com os seus dados. O número sobre a aba mostra quantas fotos esperam por você.',
    },
  },
  {
    id: 'pendentes',
    title: 'Fotos pendentes',
    lines: {
      lista: 'A aba Avaliação abre em Pendentes, com as fotos que você ainda não avaliou. Cada cartão mostra o cliente, o tipo da foto, a data, a hora e o promotor.',
      regra: 'Entram nessa fila as fotos de depois do atendimento, dos últimos sete dias.',
      outros: 'Quando outra pessoa já avaliou a foto, a decisão dela aparece no cartão.',
    },
  },
  {
    id: 'avaliar',
    title: 'Avaliar uma foto',
    lines: {
      abrir: 'Toque numa foto para abrir. Abaixo dela, aparecem o cliente, a data, o promotor e os produtos que ele marcou.',
      aprovar: 'Se a gôndola está abastecida e organizada, toque em Aprovar. A foto seguinte abre sozinha.',
      reprovar: 'Nesta foto, a gôndola está desorganizada. Toque em Reprovar e escreva o motivo com clareza.',
      promotor: 'O promotor vai ler esse texto, e pode contestar a reprovação com o supervisor.',
      fechar: 'Para voltar à lista, toque em Fechar.',
    },
  },
  {
    id: 'filtros',
    title: 'Filtros',
    lines: {
      periodo: 'Os filtros ajudam a encontrar uma foto. Em Período, você troca os últimos sete dias pelo mês atual, pelo mês anterior ou por um período livre, com a data de início e a de fim.',
      outros: 'Em Cliente, Promotor e Tipo, marque o que você quer ver. A lista passa a mostrar só essas fotos.',
      limpar: 'Para voltar a ver tudo, marque a primeira opção.',
    },
  },
  {
    id: 'auditadas',
    title: 'Auditadas e Todas',
    lines: {
      lista: 'Em Auditadas, ficam as fotos que você já avaliou, com a sua decisão.',
      mudar: 'Se você mudar de ideia, abra a foto e avalie de novo. Esta foto foi aprovada, mas não mostra a gôndola inteira: toque em Reprovar e escreva o motivo.',
      vale: 'A nova decisão substitui a anterior. Isso vale enquanto o supervisor não conferir a avaliação.',
      todas: 'Em Todas, aparecem todas as fotos dos seus clientes, de qualquer tipo, avaliadas ou não.',
    },
  },
  {
    id: 'novas',
    title: 'Fotos novas',
    lines: {
      lista: 'Ao longo do dia, os promotores enviam fotos novas, e o número sobre a aba aumenta. Para elas aparecerem na lista, puxe a tela para baixo.',
    },
  },
  {
    id: 'conferencia',
    title: 'Conferência do supervisor',
    lines: {
      correta: 'O supervisor confere as suas avaliações. Para ver o resultado, abra a foto em Auditadas. Esta foi conferida como correta, e não pode mais ser alterada.',
      incorreta: 'Quando o supervisor discorda, a avaliação fica como incorreta, com a explicação. Aqui, o promotor contestou a reprovação, e o supervisor aceitou.',
    },
  },
  {
    id: 'conta',
    title: 'Conta',
    lines: {
      conta: 'Por fim, na aba Conta, você troca a senha, confere a versão do aplicativo e sai da conta.',
    },
  },
  {
    id: 'resumo',
    title: null,
    lines: {
      resumo: 'Para resumir: avalie as fotos pendentes; ao reprovar, escreva o motivo com clareza; corrija a avaliação, se mudar de ideia; e acompanhe a conferência do supervisor. Bom trabalho!',
    },
  },
]

/** Todas as falas, na ordem do vídeo: [{ id: 'capitulo.fala', chapter, text }]. */
export const lines = chapters.flatMap((chapter) => Object.entries(chapter.lines).map(([name, text]) => ({ id: `${chapter.id}.${name}`, chapter: chapter.id, text })))
