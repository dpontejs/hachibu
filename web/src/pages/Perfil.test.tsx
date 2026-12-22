import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import Perfil from "./Perfil";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const PERFIL = {
  sexo: "M",
  idade: 30,
  altura_cm: 180,
  peso_kg: 80,
  objetivo: "manter",
  nivel: "intermediario",
  dias_semana: 4,
  minutos_sessao: 60,
  equipamento: "academia",
  atividade_diaria: "sentado",
  corridas_semana: 3,
  minutos_cardio: null,
};
const METAS = { kcal: 2692, proteina_g: 144, carbo_g: 385, gordura_g: 64, agua_ml: 2800, origem: "formula" };

/** Simula a API: `perfil` null = ainda não preenchido (404). Devolve os corpos dos PUT. */
function api(perfil: Record<string, unknown> | null = PERFIL, tem = { plano: true, dieta: true }) {
  const corpos: Record<string, unknown>[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      if (u === "/api/perfil" && init?.method === "PUT") {
        corpos.push(JSON.parse(String(init.body)));
        return json({ perfil: PERFIL, metas: METAS });
      }
      if (u === "/api/perfil") return perfil ? json({ perfil, metas: METAS }) : json({ detail: "perfil_inexistente" }, 404);
      if (u === "/api/memorias") return json({ memorias: [] });
      if (u === "/api/plano") return tem.plano ? json({ dias: [] }) : json({ detail: "plano_inexistente" }, 404);
      if (u === "/api/cardapio") return json({ cardapio: tem.dieta ? { modelos: [] } : null });
      return json({ detail: "Not Found" }, 404);
    }),
  );
  return corpos;
}

function abrir() {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <Perfil />
    </MemoryRouter>,
  );
  return user;
}

const grupo = (nome: string) => screen.getByRole("radiogroup", { name: nome });
const opcao = (grupoNome: string, op: string) => within(grupo(grupoNome)).getByRole("radio", { name: op });
const salvar = () => screen.getByRole("button", { name: /calcular minhas metas|salvar e recalcular/i });

describe("Perfil", () => {
  it("perfil novo começa sem nenhuma escolha marcada e cobra as obrigatórias", async () => {
    const corpos = api(null);
    const user = abrir();
    await screen.findByRole("button", { name: /calcular minhas metas/i });
    for (const nome of ["Sexo", "Objetivo", "Experiência com treino", "Fora do treino, seu dia é", "Você corre?", "Faz cardio leve?"]) {
      expect(within(grupo(nome)).queryByRole("radio", { checked: true })).toBeNull();
    }
    await user.click(salvar());
    expect(corpos).toHaveLength(0);
    for (const nome of ["Fora do treino, seu dia é", "Você corre?", "Faz cardio leve?", "Dias de musculação por semana"]) {
      expect(within(grupo(nome).parentElement!).getByText("Escolha uma opção.")).toBeInTheDocument();
    }
    // Números vazios aparecem junto, no mesmo padrão (e não um balão do navegador de cada vez).
    expect(screen.getAllByText("Preencha este campo.")).toHaveLength(4);
  });

  it("o aviso de pendências some quando a pessoa volta a responder", async () => {
    api(null);
    const user = abrir();
    await user.click(await screen.findByRole("button", { name: /calcular minhas metas/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(/faltam algumas respostas/i);
    await user.click(opcao("Sexo", "Masculino"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(grupo("Sexo").parentElement!).queryByText("Escolha uma opção.")).toBeNull();
  });

  it("a FC das zonas de corrida volta no salvar e pode ser editada", async () => {
    const corpos = api({ ...PERFIL, fc_max: 188, fc_repouso: 58 });
    const user = abrir();
    const repouso = await screen.findByRole("spinbutton", { name: /fc de repouso/i });
    expect(repouso).toHaveValue(58);
    await user.clear(repouso);
    await user.type(repouso, "55");
    await user.click(salvar());
    await waitFor(() => expect(corpos).toHaveLength(1));
    expect(corpos[0]).toMatchObject({ fc_max: 188, fc_repouso: 55 });
  });

  it("manda a atividade do dia a dia e as preferências de corrida", async () => {
    const corpos = api();
    const user = abrir();
    await user.click(await screen.findByRole("radio", { name: "Em pé ou andando" }));
    await user.click(opcao("Quando correr", "Depois da musculação"));
    await user.click(opcao("Corridas por semana", "4"));
    await user.type(screen.getByRole("spinbutton", { name: /minutos de corrida/i }), "35");
    await user.click(salvar());
    await waitFor(() => expect(corpos).toHaveLength(1));
    expect(corpos[0]).toMatchObject({
      atividade_diaria: "em_pe",
      corrida_quando: "mesmo_dia",
      corridas_semana: 4,
      nivel_corrida: null,
      minutos_corrida: 35,
      minutos_cardio: null,
    });
  });

  it("quem corre precisa dizer quantas vezes por semana", async () => {
    // Perfil gravado pela API sem o número de corridas: "Você corre?" fica sem resposta.
    const corpos = api({ ...PERFIL, corridas_semana: null });
    const user = abrir();
    await screen.findByRole("radio", { name: "Quase todo sentado" });
    await user.click(opcao("Você corre?", "Sim"));
    await user.click(salvar());
    expect(corpos).toHaveLength(0);
    expect(within(grupo("Corridas por semana").parentElement!).getByText("Escolha uma opção.")).toBeInTheDocument();
  });

  it("quem não corre manda 0 e nenhuma preferência escondida; voltar para Sim restaura", async () => {
    const corpos = api();
    const user = abrir();
    await screen.findByRole("radio", { name: "Quase todo sentado" });
    await user.click(opcao("Corridas por semana", "5"));
    await user.click(opcao("Quando correr", "Depois da musculação"));
    await user.click(opcao("Você corre?", "Não"));
    expect(screen.queryByRole("radiogroup", { name: "Corridas por semana" })).toBeNull();
    await user.click(salvar());
    await waitFor(() => expect(corpos).toHaveLength(1));
    expect(corpos[0]).toMatchObject({ corridas_semana: 0, corrida_quando: null, minutos_corrida: null, nivel_corrida: null });
    await user.click(opcao("Você corre?", "Sim"));
    expect(opcao("Corridas por semana", "5")).toBeChecked();
  });

  it("cardio: Sim pede os minutos; Não manda null mesmo com minutos digitados antes", async () => {
    const corpos = api();
    const user = abrir();
    await screen.findByRole("radio", { name: "Quase todo sentado" });
    await user.click(opcao("Faz cardio leve?", "Sim"));
    const minutos = screen.getByRole("spinbutton", { name: /minutos de cardio/i });
    expect(minutos).toBeRequired();
    await user.type(minutos, "20");
    await user.click(opcao("Faz cardio leve?", "Não"));
    expect(screen.queryByRole("spinbutton", { name: /minutos de cardio/i })).toBeNull();
    await user.click(salvar());
    await waitFor(() => expect(corpos).toHaveLength(1));
    expect(corpos[0]).toMatchObject({ minutos_cardio: null });
  });

  it("perfil salvo vem com as respostas marcadas", async () => {
    api({ ...PERFIL, minutos_cardio: 30 });
    abrir();
    expect(await screen.findByRole("radio", { name: "Quase todo sentado" })).toBeChecked();
    expect(opcao("Você corre?", "Sim")).toBeChecked();
    expect(opcao("Faz cardio leve?", "Sim")).toBeChecked();
    expect(screen.getByRole("spinbutton", { name: /minutos de cardio/i })).toHaveValue(30);
  });

  it("erro dentro de uma seção recolhida abre a seção", async () => {
    const corpos = api();
    const user = abrir();
    const nutri = (await screen.findByText(/meta do nutricionista/i)).closest("details")!;
    await user.click(screen.getByText(/meta do nutricionista/i));
    await user.type(screen.getByRole("spinbutton", { name: /calorias por dia/i }), "900");
    await user.click(screen.getByText(/meta do nutricionista/i));
    expect(nutri).not.toHaveAttribute("open");
    await user.click(salvar());
    expect(corpos).toHaveLength(0);
    expect(nutri).toHaveAttribute("open");
    const kcal = screen.getByRole("spinbutton", { name: /calorias por dia/i });
    // A mensagem é ligada ao campo, para o leitor de tela dizer o motivo.
    expect(kcal).toHaveAccessibleDescription("Entre 1000 e 5000.");
  });

  it("opcionais ficam recolhidos e abrem sozinhos quando já têm dado", async () => {
    api({ ...PERFIL, meta_profissional_kcal: 2000 });
    abrir();
    const nutri = (await screen.findByText(/meta do nutricionista/i)).closest("details")!;
    const medidas = screen.getByText(/medidas e saúde/i).closest("details")!;
    await waitFor(() => expect(nutri).toHaveAttribute("open"));
    expect(nutri).toHaveTextContent("2000 kcal");
    expect(medidas).not.toHaveAttribute("open");
    expect(medidas).toHaveTextContent(/não informado/i);
  });

  it("o link de exportar monta as partes marcadas", async () => {
    api();
    const user = abrir();
    const exportar = await screen.findByRole("region", { name: /exportar/i });
    const link = () => within(exportar).queryByRole("link", { name: /baixar pdf/i });
    expect(await within(exportar).findByRole("link", { name: /baixar pdf/i })).toHaveAttribute(
      "href",
      "/api/exportar.pdf?partes=plano,dieta",
    );
    expect(link()).toHaveAttribute("target", "_blank");
    await user.click(within(exportar).getByRole("checkbox", { name: /dieta/i }));
    expect(link()).toHaveAttribute("href", "/api/exportar.pdf?partes=plano");
    await user.click(within(exportar).getByRole("checkbox", { name: /plano de treino/i }));
    expect(link()).not.toBeInTheDocument();
  });

  it("exportar só oferece o que existe; sem nada, explica", async () => {
    api(PERFIL, { plano: true, dieta: false });
    abrir();
    const exportar = await screen.findByRole("region", { name: /exportar/i });
    expect(await within(exportar).findByRole("link", { name: /baixar pdf/i })).toHaveAttribute(
      "href",
      "/api/exportar.pdf?partes=plano",
    );
    expect(within(exportar).queryByRole("checkbox", { name: /dieta/i })).not.toBeInTheDocument();
  });

  it("sem plano e sem dieta, exportar explica em vez de oferecer o botão", async () => {
    api(PERFIL, { plano: false, dieta: false });
    abrir();
    const exportar = await screen.findByRole("region", { name: /exportar/i });
    expect(await within(exportar).findByText(/ainda não há plano nem dieta/i)).toBeInTheDocument();
    expect(within(exportar).queryByRole("link")).not.toBeInTheDocument();
  });

  it("histórico entra com o período escolhido", async () => {
    api();
    const user = abrir();
    const exportar = await screen.findByRole("region", { name: /exportar/i });
    const historico = await within(exportar).findByRole("checkbox", { name: /histórico/i });
    expect(historico).not.toBeChecked();
    expect(within(exportar).queryByRole("combobox", { name: /período/i })).not.toBeInTheDocument();
    await user.click(historico);
    await user.selectOptions(within(exportar).getByRole("combobox", { name: /período/i }), "8");
    expect(within(exportar).getByRole("link", { name: /baixar pdf/i })).toHaveAttribute(
      "href",
      "/api/exportar.pdf?partes=plano,dieta,historico&semanas=8",
    );
  });
});
