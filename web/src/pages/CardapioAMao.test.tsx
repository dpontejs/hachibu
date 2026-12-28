import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Cardapio from "./Cardapio";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const ARROZ = { id: 1, nome: "Arroz cozido", categoria: "Cereais", kcal: 100, proteina_g: 2, carbo_g: 20, gordura_g: 0 };
const DIAS = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];
const refeicao = (nome: string) => ({ nome, itens: ["Arroz cozido · 200 g"], kcal: 200, proteina_g: 4 });
const editavel = { itens: [{ alimento_id: 1, gramas: 200 }], declarado: null, alternativas: [] };
const cardapio = (semana = DIAS.map(() => "A"), nomes = ["Café", "Almoço", "Jantar"]) => {
  const usados = [...new Set(semana)];
  return {
    versao: 3, criado_em: "", origem: "coach",
    modelos: usados.map((nome) => ({ nome, dias: [], kcal: 600, proteina_g: 12, carbo_g: 0, gordura_g: 0, refeicoes: nomes.map(refeicao) })),
    semana: DIAS.map((dia, i) => ({ dia, modelo: semana[i] })),
    edicao: {
      modelos: usados.map((nome) => ({ nome, refeicoes: nomes.map(() => editavel) })),
      alimentos: { 1: ARROZ }, meta: { kcal: 2000, proteina_g: 144 },
    },
  };
};

function abrir(inicial: ReturnType<typeof cardapio> | null, dias: object[] = []) {
  const chamadas: { url: string; method: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      if (method !== "GET") {
        chamadas.push({ url: u, method, body: JSON.parse(String(init!.body)) });
        inicial ??= cardapio();
        return json({ cardapio: cardapio(), modelo: "A", avisos: ["dia A: 600 kcal, fora de ±10% da meta (2000 kcal)"] });
      }
      if (u === "/api/cardapio") return json({ cardapio: inicial });
      if (u === "/api/cardapio/dias-registrados") return json(dias);
      if (u.startsWith("/api/alimentos?")) return json([ARROZ]);
      return json({ detail: "x" }, 404);
    }),
  );
  render(
    <MemoryRouter>
      <Cardapio />
    </MemoryRouter>,
  );
  return { user: userEvent.setup({ advanceTimers: vi.advanceTimersByTime }), chamadas };
}

describe("montar e organizar o cardápio à mão", () => {
  // Segunda-feira: a tela abre no dia de hoje.
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-11-30T10:00:00") });
    return () => vi.useRealTimers();
  });

  it("cria com o que comeu num dia", async () => {
    const { user, chamadas } = abrir(null, [{ data: "2026-11-29", refeicoes: ["Café", "Almoço"], kcal: 1500 }]);
    await user.click(await screen.findByRole("button", { name: "Usar o que comi em um dia" }));
    const dia = await screen.findByRole("button", { name: /29 NOV.*Café, Almoço/ });
    await user.click(dia);
    expect(await screen.findByRole("status")).toHaveTextContent(/atualizado.*fora de ±10%/i);
    expect(chamadas).toEqual([{ url: "/api/cardapio/do-dia", method: "POST", body: { data: "2026-11-29" } }]);
    await waitFor(() => expect(screen.getByRole("heading", { name: /DIA A/ })).toHaveFocus());
  });

  it("sem nenhum dia registrado, diz por quê", async () => {
    const { user } = abrir(null);
    await user.click(await screen.findByRole("button", { name: "Usar o que comi em um dia" }));
    expect(await screen.findByText(/nenhum dia das últimas duas semanas/i)).toBeInTheDocument();
  });

  it("cria em branco com a primeira refeição, conferindo nome e itens", async () => {
    const { user, chamadas } = abrir(null);
    await user.click(await screen.findByRole("button", { name: "Começar em branco" }));
    const form = screen.getByRole("region", { name: "Nova refeição" });
    const salvar = within(form).getByRole("button", { name: "Salvar no cardápio" });
    await user.click(salvar);
    expect(within(form).getByRole("alert")).toHaveTextContent(/dê um nome/i);
    await user.type(within(form).getByLabelText("Nome da refeição"), "Café");
    await user.click(salvar);
    expect(within(form).getByRole("alert")).toHaveTextContent(/pelo menos um alimento/i);
    await user.type(within(form).getByRole("searchbox"), "arroz");
    await user.click(await within(form).findByRole("button", { name: /arroz cozido/i }));
    await user.click(salvar);
    await screen.findByRole("group", { name: "Dia da semana" });
    expect(chamadas[0].body).toEqual({
      versao_base: null, modelo: null, so_no_dia: null, nome: "Café", itens: [{ alimento_id: 1, gramas: 100 }],
    });
  });

  it("já existia um cardápio: cancelar a criação mostra ele", async () => {
    let existe = false;
    vi.stubGlobal("fetch", vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        existe = true;
        return json({ detail: "cardapio_mudou" }, 409);
      }
      if (String(url).startsWith("/api/alimentos?")) return json([ARROZ]);
      return String(url) === "/api/cardapio" ? json({ cardapio: existe ? cardapio() : null }) : json({}, 404);
    }));
    render(<MemoryRouter><Cardapio /></MemoryRouter>);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(await screen.findByRole("button", { name: "Começar em branco" }));
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Começar em branco" })).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "Começar em branco" }));
    await user.type(screen.getByLabelText("Nome da refeição"), "Café");
    await user.type(screen.getByRole("searchbox"), "arroz");
    await user.click(await screen.findByRole("button", { name: /arroz cozido/i }));
    await user.click(screen.getByRole("button", { name: "Salvar no cardápio" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/mudou em outro lugar/i);
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(await screen.findByRole("group", { name: "Dia da semana" })).toBeInTheDocument();
  });

  it("acrescenta uma refeição só na segunda, com o total do dia", async () => {
    const { user, chamadas } = abrir(cardapio());
    await user.click(await screen.findByRole("button", { name: "+ refeição" }));
    const form = screen.getByRole("region", { name: "Nova refeição" });
    await user.type(within(form).getByLabelText("Nome da refeição"), "Ceia");
    await user.type(within(form).getByRole("searchbox"), "arroz");
    await user.click(await within(form).findByRole("button", { name: /arroz cozido/i }));
    expect(within(form).getByText(/total do dia/i)).toHaveTextContent("Total do dia: 700 kcal (meta 2.000)");
    await user.click(within(form).getByRole("radio", { name: "Só segunda" }));
    await user.click(within(form).getByRole("button", { name: "Salvar no cardápio" }));
    await waitFor(() => expect(chamadas[0]?.body).toMatchObject({ versao_base: 3, modelo: "A", so_no_dia: 0, nome: "Ceia" }));
  });

  it("reordena, renomeia e tira, guardando de onde cada uma veio", async () => {
    const { user, chamadas } = abrir(cardapio());
    await user.click(await screen.findByRole("button", { name: "organizar o dia" }));
    const org = screen.getByRole("region", { name: "Organizar o dia" });
    await user.click(within(org).getByRole("button", { name: "Subir Jantar" }));
    await waitFor(() => expect(within(org).getByRole("button", { name: "Subir Jantar" })).toHaveFocus());
    await user.click(within(org).getByRole("button", { name: "Tirar Café" }));
    const primeiro = within(org).getByLabelText("Nome da refeição 1");
    await user.clear(primeiro);
    await user.click(within(org).getByRole("button", { name: "Salvar no cardápio" }));
    expect(within(org).getByRole("alert")).toHaveTextContent(/dê um nome/i);
    await user.type(primeiro, "Janta");
    await user.click(within(org).getByRole("button", { name: "Salvar no cardápio" }));
    await waitFor(() => expect(chamadas).toHaveLength(1));
    expect(chamadas[0].body).toEqual({
      versao_base: 3, modelo: "A", so_no_dia: null, refeicoes: [{ de: 2, nome: "Janta" }, { de: 1, nome: "Almoço" }],
    });
  });

  it("deixa o dia igual a outro e avisa que o modelo sem uso some", async () => {
    const { user, chamadas } = abrir(cardapio(["A seg", "A", "A", "A", "A", "A", "A"]));
    await user.click(await screen.findByRole("button", { name: "organizar o dia" }));
    await user.selectOptions(screen.getByLabelText("O que fazer"), "A");
    expect(screen.getByText(/ele sai do cardápio/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Salvar no cardápio" }));
    await waitFor(() => expect(chamadas[0]).toEqual({ url: "/api/cardapio/dia", method: "PUT", body: { versao_base: 3, dia: 0, modelo: "A" } }));
  });

  it("trocar de dia no meio da edição pergunta antes", async () => {
    vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    const { user } = abrir(cardapio());
    await user.click(await screen.findByRole("button", { name: "organizar o dia" }));
    await user.click(screen.getByRole("button", { name: "terça" }));
    expect(screen.getByRole("region", { name: "Organizar o dia" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "terça" }));
    expect(screen.queryByRole("region", { name: "Organizar o dia" })).not.toBeInTheDocument();
  });
});
