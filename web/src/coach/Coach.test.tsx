import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Coach, { CHAVE_THREAD, frasePasso, nomeFerramenta } from "./Coach";
import { EVENTO_CARDAPIO, EVENTO_MENSAGEM, EVENTO_PLANO, EVENTO_REGISTRO } from "./abrir";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const HOJE = {
  data: "2026-11-26",
  metas: { kcal: 2200, proteina_g: 150, carbo_g: 240, gordura_g: 70, agua_ml: 2800, origem: "formula" },
  consumido: { kcal: 0, proteina_g: 0, carbo_g: 0, gordura_g: 0 },
  agua_ml: 0,
  refeicoes: [],
};

const PENDENTE = {
  ferramenta: "ajustar_metas",
  args: { kcal: 2000, proteina_g: 160, justificativa: "Três semanas sem perder peso com a meta atual." },
  descricao: "Ajustar a meta para 2000 kcal e 160 g de proteína.",
};

type Chamada = { url: string; init?: RequestInit };

function mockFetch(rotas: (url: string, init?: RequestInit) => Response | undefined) {
  const chamadas: Chamada[] = [];
  const fn = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url);
    chamadas.push({ url: u, init });
    return rotas(u, init) ?? (u === "/api/hoje" ? json(HOJE) : json({ detail: "Not Found" }, 404));
  });
  vi.stubGlobal("fetch", fn);
  return chamadas;
}

function renderCoach() {
  return render(
    <MemoryRouter>
      <Coach />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("Coach", () => {
  it("envia a mensagem e mostra a resposta com os chips das ferramentas", async () => {
    const chamadas = mockFetch((u, init) => {
      if (u === "/api/coach" && init?.method === "POST")
        return json({
          thread_id: "t-1",
          mensagens: [
            { papel: "usuario", texto: "como está meu dia?", ferramentas: [] },
            {
              papel: "coach",
              texto: "Faltam 900 kcal. Bora de frango no jantar.",
              ferramentas: ["ler_dia", "skill:corrida"],
            },
          ],
          pendente: null,
        });
    });
    const user = userEvent.setup();
    renderCoach();

    await user.type(screen.getByRole("textbox", { name: /mensagem para o coach/i }), "como está meu dia?");
    await user.click(screen.getByRole("button", { name: /enviar/i }));

    expect(await screen.findByText("Faltam 900 kcal. Bora de frango no jantar.")).toBeInTheDocument();
    const chips = screen.getByRole("list", { name: /ferramentas usadas/i });
    expect(within(chips).getByText("ler dia")).toBeInTheDocument();
    const skill = within(chips).getByText("skill corrida");
    expect(skill.closest("li")).toHaveClass("chip--skill");

    const post = chamadas.find((c) => c.url === "/api/coach");
    expect(post?.init?.body).toBeInstanceOf(FormData);
    expect((post!.init!.body as FormData).get("mensagem")).toBe("como está meu dia?");
    expect(sessionStorage.getItem(CHAVE_THREAD)).toBe("t-1");
  });

  it("anexa a foto e manda foto e mensagem padrão no multipart", async () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:previa", revokeObjectURL: () => {} }));
    const chamadas = mockFetch((u, init) => {
      if (u === "/api/coach" && init?.method === "POST")
        return json({
          thread_id: "t-2",
          mensagens: [
            { papel: "usuario", texto: "Registra essa refeição", ferramentas: [] },
            { papel: "coach", texto: "Vi arroz, feijão e frango. Confere?", ferramentas: ["analisar_foto"] },
          ],
          pendente: null,
        });
    });
    const user = userEvent.setup();
    renderCoach();

    const foto = new File(["jpeg"], "prato.jpg", { type: "image/jpeg" });
    await user.upload(screen.getByLabelText(/foto da refeição/i), foto);
    expect(screen.getByRole("img", { name: /prévia da foto/i })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /enviar/i }));
    expect(await screen.findByText("Vi arroz, feijão e frango. Confere?")).toBeInTheDocument();

    const corpo = chamadas.find((c) => c.url === "/api/coach")!.init!.body as FormData;
    expect(corpo).toBeInstanceOf(FormData);
    expect(corpo.get("mensagem")).toBe("Registra essa refeição");
    expect((corpo.get("foto") as File).name).toBe("prato.jpg");
    expect(screen.queryByRole("img", { name: /prévia da foto/i })).not.toBeInTheDocument();
  });

  it("anexa o PDF da dieta: mostra o nome do arquivo e manda com a mensagem da dieta", async () => {
    const chamadas = mockFetch((u, init) => {
      if (u === "/api/coach" && init?.method === "POST")
        return json({
          thread_id: "t-pdf",
          mensagens: [
            { papel: "usuario", texto: "Segue a minha dieta", ferramentas: [], foto: true },
            { papel: "coach", texto: "Li a sua dieta.", ferramentas: ["ler_documento_anexo"] },
          ],
          pendente: null,
        });
    });
    const user = userEvent.setup();
    renderCoach();
    const pdf = new File(["%PDF"], "dieta-dra-ana.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText(/pdf da dieta/i), pdf);
    expect(screen.getByText("dieta-dra-ana.pdf")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /prévia da foto/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /enviar/i }));
    expect(await screen.findByText("Li a sua dieta.")).toBeInTheDocument();
    const corpo = chamadas.find((c) => c.url === "/api/coach")!.init!.body as FormData;
    expect(corpo.get("mensagem")).toBe("Segue a minha dieta");
    expect((corpo.get("foto") as File).type).toBe("application/pdf");
  });

  it("PDF acima de 5 MB avisa e não anexa", async () => {
    mockFetch(() => undefined);
    const user = userEvent.setup();
    renderCoach();
    const grande = new File([new Uint8Array(5 * 1024 * 1024 + 10)], "grande.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText(/pdf da dieta/i), grande);
    expect(await screen.findByRole("alert")).toHaveTextContent(/pdf passa de 5 MB/i);
    expect(screen.queryByText("grande.pdf")).not.toBeInTheDocument();
  });

  it("colar um texto acima do limite avisa que foi cortado", async () => {
    mockFetch(() => undefined);
    const user = userEvent.setup();
    renderCoach();
    const caixa = await screen.findByRole("textbox", { name: /mensagem para o coach/i });
    await user.click(caixa);
    await user.paste("x".repeat(9000));
    expect(await screen.findByRole("alert")).toHaveTextContent(/passa de 8.000 caracteres e foi cortado/i);
  });

  it("quebras de linha do Windows no texto colado não geram aviso falso", async () => {
    mockFetch(() => undefined);
    const user = userEvent.setup();
    renderCoach();
    const caixa = await screen.findByRole("textbox", { name: /mensagem para o coach/i });
    await user.click(caixa);
    await user.paste("x".repeat(7900) + "\r\n".repeat(60));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("uma dieta de 3.600 caracteres cabe inteira", async () => {
    mockFetch(() => undefined);
    const user = userEvent.setup();
    renderCoach();
    const caixa = await screen.findByRole("textbox", { name: /mensagem para o coach/i });
    await user.click(caixa);
    await user.paste("Banana: 1 unidade (80g)\n".repeat(150));
    expect((caixa as HTMLTextAreaElement).value.length).toBe(3600);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("abrir o app de novo começa uma conversa nova (a anterior fica em CONVERSAS)", async () => {
    localStorage.setItem(CHAVE_THREAD, "t-de-antes"); // onde a versão anterior guardava, para sempre
    const chamadas = mockFetch(() => undefined);
    renderCoach();
    expect(await screen.findByRole("textbox", { name: /mensagem para o coach/i })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(chamadas.some((c) => c.url === "/api/coach/t-de-antes")).toBe(false);
    expect(localStorage.getItem(CHAVE_THREAD)).toBeNull();
  });

  it("recarrega a conversa salva e manda o thread_id junto", async () => {
    sessionStorage.setItem(CHAVE_THREAD, "t-velho");
    const chamadas = mockFetch((u, init) => {
      if (u === "/api/coach/t-velho" && (!init?.method || init.method === "GET"))
        return json({
          thread_id: "t-velho",
          mensagens: [{ papel: "coach", texto: "Ontem você bateu a proteína.", ferramentas: [] }],
          pendente: null,
        });
      if (u === "/api/coach" && init?.method === "POST")
        return json({ thread_id: "t-velho", mensagens: [], pendente: null });
    });
    const user = userEvent.setup();
    renderCoach();

    expect(await screen.findByText("Ontem você bateu a proteína.")).toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: /mensagem para o coach/i }), "e hoje?");
    await user.click(screen.getByRole("button", { name: /enviar/i }));
    await waitFor(() => expect(chamadas.some((c) => c.url === "/api/coach")).toBe(true));
    const corpo = chamadas.find((c) => c.url === "/api/coach")!.init!.body as FormData;
    expect(corpo.get("thread_id")).toBe("t-velho");
  });

  it("thread de outro usuário (404) vira conversa nova", async () => {
    sessionStorage.setItem(CHAVE_THREAD, "t-alheio");
    mockFetch(() => undefined);
    renderCoach();
    await waitFor(() => expect(sessionStorage.getItem(CHAVE_THREAD)).toBeNull());
  });

  it("nova conversa limpa o thread", async () => {
    sessionStorage.setItem(CHAVE_THREAD, "t-1");
    mockFetch((u) => {
      if (u === "/api/coach/t-1")
        return json({
          thread_id: "t-1",
          mensagens: [{ papel: "coach", texto: "Oi de novo.", ferramentas: [] }],
          pendente: null,
        });
    });
    const user = userEvent.setup();
    renderCoach();
    expect(await screen.findByText("Oi de novo.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /nova conversa/i }));
    expect(screen.queryByText("Oi de novo.")).not.toBeInTheDocument();
    expect(sessionStorage.getItem(CHAVE_THREAD)).toBeNull();
  });

  describe("aprovação", () => {
    function comPendencia(depois: (corpo: unknown) => Response) {
      sessionStorage.setItem(CHAVE_THREAD, "t-9");
      return mockFetch((u, init) => {
        if (u === "/api/coach/t-9")
          return json({
            thread_id: "t-9",
            mensagens: [{ papel: "coach", texto: "Proponho baixar a meta.", ferramentas: ["ler_historico"] }],
            pendente: PENDENTE,
          });
        if (u === "/api/coach/t-9/decisao" && init?.method === "POST") return depois(JSON.parse(String(init.body)));
      });
    }

    it("mostra meta atual → proposta e Aprovar manda {aprovar:true}", async () => {
      const chamadas = comPendencia(() =>
        json({
          thread_id: "t-9",
          mensagens: [
            { papel: "coach", texto: "Proponho baixar a meta.", ferramentas: ["ler_historico"] },
            { papel: "coach", texto: "Meta ajustada para 2000 kcal.", ferramentas: ["ajustar_metas"] },
          ],
          pendente: null,
        }),
      );
      const user = userEvent.setup();
      renderCoach();

      const card = await screen.findByRole("region", { name: /pedido de ajuste/i });
      expect(within(card).getByText("Três semanas sem perder peso com a meta atual.")).toBeInTheDocument();
      // O card mostra "…" até /api/hoje responder: espera o valor, não só o elemento (corrida no teste).
      await waitFor(() => expect(within(card).getByLabelText("kcal atual")).toHaveTextContent("2200"));
      expect(within(card).getByLabelText("kcal proposta")).toHaveTextContent("2000");
      expect(screen.getByRole("textbox", { name: /mensagem para o coach/i })).toBeDisabled();

      await user.click(within(card).getByRole("button", { name: /^aprovar$/i }));

      expect(await screen.findByText("Meta ajustada para 2000 kcal.")).toBeInTheDocument();
      const decisao = chamadas.find((c) => c.url === "/api/coach/t-9/decisao");
      expect(JSON.parse(String(decisao!.init!.body))).toEqual({ aprovar: true });
      expect(screen.queryByRole("region", { name: /pedido de ajuste/i })).not.toBeInTheDocument();
    });

    it("Recusar com motivo manda {aprovar:false, motivo}", async () => {
      const chamadas = comPendencia(() =>
        json({
          thread_id: "t-9",
          mensagens: [{ papel: "coach", texto: "Beleza, mantive a meta.", ferramentas: [] }],
          pendente: null,
        }),
      );
      const user = userEvent.setup();
      renderCoach();

      const card = await screen.findByRole("region", { name: /pedido de ajuste/i });
      await user.click(within(card).getByRole("button", { name: /^recusar$/i }));
      await user.type(within(card).getByRole("textbox", { name: /motivo/i }), "semana de festa");
      await user.click(within(card).getByRole("button", { name: /confirmar recusa/i }));

      expect(await screen.findByText("Beleza, mantive a meta.")).toBeInTheDocument();
      const decisao = chamadas.find((c) => c.url === "/api/coach/t-9/decisao");
      expect(JSON.parse(String(decisao!.init!.body))).toEqual({ aprovar: false, motivo: "semana de festa" });
    });
  });

  it("429 mostra a mensagem de cota e devolve o texto ao campo", async () => {
    mockFetch((u) => (u === "/api/coach" ? json({ detail: "cota_do_coach" }, 429) : undefined));
    const user = userEvent.setup();
    renderCoach();

    const campo = screen.getByRole("textbox", { name: /mensagem para o coach/i });
    await user.type(campo, "mais uma");
    await user.click(screen.getByRole("button", { name: /enviar/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Você usou todas as mensagens do coach de hoje. Volta amanhã!",
    );
    expect(campo).toHaveValue("mais uma");
  });

  it("422 com texto do servidor mostra o texto (ex.: foto grande)", async () => {
    mockFetch((u) => (u === "/api/coach" ? json({ detail: "foto maior que 5 MB" }, 422) : undefined));
    const user = userEvent.setup();
    renderCoach();
    await user.type(screen.getByRole("textbox", { name: /mensagem para o coach/i }), "oi");
    await user.click(screen.getByRole("button", { name: /enviar/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("foto maior que 5 MB");
  });

  it("409 de aprovação pendente pede para responder o card", async () => {
    mockFetch((u) => (u === "/api/coach" ? json({ detail: "aprovacao_pendente" }, 409) : undefined));
    const user = userEvent.setup();
    renderCoach();
    await user.type(screen.getByRole("textbox", { name: /mensagem para o coach/i }), "oi");
    await user.click(screen.getByRole("button", { name: /enviar/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/responda o pedido/i);
  });

  it("o seletor aceita câmera, galeria e PDF (sem forçar a câmera)", () => {
    mockFetch(() => undefined);
    renderCoach();
    const seletor = screen.getByLabelText(/foto da refeição/i);
    expect(seletor).toHaveAttribute("accept", "image/*,application/pdf");
    expect(seletor).not.toHaveAttribute("capture");
  });

  it("503 mostra que o coach está fora do ar", async () => {
    mockFetch((u) => (u === "/api/coach" ? json({ detail: "coach_indisponivel" }, 503) : undefined));
    const user = userEvent.setup();
    renderCoach();
    await user.type(screen.getByRole("textbox", { name: /mensagem para o coach/i }), "oi");
    await user.click(screen.getByRole("button", { name: /enviar/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "O coach está fora do ar agora. Registre manualmente e tente mais tarde.",
    );
  });

  it("mostra 'pensando' enquanto espera", async () => {
    let soltar: (r: Response) => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn((url: RequestInfo | URL) =>
        String(url) === "/api/coach"
          ? new Promise<Response>((r) => (soltar = r))
          : Promise.resolve(json({ detail: "Not Found" }, 404)),
      ),
    );
    const user = userEvent.setup();
    renderCoach();
    await user.type(screen.getByRole("textbox", { name: /mensagem para o coach/i }), "oi");
    await user.click(screen.getByRole("button", { name: /enviar/i }));
    expect(await screen.findByText(/pensando/i)).toBeInTheDocument();
    expect(screen.getByText("oi")).toBeInTheDocument();
    soltar(
      json({
        thread_id: "t",
        mensagens: [
          { papel: "usuario", texto: "oi", ferramentas: [] },
          { papel: "coach", texto: "Opa!", ferramentas: [] },
        ],
        pendente: null,
      }),
    );
    expect(await screen.findByText("Opa!")).toBeInTheDocument();
    expect(screen.queryByText(/pensando/i)).not.toBeInTheDocument();
  });

  it("lista as conversas anteriores e reabre a escolhida", async () => {
    const chamadas = mockFetch((u) => {
      if (u === "/api/coach/conversas")
        return json({
          conversas: [
            {
              thread_id: "t-2",
              titulo: "monta um treino",
              criado_em: "2026-11-26T10:00:00Z",
              atualizado_em: "2026-11-26T10:00:00Z",
              pendente: true,
            },
            {
              thread_id: "t-1",
              titulo: "como está meu dia?",
              criado_em: "2026-11-25T10:00:00Z",
              atualizado_em: "2026-11-25T10:00:00Z",
              pendente: false,
            },
          ],
        });
      if (u === "/api/coach/t-1")
        return json({
          thread_id: "t-1",
          mensagens: [
            { papel: "usuario", texto: "como está meu dia?", ferramentas: [] },
            { papel: "coach", texto: "Faltam 900 kcal.", ferramentas: [] },
          ],
          pendente: null,
        });
    });
    const user = userEvent.setup();
    renderCoach();

    await user.click(screen.getByRole("button", { name: /conversas/i }));
    const lista = await screen.findByRole("list", {
      name: /conversas anteriores/i,
    });
    const pendente = within(lista).getByText("monta um treino").closest("li")!;
    expect(within(pendente).getByText(/aprovar/i)).toBeInTheDocument();

    await user.click(within(lista).getByRole("button", { name: /como está meu dia\?/i }));
    expect(await screen.findByText("Faltam 900 kcal.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: /conversas anteriores/i })).not.toBeInTheDocument();
    expect(sessionStorage.getItem(CHAVE_THREAD)).toBe("t-1");
    expect(chamadas.some((c) => c.url === "/api/coach/t-1")).toBe(true);
  });

  it("sem conversas anteriores, diz que ainda não há nenhuma", async () => {
    mockFetch((u) => (u === "/api/coach/conversas" ? json({ conversas: [] }) : undefined));
    const user = userEvent.setup();
    renderCoach();
    await user.click(screen.getByRole("button", { name: /conversas/i }));
    expect(await screen.findByText(/nenhuma conversa ainda/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /voltar/i }));
    expect(screen.getByRole("textbox", { name: /mensagem para o coach/i })).toBeInTheDocument();
  });

  it("carregamento atrasado da conversa salva não sobrescreve a conversa escolhida na lista", async () => {
    sessionStorage.setItem(CHAVE_THREAD, "t-x");
    let soltarX: (r: Response) => void = () => {};
    const conversa = (id: string, texto: string) =>
      json({ thread_id: id, mensagens: [{ papel: "coach", texto, ferramentas: [] }], pendente: null });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL) => {
        const u = String(url);
        if (u === "/api/coach/t-x") return new Promise<Response>((ok) => (soltarX = ok));
        if (u === "/api/coach/t-y") return conversa("t-y", "Conversa Y");
        if (u === "/api/coach/conversas")
          return json({
            conversas: [
              { thread_id: "t-y", titulo: "ípsilon", criado_em: "2026-11-26T10:00:00Z", atualizado_em: "2026-11-26T10:00:00Z", pendente: false },
            ],
          });
        return json({ detail: "Not Found" }, 404);
      }),
    );
    const user = userEvent.setup();
    renderCoach();

    await user.click(screen.getByRole("button", { name: /conversas/i }));
    await user.click(await screen.findByRole("button", { name: /ípsilon/i }));
    expect(await screen.findByText("Conversa Y")).toBeInTheDocument();

    soltarX(conversa("t-x", "Conversa X"));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText("Conversa X")).not.toBeInTheDocument();
    expect(sessionStorage.getItem(CHAVE_THREAD)).toBe("t-y");
  });

  it("se abrir outra conversa falhar, a atual continua na tela", async () => {
    sessionStorage.setItem(CHAVE_THREAD, "t-x");
    mockFetch((u) => {
      if (u === "/api/coach/t-x")
        return json({ thread_id: "t-x", mensagens: [{ papel: "coach", texto: "Conversa X", ferramentas: [] }], pendente: null });
      if (u === "/api/coach/t-y") return json({ detail: "coach_indisponivel" }, 503);
      if (u === "/api/coach/conversas")
        return json({
          conversas: [
            { thread_id: "t-y", titulo: "ípsilon", criado_em: "2026-11-26T10:00:00Z", atualizado_em: "2026-11-26T10:00:00Z", pendente: false },
          ],
        });
    });
    const user = userEvent.setup();
    renderCoach();
    expect(await screen.findByText("Conversa X")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /conversas/i }));
    await user.click(await screen.findByRole("button", { name: /ípsilon/i }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("Conversa X")).toBeInTheDocument();
    expect(sessionStorage.getItem(CHAVE_THREAD)).toBe("t-x");
  });

  it("não abre a lista de conversas enquanto espera a resposta do coach", async () => {
    mockFetch((u, init) => {
      if (u === "/api/coach" && init?.method === "POST") return new Promise<Response>(() => {}) as never;
    });
    const user = userEvent.setup();
    renderCoach();
    await user.type(screen.getByRole("textbox", { name: /mensagem para o coach/i }), "oi");
    await user.click(screen.getByRole("button", { name: /enviar/i }));
    expect(screen.getByRole("button", { name: /conversas/i })).toBeDisabled();
  });

  it("chips de memória dizem o que o coach fez", () => {
    expect(nomeFerramenta("lembrar")).toEqual({ texto: "lembrei", skill: false });
    expect(nomeFerramenta("esquecer_gosto")).toEqual({ texto: "esqueci", skill: false });
  });

  describe("em tempo real", () => {
    function sse() {
      let ctrl!: ReadableStreamDefaultController<Uint8Array>;
      const corpo = new ReadableStream<Uint8Array>({ start: (c) => void (ctrl = c) });
      const enc = new TextEncoder();
      return {
        resposta: new Response(corpo, { headers: { "Content-Type": "text/event-stream" } }),
        // Depois que o app cancela a leitura (abort), o servidor escrevendo no vazio é ignorado, como na rede.
        evento: (tipo: string, dado: unknown) => {
          try {
            ctrl.enqueue(enc.encode(`event: ${tipo}\ndata: ${JSON.stringify(dado)}\n\n`));
          } catch {
            /* stream cancelado pelo cliente */
          }
        },
        fechar: () => {
          try {
            ctrl.close();
          } catch {
            /* stream cancelado pelo cliente */
          }
        },
      };
    }

    const RESPOSTA = (id: string) => ({
      thread_id: id,
      processando: false,
      mensagens: [
        { papel: "usuario", texto: "registra", ferramentas: [], foto: true },
        { papel: "coach", texto: "Arroz 150 g e frango 120 g. Confere?", ferramentas: ["analisar_foto_refeicao"] },
      ],
      pendente: null,
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("resposta que registrou algo avisa as outras telas; só conversar, não", async () => {
      const ouvinte = vi.fn();
      window.addEventListener(EVENTO_REGISTRO, ouvinte);
      const respostas = [
        { papel: "coach", texto: "Quanto falta hoje: 900 kcal.", ferramentas: ["saldo_do_dia"] },
        { papel: "coach", texto: "Registrei 30 min de corrida.", ferramentas: ["registrar_corrida"] },
      ];
      let n = 0;
      mockFetch((u, init) => {
        if (u === "/api/coach" && init?.method === "POST") {
          const r = respostas[n++];
          return json({ thread_id: "t-r", processando: false, mensagens: [{ papel: "usuario", texto: "x", ferramentas: [] }, r], pendente: null });
        }
      });
      const user = userEvent.setup();
      renderCoach();
      const caixa = screen.getByRole("textbox", { name: /mensagem para o coach/i });
      await user.type(caixa, "quanto falta?");
      await user.click(screen.getByRole("button", { name: /enviar/i }));
      expect(await screen.findByText("Quanto falta hoje: 900 kcal.")).toBeInTheDocument();
      expect(ouvinte).not.toHaveBeenCalled();
      await user.type(caixa, "corri 30 min");
      await user.click(screen.getByRole("button", { name: /enviar/i }));
      expect(await screen.findByText("Registrei 30 min de corrida.")).toBeInTheDocument();
      expect(ouvinte).toHaveBeenCalledTimes(1);
      window.removeEventListener(EVENTO_REGISTRO, ouvinte);
    });

    it("registro que chega pela recuperação (conexão perdida) também avisa as outras telas", async () => {
      const ouvinte = vi.fn();
      window.addEventListener(EVENTO_REGISTRO, ouvinte);
      mockFetch((u, init) => {
        if (u === "/api/coach" && init?.method === "POST") throw new TypeError("Load failed");
        if (u.startsWith("/api/coach/"))
          return json({
            thread_id: u.split("/").pop(),
            processando: false,
            mensagens: [
              { papel: "usuario", texto: "bebi 500 ml", ferramentas: [] },
              { papel: "coach", texto: "Registrei 500 ml.", ferramentas: ["registrar_agua"] },
            ],
            pendente: null,
          });
      });
      const user = userEvent.setup();
      renderCoach();
      await user.type(screen.getByRole("textbox", { name: /mensagem para o coach/i }), "bebi 500 ml");
      await user.click(screen.getByRole("button", { name: /enviar/i }));
      expect(await screen.findByText("Registrei 500 ml.")).toBeInTheDocument();
      expect(ouvinte).toHaveBeenCalledTimes(1);
      window.removeEventListener(EVENTO_REGISTRO, ouvinte);
    });

    it("mostra os passos reais enquanto o coach trabalha", async () => {
      const s = sse();
      mockFetch((u, init) => (u === "/api/coach" && init?.method === "POST" ? s.resposta : undefined));
      const user = userEvent.setup();
      renderCoach();
      await user.type(screen.getByRole("textbox", { name: /mensagem para o coach/i }), "registra");
      await user.click(screen.getByRole("button", { name: /enviar/i }));

      s.evento("passo", { ferramenta: "analisar_foto_refeicao" });
      expect(await screen.findByText(/olhando a foto do prato/i)).toBeInTheDocument();
      s.evento("passo", { ferramenta: "skill:nutricao" });
      expect(await screen.findByText(/consultando o guia de nutrição/i)).toBeInTheDocument();
      s.evento("fim", RESPOSTA("t-1"));
      s.fechar();
      expect(await screen.findByText("Arroz 150 g e frango 120 g. Confere?")).toBeInTheDocument();
    });

    it("aprovar ou recusar também vai pelo stream, com os passos do coach", async () => {
      sessionStorage.setItem(CHAVE_THREAD, "t-d");
      const s = sse();
      const chamadas = mockFetch((u, init) => {
        if (u === "/api/coach/t-d")
          return json({
            thread_id: "t-d",
            mensagens: [],
            pendente: { ferramenta: "propor_plano", args: { justificativa: "x", mudancas: [], semana: [] }, descricao: "Plano" },
          });
        if (u === "/api/coach/t-d/decisao" && init?.method === "POST") return s.resposta;
      });
      const user = userEvent.setup();
      renderCoach();
      const card = await screen.findByRole("region", { name: /proposta de plano/i });
      await user.click(within(card).getByRole("button", { name: /^recusar$/i }));
      await user.click(within(card).getByRole("button", { name: /confirmar recusa/i }));
      const decisao = chamadas.find((c) => c.url === "/api/coach/t-d/decisao")!;
      expect(new Headers(decisao.init!.headers).get("Accept")).toBe("text/event-stream");
      s.evento("passo", { ferramenta: "ler_plano" });
      expect(await screen.findByText(/lendo seu plano/i)).toBeInTheDocument();
      s.evento("fim", { thread_id: "t-d", mensagens: [{ papel: "coach", texto: "Ok, mantive.", ferramentas: [] }], pendente: null });
      s.fechar();
      expect(await screen.findByText("Ok, mantive.")).toBeInTheDocument();
    });

    it("decisão que já não existe (409) recarrega sem mostrar o código cru", async () => {
    sessionStorage.setItem(CHAVE_THREAD, "t-z");
    let decidiu = false;
    mockFetch((u, init) => {
      if (u === "/api/coach/t-z/decisao" && init?.method === "POST") {
        decidiu = true;
        return json({ detail: "nada_para_decidir" }, 409);
      }
      if (u === "/api/coach/t-z")
        return json({
          thread_id: "t-z",
          mensagens: [],
          pendente: decidiu
            ? null
            : { ferramenta: "propor_plano", args: { justificativa: "x", mudancas: [], semana: [] }, descricao: "Plano" },
        });
    });
    const user = userEvent.setup();
    renderCoach();
    const card = await screen.findByRole("region", { name: /proposta de plano/i });
    await user.click(within(card).getByRole("button", { name: /^aprovar$/i }));
    await waitFor(() => expect(screen.queryByRole("region", { name: /proposta de plano/i })).not.toBeInTheDocument());
    expect(screen.queryByText(/nada_para_decidir/)).not.toBeInTheDocument();
  });

  it("decisão com o stream mudo é cortada e a resposta vem pelo histórico, sem erro na tela", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      sessionStorage.setItem(CHAVE_THREAD, "t-m");
      const s = sse();
      let decidiu = false;
      mockFetch((u, init) => {
        if (u === "/api/coach/t-m/decisao" && init?.method === "POST") {
          decidiu = true;
          return s.resposta; // o iOS matou a conexão: nem a batida de 15 s chega
        }
        if (u === "/api/coach/t-m")
          return json(
            decidiu
              ? { thread_id: "t-m", processando: false, mensagens: [{ papel: "coach", texto: "Ok, recusado.", ferramentas: [] }], pendente: null }
              : {
                  thread_id: "t-m",
                  mensagens: [],
                  pendente: { ferramenta: "propor_plano", args: { justificativa: "x", mudancas: [], semana: [] }, descricao: "Plano" },
                },
          );
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderCoach();
      const card = await screen.findByRole("region", { name: /proposta de plano/i });
      await user.click(within(card).getByRole("button", { name: /^recusar$/i }));
      await user.click(within(card).getByRole("button", { name: /confirmar recusa/i }));
      await vi.advanceTimersByTimeAsync(61_000);
      expect(await screen.findByText("Ok, recusado.")).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: /mensagem para o coach/i })).toBeEnabled();
    });

    it("conversa nova já guarda o id antes da resposta chegar", async () => {
      const s = sse();
      const chamadas = mockFetch((u, init) =>
        u === "/api/coach" && init?.method === "POST" ? s.resposta : undefined,
      );
      const user = userEvent.setup();
      renderCoach();
      await user.type(screen.getByRole("textbox", { name: /mensagem para o coach/i }), "oi");
      await user.click(screen.getByRole("button", { name: /enviar/i }));
      const salvo = sessionStorage.getItem(CHAVE_THREAD);
      expect(salvo).toMatch(/^[0-9a-f]{32}$/);
      const enviado = chamadas.find((c) => c.init?.method === "POST")!.init!.body as FormData;
      expect(enviado.get("thread_id")).toBe(salvo);
    });

    it("se a conexão cair, busca a resposta no histórico", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const s = sse();
      let consultas = 0;
      mockFetch((u, init) => {
        if (u === "/api/coach" && init?.method === "POST") return s.resposta;
        if (u.startsWith("/api/coach/")) {
          consultas++;
          const id = u.split("/").pop()!;
          return json(consultas < 2 ? { ...RESPOSTA(id), processando: true, mensagens: [] } : RESPOSTA(id));
        }
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderCoach();
      await user.type(screen.getByRole("textbox", { name: /mensagem para o coach/i }), "registra");
      await user.click(screen.getByRole("button", { name: /enviar/i }));
      s.fechar(); // o iOS derrubou a conexão sem o evento "fim"

      await vi.advanceTimersByTimeAsync(3500);
      expect(await screen.findByText("Arroz 150 g e frango 120 g. Confere?")).toBeInTheDocument();
      expect(consultas).toBeGreaterThanOrEqual(2);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("ao abrir uma conversa ainda em andamento, espera e mostra a resposta", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      sessionStorage.setItem(CHAVE_THREAD, "t-1");
      let consultas = 0;
      mockFetch((u) => {
        if (u === "/api/coach/t-1") {
          consultas++;
          return json(
            consultas < 2
              ? { ...RESPOSTA("t-1"), processando: true, mensagens: [RESPOSTA("t-1").mensagens[0]] }
              : RESPOSTA("t-1"),
          );
        }
      });
      renderCoach();
      expect(await screen.findByText(/pensando/i)).toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(3500);
      expect(await screen.findByText("Arroz 150 g e frango 120 g. Confere?")).toBeInTheDocument();
    });

    it("mensagem que tinha foto mostra o selo FOTO no histórico", async () => {
      sessionStorage.setItem(CHAVE_THREAD, "t-1");
      mockFetch((u) => (u === "/api/coach/t-1" ? json(RESPOSTA("t-1")) : undefined));
      renderCoach();
      const texto = await screen.findByText("registra");
      expect(within(texto.closest(".msg")! as HTMLElement).getByText("FOTO")).toBeInTheDocument();
    });

    it("passo demorado avisa que ainda está trabalhando", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const s = sse();
      mockFetch((u, init) => (u === "/api/coach" && init?.method === "POST" ? s.resposta : undefined));
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderCoach();
      await user.type(screen.getByRole("textbox", { name: /mensagem para o coach/i }), "oi");
      await user.click(screen.getByRole("button", { name: /enviar/i }));
      s.evento("passo", { ferramenta: "buscar_alimento_taco" });
      expect(await screen.findByText(/procurando na tabela taco/i)).toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(16000);
      expect(await screen.findByText(/ainda trabalhando nisso/i)).toBeInTheDocument();
    });

    it("se a mensagem não chegou ao servidor, o texto volta para a caixa", async () => {
      const s = sse();
      mockFetch((u, init) => {
        if (u === "/api/coach" && init?.method === "POST") return s.resposta;
        if (u.startsWith("/api/coach/")) return json({ detail: "conversa_inexistente" }, 404);
      });
      const user = userEvent.setup();
      renderCoach();
      await user.type(screen.getByRole("textbox", { name: /mensagem para o coach/i }), "almocei arroz");
      await user.click(screen.getByRole("button", { name: /enviar/i }));
      s.fechar();
      expect(await screen.findByRole("alert")).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: /mensagem para o coach/i })).toHaveValue("almocei arroz");
    });

    it("se o coach terminou sem responder a mensagem, o texto volta para a caixa", async () => {
      const s = sse();
      mockFetch((u, init) => {
        if (u === "/api/coach" && init?.method === "POST") return s.resposta;
        if (u.startsWith("/api/coach/"))
          return json({ thread_id: u.split("/").pop(), processando: false, mensagens: [], pendente: null });
      });
      const user = userEvent.setup();
      renderCoach();
      await user.type(screen.getByRole("textbox", { name: /mensagem para o coach/i }), "almocei arroz");
      await user.click(screen.getByRole("button", { name: /enviar/i }));
      s.fechar();
      expect(await screen.findByRole("alert")).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: /mensagem para o coach/i })).toHaveValue("almocei arroz");
    });

    it("coach fora do ar durante a recuperação para de tentar e avisa", async () => {
      const s = sse();
      let consultas = 0;
      mockFetch((u, init) => {
        if (u === "/api/coach" && init?.method === "POST") return s.resposta;
        if (u.startsWith("/api/coach/")) {
          consultas++;
          return json({ detail: "coach_indisponivel" }, 503);
        }
      });
      const user = userEvent.setup();
      renderCoach();
      await user.type(screen.getByRole("textbox", { name: /mensagem para o coach/i }), "oi");
      await user.click(screen.getByRole("button", { name: /enviar/i }));
      s.fechar();
      expect(await screen.findByRole("alert")).toHaveTextContent(/fora do ar/i);
      expect(consultas).toBe(1);
    });

    it("sair da tela no meio da resposta não troca a conversa salva", async () => {
      const s = sse();
      mockFetch((u, init) => (u === "/api/coach" && init?.method === "POST" ? s.resposta : undefined));
      const user = userEvent.setup();
      const { unmount } = renderCoach();
      await user.type(screen.getByRole("textbox", { name: /mensagem para o coach/i }), "oi");
      await user.click(screen.getByRole("button", { name: /enviar/i }));
      unmount();
      sessionStorage.setItem(CHAVE_THREAD, "t-outra");
      s.evento("fim", RESPOSTA("t-1"));
      s.fechar();
      await new Promise((r) => setTimeout(r, 20));
      expect(sessionStorage.getItem(CHAVE_THREAD)).toBe("t-outra");
    });

    it("conversa já em andamento (outra aba) espera a resposta dela", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      sessionStorage.setItem(CHAVE_THREAD, "t-1");
      let consultas = 0;
      mockFetch((u, init) => {
        if (u === "/api/coach" && init?.method === "POST") return json({ detail: "em_andamento" }, 409);
        if (u === "/api/coach/t-1") {
          consultas++;
          return json(consultas < 3 ? { ...RESPOSTA("t-1"), processando: consultas === 2, mensagens: [] } : RESPOSTA("t-1"));
        }
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderCoach();
      await waitFor(() => expect(consultas).toBe(1));
      await user.type(screen.getByRole("textbox", { name: /mensagem para o coach/i }), "oi");
      await user.click(screen.getByRole("button", { name: /enviar/i }));
      await vi.advanceTimersByTimeAsync(3500);
      expect(await screen.findByText("Arroz 150 g e frango 120 g. Confere?")).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: /mensagem para o coach/i })).toHaveValue("oi");
    });
  });

  it("abre com a mensagem pedida por outra tela já escrita na caixa (sem enviar)", async () => {
    const chamadas = mockFetch(() => undefined);
    render(
      <MemoryRouter>
        <Coach mensagemInicial="Quero montar meu plano de treino" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("textbox", { name: /mensagem para o coach/i })).toHaveValue(
      "Quero montar meu plano de treino",
    );
    expect(chamadas.some((c) => c.init?.method === "POST")).toBe(false);
  });

  it("no desktop, o pedido de outra tela chega por evento", async () => {
    renderCoach();
    window.dispatchEvent(new CustomEvent(EVENTO_MENSAGEM, { detail: "Ajusta meu plano" }));
    expect(await screen.findByDisplayValue("Ajusta meu plano")).toBeInTheDocument();
  });

  it("proposta de plano mostra o motivo e só o que muda", async () => {
    sessionStorage.setItem(CHAVE_THREAD, "t-p");
    mockFetch((u) =>
      u === "/api/coach/t-p"
        ? json({
            thread_id: "t-p",
            mensagens: [{ papel: "usuario", texto: "troca o leg press", ferramentas: [] }],
            pendente: {
              ferramenta: "propor_plano",
              args: {
                justificativa: "Você não gosta de leg press.",
                mudancas: ["sexta: Leg press → Agachamento goblet (3×8–12)"],
              },
              descricao: "Plano de treino: 1 mudança(s).",
            },
          })
        : undefined,
    );
    renderCoach();
    const card = await screen.findByRole("region", { name: /proposta de plano/i });
    expect(within(card).getByText("Você não gosta de leg press.")).toBeInTheDocument();
    const lista = within(card).getByRole("list", { name: /mudanças/i });
    expect(within(lista).getByText("sexta: Leg press → Agachamento goblet (3×8–12)")).toBeInTheDocument();
  });

  it("frases dos passos do plano de treino", () => {
    expect(frasePasso("rascunho_plano")).toMatch(/rascunho/i);
    expect(frasePasso("propor_plano")).toMatch(/proposta/i);
    expect(frasePasso("buscar_exercicio")).toMatch(/exerc/i);
    expect(frasePasso("registrar_corrida")).toMatch(/corrida/i);
    expect(frasePasso("historico_exercicio")).toMatch(/hist/i);
    expect(frasePasso("corrigir_refeicao")).toMatch(/corrig/i);
    expect(frasePasso("apagar_refeicao")).toMatch(/apag/i);
  });

  it("pedido de outra tela não apaga o que o aluno já digitou", async () => {
    mockFetch(() => undefined);
    const user = userEvent.setup();
    renderCoach();
    const caixa = screen.getByRole("textbox", { name: /mensagem para o coach/i });
    await user.type(caixa, "meu rascunho");
    window.dispatchEvent(new CustomEvent(EVENTO_MENSAGEM, { detail: "Ajusta meu plano" }));
    await new Promise((r) => setTimeout(r, 10));
    expect(caixa).toHaveValue("meu rascunho");
  });

  it("pedido de outra tela abre uma conversa nova se já havia uma", async () => {
    sessionStorage.setItem(CHAVE_THREAD, "t-1");
    mockFetch((u) =>
      u === "/api/coach/t-1"
        ? json({
            thread_id: "t-1",
            mensagens: [{ papel: "coach", texto: "Conversa sobre jantar.", ferramentas: [] }],
            pendente: null,
          })
        : undefined,
    );
    renderCoach();
    expect(await screen.findByText("Conversa sobre jantar.")).toBeInTheDocument();
    window.dispatchEvent(new CustomEvent(EVENTO_MENSAGEM, { detail: "Quero montar meu plano" }));
    expect(await screen.findByDisplayValue("Quero montar meu plano")).toBeInTheDocument();
    expect(screen.queryByText("Conversa sobre jantar.")).not.toBeInTheDocument();
    expect(sessionStorage.getItem(CHAVE_THREAD)).toBeNull();
  });

  it("no celular, abrir com pedido começa conversa nova sem carregar a antiga", async () => {
    sessionStorage.setItem(CHAVE_THREAD, "t-1");
    const chamadas = mockFetch(() => undefined);
    render(
      <MemoryRouter>
        <Coach mensagemInicial="Quero montar meu plano" />
      </MemoryRouter>,
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(chamadas.some((c) => c.url === "/api/coach/t-1")).toBe(false);
    expect(sessionStorage.getItem(CHAVE_THREAD)).toBeNull();
  });

  it("aprovar o treino de hoje avisa a tela Treino (a sessão foi aberta)", async () => {
    sessionStorage.setItem(CHAVE_THREAD, "t-d");
    const pendente = {
      ferramenta: "propor_treino_do_dia",
      args: { justificativa: "x", nome: "Inferior A curto", base: "Inferior A", minutos: 25, itens: ["Agachamento · 3 × 8–12"] },
      descricao: "Treino",
    };
    mockFetch((u, init) => {
      if (u === "/api/coach/t-d") return json({ thread_id: "t-d", mensagens: [], pendente });
      if (u === "/api/coach/t-d/decisao" && init?.method === "POST")
        return json({ thread_id: "t-d", mensagens: [{ papel: "coach", texto: "Aberto.", ferramentas: [] }], pendente: null });
    });
    const avisado = vi.fn();
    window.addEventListener(EVENTO_REGISTRO, avisado);
    const user = userEvent.setup();
    renderCoach();
    const card = await screen.findByRole("region", { name: /treino de hoje/i });
    await user.click(within(card).getByRole("button", { name: /^aprovar$/i }));
    await screen.findByText("Aberto.");
    expect(avisado).toHaveBeenCalled();
    window.removeEventListener(EVENTO_REGISTRO, avisado);
  });

  it("aprovar um cardápio avisa a aba Cardápio", async () => {
    sessionStorage.setItem(CHAVE_THREAD, "t-c");
    const pendente = {
      ferramenta: "propor_cardapio",
      args: {
        justificativa: "x",
        meta: { kcal: 2000, proteina_g: 120 },
        modelos: [{ nome: "A", dias: ["segunda"], kcal: 2000, proteina_g: 130, refeicoes: [{ nome: "Café", itens: ["Pão · 50 g"] }] }],
      },
      descricao: "Cardápio",
    };
    mockFetch((u, init) => {
      if (u === "/api/coach/t-c") return json({ thread_id: "t-c", mensagens: [], pendente });
      if (u === "/api/coach/t-c/decisao" && init?.method === "POST")
        return json({ thread_id: "t-c", mensagens: [{ papel: "coach", texto: "Gravado.", ferramentas: [] }], pendente: null });
    });
    const avisado = vi.fn();
    window.addEventListener(EVENTO_CARDAPIO, avisado);
    const user = userEvent.setup();
    renderCoach();
    const card = await screen.findByRole("region", { name: /proposta de cardápio/i });
    await user.click(within(card).getByRole("button", { name: /^aprovar$/i }));
    await screen.findByText("Gravado.");
    expect(avisado).toHaveBeenCalledTimes(1);
    window.removeEventListener(EVENTO_CARDAPIO, avisado);
  });

  it("aprovar uma proposta de plano avisa as outras telas", async () => {
    sessionStorage.setItem(CHAVE_THREAD, "t-p");
    const pendente = {
      ferramenta: "propor_plano",
      args: { justificativa: "x", mudancas: ["segunda: A → B"] },
      descricao: "Plano",
    };
    mockFetch((u, init) => {
      if (u === "/api/coach/t-p") return json({ thread_id: "t-p", mensagens: [], pendente });
      if (u === "/api/coach/t-p/decisao" && init?.method === "POST")
        return json({ thread_id: "t-p", mensagens: [{ papel: "coach", texto: "Gravado.", ferramentas: [] }], pendente: null });
    });
    const avisado = vi.fn();
    window.addEventListener(EVENTO_PLANO, avisado);
    const user = userEvent.setup();
    renderCoach();
    const card = await screen.findByRole("region", { name: /proposta de plano/i });
    await user.click(within(card).getByRole("button", { name: /^aprovar$/i }));
    await screen.findByText("Gravado.");
    expect(avisado).toHaveBeenCalledTimes(1);
    window.removeEventListener(EVENTO_PLANO, avisado);
  });

  it("primeiro plano: o card mostra a semana em blocos por dia", async () => {
    sessionStorage.setItem(CHAVE_THREAD, "t-s");
    mockFetch((u) =>
      u === "/api/coach/t-s"
        ? json({
            thread_id: "t-s",
            mensagens: [],
            pendente: {
              ferramenta: "propor_plano",
              args: {
                justificativa: "Seu primeiro plano.",
                mudancas: [],
                semana: [
                  {
                    dia: "segunda",
                    nome: "Superior A",
                    itens: ["Supino reto com barra · 3 × 8–12", "Remada curvada com barra · 3 × 8–12"],
                    corrida: "Corrida e caminhada · progressão de iniciante",
                    cardio: "Bicicleta leve · 20 min",
                  },
                  { dia: "terça", nome: "Descanso", itens: [], corrida: null },
                  { dia: "quarta", nome: "Jiu-jitsu", itens: [], corrida: null, atividade: "Jiu-jitsu intensa · 60 min" },
                ],
              },
              descricao: "Primeiro plano de treino.",
            },
          })
        : undefined,
    );
    renderCoach();
    const card = await screen.findByRole("region", { name: /proposta de plano/i });
    const segunda = within(card).getByRole("group", { name: /segunda/i });
    expect(within(segunda).getByText("Superior A")).toBeInTheDocument();
    expect(within(segunda).getAllByRole("listitem")).toHaveLength(4);
    expect(within(segunda).getByText("Bicicleta leve · 20 min")).toBeInTheDocument();
    expect(within(card).getByRole("group", { name: /terça/i })).toHaveTextContent("Descanso");
    expect(within(card).getByRole("group", { name: /quarta/i })).toHaveTextContent("Jiu-jitsu intensa · 60 min");
    expect(within(card).queryByRole("list", { name: /mudanças/i })).not.toBeInTheDocument();
  });

  it("recusar com motivo e receber uma proposta nova mostra o card novo limpo", async () => {
    sessionStorage.setItem(CHAVE_THREAD, "t-r");
    const proposta = (justificativa: string, mudanca: string) => ({
      ferramenta: "propor_plano",
      args: { justificativa, mudancas: [mudanca], semana: [] },
      descricao: "Plano",
    });
    mockFetch((u, init) => {
      if (u === "/api/coach/t-r")
        return json({ thread_id: "t-r", mensagens: [], pendente: proposta("Cardio todo dia.", "seg: + bicicleta") });
      if (u === "/api/coach/t-r/decisao" && init?.method === "POST")
        return json({
          thread_id: "t-r",
          mensagens: [{ papel: "coach", texto: "Refiz: cardio só nos dias sem corrida.", ferramentas: [] }],
          pendente: proposta("Cardio só nos dias sem corrida.", "ter: + bicicleta"),
        });
    });
    const user = userEvent.setup();
    renderCoach();
    let card = await screen.findByRole("region", { name: /proposta de plano/i });
    await user.click(within(card).getByRole("button", { name: /^recusar$/i }));
    await user.type(within(card).getByRole("textbox", { name: /motivo/i }), "quero cardio só nos dias sem corrida");
    await user.click(within(card).getByRole("button", { name: /confirmar recusa/i }));

    expect(await screen.findByText("Refiz: cardio só nos dias sem corrida.")).toBeInTheDocument();
    card = screen.getByRole("region", { name: /proposta de plano/i });
    expect(within(card).getByText("ter: + bicicleta")).toBeInTheDocument();
    expect(within(card).queryByRole("textbox", { name: /motivo/i })).not.toBeInTheDocument();
    expect(within(card).getByRole("button", { name: /^aprovar$/i })).toBeEnabled();
  });

  it("decisão que cai pela rede recarrega a conversa em vez de deixar o card velho", async () => {
    sessionStorage.setItem(CHAVE_THREAD, "t-q");
    const proposta = { ferramenta: "propor_plano", args: { justificativa: "x", mudancas: [], semana: [] }, descricao: "Plano" };
    let decidiu = false;
    mockFetch((u, init) => {
      if (u === "/api/coach/t-q/decisao" && init?.method === "POST") {
        decidiu = true; // o servidor aplicou a decisão, mas a resposta não chegou (iPhone sem bytes por ~60 s)
        throw new TypeError("Load failed");
      }
      if (u === "/api/coach/t-q")
        return json(
          decidiu
            ? { thread_id: "t-q", mensagens: [{ papel: "coach", texto: "Registrei sua recusa.", ferramentas: [] }], pendente: null }
            : { thread_id: "t-q", mensagens: [], pendente: proposta },
        );
    });
    const user = userEvent.setup();
    renderCoach();
    const card = await screen.findByRole("region", { name: /proposta de plano/i });
    await user.click(within(card).getByRole("button", { name: /^recusar$/i }));
    await user.click(within(card).getByRole("button", { name: /confirmar recusa/i }));
    expect(await screen.findByText("Registrei sua recusa.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /proposta de plano/i })).not.toBeInTheDocument();
  });
});

