import { useRef, useState } from "react";
import { api, mensagemDeErro, type DiaTreino, type ExercicioDia, type PlanoTreino, type Tecnica } from "../api";
import Buscar from "./BuscarExercicio";

const CAMPOS = [
  { campo: "series", rotulo: "Séries", min: 1, max: 10 },
  { campo: "reps_min", rotulo: "Reps de", min: 1, max: 30 },
  { campo: "reps_max", rotulo: "até", min: 1, max: 30 },
  { campo: "descanso_s", rotulo: "Descanso (s)", min: 15, max: 600 },
] as const;
type Campo = (typeof CAMPOS)[number]["campo"];
type Linha = Omit<ExercicioDia, Campo> & Record<Campo, string>;

const inicial = (e: ExercicioDia): Linha => ({
  ...e,
  series: String(e.series),
  reps_min: String(e.reps_min),
  reps_max: String(e.reps_max),
  descanso_s: String(e.descanso_s),
});

/** Um exercício novo entra com a prescrição mais comum, para o aluno ajustar. */
const nova = (exercicio_id: string, nome: string): Linha => ({
  exercicio_id, nome, grupo: null, series: "3", reps_min: "8", reps_max: "12", descanso_s: "90", tecnica: null, biset: false,
});
const MAX_EXERCICIOS = 15;

/** Sem a linha `i`. Se ela fechava um biset, a de cima não emenda com a que vem depois. */
const sem = (ls: Linha[], i: number) =>
  ls.map((l, j) => (j === i - 1 && !ls[i].biset ? { ...l, biset: false } : l)).filter((_, j) => j !== i);

/** Sobe (-1) ou desce (1) uma posição: dentro do biset, troca de lugar com o par; fora, o biset anda inteiro. */
export function mover(ls: Linha[], i: number, d: -1 | 1): Linha[] {
  const grupos: Linha[][] = [];
  ls.forEach((l, j) => (j > 0 && ls[j - 1].biset ? grupos[grupos.length - 1].push(l) : grupos.push([l])));
  const g = grupos.findIndex((x) => x.includes(ls[i]));
  const k = grupos[g].indexOf(ls[i]);
  const par = grupos[g][k + d];
  if (par) {
    const eu = grupos[g][k];
    grupos[g][k + d] = { ...eu, biset: par.biset };
    grupos[g][k] = { ...par, biset: eu.biset };
  } else if (grupos[g + d]) [grupos[g], grupos[g + d]] = [grupos[g + d], grupos[g]];
  return grupos.flat();
}

/** O que está errado na linha, dizendo como corrigir; null se está certa. */
function problema(l: Linha): string | null {
  for (const { campo, rotulo, min, max } of CAMPOS) {
    const n = Number(l[campo]);
    if (!Number.isInteger(n) || n < min || n > max) return `${l.nome}: "${rotulo}" vai de ${min} a ${max}.`;
  }
  if (Number(l.reps_max) < Number(l.reps_min)) return `${l.nome}: o "até" das reps não pode ser menor que o "de".`;
  return null;
}

/** Muda à mão a musculação de um dia do plano: os exercícios, a ordem e a prescrição. Só vale ao salvar. */
export default function EditarDia({
  dia,
  versao,
  aoSalvar,
  aoFechar,
}: {
  dia: DiaTreino;
  versao: number;
  aoSalvar: (p: PlanoTreino) => void;
  aoFechar: () => void;
}) {
  const [linhas, setLinhas] = useState(() => dia.exercicios.map(inicial));
  // As linhas são uma cópia de quando a edição abriu: a versão também. Se o plano mudar no meio, o servidor recusa.
  const [versaoBase] = useState(versao);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  // Busca aberta: para trocar o exercício deste id, ou "novo".
  const [buscando, setBuscando] = useState<string | null>(null);
  const aberta = useRef<string | null>(null);
  const [repetido, setRepetido] = useState<string | null>(null);
  const buscar = (onde: string | null) => {
    aberta.current = onde;
    setBuscando(onde);
    setRepetido(null);
  };
  const raiz = useRef<HTMLElement>(null);
  const mudar = (i: number, m: Partial<Linha>) => setLinhas((ls) => ls.map((l, j) => (j === i ? { ...l, ...m } : l)));

  /** Mexer nas linhas tira o foco do botão tocado: volta para o exercício. */
  const focar = (id: string, botao?: string) =>
    requestAnimationFrame(() => {
      const linha = raiz.current?.querySelector(`[data-id="${CSS.escape(id)}"]`);
      const alvo = botao && linha?.querySelector<HTMLButtonElement>(`[data-acao="${botao}"]:not(:disabled)`);
      (alvo || linha?.querySelector<HTMLElement>("legend"))?.focus();
    });
  function escolher(onde: string, id: string, nome: string) {
    // Criar um exercício espera o servidor: se a busca foi fechada ou a lista mudou nesse meio-tempo, ele só fica
    // em "meus exercícios", sem entrar no lugar de outro.
    if (aberta.current !== onde) return;
    if (id !== onde && linhas.some((l) => l.exercicio_id === id)) return setRepetido(`${nome} já está neste treino.`);
    buscar(null);
    setLinhas((ls) => (onde === "novo" ? [...ls, nova(id, nome)] : ls.map((l) => (l.exercicio_id === onde ? { ...l, exercicio_id: id, nome } : l))));
    focar(id);
  }
  function levar(i: number, d: -1 | 1) {
    buscar(null);
    setLinhas((ls) => mover(ls, i, d));
    focar(linhas[i].exercicio_id, d < 0 ? "subir" : "descer");
  }
  function tirar(i: number) {
    buscar(null);
    setErro(null);
    setLinhas((ls) => sem(ls, i));
    focar((linhas[i + 1] ?? linhas[i - 1]).exercicio_id);
  }
  const avisoRepetido = repetido && (
    <p className="aviso" role="alert">
      {repetido}
    </p>
  );
  const jaTem = linhas.map((l) => l.exercicio_id);

  async function salvar() {
    if (salvando) return;
    const errado = linhas.map(problema).find(Boolean);
    if (errado) return setErro(errado);
    setErro(null);
    setSalvando(true);
    try {
      aoSalvar(
        await api.editarDiaDoPlano(
          dia.dia,
          versaoBase,
          linhas.map((l) => ({
            exercicio_id: l.exercicio_id,
            series: Number(l.series),
            reps_min: Number(l.reps_min),
            reps_max: Number(l.reps_max),
            descanso_s: Number(l.descanso_s),
            tecnica: l.tecnica ?? null,
            biset: l.biset ?? false,
          })),
        ),
      );
    } catch (e) {
      setErro(mensagemDeErro(e));
      setSalvando(false);
    }
  }

  return (
    // Não é um <form>: a busca abre outro dentro dele (criar exercício), e um não cabe no outro.
    <section ref={raiz} role="form" className="editar-dia" aria-label={`Editar ${dia.nome}`}>
      {linhas.map((l, i) => {
        const proximo = linhas[i + 1];
        return (
          <fieldset key={l.exercicio_id} data-id={l.exercicio_id}>
            <legend tabIndex={-1}>{l.nome}</legend>
            <div className="editar-dia__acoes">
              <button type="button" data-acao="subir" aria-label={`Subir ${l.nome}`} disabled={i === 0} onClick={() => levar(i, -1)}>
                ↑
              </button>
              <button type="button" data-acao="descer" aria-label={`Descer ${l.nome}`} disabled={!proximo} onClick={() => levar(i, 1)}>
                ↓
              </button>
              <button
                type="button"
                aria-label={`Trocar ${l.nome}`}
                aria-expanded={buscando === l.exercicio_id}
                onClick={() => buscar(buscando === l.exercicio_id ? null : l.exercicio_id)}
              >
                trocar
              </button>
              {linhas.length > 1 && (
                <button type="button" aria-label={`Tirar ${l.nome}`} onClick={() => tirar(i)}>
                  tirar
                </button>
              )}
            </div>
            {buscando === l.exercicio_id && (
              <>
                <Buscar
                  trocarDe={l.exercicio_id}
                  naSessao={jaTem}
                  onEscolher={(id, nome) => escolher(l.exercicio_id, id, nome)}
                  onFechar={() => {
                    buscar(null);
                    focar(l.exercicio_id);
                  }}
                />
                {avisoRepetido}
              </>
            )}
            <div className="editar-dia__campos">
              {CAMPOS.map(({ campo, rotulo }) => (
                <label key={campo} className="campo">
                  <span className="campo__rotulo">{rotulo}</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={l[campo]}
                    onChange={(ev) => mudar(i, { [campo]: ev.target.value })}
                  />
                </label>
              ))}
            </div>
            <label className="campo">
              <span className="campo__rotulo">Técnica na última série</span>
              <select
                value={l.tecnica ?? ""}
                onChange={(ev) => mudar(i, { tecnica: (ev.target.value || null) as Tecnica | null })}
              >
                <option value="">Nenhuma</option>
                <option value="drop_set">Drop set: baixa a carga e segue</option>
                <option value="rest_pause">Rest-pause: 15 s e segue</option>
                <option value="falha">Até a falha</option>
              </select>
            </label>
            {proximo && (
              <label className="editar-dia__biset">
                <input type="checkbox" checked={l.biset ?? false} onChange={(ev) => mudar(i, { biset: ev.target.checked })} />
                <span>
                  Biset com {proximo.nome}
                  {l.biset && <span className="mudo"> (vale o descanso do último)</span>}
                </span>
              </label>
            )}
          </fieldset>
        );
      })}
      {buscando === "novo" ? (
        <>
          <Buscar
            onEscolher={(id, nome) => escolher("novo", id, nome)}
            onFechar={() => {
              buscar(null);
              requestAnimationFrame(() => raiz.current?.querySelector<HTMLElement>(":scope > .sessao__link")?.focus());
            }}
          />
          {avisoRepetido}
        </>
      ) : (
        linhas.length < MAX_EXERCICIOS && (
          <button type="button" className="sessao__link" onClick={() => buscar("novo")}>
            + exercício
          </button>
        )
      )}
      <p className="mudo">Vale a partir do próximo treino, depois de salvar.</p>
      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}
      <div className="treino__passado-botoes">
        <button type="button" className="botao-fantasma" onClick={aoFechar} disabled={salvando}>
          Cancelar
        </button>
        <button type="button" className="botao" onClick={() => void salvar()} disabled={salvando}>
          {salvando ? "Salvando…" : "Salvar no plano"}
        </button>
      </div>
    </section>
  );
}
