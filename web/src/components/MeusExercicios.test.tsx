import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import Aprovacao from "../coach/Aprovacao";
import { EVENTO_PLANO } from "../coach/abrir";
import MeusExercicios from "./MeusExercicios";

const json = (body: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const REMADA = { id: "meu_1", nome: "Remada do canto", grupo: "costas", padrao: "puxar_horizontal", equipamento: "academia" };

function servidor(inicial: (typeof REMADA)[] = [], repetido = false) {
  let lista = inicial;
  const chamadas: { url: string; method: string; body?: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      chamadas.push({ url: u, method, body });
      if (method === "GET") return json(lista);
      if (repetido) return json({ detail: "exercicio_ja_existe" }, 409);
      if (method === "DELETE") {
        lista = [];
        return json(null, 204);
      }
      lista = [{ id: "meu_1", ...body }];
      return json(lista[0], method === "POST" ? 201 : 200);
    }),
  );
  return chamadas;
}

async function abrir() {
  const user = userEvent.setup();
  render(<MeusExercicios />);
  await user.click(screen.getByRole("button", { name: "meus exercícios" }));
  expect(screen.getByRole("heading", { name: "MEUS EXERCÍCIOS" })).toHaveFocus();
  return user;
}

describe("Meus exercícios", () => {
  it("cria pedindo o músculo, avisa as outras telas e mostra na lista", async () => {
    const chamadas = servidor();
    const mudou = vi.fn();
    window.addEventListener(EVENTO_PLANO, mudou);
    const user = await abrir();
    expect(await screen.findByText(/nenhum exercício criado/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Criar exercício" }));
    const form = screen.getByRole("form", { name: "Criar exercício" });
    await user.type(within(form).getByLabelText("Nome"), "Remada do canto");
    await user.click(within(form).getByRole("button", { name: "Salvar exercício" }));
    expect(within(form).getByRole("alert")).toHaveTextContent(/músculo principal/i);
    await user.selectOptions(within(form).getByLabelText("Músculo principal"), "costas");
    await user.selectOptions(within(form).getByLabelText(/tipo de movimento/i), "puxar_horizontal");
    await user.click(within(form).getByRole("button", { name: "Salvar exercício" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Remada do canto salvo.");
    expect(chamadas.find((c) => c.method === "POST")!.body).toEqual({
      nome: "Remada do canto", grupo: "costas", padrao: "puxar_horizontal", equipamento: "academia",
    });
    expect(await screen.findByRole("button", { name: "Corrigir Remada do canto" })).toBeInTheDocument();
    expect(mudou).toHaveBeenCalled();
    window.removeEventListener(EVENTO_PLANO, mudou);
  });

  it("não pergunta o tipo de movimento em abdômen e panturrilha", async () => {
    servidor();
    const user = await abrir();
    await user.click(screen.getByRole("button", { name: "Criar exercício" }));
    expect(screen.getByLabelText(/tipo de movimento/i)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Músculo principal"), "core");
    expect(screen.queryByLabelText(/tipo de movimento/i)).not.toBeInTheDocument();
  });

  it("nome que já existe: diz o que fazer e mantém o que foi digitado", async () => {
    servidor([], true);
    const user = await abrir();
    await user.click(screen.getByRole("button", { name: "Criar exercício" }));
    await user.type(screen.getByLabelText("Nome"), "Leg press");
    await user.selectOptions(screen.getByLabelText("Músculo principal"), "quadriceps");
    await user.click(screen.getByRole("button", { name: "Salvar exercício" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/já existe um exercício com esse nome/i);
    expect(screen.getByLabelText("Nome")).toHaveValue("Leg press");
  });

  it("corrige e apaga", async () => {
    const chamadas = servidor([REMADA]);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = await abrir();
    await user.click(await screen.findByRole("button", { name: "Corrigir Remada do canto" }));
    const nome = screen.getByLabelText("Nome");
    await user.clear(nome);
    await user.type(nome, "Remada nova");
    await user.click(screen.getByRole("button", { name: "Salvar exercício" }));
    await user.click(await screen.findByRole("button", { name: "Apagar Remada nova" }));
    await waitFor(() => expect(screen.queryByText("Remada nova")).not.toBeInTheDocument());
    expect(chamadas.find((c) => c.method === "PUT")).toMatchObject({
      url: "/api/exercicios/meus/meu_1", body: { nome: "Remada nova", grupo: "costas" },
    });
    expect(chamadas.some((c) => c.method === "DELETE")).toBe(true);
    await user.click(screen.getByRole("button", { name: "fechar meus exercícios" }));
    expect(screen.getByRole("button", { name: "meus exercícios" })).toHaveFocus();
  });

  it("o card do coach lista os exercícios", () => {
    render(
      <Aprovacao
        pendente={{ ferramenta: "propor_exercicios", args: { exercicios: [REMADA] }, descricao: "x" }}
        decidindo={false}
        onDecidir={vi.fn()}
      />,
    );
    expect(screen.getByRole("region", { name: "EXERCÍCIOS NOVOS" })).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Exercícios" })).getByRole("listitem")).toHaveTextContent(
      "Remada do canto (Costas · Academia (máquina, barra, polia))",
    );
  });
});
