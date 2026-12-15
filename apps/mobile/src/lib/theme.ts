import type { TextStyle, ViewStyle } from 'react-native'

/**
 * Base comum do visual do app (briefing da reformulação visual, seções 3 a 5). Cor, fonte e medida usadas nas telas
 * saem daqui; nenhuma tela deve ter valor fixo.
 */

const marinho = '#061D39'

export const colors = {
  /** Cor de ação: botão primário, links, aba ativa. Também o texto principal. */
  marinho,
  /** Verde da marca: só no logo. Na interface, verde significa "feito". */
  verdeMarca: '#25B827',
  /** Fundo das telas */
  fundo: '#FEF7EB',
  /** Cartões, campos, barras */
  superficie: '#FFFFFF',
  branco: '#FFFFFF',
  /** Fundo do visualizador de foto */
  preto: '#000000',
  texto: marinho,
  textoSecundario: '#475467',
  bordaCampo: '#8A93A3',
  /** Bordas de cartão e divisórias */
  divisoria: '#E6DFD1',
  desabilitadoTexto: '#5F6673',
  desabilitadoFundo: '#E7E4DD',
  /** Feito, Aprovada, Correta, Aceita */
  feito: '#146C34',
  feitoSuave: '#E3F4E8',
  /** Só para Justificado */
  justificado: '#8F5106',
  justificadoSuave: '#FBE3B8',
  emAtendimento: '#1D4ED8',
  emAtendimentoSuave: '#E0EAFF',
  /** Não feito (dias anteriores), Reprovada, erro, perigo */
  naoFeito: '#B42318',
  naoFeitoSuave: '#FDE7E4',
  /** Não feito (dia aberto), Pendente, A conferir */
  neutro: '#475467',
  neutroSuave: '#EEF0F3',
  /** Pino de justificado no mapa (número em marinho) */
  pinoJustificado: '#F2B705',
  /** Véu atrás de folhas e janelas */
  veu: 'rgba(6, 29, 57, 0.5)',
  /** Texto secundário sobre o marinho (subtítulo do login): o creme a 80% */
  sobreMarinhoTexto: 'rgba(254, 247, 235, 0.8)',
  /**
   * Sobre o marinho (topo do Meu dia): as cores de status de sempre não têm contraste lá, então ficam mais claras.
   * Cada uma quer dizer o mesmo que a sua versão escura.
   */
  sobreMarinho: {
    feito: '#5BD68A',
    justificado: '#F2B705',
    emAtendimento: '#7FA7FF',
    /** Fundo da barra de andamento */
    trilho: 'rgba(255, 255, 255, 0.16)',
    /** Ponto do "a fazer" na legenda */
    aFazer: 'rgba(255, 255, 255, 0.35)',
    /** Botão redondo (atualizar) */
    botao: 'rgba(255, 255, 255, 0.12)',
    /** Seletores do topo da Quilometragem (período e promotor): pílula escura com contorno claro */
    seletor: 'rgba(255, 255, 255, 0.08)',
    seletorBorda: 'rgba(255, 255, 255, 0.18)',
  },
  /** Pílula atrás do ícone da aba ativa */
  abaAtiva: '#E8EDF5',
  /** Faixa à esquerda do cliente que ainda falta (dia aberto) */
  faixaPendente: '#D5CFC2',
  /** Fundo do ícone das ações neutras da caixa de ferramentas (o mesmo azul claro da aba ativa) */
  acaoNeutra: '#E8EDF5',
  /**
   * Linha do tempo do Atendimento: a linha que liga um passo ao próximo fica verde clara depois de um passo feito; a
   * dos outros, e a borda do círculo dos passos que faltam, ficam no bege da faixa de pendente.
   */
  linhaPasso: { feita: '#5BD68A', aFazer: '#D5CFC2' },
  /**
   * Atividades extras do Atendimento (protótipo do usuário, aprovado em 14/12): o âmbar do "Pendente" e do contador, e
   * o quadrado do ícone de cada tipo (foto em azul claro, resposta escrita em verde claro).
   */
  atividade: {
    pendente: '#8F5106',
    pendenteSuave: '#FDF1D3',
    fotoFundo: '#E8EDF5',
    fotoIcone: '#33557A',
    respostaFundo: '#E0F5E4',
    respostaIcone: '#2E7D52',
  },
  /** Fundo da lista de ações do fim do Atendimento (Justificar, Pedir troca): um creme pouco mais claro que a tela */
  listaAcoes: '#FCF8ED',
  /** Botão de fechar (X) da folha flutuante */
  botaoFechar: '#F1EADD',
  /** Aviso (faixa de atenção, "Pendente" dos cards): o mesmo âmbar das atividades extras */
  aviso: '#8F5106',
  avisoSuave: '#FDF1D3',
  /** Traço embaixo da aba ativa nas abas sublinhadas (Gestão): um verde de marca mais escuro, que tem contraste no branco */
  indicadorAba: '#1E7342',
  /** Borda do botão de contorno (Filtros, Selecionar): a divisória um pouco mais forte, para ele se ler como botão */
  bordaContorno: '#D3C9B6',
  /** Borda do lado negativo do par de decisão (Recusar, Negar, Reprovar, Incorreta): um vermelho claro */
  naoFeitoBorda: '#F0B4AC',
  /** Fundo do cartão marcado no modo de seleção (Justificativas): um marinho bem claro, junto da borda marinho */
  selecionado: '#EDF1F7',
  /**
   * Quilometragem (desenho do Codex, aprovado em 15/12): o km entre clientes em marinho e a ida e volta de casa no verde
   * do traço das abas; o caminho registrado pelo GPS em azul, também no "+12%" da comparação.
   */
  km: { entreClientes: marinho, casa: '#1E7342', gps: '#2F62D9', gpsSuave: '#E4ECFC' },
  /** Blocos cinza do carregando (parados: nada em loop) */
  esqueleto: '#E9EBEF',
  /** Selo da data nas jornadas ("DEZ 15"): o creme da tela, um pouco mais escuro */
  seloData: '#F3EDE1',
}

/**
 * Quadrado do ícone dos cards (atividade, pedido, justificativa, foto): fundo claro e ícone no tom. Azul: foto e coisas
 * neutras de trabalho; verde: resposta ou feito; âmbar: espera; vermelho: problema.
 */
export type TomIcone = 'azul' | 'verde' | 'ambar' | 'vermelho' | 'neutro' | 'gps'
export const tonsIcone: Record<TomIcone, { fundo: string; cor: string }> = {
  azul: { fundo: colors.atividade.fotoFundo, cor: colors.atividade.fotoIcone },
  verde: { fundo: colors.atividade.respostaFundo, cor: colors.atividade.respostaIcone },
  ambar: { fundo: colors.avisoSuave, cor: colors.aviso },
  vermelho: { fundo: colors.naoFeitoSuave, cor: colors.naoFeito },
  neutro: { fundo: colors.neutroSuave, cor: colors.neutro },
  /** O GPS da quilometragem: o azul do traço no mapa */
  gps: { fundo: colors.km.gpsSuave, cor: colors.km.gps },
}

/** Status no rodapé dos cards: pendente em âmbar, feito em verde (com ✓), problema em vermelho, o resto em cinza. */
export type TomStatus = 'pendente' | 'feito' | 'naoFeito' | 'neutro'
export const coresStatus: Record<TomStatus, string> = {
  pendente: colors.aviso,
  feito: colors.feito,
  naoFeito: colors.naoFeito,
  neutro: colors.textoSecundario,
}

/** Tons de status: cada um com a cor forte (texto, borda) e a suave (fundo). */
export type Tone = 'feito' | 'justificado' | 'emAtendimento' | 'naoFeito' | 'neutro'

export const tones: Record<Tone, { forte: string; suave: string }> = {
  feito: { forte: colors.feito, suave: colors.feitoSuave },
  justificado: { forte: colors.justificado, suave: colors.justificadoSuave },
  emAtendimento: { forte: colors.emAtendimento, suave: colors.emAtendimentoSuave },
  naoFeito: { forte: colors.naoFeito, suave: colors.naoFeitoSuave },
  neutro: { forte: colors.neutro, suave: colors.neutroSuave },
}

/**
 * Public Sans, carregada pelo expo-font em src/app/_layout.tsx. No Android cada peso é uma família: use a família do
 * peso e nunca fontWeight (que faria um negrito falso).
 */
export const fonts = {
  regular: 'PublicSans_400Regular',
  semibold: 'PublicSans_600SemiBold',
  bold: 'PublicSans_700Bold',
  boldItalic: 'PublicSans_700Bold_Italic',
}

/** Algarismos de largura igual: indicadores, tabelas e horários. */
export const tabular: TextStyle = { fontVariant: ['tabular-nums'] }

/** Escala de texto (sp). O tamanho de letra do Android é respeitado: as telas cabem com a letra em até 130%. */
export const type = {
  /** Título da tela (único lugar com itálico) */
  titulo: { fontFamily: fonts.boldItalic, fontSize: 22, lineHeight: 28, color: colors.texto },
  /** Número de destaque */
  destaque: { fontFamily: fonts.bold, fontSize: 28, lineHeight: 34, color: colors.texto, ...tabular },
  /** Porcentagem de cada critério da premiação */
  indicador: { fontFamily: fonts.bold, fontSize: 18, lineHeight: 24, color: colors.texto, ...tabular },
  /** Número grande do topo marinho do Meu dia ("4 de 12") */
  numeroTopo: { fontFamily: fonts.bold, fontSize: 34, lineHeight: 40, color: colors.branco, ...tabular },
  /** Número dentro do círculo de cada passo do Atendimento */
  numeroPasso: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 18, ...tabular },
  /** Nome do cliente no cartão "Agora" e no topo marinho do Atendimento */
  nomeAgora: { fontFamily: fonts.bold, fontSize: 18, lineHeight: 24, color: colors.texto },
  /** Nome do cliente ou título de seção */
  secao: { fontFamily: fonts.semibold, fontSize: 17, lineHeight: 23, color: colors.texto },
  /** Texto principal */
  texto: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 22, color: colors.texto },
  /** Texto principal com ênfase */
  textoForte: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 22, color: colors.texto },
  /** Texto secundário */
  secundario: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, color: colors.textoSecundario },
  /** Selo */
  selo: { fontFamily: fonts.semibold, fontSize: 13, lineHeight: 18 },
  /** Segunda linha de um selo (valor de cada faixa da premiação) */
  seloLeve: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  /** Rótulo de campo */
  rotulo: { fontFamily: fonts.semibold, fontSize: 14, lineHeight: 20, color: colors.texto },
  botao: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 20 },
  acaoTexto: { fontFamily: fonts.semibold, fontSize: 15, lineHeight: 20, color: colors.marinho },
  /** Título da seção de atividades extras e da folha flutuante: maior e mais forte que a seção comum */
  tituloBloco: { fontFamily: fonts.bold, fontSize: 20, lineHeight: 26, color: colors.texto },
  /** Título de cada atividade extra */
  tituloAtividade: { fontFamily: fonts.bold, fontSize: 16, lineHeight: 21, color: colors.texto },
  /** Linha de cima do card da atividade ("Foto obrigatória") e rótulo pequeno ("Sua resposta") */
  sobretitulo: { fontFamily: fonts.semibold, fontSize: 13, lineHeight: 18, color: colors.textoSecundario },
  /** Título grande do topo próprio da Gestão: Bold reto (sem itálico), em branco sobre o marinho */
  tituloTopo: { fontFamily: fonts.bold, fontSize: 30, lineHeight: 36, color: colors.branco },
  /** Título do topo das telas de dentro (o nome do promotor, o do cliente no Atendimento): um degrau abaixo */
  tituloTopoMenor: { fontFamily: fonts.bold, fontSize: 26, lineHeight: 32, color: colors.branco },
  /** Rótulo pequeno do topo, acima do título ("Atendimento") e o subtítulo (a data, o filtro) */
  subtituloTopo: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, color: colors.sobreMarinhoTexto },
  /** Total de km do topo ("1.248,6"): o maior número do app; a unidade ao lado, menor */
  numeroHeroi: { fontFamily: fonts.bold, fontSize: 44, lineHeight: 50, color: colors.branco, ...tabular },
  unidadeHeroi: { fontFamily: fonts.semibold, fontSize: 20, lineHeight: 26, color: colors.sobreMarinhoTexto },
  /** Selo da data das jornadas: o mês em cima, pequeno, e o dia embaixo */
  seloMes: { fontFamily: fonts.semibold, fontSize: 11, lineHeight: 14, color: colors.textoSecundario },
  seloDia: { fontFamily: fonts.bold, fontSize: 20, lineHeight: 24, color: colors.texto, ...tabular },
  /** Rótulo das abas sublinhadas (a ativa troca para o Bold) */
  aba: { fontFamily: fonts.semibold, fontSize: 14, lineHeight: 20 },
  /** Contagem que serve de título da lista ("19 pendentes") */
  tituloLista: { fontFamily: fonts.bold, fontSize: 18, lineHeight: 24, color: colors.texto, ...tabular },
  /** Rótulo do botão de contorno (Filtros, Selecionar, Tentar de novo) */
  botaoContorno: { fontFamily: fonts.semibold, fontSize: 13.5, lineHeight: 18 },
  /** Etiqueta de produto marcado na foto */
  etiqueta: { fontFamily: fonts.regular, fontSize: 12.5, lineHeight: 17, color: colors.texto },
} satisfies Record<string, TextStyle>

/** Espaçamento: 4, 8, 12, 16, 24, 32. Margem lateral das telas = lg; entre cartões = sm. */
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 }

export const radius = {
  /** Selos */
  sm: 6,
  /** Botões, campos e cartões */
  md: 10,
  /** Topo das folhas que sobem de baixo */
  folha: 16,
  /** Topo da folha do login, que ocupa a tela de lado a lado */
  login: 24,
  /** Cantos de baixo do topo marinho do Meu dia */
  topo: 22,
  /** Botão da caixa de ferramentas (fechada) e o painel que ele vira (aberta) */
  caixa: 14,
  caixaAberta: 16,
  /** Card de atividade extra e a lista de ações do fim do Atendimento */
  cartaoAtividade: 14,
  /** Folha flutuante (com margem dos quatro lados, ex.: Registrar resposta) */
  folhaFlutuante: 20,
  /** Botão de contorno (Filtros, Selecionar) */
  contorno: 12,
  /** Etiqueta de produto marcado na foto */
  etiqueta: 8,
}

export const borders = {
  /** Cartões e divisórias */
  fina: 1,
  /** Campos */
  campo: 2,
  /** Botão secundário e Sair */
  botao: 3,
  /** Campo em foco, cartão do próximo cliente e do atendimento */
  destaque: 4,
}

/** Medidas mínimas de toque e de controles (dp). */
export const sizes = {
  /** Tudo que é tocável */
  toque: 48,
  /**
   * Escrevendo numa folha no Android: a folha sobe para o alto da tela e, se o campo terminar abaixo desta fração da
   * altura, ela rola até ele (o teclado ocupa a parte de baixo da tela, uns 35 a 45% nos celulares)
   */
  limiteTeclado: 0.5,
  /** Seletor (Pendentes / Auditadas / Todas) */
  seletor: 44,
  icone: 24,
  /** Ícone ao lado de texto */
  iconeComTexto: 20,
  /** Miniatura de foto nas listas */
  miniatura: 84,
  /** Largura máxima da assinatura do EFFEX Trade no login */
  assinatura: 280,
  /** Altura da barra de andamento no topo marinho (a da lista é 8) */
  barraTopo: 10,
  /** Pílula da aba ativa */
  pilulaAba: { largura: 48, altura: 26 },
  /** Ícone em círculo das linhas de cliente feito ou justificado */
  iconeLinha: 24,
  /** Quanto o cartão "Agora" sobe por cima do topo marinho do Meu dia */
  agoraSobreTopo: 28,
  /** Botão redondo do topo marinho (o toque continua com 48) */
  botaoTopo: 36,
  /** Botão da caixa de ferramentas no canto do Meu dia; é também a altura da barra "Outras ações" do painel */
  botaoCaixa: 48,
  /** Largura máxima do painel da caixa de ferramentas (tablets) */
  larguraCaixa: 440,
  /** Quadrado do ícone de cada ação da caixa e de cada critério da premiação */
  iconeAcao: 36,
  /** Altura mínima de cada ação da caixa */
  linhaAcao: 56,
  /** Largura mínima de cada faixa de prêmio */
  faixaPremio: 64,
  /** Círculo de cada passo na linha do tempo do Atendimento, a linha que liga um ao outro e o ✓ dentro dele */
  pontoPasso: 28,
  linhaPasso: 2,
  iconePasso: 16,
  /** Altura dos segmentos da barra de passos, no topo marinho do Atendimento */
  segmentoPasso: 6,
  /** Miniatura das fotos de um passo já feito: menor que a da lista, com o toque de 48 */
  miniaturaPequena: 48,
  /** Quadrado do X da folha flutuante (o toque continua com 48) */
  botaoFechar: 40,
  /** Altura de cada linha da lista de ações do fim do Atendimento */
  linhaLista: 52,
  /** Etiqueta da marca no topo da Gestão (a proporção é a do desenho da etiqueta) */
  etiquetaMarca: { largura: 54, altura: 31 },
  /** Traço da aba ativa (abas sublinhadas) e quanto da largura da aba ele ocupa */
  indicadorAba: 3,
  larguraIndicadorAba: '68%' as const,
  /** Miniatura da foto na folha de decidir a contestação (o toque continua com 48 ou mais) */
  miniaturaFolha: 68,
  /** Ícone sozinho no meio de uma área (a foto que não carregou) */
  iconeGrande: 32,
  /** Quadrado do ícone dos estados vazio e de erro */
  iconeEstado: 52,
  /** Selo da data das jornadas ("DEZ 15") */
  seloData: 48,
  /** Mapa do trajeto: altura em fração da largura; pino numerado; miniatura do atalho no dia do promotor */
  alturaMapa: 0.82,
  pinoMapa: 28,
  miniMapa: 96,
  /** Altura de cada linha das listas agrupadas (trechos, clientes do dia) */
  linhaAgrupada: 56,
}

/**
 * Movimento: sóbrio, rápido e quase sem bounce. Só transform e opacidade, nada em loop e nada que segure o próximo
 * toque. Com "Remover animações" do Android ou a economia de bateria ligada, sai o movimento e ficam opacidade e cor
 * (useMovimento, em src/lib/motion.tsx). Durações em ms; curvas em cubic-bezier (x1, y1, x2, y2).
 */
export const motion = {
  curva: {
    /** Entrar, sair e pressionar: começa rápido, responde na hora */
    saida: [0.23, 1, 0.32, 1],
    /** O que muda de lugar na tela: seletor, reordenar, passos */
    movimento: [0.77, 0, 0.175, 1],
    /** Folha que sobe de baixo */
    folha: [0.32, 0.72, 0, 1],
    /** Caixas da abertura do login chegando nas prateleiras: o "ease" padrão do CSS, mais constante que a saída */
    empurrao: [0.25, 0.1, 0.25, 1],
  },
  duracao: {
    /** Pressionar */
    toque: 120,
    /** Troca de rótulo, ✓ e cor */
    rapida: 160,
    /** Rótulo antigo saindo na troca */
    rapidaSaida: 100,
    /** Aviso entrando, seletor, reordenar, folha fechando */
    padrao: 200,
    /** Sair: sempre mais rápido que entrar */
    saida: 150,
    /** Aviso rápido (toast) entrando */
    aviso: 250,
    /** Barra de andamento */
    progresso: 300,
  },
  /** Molas (duração percebida e amortecimento; 1 = sem passar do ponto) */
  mola: {
    /** Folha abrindo */
    folha: { duration: 300, dampingRatio: 1 },
    /** Folha que volta ao lugar depois de arrastar: o único bounce, porque o dedo deu o impulso */
    soltar: { duration: 300, dampingRatio: 0.8 },
    /** Cartão arrastado assentando na vaga ao soltar, com a velocidade do dedo (um pouco mais longa que a da folha) */
    assentar: { duration: 400, dampingRatio: 0.8 },
  },
  escala: {
    /** Botão pressionado */
    toque: 0.97,
    /** Cartão pressionado (maior, encolhe menos) */
    cartao: 0.98,
    /** Elemento que aparece: nunca de 0 */
    entrada: 0.9,
  },
  /**
   * Quanto desliza ao entrar (dp): o aviso, de cima; a etapa nova de um fluxo, do lado (da direita ao avançar, da
   * esquerda ao voltar); a barra de decisão, de baixo.
   */
  deslocamento: { entrada: 8, etapa: 24, barra: 16 },
  /**
   * Arrastar para reordenar (ordem do roteiro). Segurar o cartão por `espera` ms levanta ele (pela alça, na hora); levantado,
   * cresce para `escala`. Com o dedo a menos de `faixaRolagem` dp da borda de cima ou de baixo, a lista rola sozinha, até
   * `velocidadeRolagem` dp/s com o dedo encostado na borda.
   */
  arrastar: { espera: 250, escala: 1.03, faixaRolagem: 64, velocidadeRolagem: 900 },
  /** O que está esperando a resposta da API (lista buscando, foto enviando) fica esmaecido */
  opacidadeOcupado: 0.6,
  /**
   * Primeira abertura do Meu dia na sessão do app (uma vez só; voltar para a aba não repete, e nada segura o toque).
   * Durações e atrasos em ms; subidas em dp.
   */
  cascata: {
    /** Topo marinho: só fade */
    topo: 300,
    /** Barra crescendo do zero, depois do atraso */
    barra: 700,
    /** "Agora" subindo */
    agora: 420,
    subidaAgora: 20,
    /** Cada linha da lista subindo */
    linha: 380,
    subidaLinha: 12,
    /** Atraso da barra e do "Agora"; as linhas começam no dobro */
    atraso: 120,
    /** Uma linha depois da outra, até o teto */
    intervalo: 40,
    tetoIntervalo: 240,
    /** Só as primeiras linhas: as de baixo já estão lá quando alguém rola */
    linhas: 8,
  },
  /** Troca de conteúdo no lugar (check-out): o antigo sai e só então o novo entra (ms; subidas em dp) */
  troca: {
    sai: 120,
    entra: 260,
    /** Número grande do topo */
    numeroEntra: 220,
    subidaNumero: 10,
    /** Conteúdo novo do "Agora" */
    subidaAgora: 8,
    /** ✓ do cliente que acabou de virar "Feito": cresce de 0,9 */
    check: 180,
  },
  /**
   * Caixa de ferramentas do Meu dia: o botão do canto cresce e vira o painel "Outras ações" (curva de saída) e volta a
   * ser botão ao fechar, mais rápido. As ações aparecem depois que o painel começou a crescer e somem primeiro.
   */
  caixa: {
    abre: 260,
    fecha: 200,
    /** Ações e título aparecendo, depois do atraso */
    conteudo: 180,
    atrasoConteudo: 60,
    /** Ações e título sumindo ao fechar */
    conteudoSai: 100,
    /** Movimento reduzido: o painel só aparece e some em fade */
    fadeEntra: 200,
    fadeSai: 150,
    /** Grade e ✕ do botão girando um para o outro (graus) */
    giro: 90,
  },
  /**
   * Atendimento. Ao abrir: o conteúdo do topo em fade e os passos subindo um a um. Passo concluído: o ✓ toma o lugar do
   * número (os tempos de `troca`), a linha até o próximo fica verde, o próximo abre em cartão subindo 8 dp, a lista
   * fecha o espaço e o segmento da barra enche. Durações e atrasos em ms; subidas em dp.
   */
  atendimento: {
    topo: 300,
    passo: 380,
    subidaPasso: 10,
    /** Atraso do primeiro passo; os outros vêm um depois do outro */
    atraso: 120,
    intervalo: 40,
    /** São no máximo 7 passos */
    passos: 7,
    /** Linha até o próximo passo ficando verde */
    linha: 250,
    /** Segmento da barra de passos enchendo */
    segmento: 300,
    /** A lista fechando (ou abrindo) o espaço quando um passo muda de tamanho */
    lugar: 200,
    /** Foto enviando: a miniatura da foto tirada fica a 60% até a do servidor chegar */
    fotoEnviando: 0.6,
    /** Check-in: depois de 1 s esperando o GPS, aparece a linha "Buscando localização precisa…" */
    esperaGps: 1000,
    /** iOS: espera o visualizador de foto fechar antes de abrir a escolha de produtos (dois modais juntos falham lá) */
    trocaModalIos: 350,
  },
} as const

/** Sombra: só em janela, folha, barra fixa e botão flutuante. Cartões se separam por borda. */
export const elevated: ViewStyle = {
  shadowColor: colors.marinho,
  shadowOpacity: 0.16,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: -2 },
  elevation: 8,
}

/** Sombra do botão flutuante (caixa de ferramentas): para baixo, porque ele flutua sobre a lista */
export const elevatedBotao: ViewStyle = {
  shadowColor: colors.marinho,
  shadowOpacity: 0.28,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 6 },
  elevation: 6,
}
