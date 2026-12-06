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

describe("Aprovação do treino de hoje", () => {
  it("mostra o treino ajustado, a divisão que ele substitui e a duração", () => {
    render(
      <Aprovacao
        decidindo={false}
        onDecidir={vi.fn()}
        pendente={{
          ferramenta: "propor_treino_do_dia",
          descricao: "Treino de hoje",
          args: {
            justificativa: "Só 30 min hoje.",
            nome: "Inferior A curto",
            base: "Inferior A",
            minutos: 25,
            itens: ["Agachamento livre com barra · 3 × 8–12", "Stiff com barra · 2 × 8–12"],
          },
        }}
      />,
    );
    const card = screen.getByRole("region", { name: /treino de hoje/i });
    expect(card).toHaveTextContent("Inferior A curto");
    expect(card).toHaveTextContent(/~25 min/);
    expect(card).toHaveTextContent(/no lugar do Inferior A/i);
    expect(within(card).getAllByRole("listitem")).toHaveLength(2);
    expect(card).toHaveTextContent(/o plano não muda/i);
  });
});
