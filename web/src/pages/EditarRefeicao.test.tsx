import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EVENTO_CARDAPIO } from "../coach/abrir";
import Comida from "./Comida";
import Hoje from "./Hoje";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const ARROZ = { id: 1, nome: "Arroz cozido", categoria: "Cereais", kcal: 100, proteina_g: 2, carbo_g: 20, gordura_g: 0 };
const FRANGO = { id: 2, nome: "Frango grelhado", categoria: "Carnes", kcal: 200, proteina_g: 30, carbo_g: 0, gordura_g: 8 };
const DIAS = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];
const almoco = { nome: "Almoço", itens: ["Arroz cozido · 200 g"], kcal: 200, proteina_g: 4 };
const jantar = { nome: "Jantar", itens: ["Frango grelhado · 100 g"], kcal: 200, proteina_g: 30 };
const cardapio = (versao = 1) => ({
  versao,
  criado_em: "2026-12-01T12:00:00+00:00",
  origem: "coach",
  modelos: [{ nome: "A", dias: DIAS, kcal: 400, proteina_g: 34, carbo_g: 40, gordura_g: 8, refeicoes: [almoco, jantar] }],
  semana: DIAS.map((dia) => ({ dia, modelo: "A" })),
  edicao: {
    modelos: [
      {
        nome: "A",
        refeicoes: [
          { itens: [{ alimento_id: 1, gramas: 200 }], declarado: null, alternativas: [] },
          { itens: [{ alimento_id: 2, gramas: 100 }], declarado: null, alternativas: [] },
        ],
      },
    ],
    alimentos: { 1: ARROZ, 2: FRANGO },
    meta: { kcal: 2000, proteina_g: 144 },
  },
});

type Rota = (u: string, method: string, body: Record<string, unknown> | undefined) => Response | undefined;
function servidor(rotas: Rota) {
  const chamadas: { url: string; method: string; body?: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      chamadas.push({ url: u, method, body });
      if (u.startsWith("/api/alimentos?")) return json([FRANGO]);
      return rotas(u, method, body) ?? json({ detail: "Not Found" }, 404);
    }),
  );
  return chamadas;
}
const abrir = (rota: string) =>
  render(
    <MemoryRouter initialEntries={[rota]}>
      <Routes>
        <Route path="/" element={<Hoje />} />
        <Route path="/comida" element={<Comida />} />
      </Routes>
    </MemoryRouter>,
  );

describe("editar o cardápio à mão", () => {
  // Quarta-feira: a tela abre no dia de hoje.
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-02T10:00:00") }));
  afterEach(() => vi.useRealTimers());

  it("muda gramas, acrescenta item, mostra o total do dia e salva só na quarta", async () => {
    let versao = 1;
    const chamadas = servidor((u, method) => {
      if (u === "/api/cardapio" && method === "GET") return json({ cardapio: cardapio(versao) });
      if (u === "/api/cardapio/refeicao") {
        versao = 2;
        return json({ cardapio: cardapio(2), modelo: "A qua", avisos: ["dia A qua: 500 kcal, fora de ±10% da meta (2000 kcal)"] });
      }
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    abrir("/comida");
    await user.click(await screen.findByRole("button", { name: "Editar Almoço" }));
    const editor = screen.getByRole("region", { name: "Editar Almoço" });
    const arroz = within(editor).getByRole("spinbutton", { name: "Gramas de Arroz cozido" });
    expect(arroz).toHaveValue(200);
    await user.clear(arroz);
    await user.type(arroz, "1600");
    expect(within(editor).getByText(/entre 1 e 1500/i)).toBeInTheDocument();
    expect(within(editor).getByRole("button", { name: /salvar no cardápio/i })).toBeDisabled();
    await user.clear(arroz);
    await user.type(arroz, "100");
    await user.type(within(editor).getByRole("searchbox"), "frango");
    await user.click(await within(editor).findByRole("button", { name: /Frango grelhado/ }));
    // 100 de arroz + 200 de frango + o jantar (200), que não mudou.
    expect(within(editor).getByText(/total do dia/i)).toHaveTextContent("500 kcal (meta 2.000) · 62 g de proteína (meta 144)");
    await user.click(within(editor).getByRole("radio", { name: "Só quarta" }));
    await user.click(within(editor).getByRole("button", { name: /salvar no cardápio/i }));
    expect(await screen.findByText(/fora de ±10% da meta/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Editar Almoço" })).not.toBeInTheDocument();
    expect(chamadas.find((c) => c.method === "PUT")!.body).toEqual({
      versao_base: 1, modelo: "A", refeicao: 0, opcao: 0, so_no_dia: 2,
      itens: [{ alimento_id: 1, gramas: 100 }, { alimento_id: 2, gramas: 100 }],
    });
  });

  it("opção da dieta: abre com o número escrito, passa à conta ao mudar e continua nela depois de salvar", async () => {
    const c = cardapio();
    c.modelos[0].refeicoes[0] = {
      ...almoco,
      kcal: 350,
      opcoes: [
        { nome: "Opção 1", itens: ["Arroz cozido · 200 g"], kcal: 350, proteina_g: 4 },
        { nome: "Opção 2", itens: ["Frango grelhado · 50 g"], kcal: 100, proteina_g: 15 },
      ],
    } as typeof almoco;
    c.modelos[0].kcal = 550;
    Object.assign(c.edicao.modelos[0].refeicoes[0], {
      declarado: { kcal: 350 },
      alternativas: [{ itens: [{ alimento_id: 2, gramas: 50 }], declarado: null }],
    });
    const chamadas = servidor((u, method) => {
      if (u === "/api/cardapio" && method === "GET") return json({ cardapio: c });
      if (u === "/api/cardapio/refeicao") return json({ cardapio: c, modelo: "A", avisos: [] });
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    abrir("/comida");
    await user.click(await screen.findByRole("button", { name: "Editar Almoço" }));
    expect(screen.getByText(/total do dia/i)).toHaveTextContent("550 kcal");
    await user.type(screen.getByRole("spinbutton"), "{Backspace}1"); // 200 → 201 g
    expect(screen.getByText(/total do dia/i)).toHaveTextContent("401 kcal");
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    await user.click(screen.getByRole("radio", { name: "Opção 2" }));
    await user.click(screen.getByRole("button", { name: "Editar Almoço" }));
    await user.click(screen.getByRole("button", { name: /salvar no cardápio/i }));
    await screen.findByText("Cardápio atualizado.");
    expect(chamadas.find((x) => x.method === "PUT")!.body).toMatchObject({ opcao: 1 });
    expect(screen.getByText("Frango grelhado · 50 g")).toBeInTheDocument();
  });

  it("cardápio trocado com a edição aberta: não quebra e salva com a versão antiga, que o servidor recusa", async () => {
    let atual: unknown = cardapio(1);
    const chamadas = servidor((u, method) => {
      if (u === "/api/cardapio" && method === "GET") return json({ cardapio: atual });
      if (u === "/api/cardapio/refeicao") return json({ detail: "cardapio_mudou" }, 409);
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    abrir("/comida");
    await user.click(await screen.findByRole("button", { name: "Editar Jantar" }));
    const novo = cardapio(2);
    novo.modelos[0].refeicoes = [almoco];
    novo.edicao.modelos[0].refeicoes = novo.edicao.modelos[0].refeicoes.slice(0, 1);
    atual = novo;
    const antes = chamadas.length;
    window.dispatchEvent(new Event(EVENTO_CARDAPIO));
    await waitFor(() => expect(chamadas.length).toBeGreaterThan(antes));
    await user.click(screen.getByRole("button", { name: /salvar no cardápio/i }));
    expect(await screen.findByText(/o cardápio mudou em outro lugar/i)).toBeInTheDocument();
    expect(chamadas.find((c) => c.method === "PUT")!.body).toMatchObject({ versao_base: 1, refeicao: 1, so_no_dia: null });
    // Mudou em outro aparelho, sem evento aqui: fechar traz o cardápio atual, e abrir de novo parte da versão certa.
    atual = { ...novo, versao: 3 };
    const leituras = () => chamadas.filter((c) => c.url === "/api/cardapio").length;
    const lidas = leituras();
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(leituras()).toBe(lidas + 1));
    await user.click(await screen.findByRole("button", { name: "Editar Almoço" }));
    await user.click(screen.getByRole("button", { name: /salvar no cardápio/i }));
    await waitFor(() => expect(chamadas.filter((c) => c.method === "PUT").at(-1)!.body).toMatchObject({ versao_base: 3 }));
  });
});

describe("corrigir uma refeição registrada", () => {
  const dia = (refeicoes: unknown[]) => ({
    data: "2026-12-02",
    metas: { kcal: 2000, proteina_g: 144, carbo_g: 200, gordura_g: 60, agua_ml: 2800, origem: "formula" },
    consumido: { kcal: 0, proteina_g: 0, carbo_g: 0, gordura_g: 0 },
    agua_ml: 0,
    refeicoes,
  });
  const base = { criado_em: "2026-12-02T15:00:00Z", proteina_g: 20, carbo_g: 80, gordura_g: 30 };

  it("com alimentos: abre o prato preenchido e salva na mesma refeição", async () => {
    const r = { ...base, id: 7, nome: "Almoço", kcal: 200, itens: [{ nome: "Arroz cozido", gramas: 200, kcal: 200 }] };
    const chamadas = servidor((u, method) => {
      if (u === "/api/hoje") return json(dia([r]));
      if (u === "/api/refeicoes/7" && method === "GET") return json({ nome: "Almoço", itens: [{ alimento: ARROZ, gramas: 200 }] });
      if (u === "/api/refeicoes/7" && method === "PUT") return json({ id: 7 });
    });
    const user = userEvent.setup();
    abrir("/");
    await user.click(await screen.findByRole("button", { name: /almoço/i }));
    await user.click(screen.getByRole("link", { name: "corrigir Almoço" }));
    const gramas = await screen.findByRole("spinbutton", { name: "Gramas de Arroz cozido" });
    expect(screen.getByLabelText("Nome da refeição")).toHaveValue("Almoço");
    await user.clear(gramas);
    await user.type(gramas, "150");
    // Ir conferir outra aba não perde a correção nem vira uma refeição nova.
    await user.click(screen.getByRole("tab", { name: "COMPRAS" }));
    await user.click(screen.getByRole("button", { name: /voltar à correção/i }));
    expect(gramas).toHaveValue(150);
    await user.type(gramas, "{Enter}"); // Enter nas gramas também salva
    await waitFor(() =>
      expect(chamadas.find((c) => c.method === "PUT")?.body).toEqual({ nome: "Almoço", itens: [{ alimento_id: 1, gramas: 150 }] }),
    );
    expect(chamadas.some((c) => c.method === "POST")).toBe(false);
  });

  it("só com as calorias: corrige os números ali mesmo", async () => {
    const chamadas = servidor((u, method) => {
      if (u === "/api/hoje") return json(dia([{ ...base, id: 8, nome: "Bar", kcal: 900, itens: [] }]));
      if (u === "/api/refeicoes/8" && method === "PUT") return json({ id: 8 });
    });
    const user = userEvent.setup();
    abrir("/");
    await user.click(await screen.findByRole("button", { name: /bar/i }));
    await user.click(screen.getByRole("button", { name: "corrigir Bar" }));
    const form = screen.getByRole("form", { name: "Corrigir Bar" });
    const kcal = within(form).getByRole("spinbutton", { name: /kcal/i });
    expect(kcal).toHaveValue(900);
    await user.clear(kcal);
    await user.type(kcal, "700");
    await user.click(within(form).getByRole("button", { name: /salvar correção/i }));
    await waitFor(() =>
      expect(chamadas.find((c) => c.method === "PUT")?.body).toEqual({ nome: "Bar", kcal: 700, proteina_g: 20, carbo_g: 80, gordura_g: 30 }),
    );
  });
});
