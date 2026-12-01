import { useCallback, useEffect, useState } from "react";
import { api, mensagemDeErro, type ListaCompras } from "../api";
import { EVENTO_CARDAPIO } from "../coach/abrir";

function diaMes(iso: string): string {
  const [, m, d] = iso.split("-");
  return `${d}/${m}`;
}

/** Do nome no cardápio, só o que difere do item de compra: "Frango, peito, sem pele, grelhado" → "grelhado". */
export function formaNoCardapio(de: string, nome: string): string {
  const doItem = new Set(nome.split(", "));
  const resto = de.split(", ").filter((p) => !doItem.has(p));
  return resto.length ? resto.join(", ") : de;
}

/** Lista de compras da semana, calculada do cardápio. Marcar como comprado vale até a semana virar. */
export default function Compras({ aoVerCardapio }: { aoVerCardapio: () => void }) {
  const [lista, setLista] = useState<ListaCompras | null | undefined>(undefined);
  const [erro, setErro] = useState<string | null>(null);
  const [soFalta, setSoFalta] = useState(false);

  const carregar = useCallback(() => {
    api
      .compras()
      .then((r) => {
        setLista(r.lista);
        setErro(null);
      })
      .catch((e) => setErro(mensagemDeErro(e)));
  }, []);

  useEffect(() => {
    carregar();
    window.addEventListener(EVENTO_CARDAPIO, carregar);
    return () => window.removeEventListener(EVENTO_CARDAPIO, carregar);
  }, [carregar]);

  function trocar(alimentoId: number, comprado: boolean) {
    const aplicar = (valor: boolean) =>
      setLista((atual) =>
        atual
          ? {
              ...atual,
              grupos: atual.grupos.map((g) => ({
                ...g,
                itens: g.itens.map((i) => (i.alimento_id === alimentoId ? { ...i, comprado: valor } : i)),
              })),
            }
          : atual,
      );
    // Otimista: o toque responde na hora. Se o servidor recusar, volta ao que era e avisa.
    aplicar(comprado);
    setErro(null);
    api.marcarCompra(alimentoId, comprado).catch((e) => {
      aplicar(!comprado);
      setErro(mensagemDeErro(e));
    });
  }

  const titulo = <h1 className="comida__titulo">Lista de compras</h1>;
  const aviso = erro && (
    <p className="aviso" role="alert">
      {erro}
    </p>
  );

  if (lista === undefined)
    return (
      <section className="compras" aria-label="Compras">
        {titulo}
        {aviso || <p className="mudo">Carregando…</p>}
      </section>
    );

  if (lista === null)
    return (
      <section className="compras" aria-label="Compras">
        {titulo}
        {aviso}
        <p className="mudo">A lista sai do cardápio da semana. Monte o cardápio com o coach primeiro.</p>
        <button type="button" className="botao-fantasma" onClick={aoVerCardapio}>
          VER CARDÁPIO
        </button>
      </section>
    );

  const itens = lista.grupos.flatMap((g) => g.itens);
  const comprados = itens.filter((i) => i.comprado).length;

  return (
    <section className="compras" aria-label="Compras">
      {titulo}
      <div className="linha compras__topo">
        <p className="mudo">
          Semana de {diaMes(lista.semana)} · {comprados} de {itens.length} comprados
        </p>
        <label className="compras__filtro">
          <input type="checkbox" checked={soFalta} onChange={(e) => setSoFalta(e.target.checked)} />
          <span>Só o que falta</span>
        </label>
      </div>
      {aviso}
      {lista.grupos.map((g) => {
        const visiveis = soFalta ? g.itens.filter((i) => !i.comprado) : g.itens;
        if (visiveis.length === 0) return null;
        return (
          <section key={g.categoria} role="group" aria-label={g.categoria} className="card compras__grupo">
            <h2 className="rotulo px">{g.categoria.toUpperCase()}</h2>
            <ul>
              {visiveis.map((i) => (
                <li key={i.alimento_id}>
                  <label className={`compras__item${i.comprado ? " compras__item--feito" : ""}`}>
                    <input
                      type="checkbox"
                      checked={i.comprado}
                      onChange={(e) => trocar(i.alimento_id, e.target.checked)}
                    />
                    <span className="compras__texto">
                      <span className="compras__nome">{i.nome}</span>
                      {i.de.length > 0 && (
                        <span className="compras__de mudo">
                          no cardápio: {i.de.map((d) => formaNoCardapio(d, i.nome)).join(", ")}
                        </span>
                      )}
                    </span>
                    <span className="compras__qtd vt">{i.quantidade}</span>
                  </label>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <p className="mudo compras__nota">
        Cozidos e grelhados aparecem na forma crua, que é como se compra (pela energia da TACO). Quantidades
        arredondadas para cima.
      </p>
    </section>
  );
}
