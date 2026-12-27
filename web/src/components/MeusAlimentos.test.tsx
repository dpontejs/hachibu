import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { avisarSeRegistrou } from "../coach/abrir";
import Comida from "../pages/Comida";

const json = (body: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const SKYR = { id: 1000000, nome: "Skyr Exemplo", porcao_g: 170, kcal: 102, proteina_g: 17, carbo_g: 8.5, gordura_g: 0 };

function servidor(inicial: (typeof SKYR)[] = []) {
  let lista = inicial;
  const chamadas: { url: string; method: string; body?: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      chamadas.push({ url: u, method, body });
      if (u === "/api/alimentos/meus" && method === "GET") return json(lista);
      if (u === "/api/alimentos/meus" && method === "POST") {
        lista = [...lista, { id: 1000000, ...body }];
        return json({ id: 1000000, ...body, avisos: body.kcal === 427 ? ["pelos macros, a porção teria cerca de 102 kcal"] : [] }, 201);
      }
      if (u === "/api/alimentos/meus/1000000" && method === "PUT") {
        lista = [{ id: 1000000, ...body }];
        return json({ id: 1000000, ...body, avisos: [] });
      }
      if (u === "/api/alimentos/meus/1000000" && method === "DELETE") {
        lista = [];
        return json(null, 204);
      }
      if (u.startsWith("/api/cardapio")) return json({ cardapio: null });
      return json({ detail: "Not Found" }, 404);
    }),
  );
  return chamadas;
}

const abrir = (rota: string) =>
  render(
    <MemoryRouter initialEntries={[rota]}>
      <Comida />
    </MemoryRouter>,
  );

async function preencher(user: ReturnType<typeof userEvent.setup>, form: HTMLElement, valores: Record<string, string>) {
  for (const [rotulo, v] of Object.entries(valores)) {
    const campo = within(form).getByLabelText(new RegExp(rotulo, "i"));
    await user.clear(campo);
    if (v) await user.type(campo, v);
  }
}
const ROTULO = { produto: "Skyr Exemplo", porção: "170", calorias: "102", proteína: "17", carboidrato: "8,5", gordura: "0" };

describe("Meus alimentos", () => {
  it("cadastra com vírgula, diz o que falta e mostra o aviso do servidor", async () => {
    const chamadas = servidor();
    const user = userEvent.setup();
    abrir("/comida?aba=alimentos");
    expect(await screen.findByText(/nenhum produto cadastrado/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cadastrar produto" }));
    const form = screen.getByRole("form", { name: "Cadastrar produto" });
    await preencher(user, form, { ...ROTULO, gordura: "" });
    await user.click(within(form).getByRole("button", { name: /salvar produto/i }));
    expect(within(form).getByRole("alert")).toHaveTextContent(/gordura total: digite um número/i);
    await preencher(user, form, { gordura: "0", proteína: "200" });
    await user.click(within(form).getByRole("button", { name: /salvar produto/i }));
    expect(within(form).getByRole("alert")).toHaveTextContent(/somam mais do que a porção/i);
    expect(chamadas.some((c) => c.method === "POST")).toBe(false);
    await preencher(user, form, { proteína: "17", calorias: "427" });
    await user.click(within(form).getByRole("button", { name: /salvar produto/i }));
    expect(await screen.findByRole("status")).toHaveTextContent(/confira: pelos macros/i);
    expect(chamadas.find((c) => c.method === "POST")!.body).toEqual({
      nome: "Skyr Exemplo", porcao_g: 170, kcal: 427, proteina_g: 17, carbo_g: 8.5, gordura_g: 0,
    });
    expect(await screen.findByText("Skyr Exemplo")).toBeInTheDocument();
  });

  it("corrige e apaga", async () => {
    const chamadas = servidor([SKYR]);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    abrir("/comida?aba=alimentos");
    await user.click(await screen.findByRole("button", { name: "Corrigir Skyr Exemplo" }));
    const form = screen.getByRole("form", { name: "Corrigir Skyr Exemplo" });
    expect(within(form).getByLabelText(/carboidrato/i)).toHaveValue("8,5");
    await preencher(user, form, { calorias: "110" });
    await user.click(within(form).getByRole("button", { name: /salvar produto/i }));
    expect(await screen.findByText(/110 kcal/)).toBeInTheDocument();
    expect(chamadas.find((c) => c.method === "PUT")!.body).toMatchObject({ kcal: 110, carbo_g: 8.5 });
    await user.click(screen.getByRole("button", { name: "Apagar Skyr Exemplo" }));
    await waitFor(() => expect(screen.queryByText("Skyr Exemplo")).not.toBeInTheDocument());
  });

  it("corrigido com o prato em montagem: a prévia e o cardápio usam os valores novos", async () => {
    const chamadas = servidor();
    const user = userEvent.setup();
    abrir("/comida");
    await user.click(screen.getByRole("button", { name: /\+ registrar/i }));
    await user.click(screen.getByRole("button", { name: /cadastrar pelo rótulo/i }));
    const novo = screen.getByRole("form", { name: "Cadastrar produto" });
    await preencher(user, novo, ROTULO);
    await user.click(within(novo).getByRole("button", { name: /salvar produto/i }));
    expect(await screen.findByLabelText("Total do prato")).toHaveTextContent("102");
    const cardapios = () => chamadas.filter((c) => c.url.startsWith("/api/cardapio")).length;
    const antes = cardapios();
    await user.click(screen.getByRole("tab", { name: "ALIMENTOS" }));
    await user.click(await screen.findByRole("button", { name: "Corrigir Skyr Exemplo" }));
    const form = screen.getByRole("form", { name: "Corrigir Skyr Exemplo" });
    await preencher(user, form, { calorias: "120" });
    await user.click(within(form).getByRole("button", { name: /salvar produto/i }));
    await waitFor(() => expect(cardapios()).toBeGreaterThan(antes));
    await user.click(screen.getByRole("button", { name: /\+ registrar/i }));
    expect(screen.getByLabelText("Total do prato")).toHaveTextContent("120");
  });

  it("o coach salvou um produto no painel ao lado: a lista aberta atualiza", async () => {
    const chamadas = servidor([SKYR]);
    abrir("/comida?aba=alimentos");
    await screen.findByText("Skyr Exemplo");
    const listas = () => chamadas.filter((c) => c.url === "/api/alimentos/meus").length;
    const antes = listas();
    avisarSeRegistrou([{ papel: "usuario" }, { papel: "coach", ferramentas: ["salvar_alimento"] }]);
    await waitFor(() => expect(listas()).toBe(antes + 1));
  });

  it("cadastrado ao registrar a refeição, entra no prato com a porção do rótulo", async () => {
    servidor();
    const user = userEvent.setup();
    abrir("/comida?aba=diario");
    await user.click(screen.getByRole("button", { name: /cadastrar pelo rótulo/i }));
    const form = screen.getByRole("form", { name: "Cadastrar produto" });
    await preencher(user, form, ROTULO);
    await user.click(within(form).getByRole("button", { name: /salvar produto/i }));
    expect(await screen.findByRole("spinbutton", { name: /gramas de skyr exemplo/i })).toHaveValue(170);
    expect(screen.getByLabelText("Total do prato")).toHaveTextContent("102");
  });
});
