import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { PlanejadoHoje as Planejado } from "../api";
import { EVENTO_CARDAPIO } from "../coach/abrir";
import Hoje from "./Hoje";

const HOJE = {
  data: "2026-12-01",
  metas: { kcal: 2700, proteina_g: 144, carbo_g: 380, gordura_g: 64, agua_ml: 2800 },
  consumido: { kcal: 800, proteina_g: 31, carbo_g: 100, gordura_g: 20 },
  agua_ml: 0,
  refeicoes: [{ id: 1, nome: "Café", kcal: 800, criado_em: "2026-12-01T10:00:00Z" }],
};

const PLANEJADO: Planejado = {
  data: "2026-12-01",
  ajuste: null,
  ajuste_caiu: false,
  dia: "terça",
  modelo: "B",
  kcal: 2513,
  proteina_g: 177,
  refeicoes: [
    { nome: "Café", kcal: 800, proteina_g: 31, feita: true, pulada: false, evento: null, itens: [{ alimento_id: 53, nome: "Pão, trigo, francês", gramas: 100 }] },
    {
      nome: "Almoço",
      kcal: 880,
      proteina_g: 80,
      feita: false,
      pulada: false,
      evento: null,
      itens: [
        { alimento_id: 3, nome: "Arroz, tipo 1, cozido", gramas: 250 },
        { alimento_id: 561, nome: "Feijão, carioca, cozido", gramas: 200 },
        { alimento_id: 410, nome: "Frango, peito, sem pele, grelhado", gramas: 200 },
      ],
    },
    { nome: "Jantar", kcal: 833, proteina_g: 66, feita: false, pulada: false, evento: null, itens: [{ alimento_id: 377, nome: "Carne, bovina, patinho, sem gordura, grelhado", gramas: 150 }] },
  ],
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function servidor(
  planejado: Planejado | null,
  post: () => Response = () => json({ id: 9 }, 201),
  planejadoGet: () => Promise<Response> | Response = () => json({ hoje: planejado }),
  pulada: (corpo: { indice: number; pulada: boolean }) => Response = (corpo) => {
    planejado = {
      ...planejado!,
      refeicoes: planejado!.refeicoes.map((r, i) => (i === corpo.indice ? { ...r, pulada: corpo.pulada } : r)),
    };
    return json({ hoje: planejado });
  },
) {
  const chamadas: { url: string; method: string; body?: unknown }[] = [];
  let refeicoes = HOJE.refeicoes;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      chamadas.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (u === "/api/cardapio/hoje") return planejadoGet();
      if (u.startsWith("/api/cardapio/hoje/ajuste")) return json({ hoje: PLANEJADO });
      if (u === "/api/cardapio/hoje/pulada") return pulada(JSON.parse(String(init!.body)));
      if (u === "/api/refeicoes" && method === "POST") {
        const r = post();
        if (r.ok) refeicoes = [...refeicoes, { id: 9, nome: "Almoço", kcal: 700, criado_em: "2026-12-01T15:00:00Z" }];
        return r;
      }
      if (u.startsWith("/api/refeicoes/") && method === "DELETE") {
        refeicoes = refeicoes.filter((r) => `/api/refeicoes/${r.id}` !== u);
        return new Response(null, { status: 204 });
      }
      return json({ ...HOJE, refeicoes });
    }),
  );
  return chamadas;
}

function Local() {
  const { pathname, search } = useLocation();
  return <p data-testid="local">{decodeURIComponent(pathname + search)}</p>;
}

function renderHoje() {
  return render(
    <MemoryRouter>
      <Hoje />
    </MemoryRouter>,
  );
}

describe("Planejado hoje", () => {
  it("mostra o dia-modelo, o total e a próxima refeição ainda não feita", async () => {
    servidor(PLANEJADO);
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    expect(bloco).toHaveTextContent("DIA B");
    expect(bloco).toHaveTextContent("2.513");
    expect(bloco).toHaveTextContent("1 de 3");
    expect(within(bloco).getByRole("heading", { name: "Almoço" })).toBeInTheDocument();
    expect(bloco).toHaveTextContent("Arroz, tipo 1, cozido · 250 g");
  });

  it("comi isso: ajusta as gramas, tira um item e registra a refeição planejada", async () => {
    const chamadas = servidor(PLANEJADO);
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: /comi isso/i }));
    const arroz = within(bloco).getByRole("spinbutton", { name: /gramas de Arroz, tipo 1, cozido/i });
    expect(arroz).toHaveValue(250);
    await user.clear(arroz);
    await user.type(arroz, "180");
    await user.click(within(bloco).getByRole("button", { name: /tirar Feijão, carioca, cozido/i }));
    await user.click(within(bloco).getByRole("button", { name: /^registrar$/i }));
    await waitFor(() => expect(chamadas.some((c) => c.method === "POST")).toBe(true));
    expect(chamadas.find((c) => c.method === "POST")!.body).toEqual({
      nome: "Almoço",
      itens: [
        { alimento_id: 3, gramas: 180 },
        { alimento_id: 410, gramas: 200 },
      ],
    });
    // Recarrega o dia e o planejado (que passa a mostrar a refeição como feita).
    await waitFor(() => expect(chamadas.filter((c) => c.url === "/api/cardapio/hoje")).toHaveLength(2));
  });

  it("depois de registrar, a refeição sai da vez na hora: não dá para registrar de novo", async () => {
    let soltar: (r: Response) => void = () => {};
    let gets = 0;
    const chamadas = servidor(PLANEJADO, undefined, () => {
      gets += 1;
      // O planejado novo (Almoço feito) demora a chegar: a tela não pode oferecer o Almoço de novo.
      return gets === 1 ? json({ hoje: PLANEJADO }) : new Promise<Response>((r) => (soltar = r));
    });
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: /comi isso/i }));
    await user.click(within(bloco).getByRole("button", { name: /^registrar$/i }));
    expect(await within(bloco).findByRole("heading", { name: "Jantar" })).toBeInTheDocument();
    expect(bloco).toHaveTextContent("2 de 3");
    expect(chamadas.filter((c) => c.method === "POST")).toHaveLength(1);
    soltar(json({ hoje: { ...PLANEJADO, refeicoes: PLANEJADO.refeicoes.map((r, i) => ({ ...r, feita: i < 2 })) } }));
  });

  it("apagar uma refeição na lista recarrega o planejado", async () => {
    const chamadas = servidor(PLANEJADO);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    renderHoje();
    await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(screen.getByRole("region", { name: /refeicoes/i })).getByRole("button", { name: /Café/ }));
    await user.click(screen.getByRole("button", { name: /apagar café/i }));
    await waitFor(() => expect(chamadas.filter((c) => c.url === "/api/cardapio/hoje")).toHaveLength(2));
  });

  it("o mesmo alimento duas vezes na refeição vira duas linhas", async () => {
    const dobrado = {
      ...PLANEJADO,
      refeicoes: [
        {
          nome: "Almoço",
          kcal: 500,
          proteina_g: 10,
          feita: false,
          pulada: false,
          evento: null,
          itens: [
            { alimento_id: 3, nome: "Arroz, tipo 1, cozido", gramas: 100 },
            { alimento_id: 3, nome: "Arroz, tipo 1, cozido", gramas: 50 },
          ],
        },
      ],
    };
    const chamadas = servidor(dobrado);
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: /comi isso/i }));
    const campos = within(bloco).getAllByRole("spinbutton", { name: /gramas de Arroz/i });
    expect(campos.map((c) => (c as HTMLInputElement).value)).toEqual(["100", "50"]);
    await user.click(within(bloco).getByRole("button", { name: /^registrar$/i }));
    await waitFor(() => expect(chamadas.some((c) => c.method === "POST")).toBe(true));
    expect((chamadas.find((c) => c.method === "POST")!.body as { itens: unknown[] }).itens).toEqual([
      { alimento_id: 3, gramas: 100 },
      { alimento_id: 3, gramas: 50 },
    ]);
  });

  it("tirar todos os itens explica por que não dá para registrar", async () => {
    servidor({ ...PLANEJADO, refeicoes: [PLANEJADO.refeicoes[2]] });
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: /comi isso/i }));
    await user.click(within(bloco).getByRole("button", { name: /tirar Carne/i }));
    expect(within(bloco).getByRole("button", { name: /^registrar$/i })).toBeDisabled();
    expect(bloco).toHaveTextContent(/pelo menos um item/i);
  });

  it("refeição com opções: escolhe a que comeu e registra essa", async () => {
    const cafe = {
      nome: "Café da manhã",
      kcal: 353,
      proteina_g: 31,
      feita: false,
      pulada: false,
      evento: null,
      itens: [{ alimento_id: 182, nome: "Banana, prata, crua", gramas: 80 }],
      opcoes: [
        { nome: "Opção 1", kcal: 353, proteina_g: 31, itens: [{ alimento_id: 182, nome: "Banana, prata, crua", gramas: 80 }] },
        { nome: "Opção 4", kcal: 330, proteina_g: 31, itens: [{ alimento_id: 53, nome: "Pão, trigo, francês", gramas: 50 }] },
      ],
    };
    const chamadas = servidor({ ...PLANEJADO, refeicoes: [cafe] });
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    const escolha = within(bloco).getByRole("radiogroup", { name: /opção/i });
    await user.click(within(escolha).getByRole("radio", { name: "Opção 4" }));
    expect(bloco).toHaveTextContent("Pão, trigo, francês · 50 g");
    expect(bloco).toHaveTextContent("330");
    await user.click(within(bloco).getByRole("button", { name: /comi isso/i }));
    await user.click(within(bloco).getByRole("button", { name: /^registrar$/i }));
    await waitFor(() => expect(chamadas.some((c) => c.method === "POST")).toBe(true));
    expect(chamadas.find((c) => c.method === "POST")!.body).toEqual({
      nome: "Café da manhã",
      itens: [{ alimento_id: 53, gramas: 50 }],
    });
  });

  it("cancelar não registra nada", async () => {
    const chamadas = servidor(PLANEJADO);
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: /comi isso/i }));
    await user.click(within(bloco).getByRole("button", { name: /cancelar/i }));
    expect(within(bloco).getByRole("button", { name: /comi isso/i })).toBeInTheDocument();
    expect(chamadas.some((c) => c.method === "POST")).toBe(false);
  });

  it("gramas inválidas bloqueiam o registro", async () => {
    servidor(PLANEJADO);
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: /comi isso/i }));
    await user.clear(within(bloco).getByRole("spinbutton", { name: /gramas de Arroz/i }));
    expect(within(bloco).getByRole("button", { name: /^registrar$/i })).toBeDisabled();
    expect(within(bloco).getByRole("spinbutton", { name: /gramas de Arroz/i })).toHaveAccessibleDescription(/entre 1 e 2000/i);
  });

  it("falha ao registrar avisa e mantém a edição", async () => {
    servidor(PLANEJADO, () => json({ detail: "falhou" }, 500));
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: /comi isso/i }));
    await user.click(within(bloco).getByRole("button", { name: /^registrar$/i }));
    expect(await within(bloco).findByRole("alert")).toBeInTheDocument();
    expect(within(bloco).getByRole("spinbutton", { name: /gramas de Arroz/i })).toBeInTheDocument();
  });

  it("tudo feito: diz que o plano do dia foi cumprido", async () => {
    servidor({ ...PLANEJADO, refeicoes: PLANEJADO.refeicoes.map((r) => ({ ...r, feita: true })) });
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    expect(bloco).toHaveTextContent(/todas as refeições do plano de hoje/i);
    expect(within(bloco).queryByRole("button", { name: /comi isso/i })).not.toBeInTheDocument();
  });

  it("pular: passa para a próxima sem registrar nada, e desfazer traz a refeição de volta", async () => {
    const chamadas = servidor(PLANEJADO);
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: "Pular Almoço" }));
    expect(await within(bloco).findByRole("heading", { name: "Jantar" })).toBeInTheDocument();
    expect(chamadas.find((c) => c.method === "PUT")!.body).toEqual({ data: "2026-12-01", indice: 1, nome: "Almoço", pulada: true });
    expect(chamadas.some((c) => c.method === "POST")).toBe(false);
    expect(within(bloco).getByRole("status")).toHaveTextContent("1 de 3 refeições do plano registradas · 1 pulada");
    // O botão tocado sumiu: o foco fica no bloco, não volta para o começo da página.
    expect(within(bloco).getByRole("heading", { name: /planejado hoje/i })).toHaveFocus();

    await user.click(within(bloco).getByRole("button", { name: "Desfazer: Almoço" }));
    expect(await within(bloco).findByRole("heading", { name: "Almoço" })).toBeInTheDocument();
    expect(bloco).not.toHaveTextContent(/pulad/i);
  });

  it("falha ao pular avisa e mantém a refeição na vez", async () => {
    servidor(PLANEJADO, undefined, undefined, () => json({ detail: "falhou" }, 500));
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: "Pular Almoço" }));
    expect(await within(bloco).findByRole("alert")).toBeInTheDocument();
    expect(within(bloco).getByRole("heading", { name: "Almoço" })).toBeInTheDocument();
    expect(within(bloco).getByRole("button", { name: "Pular Almoço" })).toBeEnabled();
  });

  it("com o comi isso aberto não dá para desfazer outra: os ajustes não se perdem", async () => {
    servidor({ ...PLANEJADO, refeicoes: PLANEJADO.refeicoes.map((r, i) => ({ ...r, pulada: i === 1 })) });
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: /comi isso/i }));
    expect(within(bloco).queryByRole("button", { name: /desfazer/i })).not.toBeInTheDocument();
    await user.click(within(bloco).getByRole("button", { name: /cancelar/i }));
    expect(within(bloco).getByRole("button", { name: /desfazer/i })).toBeInTheDocument();
  });

  it("uma leitura antiga que chega depois de pular não traz a refeição de volta", async () => {
    let soltar: (r: Response) => void = () => {};
    let gets = 0;
    servidor(PLANEJADO, undefined, () => {
      gets += 1;
      return gets === 1 ? json({ hoje: PLANEJADO }) : new Promise<Response>((r) => (soltar = r));
    });
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    window.dispatchEvent(new Event(EVENTO_CARDAPIO));
    await user.click(within(bloco).getByRole("button", { name: "Pular Almoço" }));
    await within(bloco).findByRole("heading", { name: "Jantar" });
    await act(async () => soltar(json({ hoje: PLANEJADO })));
    expect(within(bloco).getByRole("heading", { name: "Jantar" })).toBeInTheDocument();
  });

  it("o resto do dia pulado: não diz que tudo foi registrado", async () => {
    servidor({ ...PLANEJADO, refeicoes: PLANEJADO.refeicoes.map((r) => ({ ...r, pulada: !r.feita })) });
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    expect(bloco).toHaveTextContent("Não falta nenhuma refeição do plano de hoje.");
    expect(bloco).not.toHaveTextContent(/foram registradas/i);
    expect(within(bloco).getAllByRole("button", { name: /desfazer/i })).toHaveLength(2);
  });

  const PIZZA = {
    nome: "Pizza, 2 fatias",
    kcal: 600,
    proteina_g: 24,
    feita: false,
    pulada: false,
    evento: { kcal: 600, proteina_g: 24, carbo_g: 66, gordura_g: 26 },
    itens: [],
  };

  it("evento combinado com o coach: registra os valores estimados num toque", async () => {
    const chamadas = servidor({
      ...PLANEJADO,
      ajuste: { eventos: [{ nome: PIZZA.nome, no_lugar_de: "Jantar" }] },
      refeicoes: [PIZZA],
    });
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    expect(bloco).toHaveTextContent("Porções ajustadas para hoje: Pizza, 2 fatias no lugar de Jantar");
    expect(bloco).toHaveTextContent(/valores estimados/i);
    await user.click(within(bloco).getByRole("button", { name: /comi isso/i }));
    await waitFor(() => expect(chamadas.some((c) => c.method === "POST")).toBe(true));
    expect(chamadas.find((c) => c.method === "POST")!.body).toEqual({ nome: "Pizza, 2 fatias", ...PIZZA.evento });
  });

  it("falha ao registrar o evento avisa e deixa tentar de novo", async () => {
    servidor({ ...PLANEJADO, refeicoes: [PIZZA] }, () => json({ detail: "falhou" }, 500));
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: /comi isso/i }));
    expect(await within(bloco).findByRole("alert")).toBeInTheDocument();
    expect(within(bloco).getByRole("button", { name: /comi isso/i })).toBeEnabled();
  });

  it("voltar ao normal desfaz o ajuste do dia que a tela mostra", async () => {
    const chamadas = servidor({ ...PLANEJADO, ajuste: { eventos: [] } });
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: /voltar ao normal/i }));
    await waitFor(() => expect(bloco).not.toHaveTextContent(/porções ajustadas/i));
    expect(chamadas.find((c) => c.method === "DELETE")!.url).toBe("/api/cardapio/hoje/ajuste?data=2026-12-01");
  });

  it("cardápio mudou depois do ajuste: diz que ele deixou de valer", async () => {
    servidor({ ...PLANEJADO, ajuste_caiu: true });
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    expect(bloco).toHaveTextContent(/o ajuste de hoje deixou de valer/i);
  });

  it("depois de pular, oferece redistribuir e leva a mensagem pronta para o coach", async () => {
    servidor({ ...PLANEJADO, refeicoes: PLANEJADO.refeicoes.map((r, i) => ({ ...r, pulada: i === 1 })) });
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Hoje />
        <Local />
      </MemoryRouter>,
    );
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: /redistribuir com o coach/i }));
    expect(screen.getByTestId("local")).toHaveTextContent("/coach?msg=Pulei Almoço hoje.");
  });

  it("só falta o evento: não oferece redistribuir, porque não há onde", async () => {
    servidor({ ...PLANEJADO, refeicoes: [...PLANEJADO.refeicoes.map((r) => ({ ...r, pulada: !r.feita })), PIZZA] });
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    expect(within(bloco).getByRole("heading", { name: PIZZA.nome })).toBeInTheDocument();
    expect(within(bloco).queryByRole("button", { name: /redistribuir/i })).not.toBeInTheDocument();
  });

  it("desfazer o pular com o dia ajustado avisa que as porções não mudaram sozinhas", async () => {
    servidor({
      ...PLANEJADO,
      ajuste: { eventos: [] },
      refeicoes: PLANEJADO.refeicoes.map((r, i) => ({ ...r, pulada: i === 1 })),
    });
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: "Desfazer: Almoço" }));
    expect(await within(bloco).findByText(/as porções ajustadas continuam/i)).toBeInTheDocument();
  });

  it("cancelar depois de uma falha limpa o erro", async () => {
    servidor(PLANEJADO, () => json({ detail: "falhou" }, 500));
    const user = userEvent.setup();
    renderHoje();
    const bloco = await screen.findByRole("region", { name: /planejado hoje/i });
    await user.click(within(bloco).getByRole("button", { name: /comi isso/i }));
    await user.click(within(bloco).getByRole("button", { name: /^registrar$/i }));
    await within(bloco).findByRole("alert");
    await user.click(within(bloco).getByRole("button", { name: /cancelar/i }));
    expect(within(bloco).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("sem cardápio, o bloco não aparece", async () => {
    servidor(null);
    renderHoje();
    await screen.findByText("Café");
    expect(screen.queryByRole("region", { name: /planejado hoje/i })).not.toBeInTheDocument();
  });
});
