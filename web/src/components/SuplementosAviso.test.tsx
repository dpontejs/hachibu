import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import SuplementosPerfil from "./SuplementosPerfil";

vi.mock("../push", () => ({
  estadoPush: vi.fn(async () => ({ estado: "inativo", chave: "k" })),
  ativarPush: vi.fn(async () => "ativo"),
}));

describe("Aviso dos suplementos", () => {
  it("com suplementos e o aviso desligado, oferece ligar e liga", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify([{ id: 1, nome: "Creatina", dose: "3 g", horarios: ["08:00"], alimento: null }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const user = userEvent.setup();
    render(<SuplementosPerfil />);
    await user.click(await screen.findByRole("button", { name: /avisar nos horários/i }));
    expect(await screen.findByText(/aviso ligado neste aparelho/i)).toBeInTheDocument();
  });
});
