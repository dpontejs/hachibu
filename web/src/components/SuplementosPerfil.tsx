import { useEffect, useId, useState, type FormEvent } from "react";
import { api, mensagemDeErro, type Suplemento } from "../api";

/** "8:00, 21:30" → ["08:00", "21:30"]; algum horário inválido → null. */
export function lerHorarios(texto: string): string[] | null {
  // Só vírgula ou ponto e vírgula separam: "8 30" não vira 08:00 e 00:30 sem avisar.
  const partes = texto
    .split(/[,;]/)
    .map((p) => p.trim())
    .filter(Boolean);
  const horas = partes.map((p) => {
    const m = /^(\d{1,2})(?:[:h](\d{2})?)?$/.exec(p);
    if (!m || Number(m[1]) > 23 || Number(m[2] ?? 0) > 59) return null;
    return `${m[1].padStart(2, "0")}:${m[2] ?? "00"}`;
  });
  return horas.length && horas.every((h) => h !== null)
    ? (horas as string[])
    : null;
}

/** A rotina de suplementos: o que toma, a dose e os horários (o app lembra neles). O que conta na dieta
 * (whey) o coach liga ao alimento. */
export default function SuplementosPerfil() {
  const titulo = useId();
  const [lista, setLista] = useState<Suplemento[]>([]);
  const [nome, setNome] = useState("");
  const [dose, setDose] = useState("");
  const [horarios, setHorarios] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [removendo, setRemovendo] = useState<number | null>(null);
  const carregar = () =>
    api
      .suplementos()
      .then((l) => setLista(Array.isArray(l) ? l : []))
      .catch(() => {});
  useEffect(() => {
    void carregar();
  }, []);
  const horas = lerHorarios(horarios);
  const valido =
    nome.trim().length >= 2 && dose.trim() !== "" && horas !== null;

  async function adicionar(e: FormEvent) {
    e.preventDefault();
    if (!valido) return;
    setSalvando(true);
    setErro(null);
    try {
      await api.salvarSuplemento({
        nome: nome.trim(),
        dose: dose.trim(),
        horarios: horas!,
      });
      setNome("");
      setDose("");
      setHorarios("");
      await carregar();
    } catch (er) {
      setErro(mensagemDeErro(er));
    } finally {
      setSalvando(false);
    }
  }

  async function remover(s: Suplemento) {
    setErro(null);
    setRemovendo(s.id);
    try {
      await api.removerSuplemento(s.id);
    } catch (er) {
      setErro(mensagemDeErro(er));
    } finally {
      setRemovendo(null);
      await carregar();
    }
  }

  return (
    <section className="memorias" aria-labelledby={titulo}>
      <h2 id={titulo} className="rotulo px">
        SUPLEMENTOS
      </h2>
      <p className="mudo memorias__nota">
        O que você toma e quando: o Hoje mostra as doses do dia. Para contar na
        dieta (whey, por exemplo), peça ao coach.
      </p>
      {lista.length > 0 && (
        <ul className="suplementos__lista">
          {lista.map((s) => (
            <li key={s.id} className="suplementos__dose">
              <span>
                {s.nome} · {s.dose} · {s.horarios.join(", ")}
                {s.alimento && <span className="mudo"> · conta na dieta</span>}
              </span>
              <button
                type="button"
                className="treino__livre"
                onClick={() => void remover(s)}
                disabled={removendo === s.id}
                aria-label={`Remover ${s.nome}`}
              >
                remover
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="zonas__form" onSubmit={(e) => void adicionar(e)}>
        <div className="grade-3">
          <label className="campo">
            <span className="campo__rotulo">Nome</span>
            <input
              type="text"
              placeholder="ex.: Creatina"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
            />
          </label>
          <label className="campo">
            <span className="campo__rotulo">Dose</span>
            <input
              type="text"
              placeholder="ex.: 3 g"
              value={dose}
              onChange={(e) => setDose(e.target.value)}
            />
          </label>
          <label className="campo">
            <span className="campo__rotulo">Horários</span>
            <input
              type="text"
              placeholder="ex.: 8:00, 21:00"
              value={horarios}
              onChange={(e) => setHorarios(e.target.value)}
              aria-invalid={horarios !== "" && horas === null}
            />
          </label>
        </div>
        {erro && (
          <p className="aviso" role="alert">
            {erro}
          </p>
        )}
        <button type="submit" className="botao" disabled={!valido || salvando}>
          ADICIONAR
        </button>
      </form>
    </section>
  );
}
