import { useState, type FormEvent } from "react";
import { api, mensagemDeErro, type DiaTreino, type ExercicioDia, type PlanoTreino, type Tecnica } from "../api";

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

/** O que está errado na linha, dizendo como corrigir; null se está certa. */
function problema(l: Linha): string | null {
  for (const { campo, rotulo, min, max } of CAMPOS) {
    const n = Number(l[campo]);
    if (!Number.isInteger(n) || n < min || n > max) return `${l.nome}: "${rotulo}" vai de ${min} a ${max}.`;
  }
  if (Number(l.reps_max) < Number(l.reps_min)) return `${l.nome}: o "até" das reps não pode ser menor que o "de".`;
  return null;
}

/** Muda à mão a prescrição de um dia do plano: séries, reps, descanso, técnica e biset. */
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
  const mudar = (i: number, m: Partial<Linha>) => setLinhas((ls) => ls.map((l, j) => (j === i ? { ...l, ...m } : l)));

  async function salvar(ev: FormEvent) {
    ev.preventDefault();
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
    <form className="editar-dia" aria-label={`Editar ${dia.nome}`} onSubmit={salvar} noValidate>
      {linhas.map((l, i) => {
        const proximo = linhas[i + 1];
        return (
          <fieldset key={l.exercicio_id}>
            <legend>{l.nome}</legend>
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
      <p className="mudo">Vale a partir do próximo treino. Para trocar exercícios do plano, peça ao coach.</p>
      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}
      <div className="treino__passado-botoes">
        <button type="button" className="botao-fantasma" onClick={aoFechar} disabled={salvando}>
          Cancelar
        </button>
        <button type="submit" className="botao" disabled={salvando}>
          {salvando ? "Salvando…" : "Salvar no plano"}
        </button>
      </div>
    </form>
  );
}
