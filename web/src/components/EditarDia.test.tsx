import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import EditarDia, { mover } from "./EditarDia";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const ex = (id: string, biset = false) => ({
  exercicio_id: id, nome: id.toUpperCase(), grupo: null, series: 3, reps_min: 8, reps_max: 12, descanso_s: 90, tecnica: null, biset,
});

function abrir(exercicios = [ex("a", true), ex("b"), ex("c")], espera: Promise<unknown> = Promise.resolve()) {
  const salvos: { exercicios: { exercicio_id: string; biset: boolean; series: number }[] }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      const corpo = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (u.endsWith("/substitutos")) return json([{ id: "d", nome: "D", grupo: "peito", tipo: "movimento" }, { id: "b", nome: "B", grupo: "peito", tipo: "movimento" }]);
      if (u.startsWith("/api/exercicios?q=")) return json([{ id: "b", nome: "B", grupo: "peito", meu: false }, { id: "e", nome: "E", grupo: "peito", meu: false }]);
      if (u === "/api/exercicios/meus") await espera;
      if (u === "/api/exercicios/meus") return json({ id: "meu_1", ...corpo }, 201);
      salvos.push(corpo);
      return json({});
    }),
  );
  const user = userEvent.setup();
  render(<EditarDia dia={{ dia: 0, nome: "Superior", exercicios, corrida: null }} versao={1} aoSalvar={vi.fn()} aoFechar={vi.fn()} />);
  const ordem = () => screen.getAllByRole("group").map((g) => g.dataset.id);
  const salvar = async () => {
    await user.click(screen.getByRole("button", { name: "Salvar no plano" }));
    await waitFor(() => expect(salvos).toHaveLength(1));
    return salvos[0].exercicios.map((e) => `${e.exercicio_id}${e.biset ? "+" : ""}`).join(" ");
  };
  return { user, ordem, salvar, salvos };
}

describe("Editar os exercícios de um dia", () => {
  it("troca mantendo a prescrição, sem sugerir o que já está no treino", async () => {
    const { user, salvar } = abrir();
    await user.click(screen.getByRole("button", { name: "Trocar A" }));
    expect(await screen.findByRole("button", { name: "D" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "B" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "D" }));
    await waitFor(() => expect(screen.getByText("D", { selector: "legend" })).toHaveFocus());
    expect(await salvar()).toBe("d+ b c");
  });

  it("acrescenta pela busca e recusa o repetido", async () => {
    const { user, ordem, salvar, salvos } = abrir();
    const buscar = async (nome: string) => {
      await user.click(screen.getByRole("button", { name: "+ exercício" }));
      await user.type(screen.getByRole("searchbox"), "supino");
      await user.click(await screen.findByRole("button", { name: nome }));
    };
    await buscar("B");
    expect(screen.getByRole("alert")).toHaveTextContent("B já está neste treino.");
    expect(ordem()).toEqual(["a", "b", "c"]);
    // A busca segue aberta, com o aviso junto: é só escolher outro.
    await user.click(screen.getByRole("button", { name: "E" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(await salvar()).toBe("a+ b c e");
    expect(salvos[0].exercicios[3].series).toBe(3);
  });

  it("cria um exercício dentro da edição, sem salvar o plano no caminho", async () => {
    const { user, ordem, salvos } = abrir();
    await user.click(screen.getByRole("button", { name: "+ exercício" }));
    await user.type(screen.getByRole("searchbox"), "Máquina nova{Enter}");
    await user.click(screen.getByRole("button", { name: /criar exercício/i }));
    await user.selectOptions(screen.getByLabelText("Músculo principal"), "peito");
    await user.click(screen.getByRole("button", { name: "Salvar exercício" }));
    await waitFor(() => expect(ordem()).toEqual(["a", "b", "c", "meu_1"]));
    expect(salvos).toEqual([]);
  });

  it.each([
    ["mover", "Descer A", "b a c"],
    ["tirar", "Tirar A", "b c"],
    ["fechar a busca", "Trocar A", "a b c"],
  ])("resposta lenta ao criar: %s no meio não deixa o novo entrar no lugar de outro", async (_, botao, depois) => {
    let responder = (_?: unknown) => {};
    const { user, ordem } = abrir([ex("a"), ex("b"), ex("c")], new Promise((ok) => (responder = ok)));
    await user.click(screen.getByRole("button", { name: "Trocar A" }));
    await user.type(screen.getByRole("searchbox"), "Nova");
    await user.click(screen.getByRole("button", { name: /criar exercício/i }));
    await user.selectOptions(screen.getByLabelText("Músculo principal"), "peito");
    await user.click(screen.getByRole("button", { name: "Salvar exercício" }));
    await user.click(screen.getByRole("button", { name: botao }));
    responder();
    await new Promise((ok) => setTimeout(ok, 30));
    expect(ordem().join(" ")).toBe(depois);
  });

  it("cancelar a busca e tirar o último devolvem o foco para perto", async () => {
    const { user } = abrir([ex("a"), ex("b"), ex("c")]);
    await user.click(screen.getByRole("button", { name: "Trocar B" }));
    await user.click(screen.getByRole("button", { name: "cancelar" }));
    await waitFor(() => expect(screen.getByText("B", { selector: "legend" })).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "+ exercício" }));
    await user.click(screen.getByRole("button", { name: "cancelar" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "+ exercício" })).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "Tirar C" }));
    await waitFor(() => expect(screen.getByText("B", { selector: "legend" })).toHaveFocus());
  });

  it("tirar o fim do biset não emenda o par com o exercício seguinte, e o último não sai", async () => {
    const { user, ordem } = abrir();
    await user.click(screen.getByRole("button", { name: "Tirar B" }));
    expect(screen.getByLabelText(/biset com c/i)).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Tirar A" }));
    expect(ordem()).toEqual(["c"]);
    expect(screen.queryByRole("button", { name: /^Tirar/ })).not.toBeInTheDocument();
  });

  it("o botão de mover segura o foco, para repetir", async () => {
    const { user, ordem } = abrir([ex("a"), ex("b"), ex("c")]);
    await user.click(screen.getByRole("button", { name: "Subir C" }));
    expect(ordem()).toEqual(["a", "c", "b"]);
    await waitFor(() => expect(screen.getByRole("button", { name: "Subir C" })).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "Subir C" }));
    expect(ordem()).toEqual(["c", "a", "b"]);
    expect(screen.getByRole("button", { name: "Subir C" })).toBeDisabled();
  });

  it.each([
    ["dentro do biset, só o par troca de lugar", "a+ b c", 0, 1, "b+ a c"],
    ["fora, passa por cima do biset inteiro", "a+ b c", 2, -1, "c a+ b"],
    ["na borda, o biset anda inteiro", "a+ b c", 1, 1, "c a+ b"],
    ["triset", "a b+ c+ d", 1, -1, "b+ c+ d a"],
    ["já no começo", "a+ b c", 0, -1, "a+ b c"],
  ] as const)("mover: %s", (_, antes, i, d, depois) => {
    const linhas = antes.split(" ").map((t) => ({ ...ex(t[0], t.endsWith("+")), series: "3", reps_min: "8", reps_max: "12", descanso_s: "90" }));
    expect(mover(linhas, i, d).map((l) => `${l.exercicio_id}${l.biset ? "+" : ""}`).join(" ")).toBe(depois);
  });
});
