import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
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
const suplementos: Record<string, unknown>[] = [];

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
      if (u === "/api/suplementos" && init?.method === "POST") {
        const corpo = JSON.parse(String(init.body));
        suplementos.push({ id: 7, alimento: null, ...corpo });
        return json(suplementos.at(-1), 201);
      }
      if (u === "/api/suplementos/7" && init?.method === "DELETE") {
        suplementos.splice(0);
        return new Response(null, { status: 204 });
      }
      if (u === "/api/suplementos") return json(suplementos);
      if (u === "/api/plano") return tem.plano ? json({ dias: [] }) : json({ detail: "plano_inexistente" }, 404);
      if (u === "/api/cardapio") return json({ cardapio: tem.dieta ? { modelos: [] } : null });
      return json({ detail: "Not Found" }, 404);
    }),
  );
  return corpos;
}

function Destino() {
  const { search } = useLocation();
  return <p data-testid="destino">{new URLSearchParams(search).get("msg")}</p>;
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
    for (const nome of ["Sexo", "Objetivo", "Fora do treino, seu dia é", "Seu cardio principal"]) {
      expect(within(grupo(nome)).queryByRole("radio", { checked: true })).toBeNull();
    }
    // Do treino, o formulário curto não pergunta nada: vem da conversa com o coach.
    expect(screen.queryByRole("radiogroup", { name: /experiência com treino/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: /dias de musculação/i })).not.toBeInTheDocument();
    await user.click(salvar());
    expect(corpos).toHaveLength(0);
    for (const nome of ["Fora do treino, seu dia é", "Seu cardio principal"]) {
      expect(within(grupo(nome).parentElement!).getByText("Escolha uma opção.")).toBeInTheDocument();
    }
    // Números vazios aparecem junto, no mesmo padrão (e não um balão do navegador de cada vez).
    expect(screen.getAllByText("Preencha este campo.")).toHaveLength(3);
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

  it("perfil salvo vem com as respostas marcadas", async () => {
    api({ ...PERFIL, modalidade: "cardio" });
    abrir();
    expect(await screen.findByRole("radio", { name: "Quase todo sentado" })).toBeChecked();
    expect(opcao("Seu cardio principal", "Cardio de apoio à academia")).toBeChecked();
  });

  it("ciclismo é uma das modalidades", async () => {
    api({ ...PERFIL, modalidade: "ciclismo" });
    abrir();
    await screen.findByRole("radio", { name: "Quase todo sentado" });
    expect(opcao("Seu cardio principal", "Ciclismo: quero evoluir")).toBeChecked();
  });

  it("perfil antigo sem modalidade: quem não corria fica com o cardio de apoio", async () => {
    api({ ...PERFIL, corridas_semana: 0 });
    abrir();
    await screen.findByRole("radio", { name: "Quase todo sentado" });
    expect(opcao("Seu cardio principal", "Cardio de apoio à academia")).toBeChecked();
  });

  it("salvar manda só o essencial e a modalidade; o treino fica com o coach", async () => {
    const corpos = api();
    const user = abrir();
    await user.click(await screen.findByRole("radio", { name: "Corrida: quero evoluir" }));
    await user.click(salvar());
    await waitFor(() => expect(corpos).toHaveLength(1));
    expect(corpos[0]).toMatchObject({ modalidade: "corrida", atividade_diaria: "sentado" });
    for (const campo of ["nivel", "dias_semana", "minutos_sessao", "equipamento", "corridas_semana"]) {
      expect(corpos[0]).not.toHaveProperty(campo);
    }
  });

  it("cadastro novo mostra as metas e leva ao coach para montar o plano", async () => {
    api(null);
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/perfil"]}>
        <Routes>
          <Route path="/perfil" element={<Perfil />} />
          <Route path="/coach" element={<Destino />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByRole("button", { name: /calcular minhas metas/i });
    await user.click(opcao("Sexo", "Masculino"));
    await user.type(screen.getByRole("spinbutton", { name: /idade/i }), "30");
    await user.type(screen.getByRole("spinbutton", { name: /altura/i }), "178");
    await user.type(screen.getByRole("spinbutton", { name: /peso/i }), "80");
    await user.click(opcao("Objetivo", "Perder gordura"));
    await user.click(opcao("Fora do treino, seu dia é", "Quase todo sentado"));
    await user.click(opcao("Seu cardio principal", "Corrida: quero evoluir"));
    await user.click(salvar());
    // As metas aparecem primeiro; o próximo passo é o coach.
    await screen.findByRole("region", { name: /suas metas diárias/i });
    await user.click(screen.getByRole("button", { name: /montar meu plano com o coach/i }));
    expect(await screen.findByTestId("destino")).toHaveTextContent(/montar meu plano de treino/i);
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

  it("suplementos: cadastra com os horários e remove", async () => {
    suplementos.splice(0);
    api();
    const user = abrir();
    const sec = await screen.findByRole("region", { name: /^suplementos$/i });
    await user.type(within(sec).getByRole("textbox", { name: /^nome$/i }), "Creatina");
    await user.type(within(sec).getByRole("textbox", { name: /dose/i }), "3 g");
    await user.type(within(sec).getByRole("textbox", { name: /horários/i }), "8:00, 21:30");
    await user.click(within(sec).getByRole("button", { name: /adicionar/i }));
    expect(await within(sec).findByText(/creatina · 3 g · 08:00, 21:30/i)).toBeInTheDocument();
    await user.click(within(sec).getByRole("button", { name: /remover creatina/i }));
    await waitFor(() => expect(within(sec).queryByText(/creatina · 3 g/i)).not.toBeInTheDocument());
  });
});
