import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bipe } from "../aviso";
import SessaoTreino from "./SessaoTreino";

vi.mock("../aviso", () => ({ bipe: vi.fn(), destravarSom: vi.fn(), useTelaAcesa: vi.fn() }));

function json(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const SUPINO = {
  ordem: 0,
  exercicio_id: "supino_reto",
  nome: "Supino reto com barra",
  series_planejadas: 3,
  reps_min: 8,
  reps_max: 12,
  descanso_s: 90,
  feitas: [] as { ordem: number; carga_kg: number | null; reps: number }[],
  ultima: { data: "2026-11-25", local: "Smart Fit", series: [{ carga_kg: 30, reps: 10 }, { carga_kg: 30, reps: 9 }] },
};

const SESSAO = {
  id: 7,
  data: "2026-11-28",
  nome: "Superior A",
  plano_dia: 0,
  local: "Smart Fit",
  iniciada_em: new Date().toISOString(),
  finalizada_em: null,
  exercicios: [SUPINO],
};

type Chamada = { url: string; method: string; body?: unknown };

function servidor(rotas: (u: string, method: string, body: unknown) => Response | undefined) {
  const chamadas: Chamada[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      chamadas.push({ url: u, method, body });
      if (u === "/api/locais") return json(["Smart Fit"]);
      return rotas(u, method, body) ?? json({ detail: "Not Found" }, 404);
    }),
  );
  return chamadas;
}

function renderSessao() {
  return render(
    <MemoryRouter initialEntries={["/treino/sessao/7"]}>
      <Routes>
        <Route path="/treino/sessao/:id" element={<SessaoTreino />} />
        <Route path="/treino" element={<p>tela do treino</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("SessaoTreino", () => {
  it("mostra a última vez e já preenche as séries com ela", async () => {
    servidor((u) => (u === "/api/sessoes/7" ? json(SESSAO) : undefined));
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    expect(within(ex).getByText(/última vez: 30 kg × 10, 30 kg × 9/i)).toBeInTheDocument();
    const cargas = within(ex).getAllByRole("textbox", { name: /carga/i });
    expect(cargas).toHaveLength(3);
    expect(cargas[0]).toHaveValue("30");
    expect(within(ex).getAllByRole("spinbutton", { name: /reps/i })[1]).toHaveValue(9);
  });

  it("marcar a série salva na hora e começa o descanso", async () => {
    const chamadas = servidor((u, method, body) => {
      if (u === "/api/sessoes/7" && method === "GET") return json(SESSAO);
      if (u === "/api/sessoes/7/series" && method === "PUT") {
        const b = body as { ordem: number; carga_kg: number; reps: number };
        return json({ ...SESSAO, exercicios: [{ ...SUPINO, feitas: [{ ordem: b.ordem, carga_kg: b.carga_kg, reps: b.reps }] }] });
      }
    });
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    const carga = within(ex).getAllByRole("textbox", { name: /carga/i })[0];
    await user.clear(carga);
    await user.type(carga, "32.5");
    await user.click(within(ex).getAllByRole("button", { name: /marcar série/i })[0]);
    await waitFor(() => expect(chamadas.some((c) => c.method === "PUT")).toBe(true));
    expect(chamadas.find((c) => c.method === "PUT")!.body).toEqual({ ordem_exercicio: 0, ordem: 0, carga_kg: 32.5, reps: 10 });
    expect(await screen.findByRole("timer", { name: /descanso/i })).toHaveTextContent("1:30");
    expect(within(ex).getAllByRole("button", { name: /desmarcar série/i })).toHaveLength(1);
  });

  it("desmarcar apaga a série", async () => {
    const feita = { ...SUPINO, feitas: [{ ordem: 0, carga_kg: 30, reps: 10 }] };
    const chamadas = servidor((u, method) => {
      if (u === "/api/sessoes/7" && method === "GET") return json({ ...SESSAO, exercicios: [feita] });
      if (u === "/api/sessoes/7/series/0/0" && method === "DELETE") return json(SESSAO);
    });
    const user = userEvent.setup();
    renderSessao();
    await user.click(await screen.findByRole("button", { name: /desmarcar série/i }));
    await waitFor(() => expect(chamadas.some((c) => c.method === "DELETE")).toBe(true));
  });

  it("+ série acrescenta uma linha", async () => {
    servidor((u) => (u === "/api/sessoes/7" ? json(SESSAO) : undefined));
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    await user.click(within(ex).getByRole("button", { name: /\+ série/i }));
    expect(within(ex).getAllByRole("textbox", { name: /carga/i })).toHaveLength(4);
  });

  it("trocar o exercício só no dia", async () => {
    const chamadas = servidor((u, method) => {
      if (u === "/api/sessoes/7" && method === "GET") return json(SESSAO);
      if (u.startsWith("/api/exercicios?q=")) return json([{ id: "supino_halteres", nome: "Supino reto com halteres", grupo: "peito", equipamentos: [] }]);
      if (u === "/api/sessoes/7/exercicios/0" && method === "PUT")
        return json({ ...SESSAO, exercicios: [{ ...SUPINO, exercicio_id: "supino_halteres", nome: "Supino reto com halteres", ultima: null }] });
    });
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    await user.click(within(ex).getByRole("button", { name: /trocar/i }));
    await user.type(screen.getByRole("searchbox", { name: /buscar exercício/i }), "supino");
    await user.click(await screen.findByRole("button", { name: "Supino reto com halteres" }));
    expect(await screen.findByRole("region", { name: "Supino reto com halteres" })).toBeInTheDocument();
    expect(chamadas.find((c) => c.method === "PUT")!.body).toEqual({ exercicio_id: "supino_halteres" });
  });

  it("trocar mostra os substitutos na hora, sem os que já estão na sessão", async () => {
    const remada = { ...SUPINO, ordem: 1, exercicio_id: "remada_curvada", nome: "Remada curvada" };
    const chamadas = servidor((u, method) => {
      if (u === "/api/sessoes/7" && method === "GET") return json({ ...SESSAO, exercicios: [SUPINO, remada] });
      if (u === "/api/exercicios/supino_reto/substitutos")
        return json([
          { id: "supino_halteres", nome: "Supino reto com halteres", grupo: "peito", tipo: "movimento" },
          { id: "supino_maquina", nome: "Supino máquina", grupo: "peito", tipo: "movimento" },
          { id: "crossover", nome: "Crossover", grupo: "peito", tipo: "musculo" },
          { id: "remada_curvada", nome: "Remada curvada", grupo: "costas", tipo: "musculo" },
        ]);
      if (u === "/api/sessoes/7/exercicios/0" && method === "PUT")
        return json({ ...SESSAO, exercicios: [{ ...SUPINO, exercicio_id: "supino_maquina", nome: "Supino máquina", ultima: null }, remada] });
    });
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    await user.click(within(ex).getByRole("button", { name: /trocar/i }));
    const movimento = await screen.findByRole("list", { name: /mesmo movimento/i });
    expect(within(movimento).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Supino reto com halteres",
      "Supino máquina",
    ]);
    // Sem foco na busca: no iPhone o teclado abriria por cima dos substitutos.
    expect(screen.getByRole("searchbox", { name: /buscar exercício/i })).not.toHaveFocus();
    const musculo = screen.getByRole("list", { name: /mesmo músculo/i });
    expect(within(musculo).getAllByRole("button").map((b) => b.textContent)).toEqual(["Crossover"]);
    await user.click(within(movimento).getByRole("button", { name: "Supino máquina" }));
    expect(await screen.findByRole("region", { name: "Supino máquina" })).toBeInTheDocument();
    expect(chamadas.find((c) => c.method === "PUT")!.body).toEqual({ exercicio_id: "supino_maquina" });
  });

  it("sem substitutos no equipamento, diz isso e foca a busca", async () => {
    servidor((u, method) => {
      if (u === "/api/sessoes/7" && method === "GET") return json(SESSAO);
      if (u === "/api/exercicios/supino_reto/substitutos") return json([]);
    });
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    await user.click(within(ex).getByRole("button", { name: /trocar/i }));
    expect(await screen.findByText(/sem substitutos no seu equipamento/i)).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: /buscar exercício/i })).toHaveFocus();
  });

  it("erro ao carregar os substitutos avisa e foca a busca", async () => {
    servidor((u, method) => {
      if (u === "/api/sessoes/7" && method === "GET") return json(SESSAO);
      if (u === "/api/exercicios/supino_reto/substitutos") return json({ detail: "x" }, 500);
    });
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    await user.click(within(ex).getByRole("button", { name: /trocar/i }));
    expect(await screen.findByText(/não deu para carregar os substitutos/i)).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: /buscar exercício/i })).toHaveFocus();
  });

  it("trocar com séries feitas avisa que elas ficam e o novo entra abaixo", async () => {
    const feito = { ...SUPINO, feitas: [{ ordem: 0, carga_kg: 30, reps: 10 }, { ordem: 1, carga_kg: 30, reps: 9 }] };
    servidor((u, method) => {
      if (u === "/api/sessoes/7" && method === "GET") return json({ ...SESSAO, exercicios: [feito] });
      if (u === "/api/exercicios/supino_reto/substitutos") return json([]);
    });
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    await user.click(within(ex).getByRole("button", { name: /trocar/i }));
    expect(within(ex).getByText(/as 2 séries feitas ficam neste exercício/i)).toBeInTheDocument();
  });

  it("finalizar mostra o resumo", async () => {
    servidor((u, method) => {
      if (u === "/api/sessoes/7" && method === "GET") return json(SESSAO);
      if (u === "/api/sessoes/7/finalizar" && method === "POST") return json({ duracao_min: 52, series: 14, volume_kg: 4320 });
    });
    vi.spyOn(window, "confirm").mockReturnValue(true); // nenhuma série marcada: o app confirma antes
    const user = userEvent.setup();
    renderSessao();
    await user.click(await screen.findByRole("button", { name: /finalizar/i }));
    const resumo = await screen.findByRole("region", { name: /treino concluído/i });
    expect(resumo).toHaveTextContent("52 min");
    expect(resumo).toHaveTextContent("14 séries");
    expect(resumo).toHaveTextContent("4.320 kg");
  });

  it("sair e voltar mantém o que foi digitado sem ✓, as linhas extras e o descanso", async () => {
    servidor((u, method, body) => {
      if (u === "/api/sessoes/7" && method === "GET") return json(SESSAO);
      if (u === "/api/sessoes/7/series" && method === "PUT") {
        const b = body as { ordem: number; carga_kg: number; reps: number };
        return json({ ...SESSAO, exercicios: [{ ...SUPINO, feitas: [{ ordem: b.ordem, carga_kg: b.carga_kg, reps: b.reps }] }] });
      }
    });
    const user = userEvent.setup();
    const { unmount } = renderSessao();
    let ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    await user.click(within(ex).getAllByRole("button", { name: /marcar série/i })[0]);
    await screen.findByRole("timer", { name: /descanso/i });
    await user.click(within(ex).getByRole("button", { name: /\+ série/i }));
    const carga = within(ex).getAllByRole("textbox", { name: /carga/i })[1];
    await user.clear(carga);
    await user.type(carga, "35");
    unmount();

    renderSessao();
    ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    const cargas = within(ex).getAllByRole("textbox", { name: /carga/i });
    expect(cargas).toHaveLength(4);
    expect(cargas[1]).toHaveValue("35");
    expect(screen.getByRole("timer", { name: /descanso/i })).toBeInTheDocument();
  });

  it("finalizar apaga o rascunho do aparelho", async () => {
    servidor((u, method) => {
      if (u === "/api/sessoes/7" && method === "GET") return json(SESSAO);
      if (u === "/api/sessoes/7/finalizar" && method === "POST") return json({ duracao_min: 52, series: 14, volume_kg: 4320 });
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    await user.type(within(ex).getAllByRole("textbox", { name: /carga/i })[2], "5");
    expect(localStorage.length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: /finalizar/i }));
    await screen.findByRole("region", { name: /treino concluído/i });
    expect(localStorage.length).toBe(0);
  });

  it("aceita carga com vírgula", async () => {
    const chamadas = servidor((u, method) => {
      if (u === "/api/sessoes/7" && method === "GET") return json(SESSAO);
      if (u === "/api/sessoes/7/series" && method === "PUT") return json(SESSAO);
    });
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    const carga = within(ex).getAllByRole("textbox", { name: /carga/i })[0];
    await user.clear(carga);
    await user.type(carga, "32,5");
    await user.click(within(ex).getAllByRole("button", { name: /marcar série 1/i })[0]);
    await waitFor(() => expect(chamadas.find((c) => c.method === "PUT")?.body).toMatchObject({ carga_kg: 32.5 }));
  });

  it("carga inválida não vira peso do corpo: o ✓ fica bloqueado", async () => {
    servidor((u) => (u === "/api/sessoes/7" ? json(SESSAO) : undefined));
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    const carga = within(ex).getAllByRole("textbox", { name: /carga/i })[0];
    await user.clear(carga);
    await user.type(carga, "3x");
    expect(within(ex).getAllByRole("button", { name: /marcar série 1/i })[0]).toBeDisabled();
  });

  it("marcar a série extra não cria mais uma linha", async () => {
    servidor((u, method, body) => {
      if (u === "/api/sessoes/7" && method === "GET") return json(SESSAO);
      if (u === "/api/sessoes/7/series" && method === "PUT") {
        const b = body as { ordem: number; carga_kg: number; reps: number };
        return json({ ...SESSAO, exercicios: [{ ...SUPINO, feitas: [{ ordem: b.ordem, carga_kg: b.carga_kg, reps: b.reps }] }] });
      }
    });
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    await user.click(within(ex).getByRole("button", { name: /\+ série/i }));
    await user.click(within(ex).getByRole("button", { name: /marcar série 4/i }));
    await within(ex).findByRole("button", { name: /desmarcar série 4/i });
    expect(within(ex).getAllByRole("textbox", { name: /carga/i })).toHaveLength(4);
  });

  it("sessão finalizada é só leitura", async () => {
    const feita = { ...SUPINO, feitas: [{ ordem: 0, carga_kg: 30, reps: 10 }] };
    servidor((u) =>
      u === "/api/sessoes/7" ? json({ ...SESSAO, finalizada_em: "2026-11-28T12:00:00Z", exercicios: [feita] }) : undefined,
    );
    renderSessao();
    expect(await screen.findByText(/treino finalizado/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /finalizar/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /marcar série/i })).not.toBeInTheDocument();
  });
});


// ---------- aviso de fim do descanso ----------

const chaveBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;

function comPush({
  inscrito,
  permissao = "granted",
  chaveDaInscricao = "BPublica",
}: {
  inscrito: boolean;
  permissao?: NotificationPermission;
  chaveDaInscricao?: string;
}) {
  const unsubscribe = vi.fn(async () => true);
  const sub = {
    endpoint: "https://web.push.apple.com/x",
    options: { applicationServerKey: chaveBytes(chaveDaInscricao) },
    unsubscribe,
    toJSON: () => ({ endpoint: "https://web.push.apple.com/x", keys: { p256dh: "p", auth: "a" } }),
  };
  const subscribe = vi.fn(async () => sub);
  const requestPermission = vi.fn(async () => "granted" as NotificationPermission);
  vi.stubGlobal("PushManager", function PushManager() {});
  vi.stubGlobal("Notification", { permission: permissao, requestPermission });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      register: vi.fn(async () => ({})),
      ready: Promise.resolve({ pushManager: { getSubscription: async () => (inscrito ? sub : null), subscribe } }),
    },
  });
  return { subscribe, requestPermission, unsubscribe };
}

function semPush() {
  // @ts-expect-error: some só neste teste
  delete navigator.serviceWorker;
  vi.unstubAllGlobals();
}

function sessaoComMarcar(extra?: (u: string, method: string, body: unknown) => Response | undefined, descanso = 90) {
  const ex = { ...SUPINO, descanso_s: descanso };
  return servidor((u, method, body) => {
    if (u === "/api/sessoes/7" && method === "GET") return json({ ...SESSAO, exercicios: [ex] });
    if (u === "/api/sessoes/7/series" && method === "PUT")
      return json({ ...SESSAO, exercicios: [{ ...ex, feitas: [{ ordem: 0, carga_kg: 30, reps: 10 }] }] });
    return extra?.(u, method, body);
  });
}

async function marcarPrimeira(user: ReturnType<typeof userEvent.setup>) {
  const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
  await user.click(within(ex).getAllByRole("button", { name: /marcar série/i })[0]);
}

describe("aviso de fim do descanso", () => {
  afterEach(semPush);

  it("com o app aberto, o fim do descanso bipa e avisa na tela", async () => {
    sessaoComMarcar(undefined, 1);
    const user = userEvent.setup();
    renderSessao();
    await marcarPrimeira(user);
    expect(await screen.findByRole("status", {}, { timeout: 3000 })).toHaveTextContent(/descanso acabou/i);
    expect(bipe).toHaveBeenCalledTimes(1);
  });

  it("aparelho inscrito: marcar agenda o push com a próxima série; pular cancela", async () => {
    comPush({ inscrito: true });
    const chamadas = sessaoComMarcar((u, method) => {
      if (u === "/api/push/chave") return json({ chave: "BPublica" });
      if (u === "/api/push/inscricao" && method === "POST") return json(null, 204);
      if (u === "/api/push/descanso" && method === "POST") return json({ agendado: true });
      if (u === "/api/push/descanso" && method === "DELETE") return json(null, 204);
    });
    const user = userEvent.setup();
    renderSessao();
    await waitFor(() => expect(chamadas.some((c) => c.url === "/api/push/inscricao")).toBe(true));
    expect(screen.queryByRole("button", { name: /avisar no fim do descanso/i })).not.toBeInTheDocument();
    await marcarPrimeira(user);
    await waitFor(() => expect(chamadas.some((c) => c.url === "/api/push/descanso" && c.method === "POST")).toBe(true));
    expect(chamadas.find((c) => c.url === "/api/push/descanso")!.body).toEqual({
      segundos: 90,
      corpo: "Supino reto com barra · série 2 de 3",
      sessao_id: 7,
    });
    await user.click(within(await screen.findByRole("timer")).getByRole("button", { name: /pular/i }));
    await waitFor(() => expect(chamadas.some((c) => c.url === "/api/push/descanso" && c.method === "DELETE")).toBe(true));
  });

  it("pular antes de o agendamento responder ainda cancela o push", async () => {
    comPush({ inscrito: true });
    let responder: (r: Response) => void = () => {};
    const chamadas = sessaoComMarcar((u, method) => {
      if (u === "/api/push/chave") return json({ chave: "BPublica" });
      if (u === "/api/push/inscricao") return json(null, 204);
      if (u === "/api/push/descanso" && method === "DELETE") return json(null, 204);
    });
    const fetchBase = globalThis.fetch as unknown as (u: RequestInfo | URL, i?: RequestInit) => Promise<Response>;
    vi.stubGlobal(
      "fetch",
      vi.fn((u: RequestInfo | URL, i?: RequestInit) =>
        String(u) === "/api/push/descanso" && i?.method === "POST"
          ? (chamadas.push({ url: String(u), method: "POST" }), new Promise<Response>((r) => (responder = r)))
          : fetchBase(u, i),
      ),
    );
    const user = userEvent.setup();
    renderSessao();
    await waitFor(() => expect(chamadas.some((c) => c.url === "/api/push/inscricao")).toBe(true));
    await marcarPrimeira(user);
    await waitFor(() => expect(chamadas.some((c) => c.url === "/api/push/descanso" && c.method === "POST")).toBe(true));
    await user.click(within(await screen.findByRole("timer")).getByRole("button", { name: /pular/i }));
    const deletes = () => chamadas.filter((c) => c.url === "/api/push/descanso" && c.method === "DELETE").length;
    const antes = deletes();
    // O servidor recebeu o agendamento depois do cancelamento e agendou: a tela desfaz na chegada.
    responder(json({ agendado: true }));
    await waitFor(() => expect(deletes()).toBe(antes + 1));
  });

  it("chaves do servidor trocadas: refaz a inscrição sozinho", async () => {
    const { subscribe, unsubscribe } = comPush({ inscrito: true, chaveDaInscricao: "QVZlbGhh" });
    const chamadas = sessaoComMarcar((u) => {
      if (u === "/api/push/chave") return json({ chave: "BPublica" });
      if (u === "/api/push/inscricao") return json(null, 204);
    });
    renderSessao();
    await waitFor(() => expect(chamadas.some((c) => c.url === "/api/push/inscricao")).toBe(true));
    expect(unsubscribe).toHaveBeenCalled();
    expect(subscribe).toHaveBeenCalled();
    expect(await screen.findByText(/aviso ligado/i)).toBeInTheDocument();
  });

  it("voltar do segundo plano depois do fim não bipa (o push já avisou)", async () => {
    sessaoComMarcar(undefined, 1);
    const user = userEvent.setup();
    renderSessao();
    await marcarPrimeira(user);
    await screen.findByRole("timer");
    const visivel = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await new Promise((r) => setTimeout(r, 1300));
    visivel.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(screen.queryByRole("timer")).not.toBeInTheDocument(), { timeout: 3000 });
    expect(bipe).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("aparelho sem inscrição: o botão pede a permissão e inscreve", async () => {
    const { subscribe, requestPermission } = comPush({ inscrito: false, permissao: "default" });
    const chamadas = sessaoComMarcar((u, method) => {
      if (u === "/api/push/chave") return json({ chave: "BPublica" });
      if (u === "/api/push/inscricao" && method === "POST") return json(null, 204);
    });
    const user = userEvent.setup();
    renderSessao();
    await user.click(await screen.findByRole("button", { name: /avisar no fim do descanso/i }));
    expect(requestPermission).toHaveBeenCalled();
    await waitFor(() => expect(chamadas.some((c) => c.url === "/api/push/inscricao")).toBe(true));
    expect(subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true }));
    expect(await screen.findByText(/aviso ligado/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /avisar no fim do descanso/i })).not.toBeInTheDocument();
  });

  it("notificação bloqueada: explica onde liberar", async () => {
    comPush({ inscrito: false, permissao: "denied" });
    sessaoComMarcar((u) => (u === "/api/push/chave" ? json({ chave: "BPublica" }) : undefined));
    renderSessao();
    expect(await screen.findByText(/ajustes/i)).toBeInTheDocument();
  });

  it("iPhone no Safari: sugere instalar o app para receber o aviso", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)");
    sessaoComMarcar();
    renderSessao();
    expect(await screen.findByText(/tela inicial/i)).toBeInTheDocument();
  });

  it("servidor sem push: nada de botão", async () => {
    comPush({ inscrito: false, permissao: "default" });
    const chamadas = sessaoComMarcar();
    renderSessao();
    await waitFor(() => expect(chamadas.some((c) => c.url === "/api/push/chave")).toBe(true));
    await screen.findByRole("region", { name: "Supino reto com barra" });
    expect(screen.queryByRole("button", { name: /avisar no fim do descanso/i })).not.toBeInTheDocument();
  });
});
