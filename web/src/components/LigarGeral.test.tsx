import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import LigarGeral from "./LigarGeral";

/** A API de mentira: `estado` é o que GET /geral responde; as outras chamadas ficam anotadas. */
function servidor(estado: { status: number; corpo: unknown }) {
  const chamadas: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const metodo = init?.method ?? "GET";
      chamadas.push(`${metodo} ${url}`);
      if (metodo === "DELETE") {
        estado.corpo = { apelido: null };
        return new Response(null, { status: 204 });
      }
      const [status, corpo] =
        metodo === "POST" ? [200, { url: "https://geral.test/conta/hachibu?t=x" }] : [estado.status, estado.corpo];
      return new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });
    }),
  );
  return chamadas;
}

afterEach(() => vi.unstubAllGlobals());

describe("Ligar à Geral", () => {
  it("desligada, explica o valor e leva à confirmação", async () => {
    servidor({ status: 200, corpo: { apelido: null } });
    const ir = vi.fn();
    render(<LigarGeral ir={ir} />);
    expect(await screen.findByText(/cada atividade vale 15 ingressos, até 30 por dia/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /ligar à geral/i }));
    expect(ir).toHaveBeenCalledWith("https://geral.test/conta/hachibu?t=x");
  });

  it("ligada, mostra a conta e desliga", async () => {
    const chamadas = servidor({ status: 200, corpo: { apelido: "DJPonte" } });
    render(<LigarGeral />);
    expect(await screen.findByText("DJPonte")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /desligar/i }));
    expect(await screen.findByRole("button", { name: /ligar à geral/i })).toBeInTheDocument();
    expect(chamadas).toContain("DELETE /api/geral");
  });

  it("sem a ligação neste servidor, não aparece", async () => {
    const chamadas = servidor({ status: 404, corpo: { detail: "geral_desligada" } });
    const { container } = render(<LigarGeral />);
    await waitFor(() => expect(chamadas).toHaveLength(1));
    expect(container).toBeEmptyDOMElement();
  });

  it("com a Geral fora do ar, diz isso em vez de oferecer ligar", async () => {
    servidor({ status: 502, corpo: { detail: "geral_fora_do_ar" } });
    render(<LigarGeral />);
    expect(await screen.findByText(/não deu para falar com a geral agora/i)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("ao voltar para o app, relê a ligação feita em outra janela", async () => {
    const estado = { status: 200, corpo: { apelido: null as string | null } };
    servidor(estado);
    render(<LigarGeral />);
    await screen.findByRole("button", { name: /ligar à geral/i });
    estado.corpo = { apelido: "DJPonte" };
    document.dispatchEvent(new Event("visibilitychange"));
    expect(await screen.findByText("DJPonte")).toBeInTheDocument();
  });

  it("sem rede ao voltar, mantém o que já sabia", async () => {
    servidor({ status: 200, corpo: { apelido: "DJPonte" } });
    render(<LigarGeral />);
    await screen.findByText("DJPonte");
    const semRede = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", semRede);
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(semRede).toHaveBeenCalled());
    await new Promise((ok) => setTimeout(ok, 20));
    expect(screen.getByText("DJPonte")).toBeInTheDocument();
  });

  it("uma leitura antiga não desfaz o desligar", async () => {
    servidor({ status: 200, corpo: { apelido: "DJPonte" } });
    render(<LigarGeral />);
    await screen.findByText("DJPonte");
    let soltar = () => {};
    const lenta = new Promise<Response>((ok) => {
      soltar = () =>
        ok(
          new Response(JSON.stringify({ apelido: "DJPonte" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
    });
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) =>
        init?.method === "DELETE" ? Promise.resolve(new Response(null, { status: 204 })) : lenta,
      ),
    );
    document.dispatchEvent(new Event("visibilitychange"));
    await userEvent.click(screen.getByRole("button", { name: /desligar/i }));
    await screen.findByRole("button", { name: /ligar à geral/i });
    soltar();
    await new Promise((ok) => setTimeout(ok, 20));
    expect(screen.queryByText("DJPonte")).toBeNull();
  });

  it("falha ao desligar avisa, e o aviso some na releitura boa", async () => {
    const estado = { status: 200, corpo: { apelido: "DJPonte" } };
    servidor(estado);
    render(<LigarGeral />);
    await screen.findByText("DJPonte");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ detail: "geral_fora_do_ar" }), {
            status: 502,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    );
    await userEvent.click(screen.getByRole("button", { name: /desligar/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/não deu para falar com a geral agora/i);
    servidor(estado);
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByText("DJPonte")).toBeInTheDocument();
  });
});
