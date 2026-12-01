import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { ListaCompras } from "../api";
import { EVENTO_CARDAPIO } from "../coach/abrir";
import Comida from "./Comida";
import { formaNoCardapio } from "./Compras";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const LISTA: ListaCompras = {
  semana: "2026-11-30",
  versao_cardapio: 1,
  grupos: [
    {
      categoria: "Carnes e derivados",
      itens: [
        { alimento_id: 409, nome: "Frango, peito, sem pele, cru", gramas: 1870, quantidade: "1,9 kg", de: ["Frango, peito, sem pele, cozido", "Frango, peito, sem pele, grelhado"], comprado: false, ja_comprado: null },
      ],
    },
    {
      categoria: "Cereais e derivados",
      itens: [
        { alimento_id: 4, nome: "Arroz, tipo 1, cru", gramas: 1128, quantidade: "1,2 kg", de: ["Arroz, tipo 1, cozido"], comprado: true, ja_comprado: null },
        { alimento_id: 53, nome: "Pão, trigo, francês", gramas: 700, quantidade: "700 g", de: [], comprado: false, ja_comprado: null },
      ],
    },
  ],
};

function abrir() {
  return render(
    <MemoryRouter initialEntries={["/comida?aba=compras"]}>
      <Routes>
        <Route path="/comida" element={<Comida />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("Compras", () => {
  it("lista por categoria com a quantidade, o prato de origem e o que já foi comprado", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ lista: LISTA })));
    abrir();
    expect(screen.getByRole("tab", { name: "COMPRAS" })).toHaveAttribute("aria-selected", "true");
    const carnes = await screen.findByRole("group", { name: "Carnes e derivados" });
    const frango = within(carnes).getByRole("checkbox", { name: /Frango, peito, sem pele, cru/ });
    expect(frango).not.toBeChecked();
    expect(carnes).toHaveTextContent("1,9 kg");
    expect(carnes).toHaveTextContent("no cardápio: cozido, grelhado");
    expect(screen.getByRole("checkbox", { name: /Arroz, tipo 1, cru/ })).toBeChecked();
    expect(screen.getByText(/1 de 3 comprados/)).toBeInTheDocument();
    expect(screen.getByText(/semana de 30\/11/i)).toBeInTheDocument();
  });

  it("marcar grava e conta; falha volta ao estado anterior e avisa", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PUT") return json({ alimento_id: 53, comprado: true });
      return json({ lista: LISTA });
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    abrir();
    const pao = await screen.findByRole("checkbox", { name: /Pão, trigo, francês/ });
    await user.click(pao);
    expect(pao).toBeChecked();
    const put = fetchMock.mock.calls.find(([, i]) => i?.method === "PUT")!;
    expect(String(put[0])).toBe("/api/compras/53");
    expect(JSON.parse(String(put[1]!.body))).toEqual({ comprado: true });
    expect(screen.getByText(/2 de 3 comprados/)).toBeInTheDocument();

    fetchMock.mockImplementation(async () => json({ detail: "falhou" }, 500));
    await user.click(pao);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(pao).toBeChecked();
  });

  it("toques seguidos vão em fila e, se falharem, a tela volta ao que o servidor tem", async () => {
    let soltar: (r: Response) => void = () => {};
    const puts: boolean[] = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PUT") {
        puts.push(JSON.parse(String(init.body)).comprado);
        return new Promise<Response>((r) => (soltar = r));
      }
      return json({ lista: LISTA });
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    abrir();
    const pao = await screen.findByRole("checkbox", { name: /Pão, trigo, francês/ });
    await user.click(pao);
    await user.click(pao);
    // O segundo toque espera o primeiro: o servidor aplica na ordem dos toques.
    expect(puts).toEqual([true]);
    soltar(json({ detail: "sem rede" }, 503));
    await waitFor(() => expect(puts).toEqual([true, false]));
    soltar(json({ detail: "sem rede" }, 503));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    // Os dois falharam: vale o que o servidor tem (não comprado), não o desfazer do desfazer.
    await waitFor(() => expect(pao).not.toBeChecked());
  });

  it("item que aumentou no cardápio mostra quanto já foi comprado", async () => {
    const lista = structuredClone(LISTA);
    lista.grupos[1].itens[0] = { ...lista.grupos[1].itens[0], comprado: false, quantidade: "2,3 kg", ja_comprado: "1,2 kg" };
    vi.stubGlobal("fetch", vi.fn(async () => json({ lista })));
    abrir();
    const arroz = await screen.findByRole("checkbox", { name: /Arroz, tipo 1, cru/ });
    expect(arroz).not.toBeChecked();
    expect(arroz.closest("label")).toHaveTextContent("já comprou 1,2 kg");
  });

  it("tudo comprado com o filtro ligado avisa em vez de ficar em branco", async () => {
    const lista = structuredClone(LISTA);
    for (const g of lista.grupos) for (const i of g.itens) i.comprado = true;
    vi.stubGlobal("fetch", vi.fn(async () => json({ lista })));
    const user = userEvent.setup();
    abrir();
    await screen.findByRole("checkbox", { name: /Arroz, tipo 1, cru/ });
    await user.click(screen.getByRole("checkbox", { name: /só o que falta/i }));
    expect(screen.getByText(/tudo comprado/i)).toBeInTheDocument();
  });

  it("recarrega quando o app volta para a tela (a semana pode ter virado)", async () => {
    const fetchMock = vi.fn(async () => json({ lista: LISTA }));
    vi.stubGlobal("fetch", fetchMock);
    abrir();
    await screen.findByRole("group", { name: "Carnes e derivados" });
    const antes = fetchMock.mock.calls.length;
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(fetchMock.mock.calls.length).toBe(antes + 1));
  });

  it("forma no cardápio tira o que repete o nome da compra, mesmo sem espaço depois da vírgula", () => {
    expect(formaNoCardapio("Frango, peito, sem pele, grelhado", "Frango, peito, sem pele, cru")).toBe("grelhado");
    expect(formaNoCardapio("Abadejo, filé, congelado,cozido", "Abadejo, filé, congelado, cru")).toBe("cozido");
  });

  it("esconder comprados deixa só o que falta", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ lista: LISTA })));
    const user = userEvent.setup();
    abrir();
    await screen.findByRole("checkbox", { name: /Arroz, tipo 1, cru/ });
    await user.click(screen.getByRole("checkbox", { name: /só o que falta/i }));
    expect(screen.queryByRole("checkbox", { name: /Arroz, tipo 1, cru/ })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Pão, trigo, francês/ })).toBeInTheDocument();
  });

  it("sem cardápio: explica e leva para a aba Cardápio", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ lista: null, cardapio: null })));
    const user = userEvent.setup();
    abrir();
    await user.click(await screen.findByRole("button", { name: /ver cardápio/i }));
    expect(screen.getByRole("tab", { name: "CARDÁPIO" })).toHaveAttribute("aria-selected", "true");
  });

  it("recarrega quando um cardápio novo é aprovado", async () => {
    const fetchMock = vi.fn(async () => json({ lista: null }));
    vi.stubGlobal("fetch", fetchMock);
    abrir();
    await screen.findByRole("button", { name: /ver cardápio/i });
    fetchMock.mockImplementation(async () => json({ lista: LISTA }));
    window.dispatchEvent(new Event(EVENTO_CARDAPIO));
    expect(await screen.findByRole("group", { name: "Carnes e derivados" })).toBeInTheDocument();
  });
});
