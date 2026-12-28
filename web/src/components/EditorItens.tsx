import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { api, mensagemDeErro, type Alimento, type AlimentoProprio } from "../api";
import { EVENTO_ALIMENTO } from "../coach/abrir";
import { gramasValidas } from "../formato";
import { FormAlimento, comoNaBusca } from "./MeusAlimentos";

const ESPERA_MS = 250;
const GRAMAS_PADRAO = "100";

export interface ItemPrato {
  alimento: Alimento;
  gramas: string; // texto do campo; vira número só no envio
}

/** Valor por 100 g × gramas. Gramas inválidas contam como 0 na prévia. */
function proporcional(valor100: number, gramas: string): number {
  const n = Number(gramas);
  return Number.isFinite(n) && n > 0 ? (valor100 * n) / 100 : 0;
}

export const itemPrato = (alimento: Alimento, gramas: number): ItemPrato => ({ alimento, gramas: String(gramas) });

export const totalDe = (itens: ItemPrato[]) =>
  itens.reduce(
    (t, { alimento: a, gramas }) => ({
      kcal: t.kcal + proporcional(a.kcal, gramas),
      proteina_g: t.proteina_g + proporcional(a.proteina_g, gramas),
      carbo_g: t.carbo_g + proporcional(a.carbo_g, gramas),
      gordura_g: t.gordura_g + proporcional(a.gordura_g, gramas),
    }),
    { kcal: 0, proteina_g: 0, carbo_g: 0, gordura_g: 0 },
  );

/** Os itens no formato da API, ou null se falta item ou há gramas inválidas. */
export function paraEnvio(itens: ItemPrato[], maxGramas: number): { alimento_id: number; gramas: number }[] | null {
  const prontos = itens.map((i) => ({ alimento_id: i.alimento.id, gramas: gramasValidas(i.gramas) ?? Infinity }));
  return prontos.length > 0 && prontos.every((i) => i.gramas <= maxGramas) ? prontos : null;
}

/** Busca de alimentos e a lista de itens com as gramas: registrar ou corrigir uma refeição e editar o cardápio.
 * `children` fica embaixo do total (nome, salvar…). Não vai dentro de um <form>: o cadastro de produto é um. */
export default function EditorItens({
  itens: prato,
  aoMudar: setPrato,
  maxItens,
  maxGramas,
  titulo = "PRATO",
  idForm,
  children,
}: {
  itens: ItemPrato[];
  aoMudar: (mudar: (atual: ItemPrato[]) => ItemPrato[]) => void;
  maxItens: number;
  maxGramas: number;
  titulo?: string;
  /** Id do <form> que salva: Enter num campo de gramas o envia. */
  idForm?: string;
  children?: ReactNode;
}) {
  const busca = useRef<HTMLInputElement>(null);
  const cadastrar = useRef<HTMLButtonElement>(null);
  const idTitulo = useId();
  const [termo, setTermo] = useState("");
  const [resultados, setResultados] = useState<Alimento[] | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [erroBusca, setErroBusca] = useState<string | null>(null);
  const [cadastrando, setCadastrando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);

  const consulta = termo.trim();

  useEffect(() => {
    if (consulta.length < 2) {
      setResultados(null);
      setBuscando(false);
      setErroBusca(null);
      return;
    }
    let vivo = true;
    setBuscando(true);
    const t = window.setTimeout(() => {
      api
        .buscarAlimentos(consulta)
        .then((r) => {
          if (!vivo) return;
          setResultados(r);
          setErroBusca(null);
        })
        .catch((e) => vivo && setErroBusca(mensagemDeErro(e)))
        .finally(() => vivo && setBuscando(false));
    }, ESPERA_MS);
    return () => {
      vivo = false;
      window.clearTimeout(t);
    };
  }, [consulta]);

  // Produto corrigido na aba Alimentos com o prato em montagem: a prévia acompanha o que o servidor vai gravar.
  useEffect(() => {
    const corrigir = (ev: Event) => {
      const novo = comoNaBusca((ev as CustomEvent<AlimentoProprio>).detail);
      setPrato((p) => p.map((i) => (i.alimento.id === novo.id ? { ...i, alimento: novo } : i)));
    };
    window.addEventListener(EVENTO_ALIMENTO, corrigir);
    return () => window.removeEventListener(EVENTO_ALIMENTO, corrigir);
  }, [setPrato]);

  function adicionar(a: Alimento) {
    setAviso(null);
    setPrato((p) => {
      if (p.some((i) => i.alimento.id === a.id) || p.length >= maxItens) return p;
      return [...p, { alimento: a, gramas: a.porcao_g ? String(a.porcao_g) : GRAMAS_PADRAO }];
    });
    // Limpa a busca para o prato aparecer logo abaixo, e volta o foco para buscar o próximo.
    setTermo("");
    busca.current?.focus();
  }

  function mudarGramas(posicao: number, gramas: string) {
    setPrato((p) => p.map((item, i) => (i === posicao ? { ...item, gramas } : item)));
  }

  function remover(posicao: number) {
    setAviso(null);
    setPrato((p) => p.filter((_, i) => i !== posicao));
  }

  const total = totalDe(prato);
  const invalida = (i: ItemPrato) => (gramasValidas(i.gramas) ?? Infinity) > maxGramas;
  const noPrato = new Set(prato.map((i) => i.alimento.id));

  return (
    <>
      <section className="comida__busca" aria-label="Busca de alimentos">
        <label className="busca">
          <span className="busca__lupa px" aria-hidden="true">
            ?
          </span>
          <input
            ref={busca}
            type="search"
            aria-label="Buscar alimento"
            placeholder="arroz, frango, banana…"
            maxLength={60}
            autoComplete="off"
            enterKeyHint="search"
            value={termo}
            onChange={(e) => setTermo(e.target.value)}
          />
          {buscando && <span className="busca__status vt">buscando</span>}
        </label>

        {erroBusca && (
          <p className="aviso" role="alert">
            {erroBusca}
          </p>
        )}

        {resultados && resultados.length === 0 && !buscando && (
          <p className="resultados__vazio">
            Nada com “{consulta}”. Tente uma palavra só, como <span className="vt">frango</span>.
          </p>
        )}

        {resultados && resultados.length > 0 && (
          <ul className="resultados" aria-label="Resultados">
            {resultados.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  className="resultado"
                  onClick={() => adicionar(a)}
                  disabled={!noPrato.has(a.id) && prato.length >= maxItens}
                >
                  <span className="resultado__texto">
                    <span className="resultado__nome">{a.nome}</span>
                    <span className="resultado__cat mudo">{noPrato.has(a.id) ? "já está no prato" : a.categoria}</span>
                  </span>
                  <span className="resultado__kcal">
                    <span className="vt">{Math.round(a.kcal)}</span>
                    <span className="vt mudo">kcal/100 g</span>
                  </span>
                  <span className="resultado__mais px" aria-hidden="true">
                    {noPrato.has(a.id) ? "✓" : "+"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {cadastrando ? (
          <FormAlimento
            aoCancelar={() => {
              setCadastrando(false);
              window.setTimeout(() => cadastrar.current?.focus());
            }}
            aoSalvar={(a, avisos) => {
              setCadastrando(false);
              adicionar(comoNaBusca(a));
              setAviso([`${a.nome} salvo em Meus alimentos.`, ...avisos.map((x) => `Confira: ${x}.`)].join(" "));
            }}
          />
        ) : (
          <button ref={cadastrar} type="button" className="adicionar__abrir" onClick={() => setCadastrando(true)}>
            Não achou o produto? Cadastrar pelo rótulo
          </button>
        )}
        {aviso && <p role="status">{aviso}</p>}
      </section>

      <section className="prato" aria-labelledby={idTitulo}>
        <div className="linha">
          <h2 id={idTitulo} className="rotulo px">
            {titulo}
          </h2>
          <span className="vt mudo meta-num">
            {prato.length}/{maxItens}
          </span>
        </div>

        {prato.length === 0 ? (
          <div className="prato__vazio">
            <div className="prato__blocos" aria-hidden="true">
              {Array.from({ length: 5 }, (_, i) => (
                <i key={i} />
              ))}
            </div>
            <p className="mudo">Nenhum item. Toque num alimento da busca para adicionar.</p>
          </div>
        ) : (
          <ul className="prato__itens">
            {/* Por posição: o mesmo alimento pode aparecer duas vezes numa refeição do cardápio. */}
            {prato.map((item, i) => {
              const { alimento: a, gramas } = item;
              const invalido = invalida(item);
              return (
                <li key={i} className="prato__item">
                  <span className="prato__nome">{a.nome}</span>
                  <label className="prato__gramas">
                    <input
                      type="number"
                      form={idForm}
                      inputMode="numeric"
                      min={1}
                      max={maxGramas}
                      step="any"
                      aria-label={`Gramas de ${a.nome}`}
                      aria-invalid={invalido}
                      value={gramas}
                      onChange={(e) => mudarGramas(i, e.target.value)}
                    />
                    <span className="vt mudo">g</span>
                  </label>
                  <span className="vt prato__kcal">{Math.round(proporcional(a.kcal, gramas))}</span>
                  <button
                    type="button"
                    className="prato__remover"
                    aria-label={`Remover ${a.nome}`}
                    onClick={() => remover(i)}
                  >
                    <span className="px" aria-hidden="true">
                      ×
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <div className="prato__total">
          <div className="prato__total-kcal">
            <span className="rotulo px">TOTAL</span>
            <output className="vt prato__total-num" aria-label="Total do prato">
              {Math.round(total.kcal)}
            </output>
            <span className="vt mudo">kcal</span>
          </div>
          <div className="prato__macros vt">
            <span style={{ color: "var(--prot)" }}>P {Math.round(total.proteina_g)}g</span>
            <span style={{ color: "var(--carb)" }}>C {Math.round(total.carbo_g)}g</span>
            <span style={{ color: "var(--gord)" }}>G {Math.round(total.gordura_g)}g</span>
          </div>
        </div>

        {prato.some(invalida) && <p className="campo__erro">Gramas entre 1 e {maxGramas} em cada item.</p>}

        {children}
      </section>
    </>
  );
}
