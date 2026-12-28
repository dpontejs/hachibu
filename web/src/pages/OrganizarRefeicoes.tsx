import { useEffect, useRef, useState } from "react";
import { api, mensagemDeErro, type Cardapio, type CardapioSalvo } from "../api";
import ValePara from "../components/ValePara";

/** Muda a ordem e o nome das refeições de um dia, tira uma, ou faz o dia igual a outro. Só vale ao salvar. */
export default function OrganizarRefeicoes({
  cardapio: atual,
  dia,
  aoSalvar,
  aoFechar,
}: {
  cardapio: Cardapio;
  dia: number;
  aoSalvar: (r: CardapioSalvo) => void;
  aoFechar: () => void;
}) {
  // O cardápio de quando abriu: se ele mudar no meio, o servidor recusa pela versão.
  const [cardapio] = useState(atual);
  const { modelo, dia: nomeDia } = cardapio.semana[dia];
  const [linhas, setLinhas] = useState(() =>
    cardapio.modelos.find((m) => m.nome === modelo)!.refeicoes.map((r, de) => ({ de, nome: r.nome })),
  );
  const [soNoDia, setSoNoDia] = useState(false);
  // Vazio = organizar este; senão, o dia-modelo que ele passa a usar.
  const [igualA, setIgualA] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const raiz = useRef<HTMLElement>(null);
  useEffect(() => raiz.current?.querySelector("h3")?.focus(), []);
  const outros = cardapio.modelos.filter((m) => m.nome !== modelo);
  const some = cardapio.semana.filter((d) => d.modelo === modelo).length === 1;

  /** A linha muda de lugar e o foco vai com ela, para tocar de novo. */
  const focar = (de: number, botao: string) =>
    requestAnimationFrame(() => {
      const linha = raiz.current?.querySelector(`[data-de="${de}"]`);
      // Chegou à ponta: o botão ao lado, e não o campo, que abriria o teclado.
      (linha?.querySelector<HTMLElement>(`[data-acao="${botao}"]:not(:disabled)`) ?? linha?.querySelector<HTMLElement>("button:not(:disabled)"))?.focus();
    });
  function mover(i: number, d: -1 | 1) {
    setLinhas((ls) => {
      const novas = [...ls];
      [novas[i], novas[i + d]] = [novas[i + d], novas[i]];
      return novas;
    });
    focar(linhas[i].de, d < 0 ? "subir" : "descer");
  }
  function tirar(i: number) {
    setLinhas((ls) => ls.filter((_, j) => j !== i));
    const vizinha = (linhas[i + 1] ?? linhas[i - 1]).de;
    // Sobrou uma só: ela não tem botão ativo.
    if (linhas.length > 2) focar(vizinha, "tirar");
    else raiz.current?.querySelector("h3")?.focus();
  }

  async function salvar() {
    if (salvando) return;
    if (!igualA && linhas.some((l) => !l.nome.trim())) return setErro("Dê um nome a cada refeição.");
    setSalvando(true);
    setErro(null);
    try {
      aoSalvar(
        await (igualA
          ? api.diaIgualA(cardapio.versao, dia, igualA)
          : api.organizarRefeicoes({
              versao_base: cardapio.versao,
              modelo,
              so_no_dia: soNoDia ? dia : null,
              refeicoes: linhas.map((l) => ({ de: l.de, nome: l.nome.trim() })),
            })),
      );
    } catch (e) {
      setErro(mensagemDeErro(e));
      setSalvando(false);
    }
  }

  return (
    <section ref={raiz} className="editar-refeicao" aria-label="Organizar o dia">
      <h3 tabIndex={-1}>Organizar {nomeDia}</h3>
      {outros.length > 0 && (
        <label className="campo">
          <span className="campo__rotulo">O que fazer</span>
          <select value={igualA} onChange={(e) => setIgualA(e.target.value)}>
            <option value="">Mudar as refeições</option>
            {outros.map((m) => (
              <option key={m.nome} value={m.nome}>
                Deixar igual ao dia {m.nome}
              </option>
            ))}
          </select>
        </label>
      )}
      {igualA ? (
        some && (
          <p className="treino__alerta">
            O dia {modelo} só é usado aqui: ao salvar, ele sai do cardápio.
          </p>
        )
      ) : (
        <>
          <ul className="organizar">
            {linhas.map((l, i) => (
              <li key={l.de} data-de={l.de}>
                <input
                  type="text"
                  aria-label={`Nome da refeição ${i + 1}`}
                  maxLength={30}
                  value={l.nome}
                  onChange={(e) => setLinhas((ls) => ls.map((x) => (x.de === l.de ? { ...x, nome: e.target.value } : x)))}
                />
                <div className="editar-dia__acoes">
                  <button type="button" data-acao="subir" aria-label={`Subir ${l.nome}`} disabled={i === 0} onClick={() => mover(i, -1)}>
                    ↑
                  </button>
                  <button
                    type="button"
                    data-acao="descer"
                    aria-label={`Descer ${l.nome}`}
                    disabled={i === linhas.length - 1}
                    onClick={() => mover(i, 1)}
                  >
                    ↓
                  </button>
                  {linhas.length > 1 && (
                    <button type="button" data-acao="tirar" aria-label={`Tirar ${l.nome}`} onClick={() => tirar(i)}>
                      tirar
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <ValePara cardapio={cardapio} dia={dia} soNoDia={soNoDia} aoMudar={setSoNoDia} />
        </>
      )}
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
          {salvando ? "Salvando…" : "Salvar no cardápio"}
        </button>
      </div>
    </section>
  );
}
