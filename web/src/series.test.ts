import { describe, expect, it } from "vitest";
import type { ExercicioSessao, TipoSerie } from "./api";
import { SEM_MUDANCA, anteriorDe, descansoAntesDe, proximaSerie, rotuloDe, tiposDe } from "./series";

const ex = (ordem: number, extra: Partial<ExercicioSessao> = {}): ExercicioSessao => ({
  ordem,
  exercicio_id: `ex${ordem}`,
  nome: `Ex ${ordem}`,
  series_planejadas: 2,
  reps_min: 8,
  reps_max: 12,
  descanso_s: 60 + ordem,
  tecnica: null,
  biset: false,
  feitas: [],
  ultima: null,
  ...extra,
});
const sem = () => SEM_MUDANCA;

/** Faz o treino inteiro seguindo a próxima série e devolve o roteiro: exercício.linha e o descanso depois dela. */
function roteiro(exercicios: ExercicioSessao[]) {
  const passos: string[] = [];
  let atual: number | null = null;
  for (let p = proximaSerie(exercicios, atual, sem); p; ) {
    const { e, ordem, tipo } = p;
    e.feitas.push({ ordem, carga_kg: 10, reps: 10, tipo });
    atual = e.ordem;
    p = proximaSerie(exercicios, atual, sem);
    passos.push(`${e.ordem}.${ordem}>${p ? descansoAntesDe(exercicios, e, p) : "fim"}`);
  }
  return passos;
}

describe("ordem das séries e descanso", () => {
  it("sem técnica, um exercício de cada vez", () => {
    expect(roteiro([ex(0), ex(1)])).toEqual(["0.0>60", "0.1>60", "1.0>61", "1.1>fim"]);
  });
  it("biset alterna sem descanso e descansa no fim da volta; séries que sobram seguem sozinhas", () => {
    expect(roteiro([ex(0, { biset: true, series_planejadas: 3 }), ex(1)])).toEqual([
      "0.0>0", "1.0>61", "0.1>0", "1.1>61", "0.2>fim",
    ]);
  });
  it("quem entrou no lugar de outro no meio do biset continua da volta em que ele estava", () => {
    const feita = { ordem: 0, carga_kg: 10, reps: 10, tipo: "normal" as const };
    const a = ex(0, { biset: true, series_planejadas: 3, feitas: [feita] });
    const trocado = ex(1, { biset: true, series_planejadas: 1, feitas: [feita] });
    expect(roteiro([a, trocado, ex(2, { volta: 1 })])).toEqual(["0.1>0", "2.0>62", "0.2>0", "2.1>fim"]);
  });
  it("drop vem colado na última série, também dentro do biset; rest-pause pausa 15 s", () => {
    expect(roteiro([ex(0, { biset: true, tecnica: "drop_set" }), ex(1, { tecnica: "rest_pause" })])).toEqual([
      "0.0>0", "1.0>61", "0.1>0", "0.2>0", "1.1>15", "1.2>fim",
    ]);
  });
});

describe("linhas", () => {
  it("a técnica marca só a última série e o número conta só as de trabalho", () => {
    const tipos: TipoSerie[] = tiposDe(ex(0, { tecnica: "drop_set" }), { extras: 0, tipos: { 0: "aquecimento" } });
    expect(tipos).toEqual(["aquecimento", "normal", "drop"]);
    expect(tipos.map((_, i) => rotuloDe(tipos, i))).toEqual(["A", "1", "D"]);
    expect(tiposDe(ex(0, { tecnica: "falha" }))).toEqual(["normal", "falha"]);
  });
  it("o aquecimento da última vez não vira a carga da primeira série de hoje", () => {
    const e = ex(0, {
      ultima: {
        data: "2026-12-01",
        local: null,
        series: [
          { carga_kg: 20, reps: 12, tipo: "aquecimento" },
          { carga_kg: 60, reps: 8, tipo: "normal" },
        ],
      },
    });
    expect(anteriorDe(e, tiposDe(e), 0).igual?.carga_kg).toBe(60);
    expect(anteriorDe(e, tiposDe(e), 1)).toMatchObject({ igual: undefined, ultimaDoTipo: { carga_kg: 60 } });
  });
});
