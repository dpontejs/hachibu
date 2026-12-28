import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Aprovacao from "../coach/Aprovacao";
import Comida from "../pages/Comida";
import Hoje from "../pages/Hoje";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const DIAS = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];
const semana = (inicio: number, deltas = [0, 0, 0, 0, 0, 0, 0]) => ({
  semana: `2026-12-${inicio}`,
  normal: 2500,
  dias: DIAS.map((dia, i) => ({ dia, data: `2026-12-${String(inicio + i).padStart(2, "0")}`, kcal: 2500 + deltas[i], delta: deltas[i] })),
  saldo: deltas.reduce((a, b) => a + b, 0),
});
const refeicao = (g: number) => ({ nome: "Almoço", itens: [`Arroz · ${g} g`], kcal: g, proteina_g: 4 });
const modelo = (g: number) => ({ nome: "A", dias: DIAS, kcal: g, proteina_g: 34, carbo_g: 40, gordura_g: 8, refeicoes: [refeicao(g)] });
const CARDAPIO = {
  versao: 1,
  criado_em: "x",
  modelos: [modelo(300)],
  semana: DIAS.map((dia) => ({ dia, modelo: "A" })),
  ajustes: [null, null, { delta: -200, modelo: modelo(200) }, null, null, null, { delta: 600, modelo: null }],
};
// Quarta-feira, 9 de dezembro.
beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-09T10:00:00") }));
afterEach(() => vi.useRealTimers());

function abrir(atual = semana(7)) {
  const chamadas: { url: string; method: string; body?: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      chamadas.push({ url: u, method, body });
      if (u === "/api/cardapio") return json({ cardapio: CARDAPIO });
      if (u === "/api/semana" && method === "GET") return json({ hoje: "2026-12-09", atual, proxima: semana(14) });
      if (u.startsWith("/api/semana"))
        return json((body as { extras: unknown[] }).extras.length ? semana(7, [0, 0, -200, -200, -200, 0, 700]) : semana(7, [0, -150, 0, 0, 0, 0, 0]));
      return json({ detail: "x" }, 404);
    }),
  );
  render(
    <MemoryRouter initialEntries={["/comida"]}>
      <Routes>
        <Route path="/comida" element={<Comida />} />
      </Routes>
    </MemoryRouter>,
  );
  return chamadas;
}
const usuario = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

describe("dias em que vou comer mais", () => {
  it("escolhe o dia, vê a semana calculada pelo servidor e salva", async () => {
    const chamadas = abrir();
    const user = usuario();
    await user.click(await screen.findByRole("button", { name: /vou comer mais/i }));
    const painel = screen.getByRole("region", { name: /dias em que vou comer mais/i });
    expect(await within(painel).findByRole("checkbox", { name: /segunda/ })).toBeDisabled();
    expect(within(painel).getByRole("button", { name: "Ajustar a semana" })).toBeDisabled();
    await user.click(within(painel).getByRole("checkbox", { name: "domingo" }));
    const kcal = within(painel).getByRole("textbox", { name: "Kcal a mais domingo" });
    await user.clear(kcal);
    await user.type(kcal, "5000");
    expect(within(painel).getByText(/entre 50 e 2.000/i)).toBeInTheDocument();
    await user.clear(kcal);
    await user.type(kcal, "700");
    expect(await within(painel).findByText(/ficam 100 kcal sem compensar/i)).toBeInTheDocument();
    expect(within(painel).getByRole("list", { name: "Meta de cada dia" })).toHaveTextContent("quarta 9/122.300 kcal−200");
    // Tocar na semana já escolhida não apaga a escolha nem trava o botão.
    await user.click(within(painel).getByRole("button", { name: "Esta semana" }));
    await user.click(within(painel).getByRole("button", { name: "Ajustar a semana" }));
    expect(await screen.findByRole("status")).toHaveTextContent(/semana ajustada/i);
    expect(chamadas.find((c) => c.method === "PUT")!.body).toEqual({ proxima: false, extras: [{ dia: 6, kcal: 700 }] });
  });

  it("abre com o ajuste que já existe e desfaz", async () => {
    const chamadas = abrir(semana(7, [0, 0, -150, -150, -150, -150, 600]));
    const user = usuario();
    await user.click(await screen.findByRole("button", { name: /vou comer mais/i }));
    expect(await screen.findByRole("textbox", { name: "Kcal a mais domingo" })).toHaveValue("600");
    await user.click(screen.getByRole("button", { name: /desfazer este ajuste/i }));
    await waitFor(() => expect(chamadas.find((c) => c.method === "PUT")?.body).toEqual({ proxima: false, extras: [] }));
    expect(await screen.findByRole("status")).toHaveTextContent(/150 kcal abaixo/);
  });

  it("o cardápio mostra as porções do dia baixo e sai de cena no alto", async () => {
    abrir();
    const user = usuario();
    expect(await screen.findByText("Arroz · 200 g")).toBeInTheDocument();
    expect(screen.getByText(/−200 kcal neste dia/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "domingo" }));
    expect(screen.getByText(/o cardápio não vale neste dia/i)).toBeInTheDocument();
    expect(screen.queryByText(/Arroz/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "segunda" }));
    expect(screen.getByText("Arroz · 300 g")).toBeInTheDocument();
  });

  it("o Hoje explica a meta menor, e o card do coach mostra os sete dias", async () => {
    const metas = { kcal: 2300, proteina_g: 144, carbo_g: 200, gordura_g: 60, agua_ml: 2800, origem: "formula" };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: RequestInfo | URL) =>
        String(u) === "/api/hoje"
          ? json({
              data: "2026-12-09", metas, consumido: { kcal: 0, proteina_g: 0, carbo_g: 0, gordura_g: 0 }, agua_ml: 0, refeicoes: [],
              ajuste: { delta: -200, dias_altos: ["sábado", "domingo"], metas_normais: { ...metas, kcal: 2500 } },
            })
          : json({ detail: "x" }, 404),
      ),
    );
    const { unmount } = render(<MemoryRouter><Hoje /></MemoryRouter>);
    expect(await screen.findByText("−200 kcal hoje, para compensar sábado e domingo.")).toBeInTheDocument();
    unmount();
    const s = semana(7, [-100, -100, -100, -100, -100, -100, 600]);
    render(
      <Aprovacao
        pendente={{ ferramenta: "propor_semana", args: { justificativa: "praia", ...s }, descricao: "x" }}
        decidindo={false}
        onDecidir={() => {}}
      />,
    );
    const card = screen.getByRole("region", { name: /comer mais/i });
    expect(card).toHaveTextContent("domingo 13/123.100 kcal+600");
    expect(card).toHaveTextContent(/o total da semana fica igual/i);
  });
});
