/**
 * Texto da narração do tutorial do supervisor, fala por fala. Cada fala tem um nome (usado pelo roteiro em
 * storyboard.mjs para saber o que mostrar enquanto ela toca) e pertence a um capítulo.
 *
 * O texto é enviado a um serviço de voz sintética: não escreva aqui nome de empresa, do aplicativo, de pessoas ou de
 * clientes. Números e siglas vão por extenso, do jeito que devem ser lidos.
 */

/** Título da abertura (só aparece escrito; `accent` é a palavra em destaque). */
export const cover = { title: 'Tutorial do', accent: 'supervisor', sub: 'Como usar o aplicativo para acompanhar a sua equipe' }

export const chapters = [
  {
    id: 'abertura',
    title: null,
    lines: {
      ola: 'Olá! Neste vídeo, você vai aprender a usar o aplicativo como supervisor: dos pedidos de liberação dos promotores ao acompanhamento da equipe durante o dia.',
    },
  },
  {
    id: 'entrar',
    title: 'Entrar e conhecer as abas',
    lines: {
      login: 'Para entrar, digite o seu login e a sua senha e toque em Entrar.',
      abas: 'O aplicativo do supervisor tem seis abas. Em Gestão, você responde aos promotores. Em Fotos, avalia as fotos das gôndolas. Em Equipe, acompanha o dia de cada promotor. Em Tempos, vê o que fugiu da média. Em Quilometragem, confere quanto cada um rodou. E, em Conta, ficam os seus dados.',
      contadores: 'O número sobre cada aba mostra quantos itens esperam por você.',
    },
  },
  {
    id: 'liberacoes',
    title: 'Liberações',
    lines: {
      lista: 'A aba Gestão abre em Liberações. Em Aguardando você, ficam os pedidos dos promotores. Cada cartão mostra o tipo do pedido, há quanto tempo ele espera, quem pediu e o motivo.',
      aviso: 'Quando chega um pedido novo com o aplicativo aberto, você recebe um aviso na tela.',
      cerca: 'Este pedido é automático: o promotor abriu o atendimento fora da cerca eletrônica. Ele continua trabalhando, mas o check-out só é liberado depois da sua resposta. O cartão mostra a distância até o cliente e abre o mapa, para você conferir.',
      localizacao: 'Se o erro está no cadastro do cliente, use Aprovar e mudar a localização: a posição em que o promotor está passa a valer nas próximas visitas.',
      aprovar: 'Aqui, basta aprovar. Toque em Aprovar, escreva uma observação, se quiser, e confirme. O promotor é avisado na hora.',
      ordem: 'Os outros pedidos funcionam do mesmo jeito. Neste, o promotor quer mudar a ordem dos clientes e explica por quê. Com a aprovação, a nova ordem já vale no aplicativo dele.',
      negar: 'Para recusar um pedido, toque em Negar e explique o motivo. O promotor vai ler a sua resposta.',
      decididos: 'O que você já respondeu fica logo abaixo, em Decididos hoje.',
    },
  },
  {
    id: 'alertas',
    title: 'Alerta de almoço',
    lines: {
      aviso: 'O aplicativo também avisa quando um promotor passa do limite de tempo do almoço.',
      cartao: 'O alerta fica no alto da aba Gestão e mostra há quanto tempo o promotor está no almoço. Toque em Ligar, para falar com ele, ou em Ciente, para tirar o alerta da lista.',
    },
  },
  {
    id: 'justificativas',
    title: 'Justificativas',
    lines: {
      lista: 'Em Justificativas, ficam os clientes que não foram atendidos, com o motivo e a explicação de cada promotor.',
      regra: 'Quem avalia é você. A justificativa aceita não desconta da aderência do promotor. A recusada desconta. E o promotor não vê essa decisão.',
      filtros: 'Os filtros de cima separam por situação, mês, promotor e motivo. Este outro mostra só as justificativas enviadas depois do dia do roteiro.',
      aceitar: 'Para decidir, marque as justificativas, uma a uma ou todas de uma vez, e toque em Aceitar ou em Recusar. A observação é opcional.',
      recusar: 'Nesta outra, o motivo marcado não combina com a explicação. Marque a justificativa, toque em Recusar e, se quiser, anote o porquê.',
    },
  },
  {
    id: 'contestacoes',
    title: 'Contestações',
    lines: {
      lista: 'Quando o promotor não concorda com a reprovação de uma foto, ele pode contestar. A contestação chega aqui, e a decisão é sua.',
      abrir: 'Toque na contestação para abrir. Você vê a foto, quem reprovou e por quê, e o argumento do promotor.',
      aceitar: 'Se o promotor tem razão, toque em Aceitar e confirme. A foto passa a valer como aprovada.',
      negar: 'A contestação seguinte abre sozinha. Se a reprovação está correta, toque em Negar e escreva uma resposta. O promotor vai ler o que você escreveu.',
    },
  },
  {
    id: 'fotos',
    title: 'Avaliar fotos',
    lines: {
      lista: 'Na aba Fotos, em Avaliar, ficam as fotos que esperam a sua avaliação. Com os filtros, você escolhe o período, o cliente, o promotor e o tipo de foto.',
      abrir: 'Toque numa foto para abrir. Abaixo dela, aparecem o cliente, a data, o promotor e os produtos que ele marcou.',
      aprovar: 'Se a gôndola está abastecida e organizada, toque em Aprovar. A foto seguinte abre sozinha.',
      reprovar: 'Se a foto não está boa, toque em Reprovar e escreva o motivo com clareza: é esse texto que o promotor vai ler.',
      auditadas: 'Em Auditadas, você revê as fotos que já avaliou.',
    },
  },
  {
    id: 'vendedores',
    title: 'Conferir os vendedores',
    lines: {
      lista: 'Os vendedores também avaliam fotos. Em Vendedores, você confere se a avaliação de cada um está correta.',
      correta: 'Abra a foto e veja o que o vendedor decidiu. Se você concorda, toque em Correta.',
      incorreta: 'Nesta foto, o vendedor reprovou uma gôndola que está completa. Toque em Incorreta e explique o erro. O texto vai para o relatório de correções do vendedor.',
    },
  },
  {
    id: 'equipe',
    title: 'Equipe',
    lines: {
      cartoes: 'A aba Equipe mostra o dia de cada promotor: onde ele está agora, quantos clientes já atendeu e há quanto tempo o celular dele enviou o último sinal.',
      avisos: 'As etiquetas mostram quem está em atendimento e destacam os problemas: celular sem sinal e almoço acima do limite.',
      abrir: 'Toque num promotor para abrir o dia dele.',
    },
  },
  {
    id: 'dia',
    title: 'Dia do promotor',
    lines: {
      roteiro: 'Esta tela mostra o roteiro do promotor, cliente por cliente, com a situação e o horário de cada atendimento.',
      liberar: 'Daqui, você concede uma liberação sem esperar o pedido. Toque num cliente e escolha o tipo: liberar a cerca eletrônica, dispensar as fotos obrigatórias, atender fora da ordem ou substituir o cliente.',
      conceder: 'Escreva uma observação, se quiser, e toque em Conceder liberação. O promotor vê a mudança no aplicativo dele.',
      ordem: 'Em Alterar ordem, você reorganiza os clientes que ainda faltam. E os botões de cima liberam, para o dia inteiro, a cerca eletrônica ou a ordem do roteiro.',
      pontual: 'Para incluir um cliente que não está no roteiro, toque em Incluir visita pontual. Escolha o dia, procure o cliente e, se quiser, deixe um recado para o promotor.',
      agendada: 'O cliente entra no roteiro do promotor no dia escolhido. E a visita aparece aqui, em Visitas pontuais agendadas, onde ainda pode ser removida.',
    },
  },
  {
    id: 'tempos',
    title: 'Tempos',
    lines: {
      aviso: 'Quando um deslocamento ou o tempo numa loja foge muito da média, o aplicativo avisa.',
      resumo: 'A aba Tempos reúne esses desvios. No alto, fica o resumo do dia. Abaixo, cada promotor, com a quantidade de pontos fora da média.',
      detalhe: 'Toque no promotor para ver cada desvio: o cliente, o horário, o tempo gasto, a média e a justificativa do promotor, quando ele escreveu uma.',
      ciente: 'Depois de analisar o desvio, toque em Ciente. Ele deixa de contar como pendência.',
      outros: 'A tela mostra também quando o promotor ficou tempo demais ou tempo de menos numa loja, e os clientes que ficaram sem visita. Com os botões de data, você consulta outros períodos.',
    },
  },
  {
    id: 'km',
    title: 'Quilometragem e Conta',
    lines: {
      aba: 'A aba Quilometragem mostra quanto a equipe rodou. Ela abre nos últimos sete dias. Com os botões de data, você consulta outro período, de até trinta e um dias.',
      total: 'No alto, fica o total do período: o caminho que o celular registrou entre os clientes, mais a ida e a volta de casa, quando a casa do promotor está no cadastro.',
      rota: 'Logo abaixo, o aplicativo compara esse caminho com a rota mais curta entre os mesmos clientes. A diferença mostra desvios, voltas e trânsito.',
      promotor: 'Depois vem o total de cada promotor. Toque num deles para ver só os dias dele.',
      dias: 'Em Por dia, cada cartão é um dia de trabalho. O de hoje aparece como A calcular: o número é gravado alguns minutos depois que o promotor encerra o dia.',
      trajeto: 'Toque num dia para abrir o trajeto. O mapa mostra o caminho que entrou na conta, e os números dos pinos seguem a ordem do roteiro.',
      trechos: 'Abaixo do mapa, cada trecho traz a distância pela rota e a distância percorrida. O tempo de almoço não conta.',
      destacar: 'Toque num trecho, na lista ou no mapa, para destacar esse pedaço do caminho. Para voltar, toque em Mostrar o dia inteiro.',
      atalho: 'O mesmo trajeto abre pela tela Dia do promotor.',
      conta: 'Por fim, na aba Conta, você troca a senha, confere a versão do aplicativo e sai da conta.',
    },
  },
  {
    id: 'resumo',
    title: null,
    lines: {
      resumo: 'Para resumir: responda logo aos pedidos de liberação; analise as justificativas e as contestações; avalie as fotos e confira os vendedores; acompanhe a equipe durante o dia; marque Ciente nos alertas e nos desvios de tempo; e confira a quilometragem. Bom trabalho!',
    },
  },
]

/** Todas as falas, na ordem do vídeo: [{ id: 'capitulo.fala', chapter, text }]. */
export const lines = chapters.flatMap((chapter) => Object.entries(chapter.lines).map(([name, text]) => ({ id: `${chapter.id}.${name}`, chapter: chapter.id, text })))
