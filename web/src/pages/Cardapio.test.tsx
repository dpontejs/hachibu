import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EVENTO_CARDAPIO } from "../coach/abrir";
import Comida from "./Comida";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const MODELO_A = {
  nome: "A",
  dias: ["segunda", "quarta", "sexta"],
  kcal: 2510,
  proteina_g: 177,
  carbo_g: 280,
  gordura_g: 60,
  refeicoes: [
    { nome: "Café", itens: ["Pão, trigo, francês · 100 g", "Ovo, de galinha, inteiro, cozido/10minutos · 100 g"] },
    { nome: "Almoço", itens: ["Arroz, tipo 1, cozido · 250 g"] },
  ],
};
const MODELO_B = { ...MODELO_A, nome: "B", dias: ["terça", "quinta", "sábado", "domingo"], kcal: 2600 };
const CARDAPIO = {
  versao: 1,
  criado_em: "2026-12-01T12:00:00+00:00",
  modelos: [MODELO_A, MODELO_B],
  semana: ["A", "B", "A", "B", "A", "B", "B"].map((modelo, i) => ({
    dia: ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"][i],
    modelo,
  })),
};

function LerBusca() {
  const { search } = useLocation();
  return <p>COACH {search}</p>;
}

function abrir(rota = "/comida?aba=cardapio") {
  return render(
    <MemoryRouter initialEntries={[rota]}>
      <Routes>
        <Route path="/comida" element={<Comida />} />
        <Route path="/coach" element={<LerBusca />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe("Cardápio", () => {
  it("abre no Cardápio; Registrar mostra a busca e a aba volta para ele", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ cardapio: null })));
    const user = userEvent.setup();
    abrir("/comida");
    const abas = screen.getByRole("tablist", { name: /comida/i });
    expect(within(abas).getByRole("tab", { name: "CARDÁPIO" })).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByRole("button", { name: /\+ registrar/i }));
    expect(within(abas).queryByRole("tab", { selected: true })).not.toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: /buscar alimento/i })).toBeInTheDocument();

    await user.click(within(abas).getByRole("tab", { name: "CARDÁPIO" }));
    expect(within(abas).getByRole("tab", { name: "CARDÁPIO" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("searchbox", { name: /buscar alimento/i })).not.toBeInTheDocument();
    expect(await screen.findByText(/ainda não tem cardápio/i)).toBeInTheDocument();
  });

  it("trocar de aba não perde o prato em montagem", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL) =>
        String(url).startsWith("/api/alimentos")
          ? json([{ id: 1, nome: "Arroz, integral, cozido", categoria: "Cereais", kcal: 124, proteina_g: 2.6, carbo_g: 26, gordura_g: 1 }])
          : json({ cardapio: null }),
      ),
    );
    const user = userEvent.setup();
    abrir("/comida?aba=diario");
    await user.type(screen.getByRole("searchbox", { name: /buscar alimento/i }), "arroz");
    await user.click(await screen.findByRole("button", { name: /Arroz, integral, cozido/ }));
    await user.click(screen.getByRole("tab", { name: "CARDÁPIO" }));
    await user.click(screen.getByRole("button", { name: /\+ registrar/i }));
    expect(screen.getByRole("spinbutton", { name: /gramas de Arroz, integral, cozido/i })).toBeInTheDocument();
  });

  it("setas do teclado trocam de aba", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ cardapio: null })));
    const user = userEvent.setup();
    abrir("/comida");
    expect(screen.getByRole("tab", { name: "COMPRAS" })).toHaveAttribute("tabindex", "-1");
    screen.getByRole("tab", { name: "CARDÁPIO" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "COMPRAS" })).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    const cardapio = screen.getByRole("tab", { name: "CARDÁPIO" });
    expect(cardapio).toHaveAttribute("aria-selected", "true");
    expect(cardapio).toHaveFocus();
    expect(screen.getByRole("heading", { level: 1, name: /cardápio da semana/i })).toBeInTheDocument();
  });

  it("falha ao recarregar avisa e mantém o cardápio na tela", async () => {
    const fetchMock = vi.fn(async () => json({ cardapio: CARDAPIO }));
    vi.stubGlobal("fetch", fetchMock);
    abrir();
    await screen.findByRole("group", { name: /dia da semana/i });
    fetchMock.mockImplementation(async () => json({ detail: "falhou" }, 500));
    window.dispatchEvent(new Event(EVENTO_CARDAPIO));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: /dia da semana/i })).toBeInTheDocument();
  });

  it("sem cardápio: o botão abre o coach com o pedido escrito", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ cardapio: null })));
    const user = userEvent.setup();
    abrir();
    await user.click(await screen.findByRole("button", { name: /montar com o coach/i }));
    expect(screen.getByText(/COACH \?msg=/)).toHaveTextContent(/card%C3%A1pio/);
  });

  it("mostra o dia de hoje com o dia-modelo, kcal, proteína e as refeições; outro dia ao tocar", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 3, 12)); // quinta-feira
    vi.stubGlobal("fetch", vi.fn(async () => json({ cardapio: CARDAPIO })));
    const user = userEvent.setup();
    abrir();

    const dias = await screen.findByRole("group", { name: /dia da semana/i });
    expect(within(dias).getByRole("button", { name: /quinta/i })).toHaveAttribute("aria-pressed", "true");
    const dia = screen.getByRole("region", { name: /quinta/i });
    expect(dia).toHaveTextContent("DIA B");
    expect(dia).toHaveTextContent("2.600");
    expect(dia).toHaveTextContent("177");
    expect(within(dia).getByText("Café")).toBeInTheDocument();
    expect(within(dia).getByText(/Pão, trigo, francês · 100 g/)).toBeInTheDocument();

    await user.click(within(dias).getByRole("button", { name: /segunda/i }));
    expect(screen.getByRole("region", { name: /segunda/i })).toHaveTextContent("DIA A");
  });

  it("dieta do profissional: mostra a origem e as substituições da refeição", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 3, 12)); // quinta: dia B
    const modelo = { ...MODELO_B, refeicoes: [{ nome: "Café", itens: ["Pão, trigo, francês · 50 g"], obs: "ou 2 fatias de pão integral" }] };
    vi.stubGlobal("fetch", vi.fn(async () => json({ cardapio: { ...CARDAPIO, origem: "profissional", modelos: [MODELO_A, modelo] } })));
    abrir();
    expect(await screen.findByText(/dieta do seu nutricionista/i)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /quinta/i })).toHaveTextContent("ou 2 fatias de pão integral");
  });

  it("refeição com opções: alterna entre elas", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 3, 12)); // quinta: dia B
    const cafe = {
      nome: "Café",
      itens: ["Banana, prata, crua · 80 g"],
      kcal: 353,
      proteina_g: 31,
      opcoes: [
        { nome: "Opção 1", itens: ["Banana, prata, crua · 80 g"], kcal: 353, proteina_g: 31 },
        { nome: "Opção 2 (Mingau)", itens: ["Aveia, flocos, crua · 40 g"], kcal: 330, proteina_g: 32 },
      ],
    };
    vi.stubGlobal("fetch", vi.fn(async () => json({ cardapio: { ...CARDAPIO, modelos: [MODELO_A, { ...MODELO_B, refeicoes: [cafe] }] } })));
    const user = userEvent.setup();
    abrir();
    const dia = await screen.findByRole("region", { name: /quinta/i });
    expect(dia).toHaveTextContent("Banana, prata, crua · 80 g");
    await user.click(within(dia).getByRole("radio", { name: "Opção 2 (Mingau)" }));
    expect(dia).toHaveTextContent("Aveia, flocos, crua · 40 g");
    expect(dia).not.toHaveTextContent("Banana, prata, crua · 80 g");
  });

  it("recarregar com menos opções não quebra a tela", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 3, 12)); // quinta: dia B
    const op = (nome: string, item: string) => ({ nome, itens: [item], kcal: 300, proteina_g: 30 });
    const cafe = (n: number) => ({
      nome: "Café",
      itens: ["A · 10 g"],
      opcoes: [op("Opção 1", "A · 10 g"), op("Opção 2", "B · 10 g"), op("Opção 3", "C · 10 g")].slice(0, n),
    });
    const com = (n: number) => json({ cardapio: { ...CARDAPIO, modelos: [MODELO_A, { ...MODELO_B, refeicoes: [cafe(n)] }] } });
    const fetchMock = vi.fn(async () => com(3));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    abrir();
    const dia = await screen.findByRole("region", { name: /quinta/i });
    await user.click(within(dia).getByRole("radio", { name: "Opção 3" }));
    fetchMock.mockImplementation(async () => com(2));
    window.dispatchEvent(new Event(EVENTO_CARDAPIO));
    await waitFor(() => expect(within(screen.getByRole("region", { name: /quinta/i })).queryByRole("radio", { name: "Opção 3" })).toBeNull());
    expect(within(screen.getByRole("region", { name: /quinta/i })).getByRole("radio", { name: "Opção 2" })).toHaveAttribute("aria-checked", "true");
  });

  it("recarrega quando o coach aprova um cardápio novo", async () => {
    const fetchMock = vi.fn(async () => json({ cardapio: null }));
    vi.stubGlobal("fetch", fetchMock);
    abrir();
    await screen.findByText(/ainda não tem cardápio/i);
    fetchMock.mockImplementation(async () => json({ cardapio: CARDAPIO }));
    window.dispatchEvent(new Event(EVENTO_CARDAPIO));
    expect(await screen.findByRole("group", { name: /dia da semana/i })).toBeInTheDocument();
  });
});
