import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { PlanejadoHoje as Planejado } from "../api";
import Hoje from "./Hoje";

const HOJE = {
  data: "2026-12-01",
  metas: { kcal: 2700, proteina_g: 144, carbo_g: 380, gordura_g: 64, agua_ml: 2800 },
  consumido: { kcal: 800, proteina_g: 31, carbo_g: 100, gordura_g: 20 },
  agua_ml: 0,
  refeicoes: [{ id: 1, nome: "Café", kcal: 800, criado_em: "2026-12-01T10:00:00Z" }],
};

const PLANEJADO: Planejado = {
  dia: "terça",
  modelo: "B",
  kcal: 2513,
  proteina_g: 177,
  refeicoes: [
    { nome: "Café", kcal: 800, proteina_g: 31, feita: true, itens: [{ alimento_id: 53, nome: "Pão, trigo, francês", gramas: 100 }] },
    {
      nome: "Almoço",
      kcal: 880,
      proteina_g: 80,
      feita: false,
      itens: [
        { alimento_id: 3, nome: "Arroz, tipo 1, cozido", gramas: 250 },
        { alimento_id: 561, nome: "Feijão, carioca, cozido", gramas: 200 },
        { alimento_id: 410, nome: "Frango, peito, sem pele, grelhado", gramas: 200 },
      ],
    },
    { nome: "Jantar", kcal: 833, proteina_g: 66, feita: false, itens: [{ alimento_id: 377, nome: "Carne, bovina, patinho, sem gordura, grelhado", gramas: 150 }] },
  ],
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function servidor(planejado: Planejado | null, post: () => Response = () => json({ id: 9 }, 201)) {
  const chamadas: { url: string; method: string; body?: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      chamadas.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (u === "/api/cardapio/hoje") return json({ hoje: planejado });
      if (u === "/api/refeicoes" && method === "POST") return post();
      return json(HOJE);
    }),
  );
  return chamadas;
}

function renderHoje() {
  return render(
    <MemoryRouter>
      <Hoje />
    </MemoryRouter>,
  );
}

describe("Planejado hoje", () => {
  it("mostra o dia-modelo, o total e a próxima refeição ainda não feita", async () => {
    servidor(PLANEJADO);
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    expect(bloco).toHaveTextContent("DIA B");
    expect(bloco).toHaveTextContent("2.513");
    expect(bloco).toHaveTextContent("1 de 3");
    expect(within(bloco).getByRole("heading", { name: "Almoço" })).toBeInTheDocument();
    expect(bloco).toHaveTextContent("Arroz, tipo 1, cozido · 250 g");
  });

  it("comi isso: ajusta as gramas, tira um item e registra a refeição planejada", async () => {
    const chamadas = servidor(PLANEJADO);
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: /comi isso/i }));
    const arroz = within(bloco).getByRole("spinbutton", { name: /gramas de Arroz, tipo 1, cozido/i });
    expect(arroz).toHaveValue(250);
    await user.clear(arroz);
    await user.type(arroz, "180");
    await user.click(within(bloco).getByRole("button", { name: /tirar Feijão, carioca, cozido/i }));
    await user.click(within(bloco).getByRole("button", { name: /^registrar$/i }));
    await waitFor(() => expect(chamadas.some((c) => c.method === "POST")).toBe(true));
    expect(chamadas.find((c) => c.method === "POST")!.body).toEqual({
      nome: "Almoço",
      itens: [
        { alimento_id: 3, gramas: 180 },
        { alimento_id: 410, gramas: 200 },
      ],
    });
    // Recarrega o dia e o planejado (que passa a mostrar a refeição como feita).
    await waitFor(() => expect(chamadas.filter((c) => c.url === "/api/cardapio/hoje")).toHaveLength(2));
  });

  it("cancelar não registra nada", async () => {
    const chamadas = servidor(PLANEJADO);
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: /comi isso/i }));
    await user.click(within(bloco).getByRole("button", { name: /cancelar/i }));
    expect(within(bloco).getByRole("button", { name: /comi isso/i })).toBeInTheDocument();
    expect(chamadas.some((c) => c.method === "POST")).toBe(false);
  });

  it("gramas inválidas bloqueiam o registro", async () => {
    servidor(PLANEJADO);
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: /comi isso/i }));
    await user.clear(within(bloco).getByRole("spinbutton", { name: /gramas de Arroz/i }));
    expect(within(bloco).getByRole("button", { name: /^registrar$/i })).toBeDisabled();
  });

  it("falha ao registrar avisa e mantém a edição", async () => {
    servidor(PLANEJADO, () => json({ detail: "falhou" }, 500));
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: /comi isso/i }));
    await user.click(within(bloco).getByRole("button", { name: /^registrar$/i }));
    expect(await within(bloco).findByRole("alert")).toBeInTheDocument();
    expect(within(bloco).getByRole("spinbutton", { name: /gramas de Arroz/i })).toBeInTheDocument();
  });

  it("tudo feito: diz que o plano do dia foi cumprido", async () => {
    servidor({ ...PLANEJADO, refeicoes: PLANEJADO.refeicoes.map((r) => ({ ...r, feita: true })) });
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    expect(bloco).toHaveTextContent(/todas as refeições do plano de hoje/i);
    expect(within(bloco).queryByRole("button", { name: /comi isso/i })).not.toBeInTheDocument();
  });

  it("sem cardápio, o bloco não aparece", async () => {
    servidor(null);
    renderHoje();
    await screen.findByText("Café");
    expect(screen.queryByRole("region", { name: /planejado hoje/i })).not.toBeInTheDocument();
  });
});
