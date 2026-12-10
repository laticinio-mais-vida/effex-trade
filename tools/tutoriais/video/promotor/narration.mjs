/**
 * Texto da narração do tutorial do promotor, fala por fala. Cada fala tem um nome (usado pelo roteiro em storyboard.mjs
 * para saber o que mostrar enquanto ela toca) e pertence a um capítulo.
 *
 * O texto é enviado a um serviço de voz sintética: não escreva aqui nome de empresa, do aplicativo, de pessoas ou de
 * clientes. Números e siglas vão por extenso, do jeito que devem ser lidos.
 */

/** Título da abertura (só aparece escrito; `accent` é a palavra em destaque). */
export const cover = { title: 'Tutorial do', accent: 'promotor', sub: 'Como usar o aplicativo no seu dia de trabalho' }

export const chapters = [
  {
    id: 'abertura',
    title: null,
    lines: {
      ola: 'Olá! Neste vídeo, você vai aprender a usar o aplicativo no seu dia de trabalho como promotor: da entrada até o encerramento do roteiro.',
    },
  },
  {
    id: 'entrar',
    title: 'Entrar',
    lines: {
      login: 'Para entrar, digite o login e a senha que você recebeu do seu supervisor e toque em Entrar.',
    },
  },
  {
    id: 'meudia',
    title: 'Meu dia',
    lines: {
      andamento: 'A primeira tela é o Meu dia. No alto, ficam a data e o andamento do roteiro: quantos clientes você já concluiu.',
      agora: 'O cartão Agora mostra o que fazer neste momento: o próximo cliente e o botão para abrir o atendimento.',
      premiacao: 'Em Premiação do mês, você acompanha quanto já garantiu e como estão as metas de roteiro e de fotos. Toque num cartão para ver as faixas de prêmio.',
      clientes: 'Mais abaixo está a lista de clientes do dia, na ordem em que devem ser atendidos.',
      abas: 'E, na barra de baixo, ficam as outras áreas do aplicativo, que vamos conhecer mais adiante.',
    },
  },
  {
    id: 'atendimento',
    title: 'Atendimento, passo a passo',
    lines: {
      abrir: 'Vamos ao primeiro atendimento. Ao chegar à loja, toque em Abrir atendimento.',
      fachada: 'O aplicativo confere, pela cerca eletrônica, se você está mesmo na loja, e pede a foto da fachada. No primeiro cliente, é essa abertura que marca o início do roteiro e do seu horário de trabalho.',
      passos: 'Com o atendimento aberto, a tela mostra os passos em ordem e quantos faltam para o check-out. O botão de baixo sempre leva ao próximo passo.',
      antes: 'O primeiro é a foto de antes: registre a gôndola do jeito que você encontrou.',
      depois: 'Organize e abasteça a gôndola e, só então, tire a foto de depois. Se ela vier logo em seguida à de antes, o aplicativo pede para você conferir se não trocou as fotos.',
      produtos: 'Com a foto tirada, marque na lista todos os produtos que aparecem nela. A lista traz só os produtos que esse cliente compra. Depois, toque em Enviar foto de depois.',
      ruptura: 'O produto que o cliente compra e que não apareceu em nenhuma foto de depois é uma ruptura. Confira a lista e confirme.',
      atividades: 'As atividades extras são tarefas pedidas para esse cliente. Algumas exigem foto; outras, só uma resposta.',
      vencimento: 'Em Outras fotos, você registra produtos perto do vencimento: escolha o produto, informe a validade e a quantidade, e tire a foto.',
      carimbo: 'Toda foto recebe um carimbo com data, hora, tipo, cliente e o seu nome. Toque na miniatura para ampliar.',
      checkout: 'Com todos os passos concluídos, toque em Fazer check-out, ainda dentro da loja. O cliente passa para Feito, e o cartão Agora já mostra o próximo.',
    },
  },
  {
    id: 'tempo',
    title: 'Atividade obrigatória e tempo',
    lines: {
      obrigatoria: 'No cliente seguinte, há uma atividade obrigatória. Enquanto ela não for feita, o check-out não é liberado.',
      aviso: 'Quando o deslocamento ou o tempo na loja passa muito do normal, o aplicativo avisa. Se houve um motivo, toque em Justificar e explique em poucas palavras: o seu supervisor vai ver.',
    },
  },
  {
    id: 'imprevistos',
    title: 'Imprevistos',
    lines: {
      fechada: 'E se a loja estiver fechada, ou não for possível atender? Abra o cliente e toque em Justificar não atendimento.',
      justificar: 'Escolha o motivo, explique o que aconteceu e registre. O cliente fica como Justificado, e o roteiro segue.',
      cerca: 'Outro imprevisto: você está na loja, mas o aplicativo avisa que está fora da cerca eletrônica. Você pode abrir o atendimento mesmo assim: o pedido de liberação vai automaticamente para o supervisor.',
      liberacoes: 'Trabalhe normalmente. Só o check-out fica bloqueado até a liberação. Na aba Liberações, você acompanha o pedido.',
      aprovada: 'Quando o supervisor responde, o aplicativo avisa na hora, e o check-out é liberado.',
      pedidos: 'É também pela tela do atendimento que você pede outras liberações, como a dispensa das fotos ou a troca de um cliente.',
    },
  },
  {
    id: 'almoco',
    title: 'Almoço e cliente extra',
    lines: {
      iniciar: 'Na hora do almoço, com o atendimento já encerrado, vá até Outras ações e toque em Iniciar almoço.',
      volta: 'Durante o almoço, nenhuma atividade pode ser feita. Para voltar, basta abrir o atendimento do próximo cliente.',
      extra: 'Precisa atender um cliente que não está no roteiro? Toque em Incluir cliente extra, procure pelo nome e confirme. Ele entra no fim da lista.',
    },
  },
  {
    id: 'encerrar',
    title: 'Encerrar o roteiro',
    lines: {
      encerrar: 'No fim do dia, com todos os clientes atendidos ou justificados, toque em Encerrar roteiro.',
      localizacao: 'Se algum cliente ficou sem atendimento, você justifica na hora de encerrar. Depois do encerramento, o envio da sua localização é interrompido. Por isso, não vá embora sem encerrar o roteiro.',
    },
  },
  {
    id: 'abas',
    title: 'Meu tempo, Recusadas e Conta',
    lines: {
      tempo: 'Na aba Meu tempo, está o resumo do seu dia: clientes visitados, tempo em loja e em deslocamento, e os pontos que passaram do normal, com a sua explicação.',
      recusadas: 'Em Recusadas, ficam as fotos reprovadas nos últimos quatorze dias, com o motivo. Se a foto estiver certa, você pode contestar: até duas por dia.',
      conta: 'E, em Conta, você troca a senha, confere a versão do aplicativo e sai da conta.',
    },
  },
  {
    id: 'trava',
    title: 'Justificativas pendentes',
    lines: {
      travado: 'Um último aviso. Se um cliente de um dia anterior ficou sem atendimento e sem justificativa, o aplicativo abre travado nesta tela.',
      liberar: 'Marque os clientes, escolha o motivo, explique o que aconteceu e envie. Pronto: o aplicativo é liberado.',
    },
  },
  {
    id: 'resumo',
    title: null,
    lines: {
      resumo: 'Para resumir: siga a ordem do roteiro; registre as fotos de fachada, de antes e de depois; faça o check-out antes de sair da loja; justifique o que não puder atender; e encerre o roteiro no fim do dia. Bom trabalho!',
    },
  },
]

/** Todas as falas, na ordem do vídeo: [{ id: 'capitulo.fala', chapter, text }]. */
export const lines = chapters.flatMap((chapter) => Object.entries(chapter.lines).map(([name, text]) => ({ id: `${chapter.id}.${name}`, chapter: chapter.id, text })))
