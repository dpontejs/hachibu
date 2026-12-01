import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { EVENTO_REGISTRO } from "../coach/abrir";
import Progresso from "./Progresso";

function json(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const VAZIO = {
  pesagens: [],
  atual_kg: null,
  ultima_data: null,
  variacao_semanal_kg: null,
  peso_perfil: 80,
  atualizar_perfil: false,
  origem_metas: "formula",
};
const COM_DADOS = {
  pesagens: [
    { id: 3, data: "2026-11-30", peso_kg: 78.4 },
    { id: 2, data: "2026-11-23", peso_kg: 78.9 },
    { id: 1, data: "2026-11-16", peso_kg: 79.5 },
  ],
  atual_kg: 78.4,
  ultima_data: "2026-11-30",
  variacao_semanal_kg: -0.55,
  peso_perfil: 80,
  atualizar_perfil: false,
  origem_metas: "formula",
};

type Chamada = { url: string; method: string; body?: unknown };
function servidor(rotas: (u: string, method: string) => Response | undefined) {
  const chamadas: Chamada[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      chamadas.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return (
        rotas(u, method) ??
        (u === "/api/gasto-real" ? json(SEM_GASTO) : u === "/api/progresso/treino" ? json(SEM_TREINO) : json({ detail: "x" }, 404))
      );
    }),
  );
  return chamadas;
}

function Destino() {
  const { search } = useLocation();
  return <p data-testid="destino">{decodeURIComponent(search)}</p>;
}

function abrir() {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/progresso"]}>
      <Routes>
        <Route path="/progresso" element={<Progresso />} />
        <Route path="/coach" element={<Destino />} />
      </Routes>
    </MemoryRouter>,
  );
  return user;
}

const SEM_TREINO = { forca: [], corrida: { semanas: [], progressao: null, total_semanas_progressao: 9 } };
const TREINO = {
  forca: [
    {
      exercicio_id: "supino_reto",
      nome: "Supino reto com barra",
      unidade: "kg",
      semanas: [],
      inicio: 53.3,
      atual: 57,
      variacao: 3.7,
    },
    { exercicio_id: "flexao", nome: "Flexão de braços", unidade: "reps", semanas: [], inicio: 15, atual: 20, variacao: 5 },
  ],
  corrida: {
    semanas: [
      { semana: "2026-11-16", corridas: 2, minutos: 50, ritmo_min_km: 7.25 },
      { semana: "2026-11-23", corridas: 3, minutos: 81, ritmo_min_km: 6.5 },
    ],
    progressao: { semana: 4, faltam: 1, concluida: false },
    total_semanas_progressao: 9,
  },
};

const SEM_GASTO = { disponivel: false, motivo: "faltam pesagens: 1 de 4, em pelo menos 3 semanas.", formula_kcal: 2692 };
const COM_GASTO = {
  disponivel: true,
  gasto_kcal: 2375,
  ingestao_media: 2100,
  erro_kcal: 210,
  variacao_semanal_kg: -0.25,
  dias_completos: 26,
  dias: 28,
  pesagens: 5,
  formula_kcal: 2692,
};

describe("Progresso · peso", () => {
  it("sem pesagens convida a registrar e não inventa tendência", async () => {
    servidor((u) => (u === "/api/pesos" ? json(VAZIO) : undefined));
    abrir();
    expect(await screen.findByText(/registre seu peso/i)).toBeInTheDocument();
    expect(screen.queryByText(/kg\/semana/)).not.toBeInTheDocument();
  });

  it("registra o peso digitado com vírgula e recarrega", async () => {
    let dados: unknown = VAZIO;
    const chamadas = servidor((u, m) => {
      if (u === "/api/pesos" && m === "POST") {
        dados = COM_DADOS;
        return json({ id: 3, data: "2026-11-30", peso_kg: 78.4 }, 201);
      }
      if (u === "/api/pesos") return json(dados);
    });
    const user = abrir();
    await user.type(await screen.findByRole("textbox", { name: /peso de hoje/i }), "78,4");
    await user.click(screen.getByRole("button", { name: /registrar peso/i }));
    await waitFor(() => expect(chamadas.find((c) => c.method === "POST")?.body).toEqual({ peso_kg: 78.4 }));
    const card = screen.getByRole("region", { name: /peso/i });
    expect(await within(card).findByLabelText("Peso atual: 78,4 kg")).toBeInTheDocument();
    // O número da variação fica em VT323 (span próprio): confere o parágrafo inteiro.
    expect(within(card).getByText((_, el) => el?.textContent === "−0,55 kg/semana nas últimas 8 semanas")).toBeInTheDocument();
  });

  it("peso fora da faixa avisa no campo e não grava", async () => {
    const chamadas = servidor((u) => (u === "/api/pesos" ? json(VAZIO) : undefined));
    const user = abrir();
    const campo = await screen.findByRole("textbox", { name: /peso de hoje/i });
    await user.type(campo, "500");
    await user.click(screen.getByRole("button", { name: /registrar peso/i }));
    expect(campo).toHaveAccessibleDescription(/30 a 250 kg/i);
    expect(chamadas.some((c) => c.method === "POST")).toBe(false);
  });

  it("peso longe do Perfil pergunta antes de atualizar as metas", async () => {
    const PERFIL = { sexo: "M", idade: 30, altura_cm: 180, peso_kg: 80, objetivo: "perder" };
    const chamadas = servidor((u, m) => {
      if (u === "/api/pesos") return json({ ...COM_DADOS, atual_kg: 77.6, atualizar_perfil: true });
      if (u === "/api/perfil" && m === "GET") return json({ perfil: PERFIL, metas: {} });
      if (u === "/api/perfil" && m === "PUT") return json({ perfil: { ...PERFIL, peso_kg: 77.6 }, metas: {} });
    });
    const user = abrir();
    await user.click(await screen.findByRole("button", { name: /atualizar metas com 77,6 kg/i }));
    await waitFor(() => expect(chamadas.find((c) => c.method === "PUT")?.body).toEqual({ ...PERFIL, peso_kg: 77.6 }));
  });

  it("pesagem antiga não aparece como o peso de agora", async () => {
    servidor((u) =>
      u === "/api/pesos"
        ? json({ ...VAZIO, pesagens: [{ id: 1, data: "2026-08-01", peso_kg: 85 }], ultima_data: "2026-08-01" })
        : undefined,
    );
    abrir();
    expect(await screen.findByText(/última pesagem foi em 01\/08/i)).toBeInTheDocument();
    expect(screen.queryByText("85")).not.toBeInTheDocument();
  });

  it("com ajuste do coach, confirma antes de voltar as metas para a fórmula", async () => {
    const chamadas = servidor((u, m) => {
      if (u === "/api/pesos") return json({ ...COM_DADOS, atual_kg: 77.6, atualizar_perfil: true, origem_metas: "coach" });
      if (u === "/api/perfil" && m === "GET") return json({ perfil: { peso_kg: 80 }, metas: {} });
      if (u === "/api/perfil" && m === "PUT") return json({ perfil: {}, metas: {} });
    });
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(false);
    const user = abrir();
    await user.click(await screen.findByRole("button", { name: /atualizar metas com 77,6 kg/i }));
    expect(confirmar.mock.calls[0][0]).toMatch(/ajuste feito com o coach/i);
    expect(chamadas.some((c) => c.method === "PUT")).toBe(false);
  });

  it("com meta do nutricionista, só o peso do Perfil muda e a tela diz isso", async () => {
    servidor((u, m) => {
      if (u === "/api/pesos") return json({ ...COM_DADOS, atual_kg: 77.6, atualizar_perfil: true, origem_metas: "profissional" });
      if (u === "/api/perfil" && m === "GET") return json({ perfil: { peso_kg: 80 }, metas: {} });
      if (u === "/api/perfil" && m === "PUT") return json({ perfil: {}, metas: {} });
    });
    const user = abrir();
    await user.click(await screen.findByRole("button", { name: /atualizar peso do perfil para 77,6 kg/i }));
    expect(await screen.findByText(/meta do seu nutricionista continua/i)).toBeInTheDocument();
  });

  it("lista as pesagens e apaga uma", async () => {
    let dados = COM_DADOS;
    const chamadas = servidor((u, m) => {
      if (u === "/api/pesos/2" && m === "DELETE") {
        dados = { ...COM_DADOS, pesagens: COM_DADOS.pesagens.filter((p) => p.id !== 2) };
        return json(null, 204);
      }
      if (u === "/api/pesos") return json(dados);
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = abrir();
    const lista = await screen.findByRole("list", { name: /pesagens/i });
    await user.click(within(lista).getByRole("button", { name: /apagar 78,9 kg de 23\/11/i }));
    await waitFor(() => expect(chamadas.some((c) => c.method === "DELETE")).toBe(true));
    await waitFor(() => expect(within(lista).queryByText(/78,9/)).not.toBeInTheDocument());
  });

  it("pesagem registrada pelo coach (desktop) recarrega", async () => {
    let dados: unknown = VAZIO;
    servidor((u) => (u === "/api/pesos" ? json(dados) : undefined));
    abrir();
    await screen.findByText(/registre seu peso/i);
    dados = COM_DADOS;
    window.dispatchEvent(new Event(EVENTO_REGISTRO));
    expect(await screen.findByLabelText("Peso atual: 78,4 kg")).toBeInTheDocument();
  });
});

describe("Progresso · gasto real", () => {
  it("sem dados suficientes, diz o que falta", async () => {
    servidor((u) => (u === "/api/pesos" ? json(VAZIO) : undefined));
    abrir();
    const card = await screen.findByRole("region", { name: /gasto real/i });
    expect(within(card).getByText(/faltam pesagens: 1 de 4/i)).toBeInTheDocument();
    expect(within(card).getByText(/2\.692/)).toBeInTheDocument(); // o da fórmula, para comparar
  });

  it("se o gasto real falhar, o peso continua na tela", async () => {
    servidor((u) => {
      if (u === "/api/pesos") return json(COM_DADOS);
      if (u === "/api/gasto-real") return json({ detail: "x" }, 500);
    });
    abrir();
    expect(await screen.findByLabelText("Peso atual: 78,4 kg")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /gasto real/i })).not.toBeInTheDocument();
  });

  it("com dados, mostra o gasto medido, a conta e leva ao coach", async () => {
    servidor((u) => {
      if (u === "/api/pesos") return json(COM_DADOS);
      if (u === "/api/gasto-real") return json(COM_GASTO);
    });
    const user = abrir();
    const card = await screen.findByRole("region", { name: /gasto real/i });
    expect(await within(card).findByLabelText(/^Gasto real: 2\.375 kcal por dia/)).toBeInTheDocument();
    expect(card).toHaveTextContent(/26 com refeições completas/i);
    expect(card).toHaveTextContent(/comeu em média 2\.100 kcal/i);
    expect(card).toHaveTextContent(/fórmula: 2\.692/i);
    expect(card).toHaveTextContent("± 210");
    // O leitor de tela também ouve a faixa.
    expect(within(card).getByLabelText(/mais ou menos 210/i)).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: /ajustar com o coach/i }));
    expect(screen.getByTestId("destino")).toHaveTextContent(/gasto real/i);
  });
});

describe("Progresso · força e corrida", () => {
  it("mostra a evolução da carga estimada e das repetições", async () => {
    servidor((u) => {
      if (u === "/api/pesos") return json(VAZIO);
      if (u === "/api/progresso/treino") return json(TREINO);
    });
    abrir();
    const forca = await screen.findByRole("region", { name: /força/i });
    // O texto da linha é o nome acessível: nome, valores e a direção (lida, não só a seta).
    const supino = within(forca).getByText("Supino reto com barra").closest("li")!;
    expect(supino).toHaveTextContent("53,3 → 57 kg");
    expect(supino).toHaveTextContent("subiu");
    expect(within(forca).getByText("Flexão de braços").closest("li")).toHaveTextContent("15 → 20 reps");
  });

  it("mostra a corrida por semana com o ritmo em min/km e a progressão", async () => {
    servidor((u) => {
      if (u === "/api/pesos") return json(VAZIO);
      if (u === "/api/progresso/treino") return json(TREINO);
    });
    abrir();
    const corrida = await screen.findByRole("region", { name: /corrida/i });
    expect(corrida).toHaveTextContent(/semana 4 de 9/i);
    expect(corrida).toHaveTextContent(/falta 1 corrida para/i);
    expect(corrida).toHaveTextContent("6:30/km");
    expect(corrida).toHaveTextContent("7:15/km");
  });

  it("sem treinos registrados, explica quando aparece", async () => {
    servidor((u) => (u === "/api/pesos" ? json(VAZIO) : undefined));
    abrir();
    const forca = await screen.findByRole("region", { name: /força/i });
    expect(forca).toHaveTextContent(/2 semanas/i);
  });
});
