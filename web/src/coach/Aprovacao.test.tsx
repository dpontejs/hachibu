import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import Aprovacao from "./Aprovacao";

describe("Aprovação do cardápio", () => {
  it("mostra cada dia-modelo com os dias, kcal, proteína e as refeições", () => {
    render(
      <Aprovacao
        decidindo={false}
        onDecidir={vi.fn()}
        pendente={{
          ferramenta: "propor_cardapio",
          descricao: "Cardápio",
          args: {
            justificativa: "Dois dias para variar.",
            meta: { kcal: 2692, proteina_g: 144 },
            modelos: [
              {
                nome: "A",
                dias: ["segunda", "quarta", "sexta"],
                kcal: 2510,
                proteina_g: 177,
                refeicoes: [{ nome: "Café", itens: ["Pão, trigo, francês · 100 g", "Banana, prata, crua · 120 g"] }],
              },
            ],
          },
        }}
      />,
    );
    expect(screen.getByRole("heading", { name: /proposta de cardápio/i })).toBeInTheDocument();
    const a = screen.getByRole("group", { name: /dia A/i });
    expect(a).toHaveTextContent("seg, qua, sex");
    expect(a).toHaveTextContent("2.510 kcal");
    expect(a).toHaveTextContent("177 g prot");
    expect(within(a).getByText(/Café/)).toBeInTheDocument();
    expect(a).toHaveTextContent("Pão, trigo, francês · 100 g · Banana, prata, crua · 120 g");
    expect(screen.getByText(/meta: 2.692 kcal · 144 g/i)).toBeInTheDocument();
    expect(screen.getByText("Dois dias para variar.")).toBeInTheDocument();
  });
});
