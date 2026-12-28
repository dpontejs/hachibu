import type { ExercicioSessao, TipoSerie } from "./api";

/** O que o aluno mudou nas linhas de um exercício e ainda não tem ✓: linhas a mais e tipo trocado. */
export interface Linhas {
  extras: number;
  tipos: Record<number, TipoSerie>;
}
export const SEM_MUDANCA: Linhas = { extras: 0, tipos: {} };

export const TIPOS: Record<TipoSerie, { letra: string; nome: string; explica: string }> = {
  normal: { letra: "1", nome: "Normal", explica: "conta no volume e no progresso" },
  aquecimento: { letra: "A", nome: "Aquecimento", explica: "não conta no volume" },
  drop: { letra: "D", nome: "Drop set", explica: "baixa a carga e segue sem descanso" },
  rest_pause: { letra: "R", nome: "Rest-pause", explica: "15 s de pausa, mesma carga" },
  falha: { letra: "F", nome: "Falha", explica: "até não sair mais nenhuma" },
};
export const PAUSA_REST_PAUSE = 15;

/** Drop e rest-pause continuam a série de cima: não são uma série a mais. */
export const continua = (t: TipoSerie) => t === "drop" || t === "rest_pause";
/** As que contam como série no resumo do treino. */
export const deTrabalho = (t: TipoSerie) => t === "normal" || t === "falha";
/** Normal e falha se comparam entre si; aquecimento, queda e rest-pause, só com o mesmo tipo. */
const classe = (t: TipoSerie) => (t === "falha" ? "normal" : t);

/** As linhas que o plano pede: as séries e, no drop e no rest-pause, a que continua a última. */
export const linhasDoPlano = (e: ExercicioSessao) =>
  e.series_planejadas + (e.tecnica === "drop_set" || e.tecnica === "rest_pause" ? 1 : 0);

/** Tirou a linha `ordem`: o que estava guardado por posição sobe junto. */
export const semLinha = <T,>(porOrdem: Record<number, T>, ordem: number): Record<number, T> =>
  Object.fromEntries(
    Object.entries(porOrdem)
      .map(([i, v]) => [Number(i), v] as const)
      .filter(([i]) => i !== ordem)
      .map(([i, v]) => [i > ordem ? i - 1 : i, v]),
  );

/** O tipo de cada linha: o da série feita, senão o que o aluno escolheu, senão o que a técnica do plano pede. */
export function tiposDe(e: ExercicioSessao, l: Linhas = SEM_MUDANCA): TipoSerie[] {
  const daTecnica: TipoSerie | null =
    e.tecnica === "drop_set" ? "drop" : e.tecnica === "rest_pause" ? "rest_pause" : null;
  const n = Math.max(linhasDoPlano(e) + l.extras, ...e.feitas.map((f) => f.ordem + 1));
  return Array.from({ length: n }, (_, i) => {
    const doPlano =
      daTecnica && i === e.series_planejadas ? daTecnica
      : e.tecnica === "falha" && i === e.series_planejadas - 1 ? "falha"
      : "normal";
    return e.feitas.find((f) => f.ordem === i)?.tipo ?? l.tipos[i] ?? doPlano;
  });
}

/** O que vai no lugar do número: a letra do tipo, ou a posição entre as séries de trabalho. */
export const rotuloDe = (tipos: TipoSerie[], ordem: number) =>
  tipos[ordem] === "normal"
    ? String(tipos.slice(0, ordem + 1).filter(deTrabalho).length)
    : TIPOS[tipos[ordem]].letra;

/** A série da última vez que corresponde a esta: a mesma posição entre as do mesmo tipo (o aquecimento de um dia não
 * vira a carga da primeira série do outro). */
export function anteriorDe(e: ExercicioSessao, tipos: TipoSerie[], ordem: number) {
  const c = classe(tipos[ordem]);
  const mesmas = (e.ultima?.series ?? []).filter((s) => classe(s.tipo ?? "normal") === c);
  const posicao = tipos.slice(0, ordem).filter((t) => classe(t) === c).length;
  return { igual: mesmas[posicao], ultimaDoTipo: mesmas.at(-1) };
}

/** O quanto deixar sobrar ao parar a série, em palavras. */
export const textoReserva = (rir: number, tecnica?: string | null) =>
  // Com a última série até a falha, a reserva vale para as anteriores.
  (tecnica === "falha" ? "nas outras séries, " : "") +
  (rir === 0 ? "vá até a última que sair limpa" : `pare com ${rir} na reserva`);

/** Exercícios em sequência ligados por biset (um sozinho é um grupo de um). */
export function gruposDe(exercicios: ExercicioSessao[]): ExercicioSessao[][] {
  const grupos: ExercicioSessao[][] = [];
  exercicios.forEach((e, i) => {
    if (i > 0 && exercicios[i - 1].biset) grupos[grupos.length - 1].push(e);
    else grupos.push([e]);
  });
  return grupos;
}

export interface Proxima {
  e: ExercicioSessao;
  ordem: number;
  tipo: TipoSerie;
}
type LinhasDe = (e: ExercicioSessao) => Linhas;

/** A primeira linha sem ✓ do grupo, na ordem em que se faz: uma série de cada exercício por volta, e a queda ou o
 * rest-pause colado na série que ele continua. */
function livreNoGrupo(grupo: ExercicioSessao[], linhasDe: LinhasDe): Proxima | null {
  const blocos = grupo.map((e) => {
    const porVolta: Proxima[][] = Array.from({ length: e.volta ?? 0 }, () => []);
    tiposDe(e, linhasDe(e)).forEach((tipo, ordem) => {
      if (continua(tipo) && ordem > 0) porVolta[porVolta.length - 1].push({ e, ordem, tipo });
      else porVolta.push([{ e, ordem, tipo }]);
    });
    return porVolta;
  });
  const voltas = Math.max(...blocos.map((b) => b.length));
  for (let v = 0; v < voltas; v++)
    for (const b of blocos)
      for (const p of b[v] ?? []) if (!p.e.feitas.some((f) => f.ordem === p.ordem)) return p;
  return null;
}

/** A próxima série: do grupo do exercício marcado por último (`atual`), senão de um já começado, senão do primeiro
 * que falta. */
export function proximaSerie(exercicios: ExercicioSessao[], atual: number | null, linhasDe: LinhasDe): Proxima | null {
  const faltam = gruposDe(exercicios)
    .map((g) => ({ g, livre: livreNoGrupo(g, linhasDe) }))
    .filter((x) => x.livre !== null);
  const escolhido =
    faltam.find((x) => x.g.some((e) => e.ordem === atual)) ??
    faltam.find((x) => x.g.some((e) => e.feitas.length > 0)) ??
    faltam[0];
  return escolhido?.livre ?? null;
}

/** Segundos de descanso entre a série marcada em `feito` e a próxima: 0 no drop e entre os exercícios do biset, 15 no
 * rest-pause; ao fechar a volta do biset, vale o descanso do último exercício dele. */
export function descansoAntesDe(exercicios: ExercicioSessao[], feito: ExercicioSessao, p: Proxima | null): number {
  const grupo = gruposDe(exercicios).find((g) => g.some((e) => e.ordem === feito.ordem)) ?? [feito];
  if (p && p.e.ordem === feito.ordem && p.tipo === "drop") return 0;
  if (p && p.e.ordem === feito.ordem && p.tipo === "rest_pause") return PAUSA_REST_PAUSE;
  if (p && p.e.ordem > feito.ordem && grupo.some((e) => e.ordem === p.e.ordem)) return 0;
  return grupo[grupo.length - 1].descanso_s;
}
