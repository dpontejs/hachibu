import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ativarPush } from "../push";
import LembreteAgua from "./LembreteAgua";

vi.mock("../push", () => ({
  estadoPush: vi.fn(async () => ({ estado: "inativo", chave: "k" })),
  ativarPush: vi.fn(async () => "ativo"),
}));

describe("Lembrete de água", () => {
  it("ligar pede a notificação e grava a janela", async () => {
    const chamadas: { metodo: string; corpo: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        chamadas.push({ metodo: init?.method ?? "GET", corpo: init?.body ? JSON.parse(String(init.body)) : null });
        return new Response(JSON.stringify({ ativo: false, inicio: 8, fim: 22 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );
    const user = userEvent.setup();
    render(<LembreteAgua />);
    await user.click(await screen.findByRole("checkbox", { name: /atrás da meta/i }));
    expect(ativarPush).toHaveBeenCalled();
    expect(chamadas.find((c) => c.metodo === "PUT")?.corpo).toEqual({ ativo: true, inicio: 8, fim: 22 });
    expect(screen.getByRole("combobox", { name: /começa às/i })).toBeInTheDocument();
  });

  it("ligado sem a notificação ativa, oferece ativar", async () => {
    vi.mocked(ativarPush).mockResolvedValueOnce("inativo");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ ativo: true, inicio: 8, fim: 22 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    render(<LembreteAgua />);
    expect(await screen.findByRole("button", { name: /ativar avisos/i })).toBeInTheDocument();
  });
});
