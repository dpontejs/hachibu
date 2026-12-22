import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { EVENTO_REGISTRO } from "../coach/abrir";
import Hoje from "./Hoje";

const HOJE = {
  data: "2026-11-26",
  metas: { kcal: 2300, proteina_g: 170, carbo_g: 250, gordura_g: 70, agua_ml: 3000 },
  consumido: { kcal: 1640, proteina_g: 128, carbo_g: 180, gordura_g: 48 },
  agua_ml: 1500,
  refeicoes: [
    { id: 1, nome: "Café da manhã", kcal: 520, criado_em: "2026-11-26T10:05:00Z" },
    { id: 2, nome: "Almoço", kcal: 1120, criado_em: "2026-11-26T15:30:00Z" },
  ],
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderHoje() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <Hoje />
    </MemoryRouter>,
  );
}

describe("Hoje", () => {
  it("mostra kcal consumidas, restantes e 6 de 12 gotas", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(HOJE)),
    );
    const { container } = renderHoje();

    expect(await screen.findByText("1640")).toBeInTheDocument();
    expect(screen.getByText("660 restantes")).toBeInTheDocument();

    const gotas = container.querySelectorAll("[data-gota]");
    expect(gotas).toHaveLength(12);
    const cheias = container.querySelectorAll('[data-gota="cheia"]');
    expect(cheias).toHaveLength(6);

    expect(screen.getByText("Almoço")).toBeInTheDocument();
  });

  it("mostra a origem da meta e abre os itens da refeição ao tocar", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json({
          ...HOJE,
          metas: { ...HOJE.metas, origem: "profissional" },
          refeicoes: [
            { ...HOJE.refeicoes[0], itens: [] },
            {
              ...HOJE.refeicoes[1],
              itens: [{ nome: "Arroz, integral, cozido", gramas: 150, kcal: 185.3 }],
            },
          ],
        }),
      ),
    );
    renderHoje();

    expect(await screen.findByText("seu nutricionista")).toBeInTheDocument();
    expect(screen.queryByText("Arroz, integral, cozido")).not.toBeInTheDocument();

    const almoco = screen.getByRole("button", { name: /Almoço/ });
    expect(almoco).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(almoco);

    expect(almoco).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Arroz, integral, cozido")).toBeInTheDocument();
    expect(screen.getByText("150 g")).toBeInTheDocument();
    // Refeição manual (sem itens) também abre: é onde fica o "apagar".
    await userEvent.click(screen.getByRole("button", { name: /Café da manhã/ }));
    expect(screen.getByRole("button", { name: /apagar café da manhã/i })).toBeInTheDocument();
  });

  it("apaga uma refeição duplicada depois de confirmar e recarrega o dia", async () => {
    let refeicoes = HOJE.refeicoes;
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url) === "/api/refeicoes/2" && init?.method === "DELETE") {
        refeicoes = [HOJE.refeicoes[0]];
        return new Response(null, { status: 204 });
      }
      return json({ ...HOJE, refeicoes });
    });
    vi.stubGlobal("fetch", fetchMock);
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    renderHoje();
    await user.click(await screen.findByRole("button", { name: /Almoço/ }));
    await user.click(screen.getByRole("button", { name: /apagar almoço/i }));
    expect(confirmar).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText("Almoço")).not.toBeInTheDocument());
    expect(screen.getByText("Café da manhã")).toBeInTheDocument();
  });

  it("sem confirmar, nada é apagado", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => json(HOJE));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const user = userEvent.setup();
    renderHoje();
    await user.click(await screen.findByRole("button", { name: /Café da manhã/ }));
    await user.click(screen.getByRole("button", { name: /apagar café da manhã/i }));
    expect(fetchMock.mock.calls.some(([, i]) => i?.method === "DELETE")).toBe(false);
  });

  it("dois toques em apagar não pedem duas vezes", async () => {
    let soltar: () => void = () => {};
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "DELETE") {
        await new Promise<void>((r) => (soltar = r));
        return new Response(null, { status: 204 });
      }
      return json(HOJE);
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    renderHoje();
    await user.click(await screen.findByRole("button", { name: /Almoço/ }));
    const apagar = screen.getByRole("button", { name: /apagar almoço/i });
    await user.click(apagar);
    expect(apagar).toBeDisabled();
    soltar();
  });

  it("registra água e recarrega o dia", async () => {
    let agua = 1500;
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url) === "/api/agua" && init?.method === "POST") {
        agua += JSON.parse(String(init.body)).ml;
        return json({ ok: true }, 201);
      }
      return json({ ...HOJE, agua_ml: agua });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { container } = renderHoje();
    await screen.findByText("1640");

    await userEvent.click(screen.getByRole("button", { name: "+500 ml" }));

    await waitFor(() =>
      expect(container.querySelectorAll('[data-gota="cheia"]')).toHaveLength(8),
    );
    const post = fetchMock.mock.calls.find(([u]) => String(u) === "/api/agua");
    expect(post?.[1]?.credentials).toBe("include");
  });

  describe("água manual e desfazer", () => {
    function servidorAgua() {
      let agua = 1500;
      const registros = new Map<number, number>();
      let proximo = 1;
      const chamadas: { url: string; method: string; body?: unknown }[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
          const u = String(url);
          const method = init?.method ?? "GET";
          chamadas.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
          if (u === "/api/agua" && method === "POST") {
            const ml = JSON.parse(String(init!.body)).ml;
            agua += ml;
            registros.set(proximo, ml);
            return json({ id: proximo++ }, 201);
          }
          const apagar = u.match(/^\/api\/agua\/(\d+)$/);
          if (apagar && method === "DELETE") {
            agua -= registros.get(Number(apagar[1])) ?? 0;
            return new Response(null, { status: 204 });
          }
          return json({ ...HOJE, agua_ml: agua });
        }),
      );
      return chamadas;
    }

    it("registra uma quantidade digitada", async () => {
      const chamadas = servidorAgua();
      const user = userEvent.setup();
      renderHoje();
      await user.click(await screen.findByRole("button", { name: /^outro$/i }));
      await user.type(screen.getByRole("textbox", { name: /quantos ml/i }), "330");
      await user.click(screen.getByRole("button", { name: /^adicionar$/i }));
      await waitFor(() => expect(chamadas.some((c) => c.method === "POST")).toBe(true));
      expect(chamadas.find((c) => c.method === "POST")!.body).toEqual({ ml: 330 });
      expect(await screen.findByText("1,8 / 3 L")).toBeInTheDocument();
    });

    it("quantidade fora da faixa avisa no campo e não grava", async () => {
      const chamadas = servidorAgua();
      const user = userEvent.setup();
      renderHoje();
      await user.click(await screen.findByRole("button", { name: /^outro$/i }));
      const campo = screen.getByRole("textbox", { name: /quantos ml/i });
      await user.type(campo, "3300");
      await user.click(screen.getByRole("button", { name: /^adicionar$/i }));
      expect(campo).toHaveAccessibleDescription(/inteiro de 1 a 2000 ml/i);
      expect(screen.getByRole("alert")).toHaveTextContent(/inteiro de 1 a 2000 ml/i);
      await user.clear(campo);
      await user.type(campo, "330,5"); // vírgula do teclado pt-BR: mensagem clara, não um botão travado
      await user.click(screen.getByRole("button", { name: /^adicionar$/i }));
      expect(screen.getByRole("alert")).toHaveTextContent(/inteiro de 1 a 2000 ml/i);
      expect(chamadas.some((c) => c.method === "POST")).toBe(false);
    });

    it("falha de rede mantém o valor digitado e mostra o erro no campo", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: RequestInfo | URL, init?: RequestInit) =>
          String(url) === "/api/agua" && init?.method === "POST" ? json({ detail: "x" }, 500) : json(HOJE),
        ),
      );
      const user = userEvent.setup();
      renderHoje();
      await user.click(await screen.findByRole("button", { name: /^outro$/i }));
      const campo = screen.getByRole("textbox", { name: /quantos ml/i });
      await user.type(campo, "330");
      await user.click(screen.getByRole("button", { name: /^adicionar$/i }));
      await waitFor(() => expect(campo).toHaveAttribute("aria-invalid", "true"));
      expect(campo).toHaveValue("330");
    });

    it("depois de registrar, anuncia e foca o desfazer", async () => {
      servidorAgua();
      const user = userEvent.setup();
      renderHoje();
      await user.click(await screen.findByRole("button", { name: "+250 ml" }));
      expect(await screen.findByRole("status")).toHaveTextContent("+250 ml registrados");
      const desfazer = screen.getByRole("button", { name: /desfazer \+250 ml/i });
      await waitFor(() => expect(desfazer).toBeEnabled());
      expect(desfazer).toHaveFocus();
    });

    it("desfazer de um registro que já sumiu tira o botão", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
          if (String(url) === "/api/agua" && init?.method === "POST") return json({ id: 9 }, 201);
          if (String(url) === "/api/agua/9") return json({ detail: "agua_inexistente" }, 404);
          return json(HOJE);
        }),
      );
      const user = userEvent.setup();
      renderHoje();
      await user.click(await screen.findByRole("button", { name: "+250 ml" }));
      await user.click(await screen.findByRole("button", { name: /desfazer/i }));
      await waitFor(() => expect(screen.queryByRole("button", { name: /desfazer/i })).not.toBeInTheDocument());
    });

    it("desfazer apaga o último registro", async () => {
      const chamadas = servidorAgua();
      const user = userEvent.setup();
      renderHoje();
      await user.click(await screen.findByRole("button", { name: "+500 ml" }));
      await user.click(await screen.findByRole("button", { name: /desfazer \+500 ml/i }));
      await waitFor(() => expect(chamadas.some((c) => c.method === "DELETE" && c.url === "/api/agua/1")).toBe(true));
      expect(await screen.findByText("1,5 / 3 L")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /desfazer/i })).not.toBeInTheDocument();
    });
  });

  it("registro feito pelo coach (painel do desktop) recarrega o dia", async () => {
    let agua = 1500;
    vi.stubGlobal("fetch", vi.fn(async () => json({ ...HOJE, agua_ml: agua })));
    renderHoje();
    expect(await screen.findByText("1,5 / 3 L")).toBeInTheDocument();
    agua = 2000; // o coach registrou 500 ml
    window.dispatchEvent(new Event(EVENTO_REGISTRO));
    expect(await screen.findByText("2 / 3 L")).toBeInTheDocument();
  });
});

describe("Suplementos no Hoje", () => {
  it("lista as doses do dia e o check marca e desmarca", async () => {
    let tomado: number | null = null;
    const chamadas: { url: string; method: string; body?: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        const method = init?.method ?? "GET";
        chamadas.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (u === "/api/suplementos/hoje")
          return json([
            { suplemento_id: 3, nome: "Creatina", dose: "3 g", horario: "08:00", tomado_id: tomado },
          ]);
        if (u === "/api/suplementos/3/tomado" && method === "POST") {
          tomado = 11;
          return json({ id: 11 }, 201);
        }
        if (u === "/api/suplementos/tomado/11" && method === "DELETE") {
          tomado = null;
          return new Response(null, { status: 204 });
        }
        return json(HOJE);
      }),
    );
    const user = userEvent.setup();
    renderHoje();
    const sup = await screen.findByRole("region", { name: /suplementos/i });
    const check = within(sup).getByRole("checkbox", { name: /08:00 · creatina · 3 g/i });
    expect(check).not.toBeChecked();
    await user.click(check);
    await waitFor(() => expect(within(sup).getByRole("checkbox", { name: /creatina/i })).toBeChecked());
    expect(chamadas.find((c) => c.method === "POST")!.body).toEqual({ horario: "08:00" });
    await user.click(within(sup).getByRole("checkbox", { name: /creatina/i }));
    await waitFor(() => expect(within(sup).getByRole("checkbox", { name: /creatina/i })).not.toBeChecked());
  });

  it("sem suplementos, não aparece nada", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: RequestInfo | URL) => (String(url) === "/api/suplementos/hoje" ? json([]) : json(HOJE))));
    renderHoje();
    await screen.findByText("1640");
    expect(screen.queryByRole("region", { name: /suplementos/i })).not.toBeInTheDocument();
  });
});
