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
    expect(screen.getByText(/meta do app: 2.692 kcal · 144 g/i)).toBeInTheDocument();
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

describe("Aprovação da dieta importada", () => {
  it("diz que vale como foi prescrita, mostra as observações e os avisos de restrição", () => {
    render(
      <Aprovacao
        decidindo={false}
        onDecidir={vi.fn()}
        pendente={{
          ferramenta: "importar_cardapio",
          descricao: "Cardápio",
          args: {
            justificativa: "Dieta da Dra. Ana.",
            origem: "profissional",
            meta: { kcal: 2692, proteina_g: 144 },
            avisos: ["Camarão, Rio Grande, grande, cozido contraria a restrição do aluno: Não como camarão"],
            modelos: [
              {
                nome: "A",
                dias: ["segunda"],
                kcal: 1800,
                proteina_g: 120,
                refeicoes: [{ nome: "Café", itens: ["Pão, trigo, francês · 50 g"], obs: "ou 2 fatias de pão integral" }],
              },
            ],
          },
        }}
      />,
    );
    const card = screen.getByRole("region", { name: /dieta do profissional/i });
    expect(card).toHaveTextContent(/vale como foi prescrita/i);
    expect(card).toHaveTextContent("ou 2 fatias de pão integral");
    expect(within(card).getByRole("note")).toHaveTextContent(/Não como camarão/);
  });
});

describe("Alteração na dieta do profissional", () => {
  it("o card diz que a mudança é do aluno, sobre a dieta prescrita", () => {
    render(
      <Aprovacao
        decidindo={false}
        onDecidir={vi.fn()}
        pendente={{
          ferramenta: "propor_cardapio",
          descricao: "Cardápio",
          args: {
            justificativa: "Troquei o pão por banana, como você pediu.",
            origem: "profissional",
            avisos: [],
            modelos: [{ nome: "A", dias: ["segunda"], kcal: 1800, proteina_g: 120, refeicoes: [{ nome: "Café", itens: ["Banana · 120 g"] }] }],
          },
        }}
      />,
    );
    const card = screen.getByRole("region", { name: /alteração na dieta do profissional/i });
    expect(card).toHaveTextContent(/mudança é sua/i);
  });
});

describe("Proposta de plano por divisão", () => {
  it("um bloco por divisão (fechado), com o tipo da mudança, e corrida e atividades por dia", async () => {
    const user = (await import("@testing-library/user-event")).default.setup();
    render(
      <Aprovacao
        decidindo={false}
        onDecidir={vi.fn()}
        pendente={{
          ferramenta: "propor_plano",
          descricao: "Plano",
          args: {
            justificativa: "Divisão em A/B/C.",
            mudancas: ["muitas linhas antigas"],
            semana: [],
            divisoes: [
              { dia: "segunda", tipo: "treino_novo", nome: "A - Empurrar", antes: "Superior A", itens: ["Supino reto com barra · 3×8–12"], mudancas: [] },
              { dia: "terça", tipo: "ajustes", nome: "B - Pernas", antes: "Inferior A", itens: [], mudancas: ["+ Leg press · 3×8–12", "− Prancha"] },
              { dia: "quinta", tipo: "sai", nome: "Superior B", antes: null, itens: [], mudancas: [] },
            ],
            aerobico: ["sexta: corrida e caminhada (progressão de iniciante) → sem corrida", "sexta: + Bicicleta leve · 35 min"],
          },
        }}
      />,
    );
    const card = screen.getByRole("region", { name: /proposta de plano/i });
    expect(card).toHaveTextContent(/3 divisões mudam/i);
    const divisoes = within(card).getByRole("list", { name: /divisões/i });
    const blocos = within(divisoes).getAllByRole("group");
    expect(blocos).toHaveLength(3);
    expect(blocos[0]).toHaveTextContent("Superior A → A - Empurrar");
    expect(blocos[0]).toHaveTextContent(/treino novo/i);
    expect(blocos[1]).toHaveTextContent(/2 mudanças/i);
    expect(blocos[2]).toHaveTextContent(/sai do rodízio/i);
    // Musculação é rodízio: o dia da semana não aparece nas divisões.
    expect(divisoes).not.toHaveTextContent(/segunda|terça|quinta/i);
    // Fechados: a lista do treino novo só aparece ao abrir.
    expect(within(blocos[0]).getByText("Supino reto com barra · 3×8–12")).not.toBeVisible();
    await user.click(within(blocos[0]).getByText(/A - Empurrar/));
    expect(within(blocos[0]).getByText("Supino reto com barra · 3×8–12")).toBeVisible();
    expect(card).toHaveTextContent("sexta: + Bicicleta leve · 35 min");
    expect(card).not.toHaveTextContent("muitas linhas antigas");
  });
});

describe("Perfil de treino", () => {
  it("mostra o que a conversa descobriu, linha por linha", () => {
    render(
      <Aprovacao
        decidindo={false}
        onDecidir={vi.fn()}
        pendente={{
          ferramenta: "ajustar_perfil_treino",
          descricao: "Seu perfil de treino: ...",
          args: {
            justificativa: "Pelo que você contou.",
            mudancas: ["Dias de musculação por semana: 3 → 5", "Onde treina: academia → casa com halteres"],
          },
        }}
      />,
    );
    const card = screen.getByRole("region", { name: /perfil de treino/i });
    const lista = within(card).getByRole("list", { name: /mudanças/i });
    expect(within(lista).getAllByRole("listitem")).toHaveLength(2);
    expect(lista).toHaveTextContent("Dias de musculação por semana: 3 → 5");
  });
});

describe("Plano importado", () => {
  it("mostra a semana e o que foge do perfil para conferir", () => {
    render(
      <Aprovacao
        decidindo={false}
        onDecidir={vi.fn()}
        pendente={{
          ferramenta: "importar_plano",
          descricao: "Plano de treino importado.",
          args: {
            justificativa: "Treino do seu personal.",
            mudancas: [],
            avisos: ["sábado: a musculação passa do tempo da sessão (95 min; o perfil diz 60)."],
            semana: [{ dia: "segunda", nome: "Superior A", itens: ["Supino reto com barra · 3 × 8–12"], corrida: null }],
          },
        }}
      />,
    );
    const card = screen.getByRole("region", { name: /plano/i });
    expect(within(card).getByRole("note")).toHaveTextContent(/passa do tempo da sessão/i);
    expect(card).toHaveTextContent("Supino reto com barra · 3 × 8–12");
  });
});

describe("Proposta de plano: casos de borda", () => {
  it("divisão só renomeada e mudança que o card por divisão não cobre (volta à lista)", () => {
    const { unmount } = render(
      <Aprovacao
        decidindo={false}
        onDecidir={vi.fn()}
        pendente={{
          ferramenta: "propor_plano",
          descricao: "Plano",
          args: {
            justificativa: "x",
            mudancas: ["x"],
            semana: [],
            divisoes: [{ dia: "terça", tipo: "renomeada", nome: "B - Pernas", antes: "Inferior A", itens: [], mudancas: [] }],
            aerobico: [],
          },
        }}
      />,
    );
    expect(screen.getByRole("region", { name: /proposta de plano/i })).toHaveTextContent(/renomeada/i);
    unmount();
    render(
      <Aprovacao
        decidindo={false}
        onDecidir={vi.fn()}
        pendente={{
          ferramenta: "propor_plano",
          descricao: "Plano",
          args: { justificativa: "x", mudancas: ["domingo: Descanso → Livre"], semana: [], divisoes: [], aerobico: [] },
        }}
      />,
    );
    expect(screen.getByRole("list", { name: /mudanças/i })).toHaveTextContent("domingo: Descanso → Livre");
  });
});

describe("Plano que muda a meta de calorias", () => {
  it("mostra a meta antes e depois", () => {
    render(
      <Aprovacao
        decidindo={false}
        onDecidir={vi.fn()}
        pendente={{
          ferramenta: "propor_plano",
          descricao: "Plano",
          args: {
            justificativa: "x",
            mudancas: ["domingo: Descanso → Pedal"],
            semana: [],
            divisoes: [],
            aerobico: [],
            meta_kcal: { antes: 2096, depois: 2210 },
          },
        }}
      />,
    );
    expect(screen.getByRole("region", { name: /proposta de plano/i })).toHaveTextContent(
      /meta de calorias do dia: 2\.096 → 2\.210 kcal/i,
    );
  });
});

describe("Dieta importada com opções e meta nova", () => {
  it("mostra as opções de cada refeição e a meta que o app vai passar a usar", () => {
    render(
      <Aprovacao
        decidindo={false}
        onDecidir={vi.fn()}
        pendente={{
          ferramenta: "importar_cardapio",
          descricao: "x",
          args: {
            justificativa: "Dieta da Dra. Ana.",
            origem: "profissional",
            avisos: [],
            meta: { kcal: 2175, proteina_g: 169 },
            meta_nova: { kcal: 1731, proteina_g: 154, carbo_g: 213, gordura_g: 34 },
            modelos: [
              {
                nome: "Padrão",
                dias: ["segunda"],
                kcal: 1731,
                proteina_g: 154,
                refeicoes: [
                  {
                    nome: "Café da manhã",
                    itens: ["Banana · 80 g"],
                    opcoes: [
                      { nome: "Opção 1", itens: ["Banana · 80 g"], kcal: 353, proteina_g: 31 },
                      { nome: "Opção 2 (Mingau)", itens: ["Mingau · 121 g"], kcal: 330, proteina_g: 32 },
                    ],
                  },
                ],
              },
            ],
          },
        }}
      />,
    );
    const card = screen.getByRole("region", { name: /dieta do profissional/i });
    expect(card).toHaveTextContent(/meta do app passa a ser a da dieta: 1.731 kcal · 154 g de proteína/i);
    expect(card).toHaveTextContent("Opção 2 (Mingau): Mingau · 121 g");
  });
});

describe("Ajuste de hoje", () => {
  function card(args: object) {
    render(
      <Aprovacao
        decidindo={false}
        onDecidir={vi.fn()}
        pendente={{
          ferramenta: "propor_ajuste_do_dia",
          descricao: "x",
          args: { justificativa: "pizza", eventos: [], mudancas: [], meta: 2692, total: 2690, passa: 0, ...args },
        }}
      />,
    );
    return screen.getByRole("region", { name: /ajuste de hoje/i });
  }

  it("mostra o que entra, as porções que mudam e quanto passa da meta", () => {
    const c = card({
      eventos: [{ nome: "Pizza, 2 fatias", kcal: 600, no_lugar_de: null }],
      mudancas: [{ nome: "Almoço", kcal_antes: 880, kcal_depois: 640, itens: [{ nome: "Arroz", antes: 250, depois: 120 }] }],
      total: 2872,
      passa: 180,
    });
    expect(c).toHaveTextContent("Pizza, 2 fatias: cerca de 600 kcal (estimativa), além das refeições.");
    expect(c).toHaveTextContent("Arroz: 250 → 120 g");
    expect(c).toHaveTextContent("Você vai passar cerca de 180 kcal da meta de hoje (2.872 de 2.692).");
  });

  it("no lugar de uma refeição e dentro da meta: não fala em passar", () => {
    const c = card({ eventos: [{ nome: "Pizza", kcal: 600, no_lugar_de: "Jantar" }] });
    expect(c).toHaveTextContent("no lugar de Jantar");
    expect(c).toHaveTextContent("As outras refeições de hoje ficam como estão.");
    expect(c).not.toHaveTextContent(/vai passar/i);
  });
});
