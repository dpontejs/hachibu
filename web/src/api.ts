// Cliente da API do Hachibu. Uma função tipada por rota (contrato: plano
// 2026-11-26-estrutura-inicial, Tasks 3–5; 2026-11-27-refeicoes-taco, Tasks 2–4).
// Toda chamada leva o cookie de sessão.
//
// Regras globais:
// - 401 fora do login → vai para /entrar.
// - 409 {"detail":"perfil_incompleto"} → vai para /perfil.
// - 422 → ApiError com `campos` (campo → mensagem) para o formulário mostrar.

export type Sexo = "M" | "F";
export type Objetivo = "perder" | "manter" | "ganhar";
export type Nivel = "iniciante" | "intermediario" | "avancado";
export type Equipamento = "academia" | "casa_halteres" | "peso_corporal";
export type AtividadeDiaria = "sentado" | "em_pe" | "fisico";

export interface Perfil {
  sexo: Sexo;
  idade: number;
  altura_cm: number;
  peso_kg: number;
  objetivo: Objetivo;
  nivel?: Nivel;
  dias_semana?: number;
  minutos_sessao?: number;
  equipamento?: Equipamento;
  /** Fora do treino: define o fator do dia a dia (o treino é somado à parte). */
  atividade_diaria: AtividadeDiaria;
  percentual_gordura?: number | null;
  cintura_cm?: number | null;
  condicoes_saude?: string | null;
  /** Meta prescrita por nutricionista: quando há kcal, ela substitui a fórmula. */
  meta_profissional_kcal?: number | null;
  meta_profissional_proteina_g?: number | null;
  meta_profissional_carbo_g?: number | null;
  meta_profissional_gordura_g?: number | null;
  /** Corrida: nível próprio (vazio = iniciante), quando correr e quantas vezes por semana. */
  nivel_corrida?: Nivel | null;
  corrida_quando?: CorridaQuando | null;
  corridas_semana?: number | null;
  /** Minutos de corrida por sessão, separados dos de musculação (`minutos_sessao`). */
  minutos_corrida?: number | null;
  /** Minutos de cardio de baixa intensidade por dia (bicicleta, elíptico…), separados da corrida. */
  minutos_cardio?: number | null;
  /** Para as zonas de corrida por FC (Karvonen); sem a máxima, estimada pela idade. */
  fc_max?: number | null;
  fc_repouso?: number | null;
  /** Cardio principal escolhido no cadastro; ausente em perfil antigo (vale a dedução por corridas). */
  modalidade?: "corrida" | "cardio" | "ciclismo" | null;
  /** O coach já conversou sobre o treino (nível, dias, tempo, equipamento)? */
  treino_conversado?: boolean;
}

export type CorridaQuando = "automatico" | "mesmo_dia" | "dias_separados";

/** De onde veio a meta do dia. */
export type OrigemMeta = "formula" | "profissional" | "coach";

export interface Metas {
  kcal: number;
  proteina_g: number;
  carbo_g: number;
  gordura_g: number;
  agua_ml: number;
  /** Opcional só para tolerar respostas antigas; o servidor novo sempre manda. */
  origem?: OrigemMeta;
}

export interface PerfilComMetas {
  perfil: Perfil;
  metas: Metas;
}

export interface Me {
  email: string;
  perfil_completo: boolean;
}

export interface Consumido {
  kcal: number;
  proteina_g: number;
  carbo_g: number;
  gordura_g: number;
}

export interface ItemRefeicao {
  nome: string;
  gramas: number;
  kcal: number;
}

export interface RefeicaoResumo {
  id: number;
  nome: string;
  kcal: number;
  proteina_g: number;
  carbo_g: number;
  gordura_g: number;
  criado_em: string;
  /** Itens da TACO; refeição manual vem com lista vazia. */
  itens?: ItemRefeicao[];
}

export interface Hoje {
  data: string; // AAAA-MM-DD, já no fuso de Brasília
  metas: Metas;
  consumido: Consumido;
  /** Semana com dias altos: quanto a meta de hoje mudou e a meta normal. */
  ajuste?: { delta: number; dias_altos: string[]; metas_normais: Metas } | null;
  agua_ml: number;
  refeicoes: RefeicaoResumo[];
}

export interface RefeicaoIn {
  nome: string;
  kcal: number;
  proteina_g: number;
  carbo_g: number;
  gordura_g: number;
}

/** Alimento da TACO; valores por 100 g. */
export interface Alimento {
  id: number;
  nome: string;
  categoria: string;
  kcal: number;
  proteina_g: number;
  carbo_g: number;
  gordura_g: number;
  /** Porção do rótulo, nos alimentos do aluno. */
  porcao_g?: number | null;
}

/** Produto cadastrado pelo aluno, com os valores da porção do rótulo. */
export interface AlimentoProprioIn {
  nome: string;
  porcao_g: number;
  kcal: number;
  proteina_g: number;
  carbo_g: number;
  gordura_g: number;
}
export type AlimentoProprio = AlimentoProprioIn & { id: number };

/** Refeição montada com a TACO: o servidor calcula kcal e macros. */
export interface RefeicaoTacoIn {
  nome: string;
  itens: { alimento_id: number; gramas: number }[];
}

export interface Diagnostico {
  tmb: number;
  formula: "mifflin-st-jeor" | "katch-mcardle";
  /** Fator do dia a dia (fora do treino); o gasto dos treinos é somado à parte. */
  fator_atividade: number;
  gasto_treinos: number;
  gasto_diario: number;
  ajuste_objetivo: number;
  relacao_cintura_altura: number | null;
  alerta_cintura: boolean;
  abaixo_do_piso: boolean;
  metas: Metas;
}

// ---------- coach (plano 2026-11-27-coach-agente, Task 5) ----------

export interface MensagemCoach {
  papel: "usuario" | "coach";
  texto: string;
  /** Tools usadas para produzir a resposta; `skill:<nome>` para skills carregadas. */
  ferramentas: string[];
  /** A mensagem tinha foto (a foto em si não é guardada). */
  foto?: boolean;
}

export interface ArgsAjusteMetas {
  kcal: number;
  proteina_g?: number;
  carbo_g?: number;
  gordura_g?: number;
  justificativa: string;
}

/** Ação que espera aprovação do aluno (hoje só `ajustar_metas`). */
export interface PendenciaCoach {
  ferramenta: string;
  args: Record<string, unknown>;
  descricao: string;
}

export interface RespostaCoach {
  thread_id: string;
  /** O servidor ainda está respondendo esta conversa (o app saiu no meio): consulte de novo. */
  processando?: boolean;
  /** A conversa inteira da thread. */
  mensagens: MensagemCoach[];
  pendente: PendenciaCoach | null;
}

export interface ConversaCoach {
  thread_id: string;
  /** Começo da primeira mensagem do aluno. */
  titulo: string;
  criado_em: string;
  atualizado_em: string;
  /** Há uma proposta esperando aprovar/recusar. */
  pendente: boolean;
}

// ---------- treino ----------

export type Tecnica = "drop_set" | "rest_pause" | "falha";
export type TipoSerie = "normal" | "aquecimento" | "drop" | "rest_pause" | "falha";

export interface ExercicioDia {
  exercicio_id: string;
  nome: string;
  grupo: string | null;
  series: number;
  reps_min: number;
  reps_max: number;
  descanso_s: number;
  /** Só na última série. */
  tecnica?: Tecnica | null;
  /** Emendado com o próximo exercício da lista. */
  biset?: boolean;
}

/** Exercício criado pelo aluno. */
export interface ExercicioProprioIn {
  nome: string;
  grupo: string;
  padrao: string;
  /** O mínimo para fazer. */
  equipamento: "academia" | "casa_halteres" | "peso_corporal";
}
export type ExercicioProprio = ExercicioProprioIn & { id: string };

export interface CorridaDia {
  /** Vem da semana atual da progressão de iniciante. */
  progressao: boolean;
  tipo: "corrida_caminhada" | "leve" | "intervalado" | "longao";
  duracao_min: number;
  corre_min: number | null;
  anda_min: number | null;
  repeticoes: number | null;
  esforco_alvo: string;
  /** Blocos por zona (ex.: 6 × (2 min Z4 + 1 min Z1)); o ritmo vem de `zonas_corrida` do plano. */
  blocos?: PassoCorrida[];
}

export interface PedalDia {
  tipo: "base" | "ritmo" | "intervalado" | "longo";
  duracao_min: number;
  esforco_alvo: string;
  blocos?: PassoCorrida[];
}

export interface PassoCorrida {
  duracao_min: number | null;
  distancia_m: number | null;
  zona: number;
  repeticoes: number;
  recuperacao_min: number | null;
}

/** Cardio que não é corrida; leve não conta como treino pesado. */
export interface CardioDia {
  modalidade: "bicicleta" | "eliptico" | "caminhada" | "escada" | "remo";
  duracao_min: number;
  intensidade: "leve" | "moderada";
}

export interface DiaTreino {
  dia: number;
  nome: string;
  exercicios: ExercicioDia[];
  corrida: CorridaDia | null;
  /** Treino de bicicleta de quem tem o ciclismo como modalidade. */
  pedal?: PedalDia | null;
  cardio?: CardioDia | null;
  /** Outra modalidade (jiu-jitsu, futebol…): o Hachibu só a encaixa na semana. */
  atividade?: AtividadeDia | null;
}

export interface AtividadeDia {
  nome: string;
  duracao_min: number;
  intensidade: "leve" | "moderada" | "intensa";
}

export interface ZonaCorrida {
  zona: number;
  nome: string;
  pace: string;
  esforco: string;
  fala: string;
  fc: string | null;
}

/** Lembrete de água por atraso, entre `inicio` e `fim` (horas cheias). */
export type LembreteAgua = { ativo: boolean; inicio: number; fim: number };

export interface SuplementoIn {
  nome: string;
  dose: string;
  /** "HH:MM", um por dose do dia. */
  horarios: string[];
  /** Conta na dieta (whey): o alimento da base e os gramas por dose. */
  alimento_id?: number | null;
  gramas?: number | null;
}

export interface Suplemento extends SuplementoIn {
  id: number;
  alimento: string | null;
}

export interface DoseSuplemento {
  suplemento_id: number;
  nome: string;
  dose: string;
  horario: string;
  tomado_id: number | null;
}

export interface ZonasCiclismo {
  ftp_w: number | null;
  teste: { data: string; ftp_w: number } | null;
  reteste_em: string | null;
  zonas: { zona: number; nome: string; potencia: string | null; fc: string | null; esforco: string; fala: string }[];
}

export interface ZonasCorrida {
  teste: { data: string; distancia_m: number; tempo_s: number; fc_media: number | null };
  vdot: number;
  /** VDOT abaixo do que a tabela de Daniels cobre: os ritmos são aproximados. */
  estimativa?: boolean;
  fc_max: number | null;
  reteste_em: string;
  zonas: ZonaCorrida[];
}

export type Ciclo =
  | { concluido: true }
  | {
      concluido: false;
      semana: number;
      bloco: number;
      nome: string;
      leve: boolean;
      /** Treinos numa volta do rodízio (uma "semana" do ciclo) e quantos já foram feitos nela. */
      treinos: number;
      treinos_feitos: number;
      /** Cada dia do plano como fica nesta semana, na ordem dos exercícios. */
      dias: { series: number; tecnica: Tecnica | null; rir: number | null }[][];
    };

export interface PlanoTreino {
  /** Alvo de cada zona do pedal (potência ou FC); null sem medidor nem FC. */
  zonas_ciclismo?: { zona: number; pace: string }[] | null;
  /** Ritmo de cada zona do teste mais recente; null sem teste. */
  zonas_corrida?: { zona: number; pace: string }[] | null;
  /** Modalidade do cardio, derivada do perfil (ausente em respostas antigas = corrida). */
  modalidade?: "corrida" | "cardio" | "ciclismo";
  versao: number;
  origem: "base" | "coach";
  criado_em: string;
  semana_corrida: number;
  /** Situação da progressão da corrida iniciante (semana 10 = concluída). */
  progressao?: { semana: number; faltam: number; concluida: boolean };
  dias: DiaTreino[];
  /** Ciclo de 12 semanas em andamento; null sem ciclo. */
  ciclo?: Ciclo | null;
  /** O que deixou de valer com o perfil atual (vazio = plano válido). */
  avisos: string[];
  tem_condicoes: boolean;
  /** Fila da musculação (índices de `dias`): o próximo treino segue o último feito, não o dia da semana. */
  fila?: { proximo: number; depois: number; feito_hoje: number | null; feitas_na_volta?: number[]; alerta: string | null } | null;
}

// ---------- registro da musculação ----------

export interface SerieFeita {
  ordem: number;
  carga_kg: number | null;
  reps: number;
  tipo?: TipoSerie;
}

export interface UltimaVez {
  data: string;
  local: string | null;
  series: { carga_kg: number | null; reps: number; tipo?: TipoSerie }[];
}

export interface ExercicioSessao {
  ordem: number;
  exercicio_id: string;
  nome: string;
  series_planejadas: number;
  reps_min: number;
  reps_max: number;
  descanso_s: number;
  tecnica?: Tecnica | null;
  biset?: boolean;
  /** Volta do biset em que entrou, quando substitui outro no meio do treino. */
  volta?: number;
  /** Repetições na reserva pedidas pela semana do ciclo. */
  rir?: number | null;
  feitas: SerieFeita[];
  ultima: UltimaVez | null;
  /** Carga para hoje, quando não é a da última vez. */
  sugestao?: { carga_kg: number; motivo: "subir" | "leve" | "voltar" } | null;
}

export interface SessaoTreino {
  id: number;
  data: string;
  nome: string;
  plano_dia: number | null;
  local: string | null;
  iniciada_em: string;
  finalizada_em: string | null;
  exercicios: ExercicioSessao[];
}

export interface ResumoSessao {
  duracao_min: number;
  series: number;
  volume_kg: number;
}

export interface Pesagem {
  id: number;
  data: string;
  peso_kg: number;
}

export interface ResumoPeso {
  pesagens: Pesagem[];
  /** Média dos últimos 7 dias (ou a última pesagem): o peso do dia oscila com água e sal. */
  atual_kg: number | null;
  /** Data da última pesagem (mesmo quando ela é antiga demais para ser o "atual"). */
  ultima_data: string | null;
  /** Inclinação por semana (regressão); null sem pesagens separadas por uma semana. */
  variacao_semanal_kg: number | null;
  peso_perfil: number;
  /** O peso se afastou do Perfil (e das metas): a tela pergunta se atualiza. */
  atualizar_perfil: boolean;
  /** De onde vêm as metas: atualizar o Perfil recalcula pela fórmula (o ajuste do coach some). */
  origem_metas: "formula" | "profissional" | "coach";
}

export interface GastoReal {
  disponivel: boolean;
  /** Sem dados suficientes: o que falta (pesagens ou dias com refeições completas). */
  motivo?: string;
  gasto_kcal?: number;
  ingestao_media?: number;
  variacao_semanal_kg?: number;
  dias_completos?: number;
  dias?: number;
  pesagens?: number;
  /** O gasto pela fórmula (TMB × fator + treinos), para comparar. */
  formula_kcal?: number;
  /** Incerteza (1 desvio-padrão), da dispersão das pesagens: diminui com mais pesagens. */
  erro_kcal?: number;
}

export interface EvolucaoForca {
  exercicio_id: string;
  nome: string;
  unidade: "kg" | "reps";
  semanas: { semana: string; valor: number; carga_kg: number | null; reps: number }[];
  inicio: number;
  atual: number;
  variacao: number;
}

export interface ProgressoTreino {
  /** Carga estimada para 1 repetição (melhor série da semana); peso corporal em repetições. */
  forca: EvolucaoForca[];
  corrida: {
    semanas: { semana: string; corridas: number; minutos: number; ritmo_min_km: number | null }[];
    progressao: { semana: number; faltam: number; concluida: boolean } | null;
    total_semanas_progressao: number;
  };
}

export interface DiaModeloResumo {
  nome: string;
  /** Dias da semana em que vale ("segunda", "quarta"...). */
  dias: string[];
  kcal: number;
  proteina_g: number;
  carbo_g: number;
  gordura_g: number;
  /** Cada item já em texto: "Arroz, tipo 1, cozido · 150 g". `obs`: substituições ou orientações.
   * `opcoes`: a padrão e as alternativas da dieta (kcal e proteína da dieta, quando ela traz). */
  refeicoes: {
    nome: string;
    itens: string[];
    obs?: string | null;
    kcal?: number;
    proteina_g?: number;
    opcoes?: { nome: string; itens: string[]; kcal: number; proteina_g: number }[];
  }[];
}

export interface Cardapio {
  versao: number;
  criado_em: string;
  /** coach: montado pelo coach (dentro da meta); profissional: dieta trazida pelo aluno, como prescrita. */
  origem?: "coach" | "profissional";
  modelos: DiaModeloResumo[];
  semana: { dia: string; modelo: string }[];
  /** Esta semana, dia a dia: null no dia normal; modelo null no dia alto (o cardápio não vale). */
  ajustes?: ({ delta: number; modelo: DiaModeloResumo | null } | null)[];
  /** O cardápio com ids e gramas, para editar na tela. */
  edicao?: {
    modelos: { nome: string; refeicoes: (OpcaoEditavel & { alternativas: OpcaoEditavel[] })[] }[];
    alimentos: Record<number, Alimento>;
    meta: { kcal: number; proteina_g: number } | null;
  };
}

/** Depois de uma mudança à mão: o cardápio novo, o dia-modelo que mudou e o que foge da meta ou das restrições. */
export interface CardapioSalvo {
  cardapio: Cardapio;
  modelo: string;
  avisos: string[];
}

/** Uma semana com a meta de cada dia; `delta` é a diferença sobre a normal. */
export interface SemanaAjuste {
  semana: string;
  normal: number;
  dias: { dia: string; data: string; kcal: number; delta: number }[];
  /** Acima de 0, o que ficou sem compensar; abaixo, a semana fica menor que o normal. */
  saldo: number;
}
export interface SemanaIn {
  proxima: boolean;
  extras: { dia: number; kcal: number }[];
}

/** `declarado`: kcal e macros escritos na dieta do profissional, no lugar da conta. */
export interface OpcaoEditavel {
  itens: ItemCardapio[];
  declarado: unknown;
}

export interface ItemCardapio {
  alimento_id: number;
  gramas: number;
}

export interface RefeicaoPlanejada {
  nome: string;
  kcal: number;
  proteina_g: number;
  /** Já há uma refeição registrada hoje com o mesmo nome. */
  feita: boolean;
  /** O aluno avisou que não vai fazer esta refeição hoje. */
  pulada: boolean;
  /** Fora do cardápio (ex.: pizza), combinado com o coach: só valores estimados, sem itens. */
  evento: { kcal: number; proteina_g: number; carbo_g: number; gordura_g: number } | null;
  itens: { alimento_id: number; nome: string; gramas: number }[];
  /** A padrão (a primeira) e as alternativas da dieta, para o aluno escolher a que comeu. */
  opcoes?: { nome: string; kcal: number; proteina_g: number; itens: { alimento_id: number; nome: string; gramas: number }[] }[];
}

/** O que o card "Ajuste de hoje" do coach mostra. */
export interface AjusteDoDia {
  evento: { nome: string; kcal: number } | null;
  no_lugar_de: string | null;
  mudancas: {
    nome: string;
    kcal_antes: number;
    kcal_depois: number;
    itens: { nome: string; antes: number; depois: number }[];
  }[];
  meta: number;
  total: number;
  passa: number;
}

/** O dia-modelo do cardápio para hoje (data local do app). */
export interface PlanejadoHoje {
  /** As porções de hoje foram ajustadas com o coach. */
  ajuste: { evento: string | null; no_lugar_de: string | null } | null;
  /** Havia um ajuste, mas o cardápio mudou depois e ele deixou de valer. */
  ajuste_caiu: boolean;
  data: string;
  dia: string;
  modelo: string;
  kcal: number;
  proteina_g: number;
  refeicoes: RefeicaoPlanejada[];
}

export interface ItemCompra {
  alimento_id: number;
  nome: string;
  gramas: number;
  /** Já formatada: "1,2 kg", "700 g", "14 un". */
  quantidade: string;
  /** Nomes no cardápio quando a compra é a forma crua (["Arroz, tipo 1, cozido"]). */
  de: string[];
  comprado: boolean;
  /** Marcado antes de o cardápio aumentar o item: quanto já foi comprado ("1,2 kg"). */
  ja_comprado: string | null;
}

export interface ListaCompras {
  /** Segunda-feira da semana (ISO). */
  semana: string;
  versao_cardapio: number;
  grupos: { categoria: string; itens: ItemCompra[] }[];
}

export interface SessaoFeita {
  id: number;
  tipo: "musculacao" | "corrida" | "cardio" | "atividade";
  data: string;
  nome: string;
  plano_dia: number | null;
  local: string | null;
  series: number;
  /** Musculação registrada depois, sem as cargas: conta como feita (e anda a fila). */
  sem_detalhes?: number;
  duracao_min?: number | null;
  distancia_km?: number | null;
  esforco?: number | null;
  fc_media?: number | null;
  modalidade?: string | null;
  intensidade?: AtividadeDia["intensidade"] | null;
}

export type EventoProgressao = "avancou" | "repetiu" | "concluiu" | null;

export interface CorridaRegistrada {
  sessao: SessaoFeita;
  /** null quando o plano não tem corrida da progressão (nada a avançar). */
  progressao: { semana: number; evento: EventoProgressao; faltam: number } | null;
}

export interface CorridaIn {
  duracao_min: number;
  esforco: number;
  distancia_km?: number;
  fc_media?: number;
  plano_dia?: number;
  /** A data do aparelho (AAAA-MM-DD): o servidor aceita até 1 dia à frente de Brasília. */
  data?: string;
}

export type TipoMemoria = "restricao" | "condicao" | "gosto";

/** O que o coach sabe do aluno entre conversas. */
export interface Memoria {
  id: number;
  tipo: TipoMemoria;
  texto: string;
  origem: "coach" | "aluno";
  criado_em: string;
}

/** A conexão caiu antes da resposta (rede, app em segundo plano): o servidor pode ter terminado mesmo assim. */
export class ConexaoPerdida extends Error {
  constructor() {
    super("conexão perdida");
  }
}

/** Lê um corpo SSE: chama `aoEvento(tipo, dado)` para cada evento; comentários (`: vivo`) são ignorados. */
async function lerEventos(
  resp: Response,
  aoEvento: (tipo: string, dado: unknown) => void,
  aoSinal?: () => void,
  sinal?: AbortSignal,
): Promise<void> {
  const leitor = resp.body?.getReader();
  // Abortar depois de a resposta começar: cancela a leitura explicitamente (o iOS pode deixar o read pendurado).
  sinal?.addEventListener("abort", () => void leitor?.cancel().catch(() => undefined), { once: true });
  const decodificador = new TextDecoder();
  let resto = "";
  const processar = (bloco: string) => {
    let tipo = "message";
    const dados: string[] = [];
    for (const linha of bloco.split("\n")) {
      if (linha.startsWith("event: ")) tipo = linha.slice(7);
      else if (linha.startsWith("data: ")) dados.push(linha.slice(6));
    }
    if (dados.length) aoEvento(tipo, JSON.parse(dados.join("\n")));
  };
  if (!leitor) {
    (await resp.text()).split("\n\n").forEach(processar);
    return;
  }
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    aoSinal?.();
    resto += decodificador.decode(value, { stream: true });
    const blocos = resto.split("\n\n");
    resto = blocos.pop() ?? "";
    blocos.forEach(processar);
  }
  if (resto.trim()) processar(resto);
}

export class ApiError extends Error {
  readonly status: number;
  readonly detail: unknown;
  /** Para 422: campo do corpo → primeira mensagem de erro. */
  readonly campos: Record<string, string>;

  constructor(status: number, detail: unknown) {
    super(typeof detail === "string" ? detail : `HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
    this.campos = status === 422 ? extrairCampos(detail) : {};
  }
}

/** Lançado depois de redirecionar (401/409); quem chamou só precisa parar. */
export class Redirecionado extends Error {
  readonly para: string;
  constructor(para: string) {
    super(`redirecionado para ${para}`);
    this.name = "Redirecionado";
    this.para = para;
  }
}

type Navegar = (para: string) => void;

let navegar: Navegar = (para) => {
  if (window.location.pathname !== para) window.location.assign(para);
};

/** O app registra o `navigate` do react-router para redirecionar sem recarregar. */
export function definirNavegacao(fn: Navegar): void {
  navegar = fn;
}

function extrairCampos(detail: unknown): Record<string, string> {
  const campos: Record<string, string> = {};
  if (!Array.isArray(detail)) return campos;
  for (const erro of detail) {
    if (!erro || typeof erro !== "object") continue;
    const { loc, msg, type, ctx } = erro as { loc?: unknown; msg?: unknown; type?: unknown; ctx?: unknown };
    if (!Array.isArray(loc) || typeof msg !== "string") continue;
    const campo = String(loc[loc.length - 1] ?? "");
    if (campo && !(campo in campos)) campos[campo] = traduzir(msg, type, ctx);
  }
  return campos;
}

/** Mensagens do pydantic em pt-BR; tipo desconhecido fica com a mensagem original. */
function traduzir(msg: string, type: unknown, ctx: unknown): string {
  const c = (ctx && typeof ctx === "object" ? ctx : {}) as Record<string, unknown>;
  switch (type) {
    case "greater_than_equal":
      return `mínimo ${String(c.ge)}`;
    case "greater_than":
      return `maior que ${String(c.gt)}`;
    case "missing":
      return "obrigatório";
    case "int_from_float":
    case "int_parsing":
      return "use um número inteiro";
    case "less_than_equal":
      return `máximo ${String(c.le)}`;
    case "string_too_short":
      return "muito curto";
    case "literal_error":
      return "opção inválida";
    case "value_error":
      return msg.replace(/^Value error, /, "");
    default:
      return msg;
  }
}

interface Opcoes {
  /** No login, 401 é "senha errada", não "sessão expirada". */
  sem401Redirect?: boolean;
}

/**
 * POST ao coach recebendo os passos em tempo real. Sem stream (ex.: erro antes de começar), lê o JSON.
 * Conexão que cai antes do fim vira `ConexaoPerdida`: a resposta pode ser recuperada pelo histórico.
 */
async function coachStream(
  url: string,
  init: { headers?: Record<string, string>; body: BodyInit },
  opcoes: { aoPasso?: (ferramenta: string) => void; aoSinal?: () => void; sinal?: AbortSignal },
): Promise<RespostaCoach> {
  const { aoPasso, aoSinal, sinal } = opcoes;
  let resp: Response;
  try {
    resp = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: { ...init.headers, Accept: "text/event-stream" },
      body: init.body,
      signal: sinal,
    });
  } catch {
    throw new ConexaoPerdida();
  }
  aoSinal?.();
  if (!resp.ok || !(resp.headers.get("content-type") ?? "").includes("text/event-stream"))
    return lerResposta<RespostaCoach>(resp);
  let fim: RespostaCoach | null = null;
  let erro: ApiError | null = null;
  try {
    await lerEventos(resp, (tipo, dado) => {
      if (tipo === "passo") aoPasso?.((dado as { ferramenta: string }).ferramenta);
      else if (tipo === "fim") fim = dado as RespostaCoach;
      else if (tipo === "erro") {
        const { status, detail } = dado as { status: number; detail: unknown };
        erro = new ApiError(status, detail);
      }
    }, aoSinal, sinal);
  } catch {
    throw new ConexaoPerdida();
  }
  if (erro) throw erro;
  if (!fim) throw new ConexaoPerdida();
  return fim;
}

async function request<T>(
  method: string,
  caminho: string,
  corpo?: unknown,
  opcoes: Opcoes = {},
): Promise<T> {
  const init: RequestInit = { method, credentials: "include", headers: {} };
  if (corpo instanceof FormData) {
    // O navegador monta o Content-Type com o boundary do multipart.
    init.body = corpo;
  } else if (corpo !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(corpo);
  }
  const resp = await fetch(`/api${caminho}`, init);
  return lerResposta<T>(resp, opcoes);
}

async function lerResposta<T>(resp: Response, opcoes: Opcoes = {}): Promise<T> {
  if (resp.status === 204) return undefined as T;

  let dados: unknown = null;
  const texto = await resp.text();
  if (texto) {
    try {
      dados = JSON.parse(texto);
    } catch {
      dados = texto;
    }
  }

  if (resp.ok) return dados as T;

  const detail =
    dados && typeof dados === "object" && "detail" in dados
      ? (dados as { detail: unknown }).detail
      : dados;

  if (resp.status === 401 && !opcoes.sem401Redirect) {
    navegar("/entrar");
    throw new Redirecionado("/entrar");
  }
  if (resp.status === 409 && detail === "perfil_incompleto") {
    navegar("/perfil");
    throw new Redirecionado("/perfil");
  }
  throw new ApiError(resp.status, detail);
}

export const api = {
  signup: (email: string, senha: string, convite: string) =>
    request<unknown>("POST", "/auth/signup", { email, senha, convite }, { sem401Redirect: true }),
  login: (email: string, senha: string) =>
    request<unknown>("POST", "/auth/login", { email, senha }, { sem401Redirect: true }),
  logout: () => request<void>("POST", "/auth/logout"),
  me: () => request<Me>("GET", "/me"),
  /** Para o guarda de entrada: 401 aqui significa "visitante", não "sessão expirada". */
  meSemRedirecionar: () => request<Me>("GET", "/me", undefined, { sem401Redirect: true }),
  /** `null` quando ainda não há perfil (404). */
  async getPerfil(): Promise<{ perfil: Perfil; metas: Metas | null } | null> {
    try {
      const dados = await request<PerfilComMetas | Perfil>("GET", "/perfil");
      // O contrato só fixa 200/404; aceita `{perfil, metas}` ou o perfil puro.
      if (dados && "perfil" in dados) return dados;
      return { perfil: dados, metas: null };
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  },
  putPerfil: (perfil: Perfil) => request<PerfilComMetas>("PUT", "/perfil", perfil),
  hoje: () => request<Hoje>("GET", "/hoje"),
  addRefeicao: (r: RefeicaoIn) => request<unknown>("POST", "/refeicoes", r),
  addAgua: (ml: number) => request<{ id: number }>("POST", "/agua", { ml }),
  /** Desfaz um registro de água (ex.: digitou 3300 no lugar de 330). */
  desfazerAgua: (id: number) => request<unknown>("DELETE", `/agua/${id}`),
  buscarAlimentos: (q: string) => request<Alimento[]>("GET", `/alimentos?q=${encodeURIComponent(q)}`),
  meusAlimentos: () => request<AlimentoProprio[]>("GET", "/alimentos/meus"),
  criarAlimento: (a: AlimentoProprioIn) => request<AlimentoProprio & { avisos: string[] }>("POST", "/alimentos/meus", a),
  corrigirAlimento: (id: number, a: AlimentoProprioIn) =>
    request<AlimentoProprio & { avisos: string[] }>("PUT", `/alimentos/meus/${id}`, a),
  apagarAlimento: (id: number) => request<unknown>("DELETE", `/alimentos/meus/${id}`),
  addRefeicaoTaco: (r: RefeicaoTacoIn) => request<unknown>("POST", "/refeicoes", r),
  /** A refeição registrada, para corrigir (alimentos por 100 g). */
  refeicao: (id: number) =>
    request<{ nome: string; itens: { alimento: Alimento; gramas: number }[] }>("GET", `/refeicoes/${id}`),
  corrigirRefeicao: (id: number, r: RefeicaoIn | RefeicaoTacoIn) => request<unknown>("PUT", `/refeicoes/${id}`, r),
  apagarRefeicao: (id: number) => request<unknown>("DELETE", `/refeicoes/${id}`),
  diagnostico: () => request<Diagnostico>("GET", "/diagnostico"),
  /**
   * Envia ao coach recebendo os passos em tempo real (`aoPasso` com o nome de cada ferramenta).
   * Conexão que cai antes do fim vira `ConexaoPerdida`: a resposta pode ser recuperada pelo histórico.
   */
  async coachEnviar(
    mensagem: string,
    foto?: File | Blob | null,
    threadId?: string | null,
    opcoes: {
      aoPasso?: (ferramenta: string) => void;
      /** Chamado a cada pedaço recebido (inclui as batidas de 15 s): mostra que a conexão está viva. */
      aoSinal?: () => void;
      sinal?: AbortSignal;
    } = {},
  ): Promise<RespostaCoach> {
    const { aoPasso, aoSinal, sinal } = opcoes;
    const corpo = new FormData();
    corpo.append("mensagem", mensagem);
    if (foto) corpo.append("foto", foto, foto instanceof File ? foto.name : "foto.jpg");
    if (threadId) corpo.append("thread_id", threadId);
    return coachStream("/api/coach", { body: corpo }, { aoPasso, aoSinal, sinal });
  },
  /** Aprovar ou recusar pelo mesmo stream das mensagens: depois da decisão o coach pode demorar (reler o plano,
   * reescrever), e o iPhone derruba uma requisição muda por ~60 s. As batidas mantêm a conexão viva. */
  coachDecidir: (
    threadId: string,
    aprovar: boolean,
    motivo?: string,
    opcoes: { aoPasso?: (ferramenta: string) => void; aoSinal?: () => void; sinal?: AbortSignal } = {},
  ) =>
    coachStream(
      `/api/coach/${encodeURIComponent(threadId)}/decisao`,
      {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(motivo?.trim() ? { aprovar, motivo: motivo.trim() } : { aprovar }),
      },
      opcoes,
    ),
  memorias: () => request<{ memorias: Memoria[] }>("GET", "/memorias"),
  criarMemoria: (tipo: TipoMemoria, texto: string) => request<Memoria>("POST", "/memorias", { tipo, texto }),
  editarMemoria: (id: number, texto: string) => request<Memoria>("PATCH", `/memorias/${id}`, { texto }),
  apagarMemoria: (id: number) => request<unknown>("DELETE", `/memorias/${id}`),
  /** `null` quando ainda não há plano (404). */
  async plano(): Promise<PlanoTreino | null> {
    try {
      return await request<PlanoTreino>("GET", "/plano");
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  },
  /** Começa o ciclo ou muda a semana dele. */
  irParaSemana: (semana: number) => request<unknown>("PUT", "/ciclo", { semana }),
  encerrarCiclo: () => request<unknown>("DELETE", "/ciclo"),
  /** Muda à mão a musculação de um dia do plano: vira uma versão nova. */
  editarDiaDoPlano: (dia: number, versao_base: number, exercicios: Omit<ExercicioDia, "nome" | "grupo">[]) =>
    request<PlanoTreino>("PUT", `/plano/dias/${dia}/exercicios`, { versao_base, exercicios }),
  /** Recomeçar: tira o plano ativo (a versão fica no histórico). */
  apagarPlano: () => request<unknown>("DELETE", "/plano"),
  registrarTreinoPassado: (corpo: { plano_dia: number; data: string }) =>
    request<{ sessao_id: number; nome: string; data: string; sem_detalhes: boolean; series: number }>(
      "POST",
      "/sessoes/passada",
      corpo,
    ),
  iniciarSessao: (corpo: { plano_dia?: number; local?: string }) =>
    request<SessaoTreino>("POST", "/sessoes", corpo),
  /** `null` quando não há sessão aberta (404). */
  async sessaoAberta(): Promise<SessaoTreino | null> {
    try {
      return await request<SessaoTreino>("GET", "/sessoes/aberta");
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  },
  sessao: (id: number) => request<SessaoTreino>("GET", `/sessoes/${id}`),
  sessoesFeitas: (de: string, ate: string) =>
    request<SessaoFeita[]>("GET", `/sessoes?de=${encodeURIComponent(de)}&ate=${encodeURIComponent(ate)}`),
  marcarSerie: (id: number, corpo: { ordem_exercicio: number; ordem: number; carga_kg: number | null; reps: number; tipo: TipoSerie }) =>
    request<SessaoTreino>("PUT", `/sessoes/${id}/series`, corpo),
  desmarcarSerie: (id: number, ordemExercicio: number, ordem: number) =>
    request<SessaoTreino>("DELETE", `/sessoes/${id}/series/${ordemExercicio}/${ordem}`),
  mudarLocal: (id: number, local: string | null) => request<SessaoTreino>("PATCH", `/sessoes/${id}`, { local }),
  acrescentarExercicio: (id: number, exercicioId: string) =>
    request<SessaoTreino>("POST", `/sessoes/${id}/exercicios`, { exercicio_id: exercicioId }),
  trocarExercicio: (id: number, ordem: number, exercicioId: string) =>
    request<SessaoTreino>("PUT", `/sessoes/${id}/exercicios/${ordem}`, { exercicio_id: exercicioId }),
  /** Tira uma linha do exercício só nesta sessão; as de baixo sobem. */
  tirarSerie: (id: number, e: ExercicioSessao, ordem: number) =>
    request<SessaoTreino>("POST", `/sessoes/${id}/exercicios/${e.ordem}/tirar-serie`, {
      ordem,
      planejadas: e.series_planejadas,
      feitas: e.feitas.map((f) => f.ordem),
    }),
  /** Descanso do exercício só nesta sessão (o plano não muda). */
  mudarDescanso: (id: number, ordem: number, descanso_s: number) =>
    request<SessaoTreino>("PATCH", `/sessoes/${id}/exercicios/${ordem}`, { descanso_s }),
  /** Sessão aberta pelo coach: o relógio passa a contar agora (se ainda não há série marcada). */
  comecarSessao: (id: number) => request<SessaoTreino>("POST", `/sessoes/${id}/comecar`),
  finalizarSessao: (id: number) => request<ResumoSessao>("POST", `/sessoes/${id}/finalizar`),
  descartarSessao: (id: number) => request<unknown>("DELETE", `/sessoes/${id}`),
  registrarCorrida: (corpo: CorridaIn) => request<CorridaRegistrada>("POST", "/corridas", corpo),
  /** Zonas Z1–Z5 do teste de corrida mais recente; null sem teste. */
  async zonasCorrida(): Promise<ZonasCorrida | null> {
    try {
      return await request<ZonasCorrida>("GET", "/corrida/zonas");
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  },
  lembreteAgua: () => request<LembreteAgua>("GET", "/agua/lembrete"),
  salvarLembreteAgua: (corpo: LembreteAgua) => request<LembreteAgua>("PUT", "/agua/lembrete", corpo),
  /** Conta da Geral ligada a este aluno; 404 quando a ligação não existe neste servidor. */
  geral: () => request<{ apelido: string | null }>("GET", "/geral"),
  ligarGeral: () => request<{ url: string }>("POST", "/geral/ligar"),
  desligarGeral: () => request<void>("DELETE", "/geral"),
  suplementos: () => request<Suplemento[]>("GET", "/suplementos"),
  salvarSuplemento: (corpo: SuplementoIn) => request<Suplemento>("POST", "/suplementos", corpo),
  removerSuplemento: (id: number) => request<void>("DELETE", `/suplementos/${id}`),
  dosesHoje: () => request<DoseSuplemento[]>("GET", "/suplementos/hoje"),
  marcarDose: (id: number, horario: string) => request<{ id: number }>("POST", `/suplementos/${id}/tomado`, { horario }),
  desmarcarDose: (tomadoId: number) => request<void>("DELETE", `/suplementos/tomado/${tomadoId}`),
  zonasCiclismo: () => request<ZonasCiclismo>("GET", "/ciclismo/zonas"),
  registrarTesteCiclismo: (corpo: { potencia_20min_w: number } | { ftp_w: number }) =>
    request<unknown>("POST", "/ciclismo/testes", corpo),
  registrarTesteCorrida: (corpo: { distancia_m: number; tempo_s: number; fc_media: number | null }) =>
    request<{ id: number; data: string }>("POST", "/corrida/testes", corpo),
  registrarCardio: (corpo: {
    modalidade: CardioDia["modalidade"];
    duracao_min: number;
    plano_dia?: number;
    data?: string;
  }) =>
    request<{ sessao: SessaoFeita }>("POST", "/cardios", corpo),
  registrarAtividade: (corpo: {
    nome: string;
    duracao_min: number;
    intensidade: AtividadeDia["intensidade"];
    plano_dia?: number;
    data?: string;
  }) => request<{ sessao: SessaoFeita }>("POST", "/atividades", corpo),
  apagarRegistro: (id: number) => request<unknown>("DELETE", `/sessoes/${id}`),
  locais: () => request<string[]>("GET", "/locais"),
  pesos: () => request<ResumoPeso>("GET", "/pesos"),
  gastoReal: () => request<GastoReal>("GET", "/gasto-real"),
  progressoTreino: () => request<ProgressoTreino>("GET", "/progresso/treino"),
  cardapio: () => request<{ cardapio: Cardapio | null }>("GET", "/cardapio"),
  editarRefeicaoDoCardapio: (corpo: {
    versao_base: number;
    modelo: string;
    refeicao: number;
    opcao: number;
    so_no_dia: number | null;
    itens: ItemCardapio[];
  }) => request<CardapioSalvo>("PUT", "/cardapio/refeicao", corpo),
  semanas: () => request<{ hoje: string; atual: SemanaAjuste; proxima: SemanaAjuste }>("GET", "/semana"),
  previaSemana: (s: SemanaIn) => request<SemanaAjuste>("POST", "/semana/previa", s),
  /** Lista vazia desfaz. */
  ajustarSemana: (s: SemanaIn) => request<SemanaAjuste>("PUT", "/semana", s),
  pushChave: () => request<{ chave: string }>("GET", "/push/chave"),
  pushInscrever: (inscricao: PushSubscriptionJSON) => request<void>("POST", "/push/inscricao", inscricao),
  agendarDescanso: (dados: { segundos: number; corpo: string; sessao_id: number }) =>
    request<{ agendado: boolean }>("POST", "/push/descanso", dados),
  cancelarDescanso: () => request<void>("DELETE", "/push/descanso"),
  pushDesinscrever: (endpoint: string) => request<void>("DELETE", "/push/inscricao", { endpoint }),
  /** Sem `versao_base`, é a primeira de um cardápio novo, igual para a semana toda. */
  novaRefeicaoDoCardapio: (corpo: {
    versao_base: number | null;
    modelo: string | null;
    so_no_dia: number | null;
    nome: string;
    itens: ItemCardapio[];
  }) => request<CardapioSalvo>("POST", "/cardapio/refeicao", corpo),
  /** Como o dia fica, na ordem: `de` é a posição que a refeição tinha; a que não vai, sai. */
  organizarRefeicoes: (corpo: {
    versao_base: number;
    modelo: string;
    so_no_dia: number | null;
    refeicoes: { de: number; nome: string }[];
  }) => request<CardapioSalvo>("PUT", "/cardapio/refeicoes", corpo),
  diaIgualA: (versao_base: number, dia: number, modelo: string) =>
    request<CardapioSalvo>("PUT", "/cardapio/dia", { versao_base, dia, modelo }),
  /** Dias das últimas duas semanas com refeições que dá para repetir. */
  diasRegistrados: () => request<{ data: string; refeicoes: string[]; kcal: number }[]>("GET", "/cardapio/dias-registrados"),
  cardapioDoDia: (data: string) => request<CardapioSalvo>("POST", "/cardapio/do-dia", { data }),
  planejadoHoje: () => request<{ hoje: PlanejadoHoje | null }>("GET", "/cardapio/hoje"),
  pularRefeicao: (data: string, indice: number, nome: string, pulada: boolean) =>
    request<{ hoje: PlanejadoHoje | null }>("PUT", "/cardapio/hoje/pulada", { data, indice, nome, pulada }),
  desfazerAjusteDoDia: (data: string) =>
    request<{ hoje: PlanejadoHoje | null }>("DELETE", `/cardapio/hoje/ajuste?data=${data}`),
  compras: () => request<{ lista: ListaCompras | null }>("GET", "/compras"),
  marcarCompra: (alimentoId: number, comprado: boolean) =>
    request<{ alimento_id: number; comprado: boolean }>("PUT", `/compras/${alimentoId}`, { comprado }),
  registrarPeso: (peso_kg: number, data?: string) =>
    request<Pesagem>("POST", "/pesos", data ? { peso_kg, data } : { peso_kg }),
  apagarPeso: (id: number) => request<unknown>("DELETE", `/pesos/${id}`),
  /** Trocas na sessão (academia lotada): mesmo movimento primeiro, depois mesmo grupo; no equipamento do perfil. */
  substitutos: (exercicioId: string) =>
    request<{ id: string; nome: string; grupo: string; tipo: "movimento" | "musculo" }[]>(
      "GET",
      `/exercicios/${encodeURIComponent(exercicioId)}/substitutos`,
    ),
  buscarExercicios: (q: string) =>
    request<{ id: string; nome: string; grupo: string; meu: boolean }[]>("GET", `/exercicios?q=${encodeURIComponent(q)}`),
  meusExercicios: () => request<ExercicioProprio[]>("GET", "/exercicios/meus"),
  criarExercicio: (e: ExercicioProprioIn) => request<ExercicioProprio>("POST", "/exercicios/meus", e),
  corrigirExercicio: (id: string, e: ExercicioProprioIn) =>
    request<ExercicioProprio>("PUT", `/exercicios/meus/${encodeURIComponent(id)}`, e),
  apagarExercicio: (id: string) => request<unknown>("DELETE", `/exercicios/meus/${encodeURIComponent(id)}`),
  coachConversas: () => request<{ conversas: ConversaCoach[] }>("GET", "/coach/conversas"),
  /** `null` quando a thread não existe ou não é do usuário (404): vira conversa nova. */
  async coachHistorico(threadId: string): Promise<RespostaCoach | null> {
    try {
      return await request<RespostaCoach>("GET", `/coach/${encodeURIComponent(threadId)}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  },
};

export const MSG_COTA_COACH = "Você usou todas as mensagens do coach de hoje. Volta amanhã!";
export const MSG_COACH_FORA = "O coach está fora do ar agora. Registre manualmente e tente mais tarde.";

/** Mensagem curta para mostrar ao usuário; `null` se foi só um redirecionamento. */
export function mensagemDeErro(e: unknown): string | null {
  if (e instanceof Redirecionado) return null;
  if (e instanceof ApiError) {
    if (e.status === 429 && e.detail === "cota_do_coach") return MSG_COTA_COACH;
    if (e.status === 503 && e.detail === "coach_indisponivel") return MSG_COACH_FORA;
    if (e.status === 409 && e.detail === "aprovacao_pendente")
      return "Responda o pedido acima (aprovar ou recusar) antes de mandar outra mensagem.";
    if (e.detail === "sessao_aberta") return "Você já tem um treino em andamento. Continue ou finalize ele.";
    if (e.detail === "sessao_finalizada") return "Esse treino já foi finalizado.";
    if (e.detail === "suplemento_inexistente") return "Esse suplemento não está mais na sua rotina.";
    if (e.detail === "dose_inexistente") return "Essa dose já foi desmarcada.";
    if (e.detail === "horario_fora_da_lista") return "Esse horário saiu da rotina do suplemento.";
    if (e.detail === "memoria_repetida") return "Isso já está na lista.";
    if (e.detail === "limite_de_memorias") return "A lista desse tipo está cheia. Apague algo que não vale mais.";
    if (e.detail === "memoria_inexistente") return "Essa memória não existe mais.";
    if (e.detail === "alimento_repetido") return "Você já tem um produto com esse nome. Corrija o que existe ou mude o nome.";
    if (e.detail === "limite_de_alimentos") return "Sua lista de produtos está cheia. Apague algum que não usa mais.";
    if (e.detail === "exercicio_ja_existe") return "Já existe um exercício com esse nome. Procure por ele na busca.";
    if (e.detail === "limite_de_exercicios") return "Sua lista de exercícios está cheia. Apague algum que não usa mais.";
    if (e.detail === "exercicio_inexistente") return "Esse exercício não existe mais.";
    if (e.detail === "cardapio_mudou") return "O cardápio mudou em outro lugar. Feche a edição e abra de novo.";
    if (e.detail === "refeicoes_demais") return "O dia já tem 8 refeições, o máximo. Tire uma antes.";
    if (e.detail === "dia_sem_refeicoes") return "Esse dia não tem mais refeições para repetir. Escolha outro.";
    if (e.detail === "refeicao_inexistente") return "Essa refeição não existe mais.";
    if (e.detail === "alimento_inexistente") return "Um dos alimentos não existe mais. Tire e busque de novo.";
    if (e.detail === "sem_musculacao") return "O plano não tem musculação. Monte um com o coach antes do ciclo.";
    if (e.detail === "ciclo_inexistente") return "Esse ciclo já foi encerrado.";
    if (e.detail === "plano_mudou") return "O plano mudou em outro lugar. Feche a edição e abra de novo.";
    if (e.detail === "exercicios_demais") return "O treino já tem exercícios demais. Termine ou tire algum.";
    if (e.status === 422) return typeof e.detail === "string" ? e.detail : "Confira os campos.";
    if (e.status === 429) return "Muitas tentativas. Espere alguns minutos.";
    if (e.status >= 500) return "O servidor tropeçou. Tente de novo.";
    return typeof e.detail === "string" ? e.detail : e.message;
  }
  return "Sem conexão com o servidor.";
}
