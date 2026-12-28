import { useEffect, useId, useRef, useState } from "react";
import { api } from "../api";
import { FormExercicio } from "./MeusExercicios";

type Substituto = { id: string; nome: string; tipo: "movimento" | "musculo" };

/** Busca de exercício, com os substitutos antes (na troca) e a saída para criar o que não existe. */
export default function Buscar({
  onEscolher,
  onFechar,
  trocarDe,
  naSessao = [],
}: {
  onEscolher: (id: string, nome: string) => void;
  onFechar: () => void;
  /** Exercício que vai ser trocado: mostra os substitutos dele antes da busca. */
  trocarDe?: string;
  /** Ids que já estão no treino: não aparecem como substitutos. */
  naSessao?: string[];
}) {
  const [q, setQ] = useState("");
  const [substitutos, setSubstitutos] = useState<Substituto[]>([]);
  const [estado, setEstado] = useState<"carregando" | "erro" | "pronto">("carregando");
  const busca = useRef<HTMLInputElement>(null);
  const uid = useId();
  const chaveSessao = naSessao.join(",");
  useEffect(() => {
    if (!trocarDe) return;
    let vivo = true;
    const fora = new Set(chaveSessao.split(","));
    setEstado("carregando");
    api
      .substitutos(trocarDe)
      .then((r) => {
        if (!vivo) return;
        const lista = r.filter((s) => !fora.has(s.id));
        setSubstitutos(lista);
        setEstado("pronto");
        // Nada para sugerir: o caminho é a busca, então o foco vai para ela.
        if (!lista.length) busca.current?.focus();
      })
      .catch(() => {
        if (!vivo) return;
        setSubstitutos([]);
        setEstado("erro");
        busca.current?.focus();
      });
    return () => {
      vivo = false;
    };
  }, [trocarDe, chaveSessao]);
  const [achados, setAchados] = useState<{ id: string; nome: string; grupo: string; meu: boolean }[]>([]);
  const [criando, setCriando] = useState(false);
  useEffect(() => {
    if (q.trim().length < 2) return setAchados([]);
    let vivo = true;
    const t = window.setTimeout(() => {
      api
        .buscarExercicios(q.trim())
        .then((r) => vivo && setAchados(r.slice(0, 20)))
        .catch(() => vivo && setAchados([]));
    }, 200);
    return () => {
      vivo = false;
      window.clearTimeout(t);
    };
  }, [q]);
  if (criando)
    return <FormExercicio nomeInicial={q.trim()} aoSalvar={(e) => onEscolher(e.id, e.nome)} aoCancelar={() => setCriando(false)} />;
  return (
    <div className="sessao__busca">
      <input
        type="search"
        aria-label="Buscar exercício"
        placeholder={trocarDe ? "Buscar outro exercício" : "Buscar exercício (ex.: remada)"}
        // Na troca, os substitutos vêm primeiro: sem foco, o teclado do iPhone não os cobre.
        ref={busca}
        autoFocus={!trocarDe || q !== ""}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onFechar()}
      />
      {trocarDe && q.trim().length < 2 && estado !== "carregando" && !substitutos.length && (
        <p className="mudo sessao__aviso-busca">
          {estado === "erro"
            ? "Não deu para carregar os substitutos: busque abaixo."
            : "Sem substitutos no seu equipamento: busque abaixo."}
        </p>
      )}
      {q.trim().length < 2 &&
        (["movimento", "musculo"] as const).map((tipo) => {
          const lista = substitutos.filter((s) => s.tipo === tipo);
          if (!lista.length) return null;
          const titulo = tipo === "movimento" ? "Mesmo movimento" : "Mesmo músculo";
          return (
            <div key={tipo} className="sessao__substitutos">
              <p className="rotulo px" id={`${uid}-${tipo}`}>
                {titulo}
              </p>
              <ul aria-labelledby={`${uid}-${tipo}`}>
                {lista.map((s) => (
                  <li key={s.id}>
                    <button type="button" onClick={() => onEscolher(s.id, s.nome)}>
                      {s.nome}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      <ul>
        {achados.map((a) => (
          <li key={a.id}>
            <button type="button" onClick={() => onEscolher(a.id, a.nome)}>
              {a.nome}
              {a.meu && <span className="mudo"> · seu</span>}
            </button>
          </li>
        ))}
      </ul>
      {q.trim().length >= 2 && (
        <button type="button" className="sessao__link" onClick={() => setCriando(true)}>
          não achou? criar exercício
        </button>
      )}
      <button type="button" className="sessao__link" onClick={onFechar}>
        cancelar
      </button>
    </div>
  );
}
