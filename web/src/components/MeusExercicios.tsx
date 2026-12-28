import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, mensagemDeErro, type ExercicioProprio, type ExercicioProprioIn } from "../api";
import { EVENTO_PLANO } from "../coach/abrir";

const GRUPOS: Record<string, string> = {
  peito: "Peito",
  costas: "Costas",
  ombros: "Ombros",
  biceps: "Bíceps",
  triceps: "Tríceps",
  antebraco: "Antebraço",
  quadriceps: "Quadríceps",
  posterior: "Posterior de coxa",
  gluteos: "Glúteos",
  adutores: "Adutores",
  panturrilha: "Panturrilha",
  core: "Abdômen e lombar",
};
const PADROES: Record<string, string> = {
  isolado: "Isolado: só uma articulação (rosca, extensora)",
  empurrar_horizontal: "Empurrar para a frente (supino)",
  empurrar_vertical: "Empurrar para cima ou para baixo (desenvolvimento, paralelas)",
  puxar_horizontal: "Puxar para trás (remada)",
  puxar_vertical: "Puxar de cima (puxada, barra fixa)",
  agachar: "Agachar (agachamento, leg press)",
  afundo: "Uma perna à frente (afundo, búlgaro)",
  dobrar_quadril: "Dobrar o quadril (stiff, elevação de quadril)",
};
const EQUIPAMENTOS: Record<ExercicioProprioIn["equipamento"], string> = {
  academia: "Academia (máquina, barra, polia)",
  casa_halteres: "Halteres",
  peso_corporal: "Só o peso do corpo",
};

const opcoes = (o: Record<string, string>) =>
  Object.entries(o).map(([valor, texto]) => (
    <option key={valor} value={valor}>
      {texto}
    </option>
  ));

export const resumoExercicio = (e: ExercicioProprioIn) => `${GRUPOS[e.grupo]} · ${EQUIPAMENTOS[e.equipamento]}`;

/** Cria ou corrige um exercício do aluno. */
export function FormExercicio({
  atual,
  nomeInicial = "",
  aoSalvar,
  aoCancelar,
}: {
  atual?: ExercicioProprio;
  nomeInicial?: string;
  aoSalvar: (e: ExercicioProprio) => void;
  aoCancelar: () => void;
}) {
  const [nome, setNome] = useState(atual?.nome ?? nomeInicial);
  const [grupo, setGrupo] = useState(atual?.grupo ?? "");
  // Abdômen e panturrilha têm um tipo só, que o servidor preenche: a pergunta nem aparece.
  const [padrao, setPadrao] = useState(atual && atual.padrao in PADROES ? atual.padrao : "isolado");
  const [equipamento, setEquipamento] = useState<ExercicioProprioIn["equipamento"]>(atual?.equipamento ?? "academia");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function salvar(ev: FormEvent) {
    ev.preventDefault();
    if (salvando) return;
    if (nome.trim().length < 2) return setErro("Dê um nome ao exercício.");
    if (!grupo) return setErro("Escolha o músculo principal: é onde as séries contam na semana.");
    setErro(null);
    setSalvando(true);
    const dados = { nome: nome.trim(), grupo, padrao, equipamento };
    try {
      aoSalvar(await (atual ? api.corrigirExercicio(atual.id, dados) : api.criarExercicio(dados)));
    } catch (e) {
      setErro(mensagemDeErro(e));
      setSalvando(false);
    }
  }

  return (
    <form className="adicionar" onSubmit={salvar} aria-label={atual ? `Corrigir ${atual.nome}` : "Criar exercício"} noValidate>
      <label className="campo">
        <span className="campo__rotulo">Nome</span>
        <input type="text" autoFocus maxLength={60} value={nome} onChange={(e) => setNome(e.target.value)} />
      </label>
      <label className="campo">
        <span className="campo__rotulo">Músculo principal</span>
        <select value={grupo} onChange={(e) => setGrupo(e.target.value)}>
          <option value="">Escolha</option>
          {opcoes(GRUPOS)}
        </select>
      </label>
      {grupo !== "core" && grupo !== "panturrilha" && (
        <label className="campo">
          <span className="campo__rotulo">
            Tipo de movimento <span className="mudo">(para sugerir trocas)</span>
          </span>
          <select value={padrao} onChange={(e) => setPadrao(e.target.value)}>
            {opcoes(PADROES)}
          </select>
        </label>
      )}
      <label className="campo">
        <span className="campo__rotulo">O que precisa</span>
        <select value={equipamento} onChange={(e) => setEquipamento(e.target.value as ExercicioProprioIn["equipamento"])}>
          {opcoes(EQUIPAMENTOS)}
        </select>
      </label>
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
          {salvando ? "Salvando…" : "Salvar exercício"}
        </button>
      </div>
    </form>
  );
}

/** Os exercícios que o aluno criou, para corrigir ou apagar. Fica fechado: é de uso raro. */
export default function MeusExercicios() {
  const [aberto, setAberto] = useState(false);
  const [lista, setLista] = useState<ExercicioProprio[] | null>(null);
  // "novo" ou o id em correção.
  const [editando, setEditando] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [apagando, setApagando] = useState<string | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const abrir = useRef<HTMLButtonElement>(null);
  const jaAbriu = useRef(false);

  // Abrir e fechar trocam o botão pela lista: o foco vai junto.
  useEffect(() => {
    if (aberto) titulo.current?.focus();
    else if (jaAbriu.current) abrir.current?.focus();
    jaAbriu.current = aberto;
  }, [aberto]);

  // Ao abrir, e quando o coach cria um (ou esta tela muda um nome, que também aparece no plano).
  useEffect(() => {
    if (!aberto) return;
    const carregar = () =>
      void api
        .meusExercicios()
        .then((l) => {
          setLista(l);
          setErro(null);
        })
        .catch((e) => setErro(mensagemDeErro(e)));
    carregar();
    window.addEventListener(EVENTO_PLANO, carregar);
    return () => window.removeEventListener(EVENTO_PLANO, carregar);
  }, [aberto]);

  /** Fecha o formulário com o foco num lugar conhecido: o campo que o tinha saiu da tela. */
  function fechar() {
    setEditando(null);
    titulo.current?.focus();
  }

  function salvo(e: ExercicioProprio) {
    fechar();
    setAviso(`${e.nome} salvo.`);
    window.dispatchEvent(new Event(EVENTO_PLANO));
  }

  async function apagar(e: ExercicioProprio) {
    if (!window.confirm(`Apagar "${e.nome}"? Ele some da busca. O plano e o histórico de cargas não mudam.`)) return;
    setApagando(e.id);
    setAviso(null);
    setErro(null);
    try {
      await api.apagarExercicio(e.id);
      setLista((l) => l?.filter((x) => x.id !== e.id) ?? null);
      titulo.current?.focus();
    } catch (falha) {
      setErro(mensagemDeErro(falha));
    } finally {
      setApagando(null);
    }
  }

  if (!aberto)
    return (
      <button ref={abrir} type="button" className="treino__livre meus-exercicios__abrir" onClick={() => setAberto(true)}>
        meus exercícios
      </button>
    );
  return (
    <section className="meus-exercicios" aria-labelledby="meus-exercicios">
      <h2 id="meus-exercicios" className="rotulo px" ref={titulo} tabIndex={-1}>
        MEUS EXERCÍCIOS
      </h2>
      <p className="mudo">Os que você criou. Aparecem na busca do treino, e o coach também usa no plano.</p>
      {aviso && <p role="status">{aviso}</p>}
      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}
      {editando === "novo" ? (
        <FormExercicio aoSalvar={salvo} aoCancelar={fechar} />
      ) : (
        <button type="button" className="botao" onClick={() => setEditando("novo")}>
          Criar exercício
        </button>
      )}
      {lista === null && !erro && <p className="mudo">Carregando…</p>}
      {lista?.length === 0 && editando !== "novo" && <p className="mudo">Nenhum exercício criado ainda.</p>}
      {lista !== null && lista.length > 0 && (
        <ul className="meus-alimentos" aria-label="Exercícios criados">
          {lista.map((e) => (
            <li key={e.id}>
              {editando === e.id ? (
                <FormExercicio atual={e} aoSalvar={salvo} aoCancelar={fechar} />
              ) : (
                <>
                  <p>{e.nome}</p>
                  <p className="mudo">{resumoExercicio(e)}</p>
                  <div className="meus-alimentos__acoes">
                    <button
                      type="button"
                      className="treino__livre"
                      aria-label={`Corrigir ${e.nome}`}
                      onClick={() => setEditando(e.id)}
                    >
                      corrigir
                    </button>
                    <button
                      type="button"
                      className="treino__livre"
                      aria-label={`Apagar ${e.nome}`}
                      disabled={apagando === e.id}
                      onClick={() => void apagar(e)}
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
      <button type="button" className="treino__livre" onClick={() => setAberto(false)}>
        fechar meus exercícios
      </button>
    </section>
  );
}
