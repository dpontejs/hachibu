import { describe, expect, it } from "vitest";
import { lerHorarios } from "./SuplementosPerfil";

describe("lerHorarios", () => {
  it("aceita os jeitos comuns de escrever", () => {
    expect(lerHorarios("8:00, 21:30")).toEqual(["08:00", "21:30"]);
    expect(lerHorarios("8h; 8h30")).toEqual(["08:00", "08:30"]);
    expect(lerHorarios("21")).toEqual(["21:00"]);
  });

  it("recusa horário impossível e não separa por espaço sem avisar", () => {
    expect(lerHorarios("24:00")).toBeNull();
    expect(lerHorarios("8:60")).toBeNull();
    expect(lerHorarios("8 30")).toBeNull();
    expect(lerHorarios("")).toBeNull();
  });
});
