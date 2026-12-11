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
  },
  /** Pílula atrás do ícone da aba ativa */
  abaAtiva: '#E8EDF5',
  /** Faixa à esquerda do cliente que ainda falta (dia aberto) */
  faixaPendente: '#D5CFC2',
  /** Fundo do ícone das ações neutras da caixa de ferramentas (o mesmo azul claro da aba ativa) */
  acaoNeutra: '#E8EDF5',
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
  /** Nome do cliente no cartão "Agora" */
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
  },
  escala: {
    /** Botão pressionado */
    toque: 0.97,
    /** Cartão pressionado (maior, encolhe menos) */
    cartao: 0.98,
    /** Elemento que aparece: nunca de 0 */
    entrada: 0.9,
  },
  /** Quanto um aviso desliza ao entrar (dp) */
  deslocamento: { entrada: 8 },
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
