import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import Aprovacao from "../coach/Aprovacao";
import Treino from "../pages/Treino";

const json = (body: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const vazio = { exercicios: [], corrida: null };
const ex = (id: string, nome: string) => ({
  exercicio_id: id, nome, grupo: "peito", series: 3, reps_min: 6, reps_max: 8, descanso_s: 90, tecnica: null, biset: false,
});
const DIAS = Array.from({ length: 7 }, (_, dia) =>
  dia === 0 ? { dia, nome: "Superior", exercicios: [ex("supino_reto", "Supino reto"), ex("prancha", "Prancha")], corrida: null }
  : { dia, nome: "Descanso", ...vazio });
const NA_SEMANA_6 = {
  concluido: false, semana: 6, bloco: 2, nome: "Progressão", leve: false, treinos: 4, treinos_feitos: 2,
  dias: DIAS.map((d) => (d.dia === 0 ? [{ series: 4, tecnica: null, rir: 1 }, { series: 3, tecnica: null, rir: null }] : [])),
};

/** O servidor devolve o ciclo que o último pedido deixou. */
function servidor(ciclo: unknown, depois: unknown = ciclo) {
  const chamadas: { url: string; method: string; body?: unknown }[] = [];
  let atual = ciclo;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      if (method !== "GET") chamadas.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (u === "/api/ciclo") {
        atual = depois;
        return json(null, 204);
      }
      if (u === "/api/plano")
        return json({
          versao: 1, origem: "coach", criado_em: "", semana_corrida: 1, dias: DIAS, avisos: [], tem_condicoes: false,
          fila: { proximo: 0, depois: 0, feito_hoje: null, feitas_na_volta: [], alerta: null }, ciclo: atual,
        });
      if (u.startsWith("/api/sessoes?")) return json([]);
      return json({ detail: "Not Found" }, 404);
    }),
  );
  return chamadas;
}

const abrir = () => {
  render(
    <MemoryRouter initialEntries={["/treino/musculacao"]}>
      <Routes>
        <Route path="/treino/:aba" element={<Treino />} />
      </Routes>
    </MemoryRouter>,
  );
  return userEvent.setup();
};

describe("Ciclo de treino", () => {
  it("mostra a semana e as séries ajustadas, e a edição continua no plano base", async () => {
    servidor(NA_SEMANA_6);
    const user = abrir();
    const ciclo = await screen.findByRole("region", { name: "Ciclo de treino" });
    expect(ciclo).toHaveTextContent("BLOCO 2 · PROGRESSÃO");
    expect(ciclo).toHaveTextContent("Semana 6 de 12 · 2 de 4 treinos");
    expect(screen.getByText("Supino reto").closest("li")).toHaveTextContent("4 × 6–8 · 90 spare com 1 na reserva");
    expect(screen.getByText("Prancha").closest("li")).not.toHaveTextContent(/reserva/);
    await user.click(screen.getByRole("button", { name: "Editar Superior" }));
    expect(screen.getAllByLabelText("Séries")[0]).toHaveValue("3");
    expect(screen.getByText(/o ciclo ajusta as séries por cima/i)).toBeInTheDocument();
  });

  it("começa pelo convite", async () => {
    const chamadas = servidor(null, { ...NA_SEMANA_6, semana: 1, bloco: 1, nome: "Base técnica" });
    const user = abrir();
    await user.click(await screen.findByText("começar um ciclo de 12 semanas"));
    await user.click(screen.getByRole("button", { name: "Começar ciclo" }));
    expect(await screen.findByRole("region", { name: "Ciclo de treino" })).toHaveTextContent("Semana 1 de 12");
    expect(chamadas).toEqual([{ url: "/api/ciclo", method: "PUT", body: { semana: 1 } }]);
    await waitFor(() => expect(screen.getByRole("region", { name: "Ciclo de treino" })).toHaveFocus());
  });

  it("antecipa e pula a semana leve, e encerra, sempre perguntando", async () => {
    const leve = { ...NA_SEMANA_6, semana: 8, leve: true };
    const chamadas = servidor(NA_SEMANA_6, leve);
    const confirmar = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    const user = abrir();
    await user.click(await screen.findByRole("button", { name: "antecipar a semana leve" }));
    expect(chamadas).toEqual([]);
    await user.click(screen.getByRole("button", { name: "antecipar a semana leve" }));
    await user.click(await screen.findByRole("button", { name: "pular a semana leve" }));
    await user.click(screen.getByRole("button", { name: "encerrar ciclo" }));
    expect(chamadas.map((c) => [c.method, c.body])).toEqual([
      ["PUT", { semana: 8 }],
      ["PUT", { semana: 9 }],
      ["DELETE", undefined],
    ]);
    expect(confirmar).toHaveBeenCalledTimes(4);
  });

  it("concluído: oferece outro e mostra as séries do plano", async () => {
    servidor({ concluido: true });
    abrir();
    const ciclo = await screen.findByRole("region", { name: "Ciclo de treino" });
    expect(within(ciclo).getByRole("button", { name: "começar outro" })).toBeInTheDocument();
    expect(screen.getByText("Supino reto").closest("li")).toHaveTextContent("3 × 6–8");
  });

  it("o card do coach diz o que muda", () => {
    render(
      <Aprovacao
        pendente={{ ferramenta: "propor_ciclo", args: { mudancas: ["semana 6 → semana 8"], justificativa: "cansaço" }, descricao: "x" }}
        decidindo={false}
        onDecidir={vi.fn()}
      />,
    );
    expect(screen.getByRole("region", { name: "CICLO DE TREINO" })).toHaveTextContent("semana 6 → semana 8");
  });
});
