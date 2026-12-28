import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { api, mensagemDeErro, type Alimento, type AlimentoProprio, type AlimentoProprioIn } from "../api";
import { EVENTO_ALIMENTO, EVENTO_CARDAPIO, EVENTO_REGISTRO, abrirCoachPorFoto } from "../coach/abrir";

const CAMPOS = [
  { campo: "porcao_g", rotulo: "Porção", unidade: "g ou ml", max: 2000 },
  { campo: "kcal", rotulo: "Calorias", unidade: "kcal", max: 5000 },
  { campo: "proteina_g", rotulo: "Proteína", unidade: "g", max: 500 },
  { campo: "carbo_g", rotulo: "Carboidrato", unidade: "g", max: 1000 },
  { campo: "gordura_g", rotulo: "Gordura total", unidade: "g", max: 500 },
] as const;
type Campo = (typeof CAMPOS)[number]["campo"];

/** "8,5" ou "8.5" → 8.5; vazio ou outra coisa → null. */
const numero = (t: string) => (/^\d+([.,]\d+)?$/.test(t.trim()) ? Number(t.trim().replace(",", ".")) : null);
const texto = (n: number) => String(n).replace(".", ",");

/** O produto como a busca o devolve: por 100 g (o cadastro fala por porção). */
export function comoNaBusca(a: AlimentoProprio): Alimento {
  const por100 = (v: number) => (v * 100) / a.porcao_g;
  return {
    ...a,
    categoria: "Meus alimentos",
    kcal: por100(a.kcal),
    proteina_g: por100(a.proteina_g),
    carbo_g: por100(a.carbo_g),
    gordura_g: por100(a.gordura_g),
  };
}

/** Lê o formulário: os valores, ou o que corrigir. */
function ler(nome: string, v: Record<Campo, string>): AlimentoProprioIn | string {
  if (nome.trim().length < 2) return "Dê um nome ao produto.";
  const n = {} as Record<Campo, number>;
  for (const { campo, rotulo, max } of CAMPOS) {
    const lido = numero(v[campo]);
    if (lido === null) return `${rotulo}: digite um número (use 0 se o rótulo disser que não tem).`;
    if (lido > max || (campo === "porcao_g" && lido < 1)) return `${rotulo}: vai de ${campo === "porcao_g" ? 1 : 0} a ${max}.`;
    n[campo] = lido;
  }
  if (n.proteina_g + n.carbo_g + n.gordura_g > n.porcao_g * 1.05)
    return "Proteína, carboidrato e gordura somam mais do que a porção. Confira se são todos da mesma coluna.";
  if (n.kcal > n.porcao_g * 9 * 1.05) return "Calorias demais para essa porção. Confira se não é o valor em kJ.";
  return { nome: nome.trim(), ...n };
}

/** Cadastro ou correção de um produto, com os números da porção do rótulo. */
export function FormAlimento({
  atual,
  aoSalvar,
  aoCancelar,
}: {
  atual?: AlimentoProprio;
  aoSalvar: (a: AlimentoProprio, avisos: string[]) => void;
  aoCancelar: () => void;
}) {
  const navegar = useNavigate();
  const [nome, setNome] = useState(atual?.nome ?? "");
  const [valores, setValores] = useState(
    () => Object.fromEntries(CAMPOS.map(({ campo }) => [campo, atual ? texto(atual[campo]) : ""])) as Record<Campo, string>,
  );
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function salvar(ev: FormEvent) {
    ev.preventDefault();
    if (salvando) return;
    const dados = ler(nome, valores);
    if (typeof dados === "string") return setErro(dados);
    setErro(null);
    setSalvando(true);
    try {
      const { avisos, ...salvo } = await (atual ? api.corrigirAlimento(atual.id, dados) : api.criarAlimento(dados));
      aoSalvar(salvo, avisos);
    } catch (e) {
      setErro(mensagemDeErro(e));
      setSalvando(false);
    }
  }

  return (
    <form className="adicionar" onSubmit={salvar} aria-label={atual ? `Corrigir ${atual.nome}` : "Cadastrar produto"} noValidate>
      <p className="mudo">Copie da tabela nutricional, sempre a coluna da porção.</p>
      {!atual && (
        <button type="button" className="botao-fantasma" onClick={() => abrirCoachPorFoto(navegar)}>
          Mandar a foto do rótulo ao coach
        </button>
      )}
      <label className="campo">
        <span className="campo__rotulo">Produto e marca</span>
        <input type="text" autoFocus maxLength={80} value={nome} onChange={(e) => setNome(e.target.value)} />
      </label>
      <div className="adicionar__grade">
        {CAMPOS.map(({ campo, rotulo, unidade }) => (
          <label key={campo} className="campo campo--num">
            <span className="campo__rotulo">
              {rotulo} <span className="mudo">{unidade}</span>
            </span>
            <input
              type="text"
              inputMode="decimal"
              value={valores[campo]}
              onChange={(e) => setValores((v) => ({ ...v, [campo]: e.target.value }))}
            />
          </label>
        ))}
      </div>
      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}
      <div className="treino__passado-botoes">
        <button type="button" className="botao-fantasma" onClick={aoCancelar} disabled={salvando}>
          Cancelar
        </button>
        <button type="submit" className="botao" disabled={salvando}>
          {salvando ? "Salvando…" : "Salvar produto"}
        </button>
      </div>
    </form>
  );
}

/** Aba "Meus alimentos": os produtos que o aluno cadastrou, para corrigir ou apagar. */
export default function MeusAlimentos({ visivel }: { visivel: boolean }) {
  const [lista, setLista] = useState<AlimentoProprio[] | null>(null);
  // "novo" ou o id em correção.
  const [editando, setEditando] = useState<"novo" | number | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [apagando, setApagando] = useState<number | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);

  const carregar = () =>
    api
      .meusAlimentos()
      .then((l) => {
        setLista(l);
        setErro(null);
      })
      .catch((e) => setErro(mensagemDeErro(e)));
  // A cada visita à aba (um produto pode ter entrado pelo registro) e quando o coach salva um, no painel ao lado.
  useEffect(() => {
    if (!visivel) return;
    const recarregar = () => void carregar();
    recarregar();
    window.addEventListener(EVENTO_REGISTRO, recarregar);
    return () => window.removeEventListener(EVENTO_REGISTRO, recarregar);
  }, [visivel]);

  /** Fecha o formulário com o foco num lugar conhecido: o campo que o tinha saiu da tela. */
  function fechar() {
    setEditando(null);
    titulo.current?.focus();
  }

  function salvo(a: AlimentoProprio, avisos: string[]) {
    fechar();
    // As outras abas ficam montadas: o cardápio, as compras e o prato em montagem usam os valores novos.
    window.dispatchEvent(new Event(EVENTO_CARDAPIO));
    window.dispatchEvent(new CustomEvent(EVENTO_ALIMENTO, { detail: a }));
    setAviso([`${a.nome} salvo.`, ...avisos.map((x) => `Confira: ${x}.`)].join(" "));
    void carregar();
  }

  async function apagar(a: AlimentoProprio) {
    if (!window.confirm(`Apagar "${a.nome}"? Ele some da busca. O que já foi registrado e o cardápio não mudam.`)) return;
    setApagando(a.id);
    setAviso(null);
    try {
      await api.apagarAlimento(a.id);
      await carregar();
      titulo.current?.focus();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setApagando(null);
    }
  }

  return (
    <section className="comida__diario" aria-label="Meus alimentos">
      <header>
        <h1 className="comida__titulo" ref={titulo} tabIndex={-1}>
          Meus alimentos
        </h1>
        <p className="mudo comida__intro">
          Produtos que você cadastrou pelo rótulo. Aparecem na busca, e o coach também usa no cardápio.
        </p>
      </header>
      {aviso && <p role="status">{aviso}</p>}
      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}
      {editando === "novo" ? (
        <FormAlimento aoSalvar={salvo} aoCancelar={fechar} />
      ) : (
        <button type="button" className="botao" onClick={() => setEditando("novo")}>
          Cadastrar produto
        </button>
      )}
      {lista === null && !erro && <p className="mudo">Carregando…</p>}
      {lista?.length === 0 && editando !== "novo" && <p className="mudo">Nenhum produto cadastrado ainda.</p>}
      {lista !== null && lista.length > 0 && (
        <ul className="meus-alimentos" aria-label="Produtos cadastrados">
          {lista.map((a) => (
            <li key={a.id}>
              {editando === a.id ? (
                <FormAlimento atual={a} aoSalvar={salvo} aoCancelar={fechar} />
              ) : (
                <>
                  <p>{a.nome}</p>
                  <p className="vt mudo">
                    {texto(a.porcao_g)} g · {Math.round(a.kcal)} kcal · P {texto(a.proteina_g)} · C {texto(a.carbo_g)} · G{" "}
                    {texto(a.gordura_g)}
                  </p>
                  <div className="meus-alimentos__acoes">
                    <button
                      type="button"
                      className="treino__livre"
                      aria-label={`Corrigir ${a.nome}`}
                      onClick={() => setEditando(a.id)}
                    >
                      corrigir
                    </button>
                    <button
                      type="button"
                      className="treino__livre"
                      aria-label={`Apagar ${a.nome}`}
                      disabled={apagando === a.id}
                      onClick={() => void apagar(a)}
                    >
                      apagar
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
