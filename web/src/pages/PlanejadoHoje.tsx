import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, mensagemDeErro, type PlanejadoHoje as Planejado, type RefeicaoPlanejada } from "../api";
import { EVENTO_CARDAPIO, EVENTO_REGISTRO } from "../coach/abrir";
import { decimal } from "../formato";
import { gramasValidas } from "./Comida";

/**
 * O que o cardápio planeja para hoje, na tela Hoje: a próxima refeição ainda não feita e o botão "comi isso",
 * que registra a refeição planejada (com as gramas ajustáveis) num toque. Sem cardápio, não aparece.
 */
export default function PlanejadoHoje({ aoRegistrar }: { aoRegistrar: () => Promise<void> }) {
  const [plano, setPlano] = useState<Planejado | null>(null);

  const carregar = useCallback(() => {
    api
      .planejadoHoje()
      .then((r) => setPlano(r.hoje ?? null))
      .catch(() => {
        /* sem o planejado, a tela Hoje segue com o resto */
      });
  }, []);

  useEffect(() => {
    carregar();
    window.addEventListener(EVENTO_REGISTRO, carregar);
    window.addEventListener(EVENTO_CARDAPIO, carregar);
    return () => {
      window.removeEventListener(EVENTO_REGISTRO, carregar);
      window.removeEventListener(EVENTO_CARDAPIO, carregar);
    };
  }, [carregar]);

  if (!plano) return null;
  const feitas = plano.refeicoes.filter((r) => r.feita).length;
  const proxima = plano.refeicoes.find((r) => !r.feita);

  return (
    <section className="card planejado" aria-labelledby="planejado-titulo">
      <div className="linha">
        <h2 id="planejado-titulo" className="rotulo px">
          PLANEJADO HOJE · DIA {plano.modelo.toUpperCase()}
        </h2>
        <span className="mudo planejado__total">
          <span className="vt">{decimal(plano.kcal)}</span> kcal · <span className="vt">{plano.proteina_g}</span> g
        </span>
      </div>
      <p className="mudo planejado__conta">
        {feitas} de {plano.refeicoes.length} refeições do plano registradas
      </p>
      {proxima ? (
        <Proxima
          key={proxima.nome}
          refeicao={proxima}
          aoRegistrar={async () => {
            await aoRegistrar();
            carregar();
          }}
        />
      ) : (
        <p>Todas as refeições do plano de hoje foram registradas.</p>
      )}
    </section>
  );
}

function Proxima({ refeicao, aoRegistrar }: { refeicao: RefeicaoPlanejada; aoRegistrar: () => Promise<void> }) {
  const [editando, setEditando] = useState(false);
  const [gramas, setGramas] = useState<Record<number, string>>({});
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  function abrir() {
    setGramas(Object.fromEntries(refeicao.itens.map((i) => [i.alimento_id, String(i.gramas)])));
    setErro(null);
    setEditando(true);
  }

  const itens = refeicao.itens.filter((i) => i.alimento_id in gramas);
  const validos = itens.every((i) => gramasValidas(gramas[i.alimento_id]) !== null);

  async function registrar(ev: FormEvent) {
    ev.preventDefault();
    if (!validos || itens.length === 0 || salvando) return;
    setSalvando(true);
    setErro(null);
    try {
      await api.addRefeicaoTaco({
        nome: refeicao.nome,
        itens: itens.map((i) => ({ alimento_id: i.alimento_id, gramas: gramasValidas(gramas[i.alimento_id])! })),
      });
      setEditando(false);
      await aoRegistrar();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="planejado__proxima">
      <div className="linha">
        <h3>{refeicao.nome}</h3>
        <span className="mudo">
          <span className="vt">{decimal(refeicao.kcal)}</span> kcal · <span className="vt">{refeicao.proteina_g}</span> g prot
        </span>
      </div>
      {!editando ? (
        <>
          <ul className="planejado__itens">
            {refeicao.itens.map((i) => (
              <li key={i.alimento_id}>
                {i.nome} · {decimal(i.gramas)} g
              </li>
            ))}
          </ul>
          <button type="button" className="botao" onClick={abrir}>
            COMI ISSO
          </button>
        </>
      ) : (
        <form onSubmit={registrar} className="planejado__edicao" aria-label={`Registrar ${refeicao.nome}`}>
          <p className="mudo">Ajuste as gramas do que comeu de fato.</p>
          <ul className="planejado__itens planejado__itens--edicao">
            {itens.map((i) => (
              <li key={i.alimento_id}>
                <span className="planejado__nome">{i.nome}</span>
                <span className="prato__gramas">
                  <input
                    type="number"
                    inputMode="decimal"
                    min={1}
                    max={2000}
                    aria-label={`gramas de ${i.nome}`}
                    aria-invalid={gramasValidas(gramas[i.alimento_id]) === null}
                    value={gramas[i.alimento_id]}
                    onChange={(e) => setGramas({ ...gramas, [i.alimento_id]: e.target.value })}
                  />
                  <span className="mudo">g</span>
                </span>
                <button
                  type="button"
                  className="botao-fantasma planejado__tirar"
                  aria-label={`tirar ${i.nome}`}
                  onClick={() => {
                    const { [i.alimento_id]: _, ...resto } = gramas;
                    setGramas(resto);
                  }}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          {erro && (
            <p className="aviso" role="alert">
              {erro}
            </p>
          )}
          <div className="planejado__botoes">
            <button type="button" className="botao-fantasma" onClick={() => setEditando(false)} disabled={salvando}>
              Cancelar
            </button>
            <button type="submit" className="botao" disabled={!validos || itens.length === 0 || salvando}>
              {salvando ? "Registrando…" : "Registrar"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
