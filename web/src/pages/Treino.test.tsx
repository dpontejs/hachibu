import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EVENTO_PLANO, EVENTO_REGISTRO } from "../coach/abrir";
import Treino from "./Treino";

function json(body: unknown, status = 200): Response {
  return new Response(status === 201 ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const DESCANSO = (dia: number) => ({ dia, nome: "Descanso", exercicios: [], corrida: null });
const PLANO = {
  versao: 1,
  origem: "base",
  criado_em: "2026-11-28T10:00:00Z",
  semana_corrida: 1,
  avisos: [] as string[],
  tem_condicoes: false,
  dias: [
    {
      dia: 0,
      nome: "Corpo inteiro A",
      exercicios: [
        { exercicio_id: "agachamento_livre", nome: "Agachamento livre com barra", grupo: "quadriceps", series: 3, reps_min: 10, reps_max: 15, descanso_s: 75 },
        { exercicio_id: "supino_reto", nome: "Supino reto com barra", grupo: "peito", series: 3, reps_min: 10, reps_max: 15, descanso_s: 75 },
      ],
      corrida: { progressao: true, tipo: "corrida_caminhada", duracao_min: 26, corre_min: 1, anda_min: 2, repeticoes: 7, esforco_alvo: "3-5" },
    },
    DESCANSO(1),
    { dia: 2, nome: "Corpo inteiro B", exercicios: [], corrida: null },
    DESCANSO(3),
    { dia: 4, nome: "Corrida", exercicios: [], corrida: { progressao: false, tipo: "longao", duracao_min: 40, corre_min: null, anda_min: null, repeticoes: null, esforco_alvo: "3-4" } },
    DESCANSO(5),
    DESCANSO(6),
  ],
};

type Chamada = { url: string; init?: RequestInit };

function servidor(rotas: (u: string, init?: RequestInit) => Response | undefined) {
  const chamadas: Chamada[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      chamadas.push({ url: u, init });
      return rotas(u, init) ?? json({ detail: "Not Found" }, 404);
    }),
  );
  return chamadas;
}

function Destino() {
  const { search } = useLocation();
  return <p data-testid="destino">{new URLSearchParams(search).get("msg")}</p>;
}

function SessaoDestino() {
  const { pathname } = useLocation();
  return <p data-testid="sessao">{pathname.split("/").pop()}</p>;
}

function renderTreino(url = "/treino") {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/treino/:aba?" element={<Treino />} />
        <Route path="/coach" element={<Destino />} />
        <Route path="/treino/sessao/:id" element={<SessaoDestino />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Treino", () => {
  it("sem plano, monta com o coach (nunca gera direto)", async () => {
    const chamadas = servidor((u) => (u === "/api/plano" ? json({ detail: "plano_inexistente" }, 404) : undefined));
    const user = userEvent.setup();
    renderTreino();
    // O coach pode ter criado exercícios antes de haver plano: dá para corrigir e apagar já daqui.
    expect(await screen.findByRole("button", { name: "meus exercícios" })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: /montar com o coach/i }));
    expect(screen.getByTestId("destino")).toHaveTextContent(/montar meu plano de treino/i);
    expect(chamadas.some((c) => c.init?.method === "POST")).toBe(false);
  });

  it("destaca o treino de hoje com os exercícios e a corrida da semana", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-11-30T10:00:00") }); // segunda
    servidor((u) => (u === "/api/plano" ? json(PLANO) : undefined));
    renderTreino();
    const hoje = await screen.findByRole("region", { name: /hoje/i });
    expect(within(hoje).getByRole("heading", { name: "Corpo inteiro A" })).toBeInTheDocument();
    expect(within(hoje).getByText("Supino reto com barra")).toBeInTheDocument();
    expect(within(hoje).getAllByText(/3 × 10–15/)).toHaveLength(2);
    expect(within(hoje).queryByText(/1 min correndo/)).not.toBeInTheDocument();
  });

  it("a aba Corrida mostra a corrida de hoje, a semana de corrida e a progressão, sem a musculação", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-11-30T10:00:00") }); // segunda
    servidor((u) => (u === "/api/plano" ? json(PLANO) : undefined));
    renderTreino("/treino/corrida");
    const hoje = await screen.findByRole("region", { name: /hoje/i });
    expect(within(hoje).getByText(/1 min correndo \+ 2 min andando × 7/)).toBeInTheDocument();
    expect(within(hoje).queryByText("Supino reto com barra")).not.toBeInTheDocument();
    expect(screen.getByText(/semana 1 de 9/i)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: /semana/i })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: /divisões/i })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /corrida/i })).toHaveAttribute("aria-current", "page");
  });

  it("abre em Musculação, com a trilha e sem a semana de corrida", async () => {
    servidor((u) => (u === "/api/plano" ? json(PLANO) : undefined));
    renderTreino();
    const trilha = await screen.findByRole("list", { name: "Sequência dos treinos" });
    expect(within(trilha).getByText("Corpo inteiro A")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: /semana/i })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /musculação/i })).toHaveAttribute("aria-current", "page");
  });

  it("com modalidade cardio, a segunda aba se chama Cardio", async () => {
    servidor((u) => (u === "/api/plano" ? json({ ...PLANO, modalidade: "cardio" }) : undefined));
    renderTreino();
    expect(await screen.findByRole("link", { name: /^cardio$/i })).toHaveAttribute("href", "/treino/cardio");
    expect(screen.queryByRole("link", { name: /^corrida$/i })).not.toBeInTheDocument();
  });

  it("aba desconhecida volta para Musculação", async () => {
    servidor((u) => (u === "/api/plano" ? json(PLANO) : undefined));
    renderTreino("/treino/xyz");
    expect(await screen.findByRole("link", { name: /musculação/i })).toHaveAttribute("aria-current", "page");
  });

  it("dia de corrida sem musculação: descanso numa aba, corrida na outra", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-04T10:00:00") }); // sexta: só longão
    servidor((u) => (u === "/api/plano" ? json(PLANO) : undefined));
    const { unmount } = renderTreino();
    let hoje = await screen.findByRole("region", { name: /hoje/i });
    expect(within(hoje).getByText(/descanso da musculação/i)).toBeInTheDocument();
    expect(within(hoje).queryByRole("button", { name: /registrar corrida/i })).not.toBeInTheDocument();
    unmount();
    renderTreino("/treino/corrida");
    hoje = await screen.findByRole("region", { name: /hoje/i });
    expect(within(hoje).getAllByText(/longão · 40 min/i).length).toBeGreaterThan(0);
    expect(within(hoje).getByRole("button", { name: /registrar corrida/i })).toBeInTheDocument();
  });

  it("na aba Musculação, dia com corrida aponta para a aba da corrida", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-04T10:00:00") }); // sexta: só longão
    servidor((u) => (u === "/api/plano" ? json(PLANO) : undefined));
    renderTreino();
    const hoje = await screen.findByRole("region", { name: /hoje/i });
    expect(within(hoje).getByText(/hoje tem longão · 40 min/i)).toBeInTheDocument();
    expect(within(hoje).getByRole("link", { name: /ver na aba corrida/i })).toHaveAttribute("href", "/treino/corrida");
  });

  it("plano sem musculação: a aba Musculação explica e oferece o coach", async () => {
    const dias = PLANO.dias.map((d) => ({ ...d, exercicios: [] }));
    servidor((u) => (u === "/api/plano" ? json({ ...PLANO, dias }) : undefined));
    renderTreino();
    expect(await screen.findByText(/nada de musculação no plano/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /ajustar com o coach/i })).toBeInTheDocument();
  });

  it("com modalidade cardio, a semana se chama Cardio e atividades", async () => {
    servidor((u) => (u === "/api/plano" ? json({ ...PLANO, modalidade: "cardio" }) : undefined));
    renderTreino("/treino/cardio");
    expect(await screen.findByRole("heading", { name: /cardio e atividades na semana/i })).toBeInTheDocument();
  });

  it("plano sem cardio: a aba explica e oferece o coach", async () => {
    const dias = PLANO.dias.map((d) => ({ ...d, corrida: null }));
    servidor((u) => (u === "/api/plano" ? json({ ...PLANO, dias, modalidade: "cardio" }) : undefined));
    renderTreino("/treino/cardio");
    expect(await screen.findByText(/nada de cardio no plano/i)).toBeInTheDocument();
    expect(screen.queryByText(/corrida e atividades/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /ajustar com o coach/i })).toBeInTheDocument();
  });

  it("a semana lista só a corrida e as atividades, presas ao dia; a musculação fica nas divisões", async () => {
    servidor((u) => (u === "/api/plano" ? json(PLANO) : undefined));
    renderTreino("/treino/corrida");
    const semana = await screen.findByRole("list", { name: /semana/i });
    expect(within(semana).getAllByText(/longão · 40 min/i).length).toBeGreaterThan(0);
    expect(within(semana).queryByText("Descanso")).not.toBeInTheDocument();
    // A musculação fica nas divisões, na aba Musculação (ver "abre em Musculação").
    expect(within(semana).queryByText("Corpo inteiro A")).not.toBeInTheDocument();
  });

  it("avisa quando há condições físicas registradas", async () => {
    servidor((u) => (u === "/api/plano" ? json({ ...PLANO, tem_condicoes: true }) : undefined));
    renderTreino();
    expect(await screen.findByText(/condições físicas registradas/i)).toBeInTheDocument();
  });

  it("perfil mudou: oferece ajustar com o coach", async () => {
    servidor((u) =>
      u === "/api/plano" ? json({ ...PLANO, avisos: ["segunda: Supino precisa de outro equipamento"] }) : undefined,
    );
    const user = userEvent.setup();
    renderTreino();
    expect(await screen.findByText(/precisa de outro equipamento/)).toBeInTheDocument();
    expect(screen.getByText(/o plano não cabe no seu perfil atual/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /ajustar com o coach/i }));
    expect(screen.getByTestId("destino")).toHaveTextContent(/não cabe mais no meu perfil/i);
  });

  it("recarrega quando um plano é aprovado no coach", async () => {
    let versao = 1;
    servidor((u) => (u === "/api/plano" ? json({ ...PLANO, versao, dias: PLANO.dias }) : undefined));
    renderTreino();
    await screen.findByRole("region", { name: /hoje/i });
    versao = 2;
    const antes = (globalThis.fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    window.dispatchEvent(new Event(EVENTO_PLANO));
    await new Promise((r) => setTimeout(r, 10));
    expect((globalThis.fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBeGreaterThan(antes);
  });

  it("registro feito pelo coach (painel do desktop) recarrega os treinos feitos", async () => {
    let feitas: unknown[] = [];
    servidor((u) => {
      if (u === "/api/plano") return json(PLANO);
      if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
      if (u.startsWith("/api/sessoes?")) return json(feitas);
    });
    renderTreino();
    await screen.findByRole("region", { name: /hoje/i });
    const consultas = () =>
      (globalThis.fetch as unknown as { mock: { calls: [RequestInfo][] } }).mock.calls.filter(([u]) =>
        String(u).startsWith("/api/sessoes?"),
      ).length;
    const antes = consultas();
    feitas = [];
    window.dispatchEvent(new Event(EVENTO_REGISTRO));
    await waitFor(() => expect(consultas()).toBeGreaterThan(antes));
  });

  it("se carregar falhar, oferece tentar de novo", async () => {
    let falhar = true;
    servidor((u) => (u === "/api/plano" ? (falhar ? json({ detail: "x" }, 500) : json(PLANO)) : undefined));
    const user = userEvent.setup();
    renderTreino();
    const tentar = await screen.findByRole("button", { name: /tentar de novo/i });
    falhar = false;
    await user.click(tentar);
    expect(await screen.findByRole("region", { name: /hoje/i })).toBeInTheDocument();
  });

  it("marca o dia de hoje e atualiza ao voltar depois da meia-noite", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-11-30T23:59:00") }); // segunda
    servidor((u) => (u === "/api/plano" ? json(PLANO) : undefined));
    renderTreino("/treino/corrida");
    expect(await screen.findByText(/HOJE · SEG/)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: /semana/i }).querySelector('[aria-current="date"]')).toHaveTextContent(
      "SEG",
    );
    vi.setSystemTime(new Date("2026-12-01T08:00:00")); // terça
    document.dispatchEvent(new Event("visibilitychange"));
    expect(await screen.findByText(/HOJE · TER/)).toBeInTheDocument();
  });

  it("recomeçar pede confirmação, apaga o plano e volta para montar com o coach", async () => {
    let temPlano = true;
    const chamadas = servidor((u, init) => {
      if (u === "/api/plano" && init?.method === "DELETE") {
        temPlano = false;
        return new Response(null, { status: 204 });
      }
      if (u === "/api/plano") return temPlano ? json(PLANO) : json({ detail: "plano_inexistente" }, 404);
    });
    vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const user = userEvent.setup();
    renderTreino();
    const botao = await screen.findByRole("button", { name: /recomeçar plano/i });
    await user.click(botao);
    expect(chamadas.some((c) => c.init?.method === "DELETE")).toBe(false);
    await user.click(botao);
    expect(await screen.findByRole("button", { name: /montar com o coach/i })).toBeInTheDocument();
  });

  it("mostra o cardio do dia separado da corrida", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-11-30T10:00:00") }); // segunda
    const dias = PLANO.dias.map((d) =>
      d.dia === 0 ? { ...d, cardio: { modalidade: "bicicleta", duracao_min: 20, intensidade: "leve" } } : d,
    );
    servidor((u) => (u === "/api/plano" ? json({ ...PLANO, dias }) : undefined));
    renderTreino("/treino/corrida");
    const hoje = await screen.findByRole("region", { name: /hoje/i });
    expect(within(hoje).getByText(/bicicleta leve · 20 min/i)).toBeInTheDocument();
  });

  it("dia de outra modalidade mostra a atividade, e não descanso", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-11-30T10:00:00") }); // segunda
    const dias = PLANO.dias.map((d) =>
      d.dia === 0
        ? { dia: 0, nome: "Jiu-jitsu", exercicios: [], corrida: null, atividade: { nome: "Jiu-jitsu", duracao_min: 60, intensidade: "intensa" } }
        : d,
    );
    servidor((u) => (u === "/api/plano" ? json({ ...PLANO, dias }) : undefined));
    renderTreino("/treino/corrida");
    const hoje = await screen.findByRole("region", { name: /hoje/i });
    expect(within(hoje).getByText(/jiu-jitsu intensa · 60 min/i)).toBeInTheDocument();
    expect(within(hoje).queryByText(/dia de descanso/i)).not.toBeInTheDocument();
    const semana = screen.getByRole("list", { name: /semana/i });
    expect(within(semana).getAllByText(/jiu-jitsu intensa · 60 min/i).length).toBeGreaterThan(0);
  });

  it("iniciar o treino de hoje abre a sessão", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-11-30T10:00:00") }); // segunda
    const chamadas = servidor((u, init) => {
      if (u === "/api/plano") return json(PLANO);
      if (u === "/api/sessoes/aberta") return json({ detail: "sem_sessao_aberta" }, 404);
      if (u.startsWith("/api/sessoes?")) return json([]);
      if (u === "/api/sessoes" && init?.method === "POST") return json({ id: 9 }, 200);
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderTreino();
    await user.click(await screen.findByRole("button", { name: /iniciar treino/i }));
    expect(JSON.parse(String(chamadas.find((c) => c.init?.method === "POST")!.init!.body))).toEqual({ plano_dia: 0 });
    expect(await screen.findByTestId("sessao")).toHaveTextContent("9");
  });

  it("com uma sessão aberta, oferece continuar", async () => {
    servidor((u) => {
      if (u === "/api/plano") return json(PLANO);
      if (u === "/api/sessoes/aberta") {
        const d = new Date();
        const data = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        return json({ id: 4, nome: "Superior A", data });
      }
      if (u.startsWith("/api/sessoes?")) return json([]);
    });
    const { unmount } = renderTreino("/treino/musculacao");
    expect(await screen.findByRole("button", { name: /continuar treino/i })).toBeInTheDocument();
    expect(screen.getByText(/em andamento: superior a/i)).toBeInTheDocument();
    unmount();
    // Pelo menu (/treino), vai direto para o treino em andamento.
    renderTreino();
    expect(await screen.findByTestId("sessao")).toHaveTextContent("4");
  });

  it("editar a divisão à mão: confere os números, salva com a versão e mostra a técnica", async () => {
    let corpo: { versao_base: number; exercicios: Record<string, unknown>[] } | null = null;
    servidor((u, init) => {
      if (u === "/api/plano") return json(PLANO);
      if (u === "/api/plano/dias/0/exercicios" && init?.method === "PUT") {
        corpo = JSON.parse(String(init.body));
        const dias = PLANO.dias.map((d) =>
          d.dia === 0 ? { ...d, exercicios: d.exercicios.map((e, i) => ({ ...e, ...corpo!.exercicios[i] })) } : d,
        );
        return json({ ...PLANO, versao: 2, dias });
      }
      if (u.startsWith("/api/sessoes?")) return json([]);
    });
    const user = userEvent.setup();
    renderTreino("/treino/musculacao");
    await user.click(await screen.findByRole("button", { name: /^Corpo inteiro A/ })); // na trilha
    const divisoes = screen.getByRole("region", { name: /hoje/i });
    await user.click(within(divisoes).getByRole("button", { name: "Editar Corpo inteiro A" }));
    const form = within(divisoes).getByRole("form", { name: "Editar Corpo inteiro A", hidden: true });
    const agacha = within(form).getByRole("group", { name: "Agachamento livre com barra", hidden: true });
    const series = within(agacha).getByLabelText("Séries");
    await user.clear(series);
    await user.type(series, "12");
    await user.selectOptions(within(agacha).getByLabelText("Técnica na última série"), "drop_set");
    await user.click(within(agacha).getByLabelText(/biset com supino/i));
    await user.click(within(form).getByRole("button", { name: /salvar no plano/i, hidden: true }));
    expect(within(form).getByRole("alert", { hidden: true })).toHaveTextContent(/séries.*de 1 a 10/i);
    expect(corpo).toBeNull();
    await user.clear(series);
    await user.type(series, "4");
    await user.click(within(form).getByRole("button", { name: /salvar no plano/i, hidden: true }));
    expect(await within(divisoes).findByText("drop set na última · biset com o próximo")).toBeInTheDocument();
    expect(corpo!.versao_base).toBe(1);
    expect(corpo!.exercicios).toHaveLength(2);
    expect(corpo!.exercicios[0]).toEqual({
      exercicio_id: "agachamento_livre", series: 4, reps_min: 10, reps_max: 15, descanso_s: 75, tecnica: "drop_set", biset: true,
    });
  });

  it("plano recarregado com a edição aberta: salvar ainda usa a versão em que a edição começou", async () => {
    let versao = 1;
    let base: number | null = null;
    servidor((u, init) => {
      if (u === "/api/plano") return json({ ...PLANO, versao });
      if (init?.method === "PUT") {
        base = JSON.parse(String(init.body)).versao_base;
        return json({ detail: "plano_mudou" }, 409);
      }
      if (u.startsWith("/api/sessoes?")) return json([]);
    });
    const user = userEvent.setup();
    renderTreino("/treino/musculacao");
    await user.click(await screen.findByRole("button", { name: /^Corpo inteiro A/ })); // na trilha
    const divisoes = screen.getByRole("region", { name: /hoje/i });
    await user.click(within(divisoes).getByRole("button", { name: "Editar Corpo inteiro A" }));
    versao = 2;
    const pedidos = () => vi.mocked(fetch).mock.calls.filter(([u]) => String(u) === "/api/plano").length;
    const antes = pedidos();
    window.dispatchEvent(new Event(EVENTO_PLANO));
    await waitFor(() => expect(pedidos()).toBe(antes + 1));
    await new Promise((r) => setTimeout(r, 20));
    await user.click(within(divisoes).getByRole("button", { name: /salvar no plano/i, hidden: true }));
    expect(await within(divisoes).findByText(/o plano mudou em outro lugar/i)).toBeInTheDocument();
    expect(base).toBe(1);
  });

  it("dia com treino finalizado aparece como feito", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-11-30T10:00:00") }); // segunda
    servidor((u) => {
      if (u === "/api/plano") return json(PLANO);
      if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
      if (u.startsWith("/api/sessoes?")) return json([{ id: 1, data: "2026-11-30", nome: "Corpo inteiro A", tipo: "musculacao", plano_dia: 0, local: null, series: 12 }]);
    });
    renderTreino();
    const hoje = await screen.findByRole("region", { name: /hoje/i });
    expect(await within(hoje).findByText(/feito/i)).toBeInTheDocument();
  });

  it("sessão esquecida de outro dia oferece finalizar ou descartar antes do treino de hoje", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-02T10:00:00") }); // quarta
    const chamadas = servidor((u, init) => {
      if (u === "/api/plano") return json(PLANO);
      if (u === "/api/sessoes/aberta") return json({ id: 4, nome: "Corpo inteiro A", data: "2026-11-30" });
      if (u.startsWith("/api/sessoes?")) return json([]);
      if (u === "/api/sessoes/4/finalizar" && init?.method === "POST") return json({ duracao_min: 50, series: 3, volume_kg: 900 });
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderTreino();
    expect(await screen.findByText(/treino aberto de 30\/11/i)).toBeInTheDocument();
    const planosAntes = chamadas.filter((c) => c.url === "/api/plano").length;
    await user.click(screen.getByRole("button", { name: /finalizar esse/i }));
    await waitFor(() => expect(chamadas.some((c) => c.url === "/api/sessoes/4/finalizar")).toBe(true));
    // Finalizar anda a fila: o plano (com a fila) recarrega.
    await waitFor(() => expect(chamadas.filter((c) => c.url === "/api/plano").length).toBe(planosAntes + 1));
  });

  it("sem plano, ainda dá para fazer um treino livre", async () => {
    servidor((u) => {
      if (u === "/api/plano") return json({ detail: "plano_inexistente" }, 404);
      if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
      if (u.startsWith("/api/sessoes?")) return json([]);
    });
    renderTreino();
    expect(await screen.findByRole("button", { name: /treino livre/i })).toBeInTheDocument();
  });

  it("sessão finalizada sem séries não marca o dia como feito", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-11-30T10:00:00") }); // segunda
    servidor((u) => {
      if (u === "/api/plano") return json(PLANO);
      if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
      if (u.startsWith("/api/sessoes?")) return json([{ id: 1, data: "2026-11-30", nome: "Corpo inteiro A", tipo: "musculacao", plano_dia: 0, local: null, series: 0 }]);
    });
    renderTreino();
    const hoje = await screen.findByRole("region", { name: /hoje/i });
    await new Promise((r) => setTimeout(r, 20));
    expect(within(hoje).queryByText(/feito/i)).not.toBeInTheDocument();
  });
  describe("registro da corrida e do cardio", () => {
    const SEGUNDA = new Date("2026-11-30T10:00:00");
    const CORRIDA_FEITA = {
      id: 7,
      tipo: "corrida",
      data: "2026-11-30",
      nome: "Corrida",
      plano_dia: 0,
      local: null,
      series: 0,
      duracao_min: 26,
      distancia_km: 3.2,
      esforco: 6,
      modalidade: null,
    };

    function comRegistro(resposta: unknown, feitas: unknown[] = []) {
      return servidor((u, init) => {
        if (u === "/api/plano") return json(PLANO);
        if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
        if (u.startsWith("/api/sessoes?")) return json(feitas);
        if ((u === "/api/corridas" || u === "/api/cardios") && init?.method === "POST") return json(resposta);
      });
    }

    it("registra a corrida de hoje com o esforço e mostra o avanço da semana", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: SEGUNDA });
      const chamadas = comRegistro({ sessao: CORRIDA_FEITA, progressao: { semana: 2, evento: "avancou", faltam: 3 } });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino("/treino/corrida");
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      await user.click(within(hoje).getByRole("button", { name: /registrar corrida/i }));
      expect(within(hoje).getByLabelText(/minutos/i)).toHaveValue("26");
      await user.click(within(hoje).getByRole("radio", { name: "6" }));
      await user.click(within(hoje).getByRole("button", { name: /salvar corrida/i }));
      const post = chamadas.find((c) => c.url === "/api/corridas")!;
      expect(JSON.parse(String(post.init!.body))).toEqual({ duracao_min: 26, esforco: 6, plano_dia: 0, data: "2026-11-30" });
      expect(await within(hoje).findByText(/semana 2 liberada/i)).toBeInTheDocument();
      await waitFor(() => expect(chamadas.filter((c) => c.url === "/api/plano").length).toBe(2));
    });

    it("a FC média do relógio vai junto, e aparece no registro", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: SEGUNDA });
      // A recarga dos feitos devolve a corrida registrada (como o servidor faria depois do POST).
      let registrada = false;
      const chamadas = servidor((u, init) => {
        if (u === "/api/plano") return json(PLANO);
        if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
        if (u.startsWith("/api/sessoes?")) return json(registrada ? [{ ...CORRIDA_FEITA, fc_media: 148 }] : []);
        if (u === "/api/corridas" && init?.method === "POST") {
          registrada = true;
          return json({ sessao: { ...CORRIDA_FEITA, fc_media: 148 }, progressao: null });
        }
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino("/treino/corrida");
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      await user.click(within(hoje).getByRole("button", { name: /registrar corrida/i }));
      await user.type(within(hoje).getByLabelText(/fc média/i), "148");
      await user.click(within(hoje).getByRole("radio", { name: "5" }));
      await user.click(within(hoje).getByRole("button", { name: /salvar corrida/i }));
      const post = chamadas.find((c) => c.url === "/api/corridas")!;
      expect(JSON.parse(String(post.init!.body))).toMatchObject({ fc_media: 148 });
      expect(await within(hoje).findByText(/fc 148/i)).toBeInTheDocument();
    });

    it("sem esforço escolhido não salva", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: SEGUNDA });
      comRegistro({});
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino("/treino/corrida");
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      await user.click(within(hoje).getByRole("button", { name: /registrar corrida/i }));
      expect(within(hoje).getByRole("button", { name: /salvar corrida/i })).toBeDisabled();
    });

    it("distância com vírgula vai em km", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: SEGUNDA });
      const chamadas = comRegistro({ sessao: CORRIDA_FEITA, progressao: { semana: 1, evento: null, faltam: 2 } });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino("/treino/corrida");
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      await user.click(within(hoje).getByRole("button", { name: /registrar corrida/i }));
      await user.type(within(hoje).getByLabelText(/distância/i), "3,2");
      await user.click(within(hoje).getByRole("radio", { name: "5" }));
      await user.click(within(hoje).getByRole("button", { name: /salvar corrida/i }));
      const post = chamadas.find((c) => c.url === "/api/corridas")!;
      expect(JSON.parse(String(post.init!.body)).distancia_km).toBe(3.2);
      expect(await within(hoje).findByText(/faltam 2 corridas/i)).toBeInTheDocument();
    });

    it("semana repetida é explicada sem tom de fracasso", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: SEGUNDA });
      comRegistro({ sessao: CORRIDA_FEITA, progressao: { semana: 1, evento: "repetiu", faltam: 3 } });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino("/treino/corrida");
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      await user.click(within(hoje).getByRole("button", { name: /registrar corrida/i }));
      await user.click(within(hoje).getByRole("radio", { name: "9" }));
      await user.click(within(hoje).getByRole("button", { name: /salvar corrida/i }));
      expect(await within(hoje).findByText(/repetir a semana 1/i)).toBeInTheDocument();
    });

    it("corrida já registrada hoje aparece feita, sem o botão", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: SEGUNDA });
      comRegistro({}, [CORRIDA_FEITA]);
      renderTreino("/treino/corrida");
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      expect(await within(hoje).findByText(/26 min · esforço 6 · 3,2 km/)).toBeInTheDocument();
      expect(within(hoje).queryByRole("button", { name: /registrar corrida/i })).not.toBeInTheDocument();
    });

    it("registra o cardio do dia com os minutos do plano", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: SEGUNDA });
      const dias = PLANO.dias.map((d) =>
        d.dia === 0 ? { ...d, cardio: { modalidade: "bicicleta", duracao_min: 20, intensidade: "leve" } } : d,
      );
      const chamadas = servidor((u, init) => {
        if (u === "/api/plano") return json({ ...PLANO, dias });
        if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
        if (u.startsWith("/api/sessoes?")) return json([]);
        if (u === "/api/cardios" && init?.method === "POST") return json({ sessao: { id: 3 } });
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino("/treino/corrida");
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      await user.click(within(hoje).getByRole("button", { name: /registrar cardio/i }));
      await user.click(within(hoje).getByRole("button", { name: /salvar cardio/i }));
      const post = chamadas.find((c) => c.url === "/api/cardios")!;
      expect(JSON.parse(String(post.init!.body))).toEqual({
        modalidade: "bicicleta",
        duracao_min: 20,
        plano_dia: 0,
        data: "2026-11-30",
      });
    });

    it("registra a atividade do dia (jiu-jitsu) com a duração e a intensidade do plano", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: SEGUNDA });
      const jiu = { nome: "Jiu-jitsu", duracao_min: 60, intensidade: "intensa" };
      const dias = PLANO.dias.map((d) => (d.dia === 0 ? { ...d, atividade: jiu } : d));
      const feita = {
        id: 4,
        tipo: "atividade",
        data: "2026-11-30",
        nome: "Jiu-jitsu",
        plano_dia: 0,
        local: null,
        series: 0,
        duracao_min: 75,
        intensidade: "moderada",
      };
      let gravada = false; // como o servidor: depois do POST, a lista da semana traz a atividade
      const chamadas = servidor((u, init) => {
        if (u === "/api/plano") return json({ ...PLANO, dias });
        if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
        if (u.startsWith("/api/sessoes?")) return json(gravada ? [feita] : []);
        if (u === "/api/atividades" && init?.method === "POST") {
          gravada = true;
          return json({ sessao: feita });
        }
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino("/treino/corrida");
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      await user.click(within(hoje).getByRole("button", { name: /registrar jiu-jitsu/i }));
      const minutos = within(hoje).getByLabelText(/minutos de jiu-jitsu/i);
      expect(minutos).toHaveValue("60");
      expect(within(hoje).getByRole("radio", { name: /intensa/i })).toBeChecked();
      await user.clear(minutos);
      await user.type(minutos, "75");
      await user.click(within(hoje).getByRole("radio", { name: /moderada/i }));
      await user.click(within(hoje).getByRole("button", { name: /salvar jiu-jitsu/i }));
      const post = chamadas.find((c) => c.url === "/api/atividades")!;
      expect(JSON.parse(String(post.init!.body))).toEqual({
        nome: "Jiu-jitsu",
        duracao_min: 75,
        intensidade: "moderada",
        plano_dia: 0,
        data: "2026-11-30",
      });
      expect(await within(hoje).findByText(/feito: jiu-jitsu/i)).toBeInTheDocument();
    });

    it("mostra a corrida feita na hora, mesmo se a recarga falhar (sem convite a salvar de novo)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: SEGUNDA });
      let gets = 0;
      servidor((u, init) => {
        if (u === "/api/plano") return json(PLANO);
        if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
        if (u.startsWith("/api/sessoes?")) return gets++ === 0 ? json([]) : json({ detail: "falhou" }, 500);
        if (u === "/api/corridas" && init?.method === "POST")
          return json({ sessao: CORRIDA_FEITA, progressao: { semana: 1, evento: null, faltam: 2 } });
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino("/treino/corrida");
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      await user.click(within(hoje).getByRole("button", { name: /registrar corrida/i }));
      await user.click(within(hoje).getByRole("radio", { name: "6" }));
      await user.click(within(hoje).getByRole("button", { name: /salvar corrida/i }));
      expect(await within(hoje).findByText(/corrida feita/i)).toBeInTheDocument();
      expect(within(hoje).queryByRole("button", { name: /salvar corrida/i })).not.toBeInTheDocument();
    });

    it("apagar a corrida volta ao botão, com o formulário limpo", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: SEGUNDA });
      vi.spyOn(window, "confirm").mockReturnValue(true);
      let feitas: unknown[] = [];
      servidor((u, init) => {
        if (u === "/api/plano") return json(PLANO);
        if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
        if (u.startsWith("/api/sessoes?")) return json(feitas);
        if (u === "/api/corridas" && init?.method === "POST") {
          feitas = [CORRIDA_FEITA];
          return json({ sessao: CORRIDA_FEITA, progressao: { semana: 1, evento: null, faltam: 2 } });
        }
        if (u === "/api/sessoes/7" && init?.method === "DELETE") {
          feitas = [];
          return new Response(null, { status: 204 });
        }
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino("/treino/corrida");
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      await user.click(within(hoje).getByRole("button", { name: /registrar corrida/i }));
      await user.click(within(hoje).getByRole("radio", { name: "6" }));
      await user.click(within(hoje).getByRole("button", { name: /salvar corrida/i }));
      await user.click(await within(hoje).findByRole("button", { name: /apagar registro/i }));
      expect(within(hoje).queryByText(/falta/i)).not.toBeInTheDocument();
      await user.click(await within(hoje).findByRole("button", { name: /registrar corrida/i }));
      expect(within(hoje).getByRole("radio", { name: "6" })).not.toBeChecked();
    });

    it("corrida registrada pelo coach em outro dia aparece na semana com apagar", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-02T10:00:00") }); // quarta
      comRegistro({}, [{ ...CORRIDA_FEITA, data: "2026-12-01", plano_dia: 1 }]);
      renderTreino("/treino/corrida");
      const semana = await screen.findByRole("list", { name: /semana/i });
      const terca = within(semana).getByText("TER").closest("li")!;
      expect(await within(terca).findByText(/corrida · 26 min · esforço 6/i)).toBeInTheDocument();
      expect(within(terca).getByRole("button", { name: /apagar/i })).toBeInTheDocument();
    });

    it("na semana, o dia ganha ✓ quando a corrida planejada foi feita", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: SEGUNDA });
      comRegistro({}, [CORRIDA_FEITA]);
      renderTreino("/treino/corrida");
      const semana = await screen.findByRole("list", { name: /semana/i });
      const segunda = within(semana).getByText("SEG").closest("li")!;
      await within(segunda).findByText(/corrida · 26 min/i);
      expect(segunda.querySelector(".treino__ok")).toHaveTextContent("✓");
    });

    it("progressão concluída aparece no topo", async () => {
      servidor((u) =>
        u === "/api/plano"
          ? json({ ...PLANO, semana_corrida: 10, progressao: { semana: 10, faltam: 0, concluida: true } })
          : undefined,
      );
      renderTreino("/treino/corrida");
      expect(await screen.findByText(/progressão concluída/i)).toBeInTheDocument();
    });
  });

  describe("ciclismo", () => {
    const ZONAS_BIKE = {
      ftp_w: null,
      teste: null,
      reteste_em: null,
      zonas: [
        { zona: 1, nome: "Recuperação", potencia: null, fc: null, esforco: "1-2", fala: "conversa à vontade" },
        { zona: 2, nome: "Rodagem", potencia: null, fc: null, esforco: "3-4", fala: "dá para conversar" },
        { zona: 3, nome: "Moderado", potencia: null, fc: null, esforco: "5-6", fala: "frases curtas" },
        { zona: 4, nome: "Limiar", potencia: null, fc: null, esforco: "7-8", fala: "poucas palavras" },
        { zona: 5, nome: "Intervalado", potencia: null, fc: null, esforco: "9-10", fala: "não dá para falar" },
      ],
    };

    it("o pedal do dia mostra os blocos com o alvo e registra como bicicleta", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-11-30T10:00:00") }); // segunda
      const pedal = {
        tipo: "intervalado",
        duracao_min: 46,
        esforco_alvo: "8",
        blocos: [
          { duracao_min: 10, distancia_m: null, zona: 2, repeticoes: 1, recuperacao_min: null },
          { duracao_min: 4, distancia_m: null, zona: 5, repeticoes: 5, recuperacao_min: 3 },
        ],
      };
      const dias = PLANO.dias.map((d) => (d.dia === 0 ? { ...d, corrida: null, pedal } : d));
      const chamadas = servidor((u, init) => {
        if (u === "/api/plano")
          return json({ ...PLANO, dias, modalidade: "ciclismo", zonas_ciclismo: [{ zona: 5, pace: "212–240 W" }] });
        if (u === "/api/ciclismo/zonas") return json(ZONAS_BIKE);
        if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
        if (u.startsWith("/api/sessoes?")) return json([]);
        if (u === "/api/cardios" && init?.method === "POST")
          return json({ id: 9, tipo: "cardio", data: "2026-11-30", nome: "Bicicleta", plano_dia: 0, duracao_min: 46, modalidade: "bicicleta" });
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino("/treino/ciclismo");
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      expect(await within(hoje).findByText("10 min Z2 · 5 × (4 min Z5 (212–240 W) + 3 min Z1)")).toBeInTheDocument();
      expect(within(hoje).getByText(/intervalado/i)).toBeInTheDocument();
      await user.click(within(hoje).getByRole("button", { name: /^registrar(?! outra)/i }));
      await user.click(within(hoje).getByRole("button", { name: /salvar/i }));
      await waitFor(() => expect(chamadas.some((c) => c.url === "/api/cardios")).toBe(true));
      const corpo = JSON.parse(String(chamadas.find((c) => c.url === "/api/cardios")!.init!.body));
      expect(corpo).toMatchObject({ modalidade: "bicicleta", duracao_min: 46, plano_dia: 0 });
    });

    it("modalidade ciclismo tem a aba Ciclismo com as zonas, e o FTP registra", async () => {
      let ftp: number | null = null;
      const chamadas = servidor((u, init) => {
        if (u === "/api/plano") return json({ ...PLANO, modalidade: "ciclismo" });
        if (u === "/api/ciclismo/zonas")
          return json(
            ftp
              ? { ...ZONAS_BIKE, ftp_w: ftp, zonas: ZONAS_BIKE.zonas.map((z) => ({ ...z, potencia: z.zona === 2 ? "112–150 W" : "x" })) }
              : ZONAS_BIKE,
          );
        if (u === "/api/ciclismo/testes" && init?.method === "POST") {
          ftp = 200;
          return json({}, 201);
        }
      });
      const user = userEvent.setup();
      renderTreino("/treino/ciclismo");
      expect(await screen.findByRole("link", { name: /^ciclismo$/i })).toHaveAttribute("aria-current", "page");
      const zonas = await screen.findByRole("region", { name: /zonas de ciclismo/i });
      expect(await within(zonas).findByText("Rodagem")).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: /zonas de corrida/i })).not.toBeInTheDocument();
      await user.type(within(zonas).getByRole("spinbutton", { name: /teste de 20 min/i }), "210");
      await user.click(within(zonas).getByRole("button", { name: /salvar ftp/i }));
      await waitFor(() => expect(chamadas.some((c) => c.url === "/api/ciclismo/testes")).toBe(true));
      const corpo = JSON.parse(String(chamadas.find((c) => c.url === "/api/ciclismo/testes")!.init!.body));
      expect(corpo).toEqual({ potencia_20min_w: 210 });
      expect(await within(zonas).findByText("112–150 W")).toBeInTheDocument();
    });
  });

  describe("zonas de corrida", () => {
    const ZONAS = {
      teste: { data: "2026-12-20", distancia_m: 2400, tempo_s: 804, fc_media: null },
      vdot: 32,
      fc_max: null,
      reteste_em: "2027-01-31",
      zonas: [
        { zona: 1, nome: "Recuperação", pace: "9:24–8:12", esforco: "1-2", fala: "conversa à vontade", fc: null },
        { zona: 2, nome: "Rodagem", pace: "8:12–6:54", esforco: "3-4", fala: "dá para conversar", fc: null },
        { zona: 3, nome: "Moderado", pace: "6:54–6:19", esforco: "5-6", fala: "frases curtas", fc: null },
        { zona: 4, nome: "Limiar", pace: "6:19–5:53", esforco: "7-8", fala: "poucas palavras", fc: null },
        { zona: 5, nome: "Intervalado", pace: "5:53–5:18", esforco: "9-10", fala: "não dá para falar", fc: null },
      ],
    };

    it("sem teste, explica o de Cooper e registra o teste", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-22T10:00:00") });
      let feito = false;
      const chamadas = servidor((u, init) => {
        if (u === "/api/plano") return json(PLANO);
        if (u === "/api/corrida/zonas") return feito ? json(ZONAS) : json({ detail: "sem_teste" }, 404);
        if (u === "/api/corrida/testes" && init?.method === "POST") {
          feito = true;
          return json({ id: 1, data: "2026-12-22" }, 201);
        }
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino("/treino/corrida");
      const zonas = await screen.findByRole("region", { name: /zonas/i });
      expect(within(zonas).getByText(/cooper/i)).toBeInTheDocument();
      await user.type(within(zonas).getByRole("textbox", { name: /distância/i }), "2400"); // Cooper costuma vir em metros
      await user.type(within(zonas).getByRole("textbox", { name: /tempo/i }), "13:24");
      await user.click(within(zonas).getByRole("button", { name: /salvar teste/i }));
      await waitFor(() => expect(chamadas.some((c) => c.url === "/api/corrida/testes")).toBe(true));
      const corpo = JSON.parse(String(chamadas.find((c) => c.url === "/api/corrida/testes")!.init!.body));
      expect(corpo).toEqual({ distancia_m: 2400, tempo_s: 804, fc_media: null });
      expect(await within(zonas).findByText("8:12–6:54")).toBeInTheDocument();
    });

    it("com teste, mostra as zonas e quando refazer", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-22T10:00:00") });
      servidor((u) => (u === "/api/plano" ? json(PLANO) : u === "/api/corrida/zonas" ? json(ZONAS) : undefined));
      renderTreino("/treino/corrida");
      const zonas = await screen.findByRole("region", { name: /zonas/i });
      expect(await within(zonas).findByText("Rodagem")).toBeInTheDocument();
      expect(zonas).toHaveTextContent("2,4 km em 13:24");
      expect(zonas).toHaveTextContent(/refazer em 31\/01/i);
      expect(within(zonas).getByRole("columnheader", { name: /ritmo \(min\/km\)/i })).toBeInTheDocument();
      expect(zonas).not.toHaveTextContent(/estimativa/i);
    });

    it("VDOT baixo avisa que os ritmos são estimativa", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-22T10:00:00") });
      servidor((u) =>
        u === "/api/plano" ? json(PLANO) : u === "/api/corrida/zonas" ? json({ ...ZONAS, vdot: 20, estimativa: true }) : undefined,
      );
      renderTreino("/treino/corrida");
      const zonas = await screen.findByRole("region", { name: /zonas/i });
      expect(await within(zonas).findByText(/estimativa/i)).toBeInTheDocument();
    });

    it("falha de rede não vira 'sem teste'", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-22T10:00:00") });
      servidor((u) => (u === "/api/plano" ? json(PLANO) : u === "/api/corrida/zonas" ? json({ detail: "x" }, 500) : undefined));
      renderTreino("/treino/corrida");
      const zonas = await screen.findByRole("region", { name: /zonas/i });
      expect(await within(zonas).findByText(/não deu para carregar/i)).toBeInTheDocument();
      expect(within(zonas).queryByRole("button", { name: /salvar teste/i })).not.toBeInTheDocument();
    });

    it("teste vencido avisa que é hora de refazer", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2027-02-05T10:00:00") });
      servidor((u) => (u === "/api/plano" ? json(PLANO) : u === "/api/corrida/zonas" ? json(ZONAS) : undefined));
      renderTreino("/treino/corrida");
      const zonas = await screen.findByRole("region", { name: /zonas/i });
      expect(await within(zonas).findByText(/hora de refazer o teste/i)).toBeInTheDocument();
    });

    it("a corrida do dia mostra os blocos com o ritmo de cada zona", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-11-30T10:00:00") }); // segunda
      const tiro = {
        progressao: false,
        tipo: "intervalado",
        duracao_min: 28,
        corre_min: null,
        anda_min: null,
        repeticoes: null,
        esforco_alvo: "8",
        blocos: [
          { duracao_min: 5, distancia_m: null, zona: 1, repeticoes: 1, recuperacao_min: null },
          { duracao_min: 2, distancia_m: null, zona: 4, repeticoes: 6, recuperacao_min: 1 },
        ],
      };
      const dias = PLANO.dias.map((d) => (d.dia === 0 ? { ...d, corrida: tiro } : d));
      servidor((u) =>
        u === "/api/plano"
          ? json({ ...PLANO, dias, zonas_corrida: ZONAS.zonas.map((z) => ({ zona: z.zona, pace: z.pace })) })
          : undefined,
      );
      renderTreino("/treino/corrida");
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      expect(await within(hoje).findByText("5 min Z1 (9:24–8:12) · 6 × (2 min Z4 (6:19–5:53) + 1 min Z1)")).toBeInTheDocument();
    });

    it("na aba Cardio e na Musculação não há zonas de corrida", async () => {
      servidor((u) => (u === "/api/plano" ? json({ ...PLANO, modalidade: "cardio" }) : undefined));
      renderTreino("/treino/cardio");
      await screen.findByRole("region", { name: /hoje/i });
      expect(screen.queryByRole("region", { name: /zonas/i })).not.toBeInTheDocument();
    });
  });

  describe("fila da musculação", () => {
    const EXERCICIO = { exercicio_id: "remada", nome: "Remada curvada", grupo: "costas", series: 3, reps_min: 8, reps_max: 12, descanso_s: 90 };
    // Musculação na segunda (A) e na quarta (B); sexta tem longão.
    const comFila = (fila: object) => ({
      ...PLANO,
      dias: PLANO.dias.map((d) => (d.dia === 2 ? { ...d, nome: "Corpo inteiro B", exercicios: [EXERCICIO] } : d)),
      fila,
    });
    const quinta = new Date("2026-12-03T10:00:00");
    // Aberta pelo coach ao aprovar o treino do dia (adiantou a divisão 0), sem série marcada.
    const SESSAO_COACH = {
      id: 4,
      nome: "Push curto",
      data: "2026-12-03",
      plano_dia: 0,
      local: null,
      iniciada_em: "2026-12-03T09:00:00",
      finalizada_em: null,
      exercicios: [
        {
          ordem: 0,
          exercicio_id: "supino_reto",
          nome: "Supino reto",
          series_planejadas: 3,
          reps_min: 8,
          reps_max: 12,
          descanso_s: 90,
          feitas: [] as { ordem: number; carga_kg: number | null; reps: number }[],
          ultima: null,
        },
      ],
    };

    it("hoje é o próximo da fila, não o dia da semana; iniciar abre a divisão certa", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: quinta }); // quinta é descanso no plano
      const chamadas = servidor((u, init) => {
        if (u === "/api/plano") return json(comFila({ proximo: 2, depois: 0, feito_hoje: null, alerta: null }));
        if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
        if (u.startsWith("/api/sessoes?")) return json([]);
        if (u === "/api/sessoes" && init?.method === "POST") return json({ id: 9 }, 200);
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino();
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      expect(within(hoje).getByRole("heading", { name: "Corpo inteiro B" })).toBeInTheDocument();
      expect(within(hoje).getByText("Remada curvada")).toBeInTheDocument();
      await user.click(within(hoje).getByRole("button", { name: /iniciar treino/i }));
      expect(JSON.parse(String(chamadas.find((c) => c.init?.method === "POST")!.init!.body))).toEqual({ plano_dia: 2 });
    });

    it("trocar o treino de hoje sem o coach: inicia a escolhida e a da fila fica para o próximo", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: quinta });
      const chamadas = servidor((u, init) => {
        if (u === "/api/plano") return json(comFila({ proximo: 2, depois: 0, feito_hoje: null, alerta: null }));
        if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
        if (u.startsWith("/api/sessoes?")) return json([]);
        if (u === "/api/sessoes" && init?.method === "POST") return json({ id: 9 }, 200);
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino();
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      await user.click(within(hoje).getByRole("button", { name: /^Corpo inteiro A/ }));
      expect(within(hoje).getByText(/no lugar do Corpo inteiro B/i)).toBeInTheDocument();
      expect(within(hoje).getByRole("button", { name: "Corpo inteiro A hoje", pressed: true })).toBeInTheDocument();
      expect(within(hoje).getByRole("button", { name: "Corpo inteiro B a seguir" })).toBeInTheDocument();
      // Dá para desistir da troca, e escolher de novo.
      await user.click(within(hoje).getByRole("button", { name: /voltar ao da fila/i }));
      expect(within(hoje).getByRole("heading", { name: "Corpo inteiro B" })).toBeInTheDocument();
      await user.click(within(hoje).getByRole("button", { name: /^Corpo inteiro A/ }));
      await user.click(within(hoje).getByRole("button", { name: /iniciar treino/i }));
      expect(JSON.parse(String(chamadas.find((c) => c.init?.method === "POST")!.init!.body))).toEqual({ plano_dia: 0 });
    });

    it("registra uma atividade fora do plano, sem o coach, e ela aparece no dia", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: quinta });
      let registrada: object | null = null;
      const chamadas = servidor((u, init) => {
        if (u === "/api/plano") return json(comFila({ proximo: 2, depois: 0, feito_hoje: null, alerta: null }));
        if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
        if (u.startsWith("/api/sessoes?")) return json(registrada ? [registrada] : []);
        if (u === "/api/atividades" && init?.method === "POST")
          return json(
            {
              sessao: (registrada = {
                id: 30,
                tipo: "atividade",
                data: "2026-12-03",
                nome: "Jiu-jitsu",
                plano_dia: null,
                duracao_min: 60,
                intensidade: "intensa",
              }),
            },
            200,
          );
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino();
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      await user.click(within(hoje).getByRole("button", { name: /registrar outra atividade/i }));
      await user.type(within(hoje).getByRole("textbox", { name: /qual atividade/i }), "Jiu-jitsu");
      await user.click(within(hoje).getByRole("radio", { name: /intensa/i }));
      await user.click(within(hoje).getByRole("button", { name: /salvar/i }));
      const corpo = JSON.parse(String(chamadas.find((c) => c.init?.method === "POST")!.init!.body));
      expect(corpo).toMatchObject({ nome: "Jiu-jitsu", duracao_min: 60, intensidade: "intensa" });
      expect(corpo.plano_dia).toBeUndefined();
      expect(await screen.findByText(/Jiu-jitsu · 60 min/)).toBeInTheDocument();
    });

    it('na Musculação não há "amanhã": a trilha diz o que vem a seguir, sem dia da semana', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: quinta });
      servidor((u) => (u === "/api/plano" ? json(comFila({ proximo: 2, depois: 0, feito_hoje: null, alerta: null })) : undefined));
      renderTreino();
      const trilha = await screen.findByRole("list", { name: "Sequência dos treinos" });
      expect(within(trilha).getByRole("button", { name: "Corpo inteiro A a seguir" })).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: /amanhã/i })).not.toBeInTheDocument();
    });

    it("na aba Corrida, amanhã mostra a corrida do dia da semana", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: quinta });
      servidor((u) => (u === "/api/plano" ? json(comFila({ proximo: 2, depois: 0, feito_hoje: null, alerta: null })) : undefined));
      renderTreino("/treino/corrida");
      const amanha = await screen.findByRole("region", { name: /amanhã/i });
      expect(amanha).toHaveTextContent(/longão · 40 min/i);
      expect(amanha).not.toHaveTextContent("Corpo inteiro A");
    });

    it("treinou hoje: hoje fica feito, sem iniciar de novo, e amanhã é o próximo", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: quinta });
      servidor((u) => {
        if (u === "/api/plano") return json(comFila({ proximo: 0, depois: 2, feito_hoje: 2, alerta: null }));
        if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
        if (u.startsWith("/api/sessoes?")) return json([]);
      });
      renderTreino();
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      expect(await within(hoje).findByText("✓ FEITO")).toBeInTheDocument();
      expect(within(hoje).getByRole("heading", { name: "Corpo inteiro B" })).toBeInTheDocument();
      expect(within(hoje).getByRole("button", { name: "Corpo inteiro B ✓ hoje" })).toBeInTheDocument();
      expect(within(hoje).queryByRole("button", { name: /iniciar treino/i })).not.toBeInTheDocument();
      expect(within(hoje).getByRole("button", { name: "Corpo inteiro A a seguir" })).toBeInTheDocument();
    });

    it("mostra o aviso de perna pesada na véspera do longão", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: quinta });
      const alerta = "Corpo inteiro A hoje é perna pesada, e amanhã (sexta) tem longão.";
      servidor((u) => (u === "/api/plano" ? json(comFila({ proximo: 0, depois: 2, feito_hoje: null, alerta })) : undefined));
      renderTreino();
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      expect(await within(hoje).findByText(alerta)).toBeInTheDocument();
    });

    it("voltar ao app recarrega a fila (o dia pode ter virado)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: quinta });
      const chamadas = servidor((u) => (u === "/api/plano" ? json(comFila({ proximo: 2, depois: 0, feito_hoje: null, alerta: null })) : undefined));
      renderTreino();
      await screen.findByRole("region", { name: /hoje/i });
      const antes = chamadas.filter((c) => c.url === "/api/plano").length;
      document.dispatchEvent(new Event("visibilitychange"));
      await waitFor(() => expect(chamadas.filter((c) => c.url === "/api/plano").length).toBe(antes + 1));
    });

    it("sessão aberta hoje de outra divisão é a que aparece em hoje", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: quinta });
      servidor((u) => {
        if (u === "/api/plano") return json(comFila({ proximo: 2, depois: 0, feito_hoje: null, alerta: null }));
        if (u === "/api/sessoes/aberta")
          return json({ ...SESSAO_COACH, exercicios: [{ ...SESSAO_COACH.exercicios[0], feitas: [{ ordem: 0, carga_kg: 20, reps: 10 }] }] });
        if (u.startsWith("/api/sessoes?")) return json([]);
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino("/treino/musculacao");
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      expect(await within(hoje).findByText("Push curto")).toBeInTheDocument();
      expect(within(hoje).getByRole("button", { name: /continuar treino/i })).toBeInTheDocument();
      // Com o treino aberto, tocar em outro é só para olhar.
      await user.click(within(hoje).getByRole("button", { name: /^Corpo inteiro B/ }));
      expect(within(hoje).getByText("Remada curvada")).toBeInTheDocument();
      expect(within(hoje).queryByRole("button", { name: /iniciar|continuar/i })).not.toBeInTheDocument();
      expect(within(hoje).queryByText(/no lugar do/i)).not.toBeInTheDocument();
    });

    it("treino do coach ainda não começado aparece como o de hoje, com iniciar", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: quinta });
      const chamadas = servidor((u, init) => {
        if (u === "/api/plano") return json(comFila({ proximo: 2, depois: 2, feito_hoje: null, alerta: null }));
        if (u === "/api/sessoes/aberta") return json(SESSAO_COACH);
        if (u.startsWith("/api/sessoes?")) return json([]);
        if (u === "/api/sessoes/4/comecar" && init?.method === "POST") return json(SESSAO_COACH);
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino();
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      expect(await within(hoje).findByText("Push curto")).toBeInTheDocument();
      expect(within(hoje).getByText("Supino reto")).toBeInTheDocument();
      expect(within(hoje).queryByText(/em andamento/i)).not.toBeInTheDocument();
      await user.click(within(hoje).getByRole("button", { name: /iniciar treino/i }));
      await waitFor(() => expect(chamadas.some((c) => c.url === "/api/sessoes/4/comecar")).toBe(true));
      expect(await screen.findByTestId("sessao")).toHaveTextContent("4");
    });

    it("treino iniciado neste aparelho, ainda sem série marcada, já conta como em andamento", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: quinta });
      localStorage.setItem("hachibu:sessao:4:aberta", SESSAO_COACH.iniciada_em); // a tela da sessão já foi aberta aqui
      servidor((u) => {
        if (u === "/api/plano") return json(comFila({ proximo: 2, depois: 2, feito_hoje: null, alerta: null }));
        if (u === "/api/sessoes/aberta") return json(SESSAO_COACH);
        if (u.startsWith("/api/sessoes?")) return json([]);
      });
      renderTreino();
      expect(await screen.findByTestId("sessao")).toHaveTextContent("4");
      localStorage.clear();
    });

    it("rascunho de uma sessão descartada com o mesmo id não faz o treino do coach abrir sozinho", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: quinta });
      localStorage.setItem("hachibu:sessao:4:aberta", "2026-01-01T10:00:00Z");
      localStorage.setItem("hachibu:sessao:4:descanso", "null");
      servidor((u) => {
        if (u === "/api/plano") return json(comFila({ proximo: 2, depois: 2, feito_hoje: null, alerta: null }));
        if (u === "/api/sessoes/aberta") return json(SESSAO_COACH);
        if (u.startsWith("/api/sessoes?")) return json([]);
      });
      renderTreino();
      expect(await screen.findByRole("button", { name: /iniciar treino/i })).toBeInTheDocument();
      expect(screen.queryByTestId("sessao")).not.toBeInTheDocument();
      localStorage.clear();
    });

    it("depois de treinar hoje, dá para começar também o próximo", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: quinta });
      const chamadas = servidor((u, init) => {
        if (u === "/api/plano") return json(comFila({ proximo: 0, depois: 2, feito_hoje: 2, alerta: null }));
        if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
        if (u.startsWith("/api/sessoes?")) return json([]);
        if (u === "/api/sessoes" && init?.method === "POST") return json({ id: 9 }, 200);
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino();
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      await user.click(await within(hoje).findByRole("button", { name: /fazer também o Corpo inteiro A/i }));
      expect(JSON.parse(String(chamadas.find((c) => c.init?.method === "POST")!.init!.body))).toEqual({ plano_dia: 0 });
    });

    const abrirCom = (estado: { fila: object; aberta?: object | null; plano?: object }) => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: quinta });
      servidor((u) => {
        if (u === "/api/plano") return json(estado.plano ?? comFila(estado.fila));
        if (u === "/api/sessoes/aberta") return estado.aberta ? json(estado.aberta) : json({ detail: "x" }, 404);
        if (u.startsWith("/api/sessoes?")) return json([]);
      });
      renderTreino("/treino/musculacao");
      return userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    };
    const chip = (nome: RegExp | string) =>
      within(screen.getByRole("list", { name: "Sequência dos treinos" })).getByRole("button", { name: nome });

    it("a fila andou (registro de um treino passado): a escolha antiga não vira troca", async () => {
      const estado = { fila: { proximo: 2, depois: 0, feito_hoje: null, alerta: null } as object };
      const user = abrirCom(estado);
      await screen.findByRole("list", { name: "Sequência dos treinos" });
      for (const nome of [/^Corpo inteiro B/, /^Corpo inteiro A/]) {
        estado.fila = { proximo: 2, depois: 0, feito_hoje: null, alerta: null };
        await user.click(chip(nome));
        estado.fila = { proximo: 0, depois: 2, feito_hoje: null, alerta: null };
        window.dispatchEvent(new Event(EVENTO_PLANO));
        expect(await screen.findByRole("button", { name: "Corpo inteiro A hoje", pressed: true })).toBeInTheDocument();
        expect(screen.queryByText(/no lugar do/i)).not.toBeInTheDocument();
        estado.fila = { proximo: 2, depois: 0, feito_hoje: null, alerta: null };
        window.dispatchEvent(new Event(EVENTO_PLANO));
        await screen.findByRole("button", { name: "Corpo inteiro B hoje" });
      }
    });

    it.each([
      ["treino livre", { ...SESSAO_COACH, nome: "Treino livre", plano_dia: null }, /continuar treino/i],
      ["sessão de outro dia", { ...SESSAO_COACH, data: "2026-12-01" }, /finalizar esse/i],
    ])("com %s em aberto, tocar em outro é só para olhar", async (_, aberta, botao) => {
      const user = abrirCom({ fila: { proximo: 2, depois: 0, feito_hoje: null, alerta: null }, aberta });
      await screen.findByRole("button", { name: botao });
      await user.click(chip(/^Corpo inteiro A/));
      expect(screen.queryByText(/no lugar do/i)).not.toBeInTheDocument();
      expect(chip("Corpo inteiro B hoje")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: botao })).toBeInTheDocument();
    });

    it("segundo treino do dia em aberto não aparece como feito", async () => {
      const aberta = { ...SESSAO_COACH, exercicios: [{ ...SESSAO_COACH.exercicios[0], feitas: [{ ordem: 0, carga_kg: 20, reps: 10 }] }] };
      abrirCom({ fila: { proximo: 0, depois: 2, feito_hoje: 2, feitas_na_volta: [2], alerta: null }, aberta });
      expect(await screen.findByRole("button", { name: /continuar treino/i })).toBeInTheDocument();
      expect(chip("Corpo inteiro A hoje")).toBeInTheDocument();
      expect(chip("Corpo inteiro B a seguir")).toBeInTheDocument();
      expect(screen.queryByText("✓ FEITO")).not.toBeInTheDocument();
    });

    it("edição em aberto: a fila andar não a fecha, e sair pede confirmação", async () => {
      const estado = { fila: { proximo: 2, depois: 0, feito_hoje: null, alerta: null } as object };
      const user = abrirCom(estado);
      await user.click(await screen.findByRole("button", { name: "Editar Corpo inteiro B" }));
      estado.fila = { proximo: 0, depois: 2, feito_hoje: null, alerta: null };
      window.dispatchEvent(new Event(EVENTO_PLANO));
      await screen.findByRole("button", { name: "Corpo inteiro A hoje" });
      expect(screen.getByRole("form", { name: "Editar Corpo inteiro B" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /iniciar treino/i })).not.toBeInTheDocument();
      const confirmar = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
      await user.click(chip(/^Corpo inteiro A/));
      expect(screen.getByRole("form", { name: "Editar Corpo inteiro B" })).toBeInTheDocument();
      await user.click(chip(/^Corpo inteiro A/));
      expect(screen.queryByRole("form", { name: "Editar Corpo inteiro B" })).not.toBeInTheDocument();
      expect(confirmar).toHaveBeenCalledTimes(2);
    });

    it("trocar de aba com a edição aberta também pergunta", async () => {
      const user = abrirCom({ fila: { proximo: 2, depois: 0, feito_hoje: null, alerta: null } });
      await user.click(await screen.findByRole("button", { name: "Editar Corpo inteiro B" }));
      vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
      const abas = within(screen.getByRole("navigation", { name: "Abas do treino" }));
      await user.click(abas.getByRole("link", { name: "CORRIDA" }));
      expect(screen.getByRole("form", { name: "Editar Corpo inteiro B" })).toBeInTheDocument();
      await user.click(abas.getByRole("link", { name: "CORRIDA" }));
      await user.click(abas.getByRole("link", { name: "MUSCULAÇÃO" }));
      expect(await screen.findByRole("button", { name: "Editar Corpo inteiro B" })).toBeInTheDocument();
    });

    it("nomes repetidos ganham número, e a sessão de um dia que saiu do plano continua acessível", async () => {
      const plano = comFila({ proximo: 2, depois: 4, feito_hoje: null, alerta: null });
      plano.dias = plano.dias.map((d) =>
        d.dia === 0 ? DESCANSO(0) : d.dia === 4 ? { ...d, nome: "Corpo inteiro B", exercicios: [EXERCICIO] } : d,
      ) as typeof plano.dias;
      const aberta = { ...SESSAO_COACH, exercicios: [{ ...SESSAO_COACH.exercicios[0], feitas: [{ ordem: 0, carga_kg: 20, reps: 10 }] }] };
      const user = abrirCom({ fila: {}, plano, aberta });
      await screen.findByRole("button", { name: /continuar treino/i });
      await user.click(chip(/^Corpo inteiro B \(2\)/));
      expect(chip(/^Corpo inteiro B \(1\)/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /continuar treino/i })).toBeInTheDocument();
    });

    it("a trilha segue a ordem do plano e marca o feito nesta volta, o de hoje e o que vem", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: quinta });
      const plano = comFila({ proximo: 2, depois: 4, feito_hoje: null, feitas_na_volta: [0], alerta: null });
      plano.dias = plano.dias.map((d) => (d.dia >= 4 ? { ...d, nome: `Treino ${d.dia}`, exercicios: [EXERCICIO] } : d));
      servidor((u) => (u === "/api/plano" ? json(plano) : undefined));
      renderTreino();
      const trilha = await screen.findByRole("list", { name: "Sequência dos treinos" });
      const itens = within(trilha).getAllByRole("listitem");
      expect(itens.map((li) => li.textContent)).toEqual([
        "Corpo inteiro A ✓ feito",
        "Corpo inteiro B hoje",
        "Treino 4 a seguir",
        "Treino 5 ",
        "Treino 6 ",
      ]);
      expect(itens.map((li) => li.getAttribute("aria-current"))).toEqual([null, "step", null, null, null]);
    });
  });

  describe("treino feito e não registrado", () => {
    const EXERCICIO = { exercicio_id: "remada", nome: "Remada curvada", grupo: "costas", series: 3, reps_min: 8, reps_max: 12, descanso_s: 90 };
    const PLANO_FILA = {
      ...PLANO,
      dias: PLANO.dias.map((d) => (d.dia === 2 ? { ...d, nome: "Corpo inteiro B", exercicios: [EXERCICIO] } : d)),
      fila: { proximo: 0, depois: 2, feito_hoje: null, alerta: null },
    };

    it("registra a divisão e a data escolhidas e recarrega a fila", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-03T10:00:00") }); // quinta
      const chamadas = servidor((u, init) => {
        if (u === "/api/plano") return json(PLANO_FILA);
        if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
        if (u.startsWith("/api/sessoes?")) return json([]);
        if (u === "/api/sessoes/passada" && init?.method === "POST")
          return new Response(JSON.stringify({ sessao_id: 5, nome: "Corpo inteiro A", data: "2026-12-02", sem_detalhes: true, series: 0 }), { status: 201 });
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino();
      await user.click(await screen.findByRole("button", { name: /fiz um treino que não registrei/i }));
      const form = screen.getByRole("form", { name: /treino que não registrei/i });
      await user.selectOptions(within(form).getByRole("combobox", { name: /divisão/i }), "Corpo inteiro A");
      await user.selectOptions(within(form).getByRole("combobox", { name: /quando/i }), "2026-12-02");
      const planos = chamadas.filter((c) => c.url === "/api/plano").length;
      await user.click(within(form).getByRole("button", { name: /^registrar$/i }));
      await waitFor(() => expect(chamadas.some((c) => c.url === "/api/sessoes/passada")).toBe(true));
      expect(JSON.parse(String(chamadas.find((c) => c.url === "/api/sessoes/passada")!.init!.body))).toEqual({
        plano_dia: 0,
        data: "2026-12-02",
      });
      const aviso = await screen.findByText(/Corpo inteiro A registrado em 02\/12/i);
      expect(aviso.closest("[role=status]")).not.toBeNull();
      await waitFor(() => expect(chamadas.filter((c) => c.url === "/api/plano").length).toBe(planos + 1));
      expect(screen.getByRole("button", { name: /fiz um treino que não registrei/i })).toHaveFocus();
    });

    it("desfazer apaga o registro e recarrega a fila", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-03T10:00:00") });
      const chamadas = servidor((u, init) => {
        if (u === "/api/plano") return json(PLANO_FILA);
        if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
        if (u.startsWith("/api/sessoes?")) return json([]);
        if (u === "/api/sessoes/passada" && init?.method === "POST")
          return new Response(JSON.stringify({ sessao_id: 5, nome: "Corpo inteiro A", data: "2026-12-02", sem_detalhes: true, series: 0 }), { status: 201 });
        if (u === "/api/sessoes/5" && init?.method === "DELETE") return new Response(null, { status: 204 });
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino();
      await user.click(await screen.findByRole("button", { name: /fiz um treino que não registrei/i }));
      await user.click(screen.getByRole("button", { name: /^registrar$/i }));
      await user.click(await screen.findByRole("button", { name: /desfazer/i }));
      await waitFor(() => expect(chamadas.some((c) => c.url === "/api/sessoes/5" && c.init?.method === "DELETE")).toBe(true));
      await waitFor(() => expect(screen.queryByText(/registrado em/i)).not.toBeInTheDocument());
    });

    it("treino registrado sem detalhes conta como feito na semana", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-11-30T10:00:00") }); // segunda, sem fila
      servidor((u) => {
        if (u === "/api/plano") return json(PLANO);
        if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
        if (u.startsWith("/api/sessoes?"))
          return json([{ id: 1, data: "2026-11-30", nome: "Corpo inteiro A", tipo: "musculacao", plano_dia: 0, local: null, series: 0, sem_detalhes: 1 }]);
      });
      renderTreino();
      const hoje = await screen.findByRole("region", { name: /hoje/i });
      expect(await within(hoje).findByText(/feito/i)).toBeInTheDocument();
    });

    it("já registrado avisa o motivo", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-03T10:00:00") });
      servidor((u, init) => {
        if (u === "/api/plano") return json(PLANO_FILA);
        if (u === "/api/sessoes/aberta") return json({ detail: "x" }, 404);
        if (u.startsWith("/api/sessoes?")) return json([]);
        if (u === "/api/sessoes/passada" && init?.method === "POST")
          return json({ detail: "Corpo inteiro A já está registrado em 2026-12-03" }, 409);
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderTreino();
      await user.click(await screen.findByRole("button", { name: /fiz um treino que não registrei/i }));
      await user.click(screen.getByRole("button", { name: /^registrar$/i }));
      expect(await screen.findByRole("alert")).toHaveTextContent(/já está registrado/i);
    });
  });
});
