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
    // Coluna "Anterior": a série correspondente da última vez, e o local dela no cabeçalho.
    expect(within(ex).getByText("30 × 10")).toBeInTheDocument();
    expect(within(ex).getByText("30 × 9")).toBeInTheDocument();
    expect(within(ex).getByText(/última vez: 25\/11 · smart fit/i)).toBeInTheDocument();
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
    expect(chamadas.find((c) => c.method === "PUT")!.body).toEqual({ ordem_exercicio: 0, ordem: 0, carga_kg: 32.5, reps: 10, tipo: "normal" });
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

  it("diz quantas repetições deixar na reserva, quando há ciclo", async () => {
    const comReserva = [{ ...SUPINO, rir: 1 }, { ...SUPINO, ordem: 1, exercicio_id: "x", nome: "Extensora", rir: 0 }, { ...SUPINO, ordem: 2, exercicio_id: "y", nome: "Rosca", rir: 1, tecnica: "falha" }];
    servidor((u) => (u === "/api/sessoes/7" ? json({ ...SESSAO, exercicios: comReserva }) : undefined));
    renderSessao();
    expect(await screen.findByRole("region", { name: "Supino reto com barra" })).toHaveTextContent("8–12 reps, pare com 1 na reserva");
    expect(screen.getByRole("region", { name: "Extensora" })).toHaveTextContent("vá até a última que sair limpa");
    expect(screen.getByRole("region", { name: "Rosca" })).toHaveTextContent("nas outras séries, pare com 1 na reserva");
  });

  it("sugere a carga e só muda quando o aluno usa, com as reps de volta à base da faixa", async () => {
    const comSugestao = { ...SUPINO, sugestao: { carga_kg: 32.5, motivo: "subir" } };
    servidor((u) => (u === "/api/sessoes/7" ? json({ ...SESSAO, exercicios: [comSugestao] }) : undefined));
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    const cargas = () => within(ex).getAllByRole("textbox", { name: /carga/i }).map((i) => (i as HTMLInputElement).value);
    expect(ex).toHaveTextContent(/topo em todas as séries/i);
    expect(cargas()).toEqual(["30", "30", "30"]);
    await user.click(within(ex).getByRole("button", { name: "usar 32,5 kg" }));
    expect(cargas()).toEqual(["32,5", "32,5", "32,5"]);
    expect(within(ex).getByRole("spinbutton", { name: "Reps da série 1" })).toHaveValue(8);
    expect(within(ex).queryByRole("button", { name: /usar/ })).not.toBeInTheDocument();
  });

  it("usar a sugestão respeita o que foi digitado e o rest-pause, e o aquecimento feito não a esconde", async () => {
    const e = {
      ...SUPINO, tecnica: "rest_pause", feitas: [{ ordem: 0, carga_kg: 15, reps: 12, tipo: "aquecimento" }],
      ultima: { ...SUPINO.ultima, series: [{ carga_kg: 30, reps: 12 }, { carga_kg: 30, reps: 12 }, { carga_kg: 30, reps: 4, tipo: "rest_pause" }] },
      sugestao: { carga_kg: 32, motivo: "subir" },
    };
    servidor((u) => (u === "/api/sessoes/7" ? json({ ...SESSAO, exercicios: [e] }) : undefined));
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    const terceira = within(ex).getByRole("textbox", { name: "Carga da série 3 (kg)" });
    await user.clear(terceira);
    await user.type(terceira, "25");
    await user.click(within(ex).getByRole("button", { name: "usar 32 kg" }));
    expect(within(ex).getAllByRole("textbox", { name: /carga/i }).map((i) => (i as HTMLInputElement).value).slice(0, 3)).toEqual(["15", "32", "25"]);
    expect(within(ex).getByRole("spinbutton", { name: "Reps da série 2" })).toHaveValue(8);
    expect(within(ex).getByRole("spinbutton", { name: "Reps da série 4" })).toHaveValue(4);
    expect(within(ex).queryByRole("button", { name: /usar/ })).not.toBeInTheDocument();
    expect(within(ex).getByRole("heading")).toHaveFocus();
  });

  /** Sessão viva: tirar uma do plano baixa `series_planejadas`; as acrescentadas, o servidor nem conhece. */
  function servidorQueTira(ex: object) {
    let atual = { ...SUPINO, ...ex };
    const chamadas = servidor((u, method, body) => {
      if (u === "/api/sessoes/7/exercicios/0/tirar-serie") {
        const { ordem } = body as { ordem: number };
        const feitas = atual.feitas.filter((f) => f.ordem !== ordem).map((f) => ({ ...f, ordem: f.ordem - (f.ordem > ordem ? 1 : 0) }));
        atual = { ...atual, feitas, series_planejadas: atual.series_planejadas - (ordem < atual.series_planejadas ? 1 : 0) };
      }
      if (u === "/api/sessoes/7" || method === "POST") return json({ ...SESSAO, exercicios: [atual] });
    });
    return chamadas;
  }
  const cargasDe = (ex: HTMLElement) =>
    within(ex).getAllByRole("textbox", { name: /carga/i }).map((i) => (i as HTMLInputElement).value);
  const tirarLinha = async (user: ReturnType<typeof userEvent.setup>, ex: HTMLElement, n: number) => {
    await user.click(within(ex).getByRole("button", { name: new RegExp(`tipo da linha ${n}:`, "i") }));
    await user.click(within(ex).getByRole("button", { name: /tirar esta série/i }));
  };

  it("tira a série acrescentada sem querer, e depois uma do plano, sem perder o que foi digitado nas outras", async () => {
    const chamadas = servidorQueTira({});
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    await user.click(within(ex).getByRole("button", { name: /\+ série/i }));
    const terceira = within(ex).getByRole("textbox", { name: "Carga da série 3 (kg)" });
    await user.clear(terceira);
    await user.type(terceira, "35");
    await tirarLinha(user, ex, 4);
    await waitFor(() => expect(cargasDe(ex)).toEqual(["30", "30", "35"]));
    await tirarLinha(user, ex, 1);
    await waitFor(() => expect(cargasDe(ex)).toEqual(["30", "35"]));
    expect(within(ex).getByRole("heading")).toHaveFocus();
    expect(chamadas.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([
      { ordem: 3, planejadas: 3, feitas: [] },
      { ordem: 0, planejadas: 3, feitas: [] },
    ]);
  });

  it("tirar uma série com ✓ pergunta antes, e o tipo trocado da de baixo sobe junto", async () => {
    const confirmar = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    const chamadas = servidorQueTira({ feitas: [{ ordem: 0, carga_kg: 30, reps: 10 }] });
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    await user.click(within(ex).getByRole("button", { name: /tipo da linha 3:/i }));
    await user.click(within(ex).getByRole("button", { name: /aquecimento/i }));
    await tirarLinha(user, ex, 1);
    expect(chamadas.some((c) => c.method === "POST")).toBe(false);
    await user.click(within(ex).getByRole("button", { name: /tirar esta série/i }));
    expect(await within(ex).findByRole("button", { name: /tipo da linha 2: aquecimento/i })).toBeInTheDocument();
    expect(cargasDe(ex)).toHaveLength(2);
    expect(confirmar).toHaveBeenCalledTimes(2);
  });

  it("tirar a linha do drop mantém a série acrescentada", async () => {
    let atual: object = { ...SUPINO, tecnica: "drop_set" };
    servidor((u, method) => {
      if (method === "POST") atual = { ...SUPINO, tecnica: null };
      if (u.startsWith("/api/sessoes/7")) return json({ ...SESSAO, exercicios: [atual] });
    });
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    await user.click(within(ex).getByRole("button", { name: /\+ série/i }));
    expect(cargasDe(ex)).toHaveLength(5);
    await tirarLinha(user, ex, 4);
    await waitFor(() => expect(cargasDe(ex)).toHaveLength(4));
  });

  it("série marcada em outro aparelho: não tira nada, avisa e guarda o que foi digitado", async () => {
    const comOutra = { ...SUPINO, feitas: [{ ordem: 0, carga_kg: 30, reps: 10 }] };
    servidor((u, method) => {
      if (u.startsWith("/api/sessoes/7")) return json({ ...SESSAO, exercicios: [method === "POST" ? comOutra : SUPINO] });
    });
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    const terceira = within(ex).getByRole("textbox", { name: "Carga da série 3 (kg)" });
    await user.clear(terceira);
    await user.type(terceira, "45");
    await tirarLinha(user, ex, 2);
    expect(await screen.findByRole("alert")).toHaveTextContent(/mudou em outro lugar/i);
    expect(cargasDe(ex)).toEqual(["30", "30", "45"]);
  });

  it("a última linha do exercício não dá para tirar", async () => {
    servidorQueTira({ series_planejadas: 1 });
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    await user.click(within(ex).getByRole("button", { name: /tipo da linha 1:/i }));
    expect(within(ex).queryByText(/tirar esta série/i)).not.toBeInTheDocument();
  });

  it("com série já feita, não sugere mais", async () => {
    const feita = { ...SUPINO, feitas: [{ ordem: 0, carga_kg: 30, reps: 8 }], sugestao: { carga_kg: 32.5, motivo: "subir" } };
    servidor((u) => (u === "/api/sessoes/7" ? json({ ...SESSAO, exercicios: [feita] }) : undefined));
    renderSessao();
    await screen.findByRole("region", { name: "Supino reto com barra" });
    expect(screen.queryByRole("button", { name: /usar/ })).not.toBeInTheDocument();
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

  it("não achou o exercício: cria na hora, com o nome já digitado, e ele entra no treino", async () => {
    const novo = { ...SUPINO, ordem: 1, exercicio_id: "meu_1", nome: "Máquina do canto", ultima: null };
    const chamadas = servidor((u, method, body) => {
      if (u === "/api/sessoes/7" && method === "GET") return json(SESSAO);
      if (u.startsWith("/api/exercicios?q=")) return json([]);
      if (u === "/api/exercicios/meus" && method === "POST") return json({ id: "meu_1", ...(body as object) }, 201);
      if (u === "/api/sessoes/7/exercicios" && method === "POST") return json({ ...SESSAO, exercicios: [SUPINO, novo] });
    });
    const user = userEvent.setup();
    renderSessao();
    await user.click(await screen.findByRole("button", { name: "+ exercício" }));
    expect(screen.queryByRole("button", { name: /criar exercício/i })).not.toBeInTheDocument();
    await user.type(screen.getByRole("searchbox", { name: /buscar exercício/i }), "Máquina do canto");
    await user.click(screen.getByRole("button", { name: /criar exercício/i }));
    expect(screen.getByLabelText("Nome")).toHaveValue("Máquina do canto");
    await user.selectOptions(screen.getByLabelText("Músculo principal"), "costas");
    await user.click(screen.getByRole("button", { name: "Salvar exercício" }));
    expect(await screen.findByRole("region", { name: "Máquina do canto" })).toBeInTheDocument();
    expect(chamadas.find((c) => c.url === "/api/sessoes/7/exercicios")!.body).toEqual({ exercicio_id: "meu_1" });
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

  it("mudar o peso propaga para as séries de baixo, menos as editadas e as feitas", async () => {
    const quatro = { ...SUPINO, series_planejadas: 5, feitas: [{ ordem: 3, carga_kg: 28, reps: 8 }] };
    servidor((u) => (u === "/api/sessoes/7" ? json({ ...SESSAO, exercicios: [quatro] }) : undefined));
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    const cargas = within(ex).getAllByRole("textbox", { name: /carga/i });
    await user.clear(cargas[2]);
    await user.type(cargas[2], "20");
    await user.clear(cargas[1]);
    await user.type(cargas[1], "32,5");
    // 1 fica acima; 3 foi editada; 4 já foi feita; só a 5 acompanha a 2.
    expect(cargas.map((c) => (c as HTMLInputElement).value)).toEqual(["30", "32,5", "20", "28", "32,5"]);
  });

  it("a série nova nasce com a carga da linha de cima", async () => {
    servidor((u) => (u === "/api/sessoes/7" ? json(SESSAO) : undefined));
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    const carga = within(ex).getAllByRole("textbox", { name: /carga/i })[2];
    await user.clear(carga);
    await user.type(carga, "40");
    await user.click(within(ex).getByRole("button", { name: /\+ série/i }));
    expect(within(ex).getAllByRole("textbox", { name: /carga/i })[3]).toHaveValue("40");
  });

  it("destaca a próxima série e conta o progresso", async () => {
    const feito = { ...SUPINO, feitas: [{ ordem: 0, carga_kg: 30, reps: 10 }] };
    const rosca = { ...SUPINO, ordem: 1, exercicio_id: "rosca_direta", nome: "Rosca direta" };
    servidor((u) => (u === "/api/sessoes/7" ? json({ ...SESSAO, exercicios: [feito, rosca] }) : undefined));
    renderSessao();
    expect(await screen.findByText("1 de 6 séries")).toBeInTheDocument();
    const vez = screen.getAllByRole("listitem").filter((li) => li.getAttribute("aria-current") === "step");
    expect(vez).toHaveLength(1);
    expect(within(vez[0]).getByRole("button", { name: "Marcar série 2" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /ver plano/i })).toHaveAttribute("href", "/treino/musculacao");
  });

  /** Servidor que guarda as séries marcadas, para seguir o treino por vários passos. */
  function servidorVivo(exercicios: (typeof SUPINO)[]) {
    const estado = exercicios.map((e) => ({ ...e, feitas: [...e.feitas] as { ordem: number; carga_kg: number | null; reps: number; tipo?: string }[] }));
    return servidor((u, method, body) => {
      if (u === "/api/sessoes/7/series" && method === "PUT") {
        const b = body as { ordem_exercicio: number; ordem: number; carga_kg: number | null; reps: number; tipo: string };
        const e = estado.find((x) => x.ordem === b.ordem_exercicio)!;
        e.feitas = [...e.feitas.filter((f) => f.ordem !== b.ordem), { ordem: b.ordem, carga_kg: b.carga_kg, reps: b.reps, tipo: b.tipo }];
      } else if (u !== "/api/sessoes/7") return;
      return json({ ...SESSAO, exercicios: estado });
    });
  }

  it("drop set do plano: a queda vem sugerida com 80% da carga, sem descanso antes, e é gravada como drop", async () => {
    const chamadas = servidorVivo([{ ...SUPINO, series_planejadas: 1, tecnica: "drop_set" } as typeof SUPINO]);
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    const cargas = within(ex).getAllByRole("textbox", { name: /carga/i });
    await user.clear(cargas[0]);
    await user.type(cargas[0], "50");
    expect(cargas[1]).toHaveValue("40");
    await user.click(within(ex).getByRole("button", { name: "Marcar série 1" }));
    expect(await screen.findByText(/drop, sem descanso/i)).toBeInTheDocument();
    expect(screen.queryByRole("timer")).not.toBeInTheDocument();
    await user.click(within(ex).getByRole("button", { name: "Marcar série 2" }));
    expect(await screen.findByRole("timer")).toBeInTheDocument();
    expect(chamadas.filter((c) => c.method === "PUT").at(-1)!.body).toMatchObject({ carga_kg: 40, tipo: "drop" });
    expect(screen.getByText("1 de 1 séries")).toBeInTheDocument(); // a queda não é série a mais
  });

  it("trocar o tipo: antes do ✓ vai junto na gravação; depois, regrava sem reiniciar o descanso", async () => {
    const chamadas = servidorVivo([SUPINO]);
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    await user.click(within(ex).getByRole("button", { name: /tipo da linha 1: normal/i }));
    await user.click(within(ex).getByRole("button", { name: /^aquecimento/i }));
    // As séries de trabalho passam a contar da linha 2, com a carga da primeira série da última vez.
    expect(screen.getByText("0 de 2 séries")).toBeInTheDocument();
    expect(within(ex).getAllByRole("spinbutton", { name: /reps/i })[1]).toHaveValue(10);
    await user.click(within(ex).getByRole("button", { name: "Marcar série 1" }));
    const puts = () => chamadas.filter((c) => c.method === "PUT").map((c) => (c.body as { tipo: string }).tipo);
    await waitFor(() => expect(puts()).toEqual(["aquecimento"]));
    await user.click(await screen.findByRole("button", { name: /pular/i }));
    await user.click(within(ex).getByRole("button", { name: /tipo da linha 1: aquecimento/i }));
    await user.click(within(ex).getByRole("button", { name: /^falha/i }));
    await waitFor(() => expect(puts()).toEqual(["aquecimento", "falha"]));
    expect(screen.queryByRole("timer")).not.toBeInTheDocument();
  });

  const trocarTipo = async (user: ReturnType<typeof userEvent.setup>, ex: HTMLElement, linha: number, tipo: RegExp) => {
    await user.click(within(ex).getByRole("button", { name: new RegExp(`tipo da linha ${linha}:`, "i") }));
    await user.click(within(ex).getByRole("button", { name: tipo }));
  };

  it("trocar o tipo não perde a carga que desceu nem as reps digitadas", async () => {
    servidorVivo([{ ...SUPINO, ultima: null } as unknown as typeof SUPINO]);
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    const carga = (i: number) => within(ex).getAllByRole("textbox", { name: /carga/i })[i];
    const reps = (i: number) => within(ex).getAllByRole("spinbutton", { name: /reps/i })[i];
    await user.type(carga(0), "60");
    await user.clear(reps(2));
    await user.type(reps(2), "5");
    await trocarTipo(user, ex, 2, /^drop/i);
    await user.type(carga(0), "{Backspace}5"); // 60 → 65: a queda acompanha
    expect(carga(1)).toHaveValue("52");
    await trocarTipo(user, ex, 2, /^normal/i);
    expect(carga(1)).toHaveValue("65");
    await user.type(carga(0), "{Backspace}0");
    await trocarTipo(user, ex, 3, /^falha/i);
    expect(carga(2)).toHaveValue("60");
    expect(reps(2)).toHaveValue(5);
    // Virou queda: a carga passa a ser a sugerida; de volta a normal, a de cima. As reps digitadas ficam.
    await trocarTipo(user, ex, 3, /^drop/i);
    expect(carga(2)).toHaveValue("48");
    expect(reps(2)).toHaveValue(5);
    await trocarTipo(user, ex, 3, /^normal/i);
    expect(carga(2)).toHaveValue("60");
    expect(reps(2)).toHaveValue(5);
  });

  it("desmarcar uma série mantém o tipo trocado depois do ✓", async () => {
    const chamadas = servidor((u, method, body) => {
      if (u === "/api/sessoes/7" && method === "GET") return json(SESSAO);
      if (u === "/api/sessoes/7/series/0/0") return json(SESSAO);
      if (method === "PUT") return json({ ...SESSAO, exercicios: [{ ...SUPINO, feitas: [body as { ordem: number; carga_kg: number; reps: number }] }] });
    });
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    await user.click(within(ex).getByRole("button", { name: "Marcar série 1" }));
    await within(ex).findByRole("button", { name: "Desmarcar série 1" });
    await trocarTipo(user, ex, 1, /^aquecimento/i);
    await waitFor(() => expect(chamadas.filter((c) => c.method === "PUT")).toHaveLength(2));
    await user.click(await within(ex).findByRole("button", { name: "Desmarcar série 1" }));
    await user.click(await within(ex).findByRole("button", { name: "Marcar série 1" }));
    await waitFor(() => expect(chamadas.filter((c) => c.method === "PUT")).toHaveLength(3));
    expect(chamadas.filter((c) => c.method === "PUT").at(-1)!.body).toMatchObject({ tipo: "aquecimento" });
  });

  it("biset: agrupa os dois, vai para o par sem descanso e descansa pelo último", async () => {
    const rosca = { ...SUPINO, ordem: 1, exercicio_id: "rosca_direta", nome: "Rosca direta", descanso_s: 75 };
    servidorVivo([{ ...SUPINO, biset: true } as typeof SUPINO, rosca]);
    const user = userEvent.setup();
    renderSessao();
    const grupo = await screen.findByRole("group", { name: "biset" });
    expect(within(grupo).getAllByRole("region")).toHaveLength(2);
    expect(within(grupo).getAllByRole("button", { name: /^descanso:/i })).toHaveLength(1);
    await user.click(within(grupo).getAllByRole("button", { name: "Marcar série 1" })[0]);
    expect(await screen.findByText("Sem descanso: Rosca direta")).toBeInTheDocument();
    expect(screen.queryByRole("timer")).not.toBeInTheDocument();
    await user.click(within(grupo).getByRole("button", { name: "Marcar série 1" }));
    expect(await screen.findByRole("timer")).toHaveTextContent("1:15");
    expect(screen.getByText("Próximo: Supino reto com barra")).toBeInTheDocument();
  });

  it("rascunho de outra sessão que tinha o mesmo id é descartado", async () => {
    localStorage.setItem("hachibu:sessao:7:aberta", "2020-01-01T10:00:00Z");
    localStorage.setItem("hachibu:sessao:7:0-supino_reto:valores", JSON.stringify({ 0: { carga: "99", reps: "1" } }));
    localStorage.setItem("hachibu:sessao:7:descanso", String(Date.now() + 60000));
    localStorage.setItem("hachibu:sessao:7:linhas", JSON.stringify({ "0-supino_reto": { extras: 2, tipos: { 0: "aquecimento" } } }));
    servidor((u) => (u === "/api/sessoes/7" ? json(SESSAO) : undefined));
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    expect(within(ex).getAllByRole("textbox", { name: /carga/i }).map((c) => (c as HTMLInputElement).value)).toEqual(["30", "30", "30"]);
    expect(within(ex).getByRole("button", { name: /tipo da linha 1: normal/i })).toBeInTheDocument();
    expect(screen.queryByRole("timer")).not.toBeInTheDocument();
  });

  it("treino livre vazio convida a acrescentar, não a finalizar", async () => {
    servidor((u) => (u === "/api/sessoes/7" ? json({ ...SESSAO, exercicios: [] }) : undefined));
    renderSessao();
    expect(await screen.findByText(/acrescente um exercício para começar/i)).toBeInTheDocument();
    expect(screen.queryByText(/hora de finalizar/i)).not.toBeInTheDocument();
  });

  it("depois da troca, a próxima série é a do exercício novo, mesmo com as posições deslocadas", async () => {
    const pulado = { ...SUPINO, exercicio_id: "crossover", nome: "Crossover" };
    const feito = { ...SUPINO, ordem: 1, feitas: [{ ordem: 0, carga_kg: 30, reps: 10 }] };
    const novo = { ...SUPINO, ordem: 2, exercicio_id: "supino_maquina", nome: "Supino máquina", series_planejadas: 2, ultima: null };
    servidor((u, method) => {
      if (u === "/api/sessoes/7" && method === "GET") return json({ ...SESSAO, exercicios: [pulado, feito] });
      if (u === "/api/exercicios/supino_reto/substitutos")
        return json([{ id: "supino_maquina", nome: "Supino máquina", grupo: "peito", tipo: "movimento" }]);
      if (u === "/api/sessoes/7/exercicios/1" && method === "PUT")
        return json({ ...SESSAO, exercicios: [pulado, { ...feito, series_planejadas: 1 }, novo] });
    });
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    await user.click(within(ex).getByRole("button", { name: /trocar/i }));
    await user.click(await screen.findByRole("button", { name: "Supino máquina" }));
    expect(await screen.findByText("Supino máquina · série 1 de 2")).toBeInTheDocument();
  });

  it("o descanso do exercício muda de 5 em 5 s e é salvo", async () => {
    const chamadas = servidor((u, method, body) => {
      if (u === "/api/sessoes/7" && method === "GET") return json(SESSAO);
      if (u === "/api/sessoes/7/exercicios/0" && method === "PATCH")
        return json({ ...SESSAO, exercicios: [{ ...SUPINO, ...(body as object) }] });
    });
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    await user.click(within(ex).getByRole("button", { name: /descanso: 90 s/i }));
    await user.click(within(ex).getByRole("button", { name: /mais 5 segundos/i }));
    await user.click(within(ex).getByRole("button", { name: /mais 5 segundos/i }));
    // Dois toques seguidos, um salvamento só.
    await waitFor(() => expect(chamadas.filter((c) => c.method === "PATCH").map((c) => c.body)).toEqual([{ descanso_s: 100 }]));
    expect(within(ex).getByRole("button", { name: /descanso: 100 s/i })).toBeInTheDocument();
  });

  it("descanso que não salvou volta ao valor anterior e avisa", async () => {
    servidor((u, method) => {
      if (u === "/api/sessoes/7" && method === "GET") return json(SESSAO);
      if (method === "PATCH") return json({ detail: "x" }, 500);
    });
    const user = userEvent.setup();
    renderSessao();
    const ex = await screen.findByRole("region", { name: "Supino reto com barra" });
    await user.click(within(ex).getByRole("button", { name: /descanso: 90 s/i }));
    await user.click(within(ex).getByRole("button", { name: "120 s" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(within(ex).getByRole("button", { name: /descanso: 90 s/i })).toBeInTheDocument();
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

  it("+15 e −15 mudam o descanso e reagendam o push; −15 no fim encerra", async () => {
    comPush({ inscrito: true });
    const chamadas = sessaoComMarcar((u, method) => {
      if (u === "/api/push/chave") return json({ chave: "BPublica" });
      if (u === "/api/push/inscricao") return json(null, 204);
      if (u === "/api/push/descanso" && method === "POST") return json({ agendado: true });
      if (u === "/api/push/descanso" && method === "DELETE") return json(null, 204);
    }, 20);
    const user = userEvent.setup();
    renderSessao();
    await waitFor(() => expect(chamadas.some((c) => c.url === "/api/push/inscricao")).toBe(true));
    await marcarPrimeira(user);
    const timer = await screen.findByRole("timer");
    await user.click(within(timer).getByRole("button", { name: /somar 15 segundos/i }));
    expect(timer).toHaveTextContent(/0:3[45]/);
    const agendados = () => chamadas.filter((c) => c.url === "/api/push/descanso" && c.method === "POST").map((c) => c.body as { segundos: number; corpo: string });
    await waitFor(() => expect(agendados()).toHaveLength(2));
    expect(agendados()[1].segundos).toBeGreaterThanOrEqual(33);
    expect(agendados()[1].corpo).toBe("Supino reto com barra · série 2 de 3");
    for (let i = 0; i < 3; i++) {
      const tirar = screen.queryByRole("button", { name: /tirar 15 segundos/i });
      if (tirar) await user.click(tirar);
    }
    expect(screen.queryByRole("timer")).not.toBeInTheDocument();
    await waitFor(() => expect(chamadas.some((c) => c.url === "/api/push/descanso" && c.method === "DELETE")).toBe(true));
  });

  it("reabrir no meio do descanso: +15 antes de saber do push já reagenda", async () => {
    localStorage.setItem("hachibu:sessao:7:descanso", String(Date.now() + 60000));
    localStorage.setItem("hachibu:sessao:7:aberta", SESSAO.iniciada_em);
    const chamadas = sessaoComMarcar((u, method) =>
      u === "/api/push/descanso" && method === "POST" ? json({ agendado: true }) : undefined,
    ); // sem /push/chave: o estado do push nunca chega
    const user = userEvent.setup();
    renderSessao();
    await user.click(await screen.findByRole("button", { name: /somar 15 segundos/i }));
    await waitFor(() => expect(chamadas.some((c) => c.url === "/api/push/descanso" && c.method === "POST")).toBe(true));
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
