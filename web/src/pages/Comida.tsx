import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { api, ApiError, mensagemDeErro, type Alimento, type AlimentoProprio } from "../api";
import { EVENTO_ALIMENTO, abrirCoachPorFoto } from "../coach/abrir";
import { gramasValidas, horaEmBrasilia } from "../formato";
import MeusAlimentos, { FormAlimento, comoNaBusca } from "../components/MeusAlimentos";
import { Icone } from "../ui";
import Cardapio from "./Cardapio";
import Compras from "./Compras";

const ESPERA_MS = 250;
const MAX_ITENS = 30;
const GRAMAS_PADRAO = "100";

/** Nome sugerido pela hora de Brasília. */
export function nomePorHora(h: number): string {
  if (h < 10) return "Café da manhã";
  if (h < 15) return "Almoço";
  if (h < 18) return "Lanche";
  return "Jantar";
}

interface ItemPrato {
  alimento: Alimento;
  gramas: string; // texto do campo; vira número só no envio
}

/** Valor por 100 g × gramas. Gramas inválidas contam como 0 na prévia. */
function proporcional(valor100: number, gramas: string): number {
  const n = Number(gramas);
  return Number.isFinite(n) && n > 0 ? (valor100 * n) / 100 : 0;
}

const NOME_CAMPO: Record<string, string> = {
  nome: "Nome",
  gramas: "Gramas",
  alimento_id: "Alimento",
  itens: "Itens",
};

function Diario({ visivel }: { visivel: boolean }) {
  const navegar = useNavigate();
  const busca = useRef<HTMLInputElement>(null);
  const [termo, setTermo] = useState("");
  const [resultados, setResultados] = useState<Alimento[] | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [erroBusca, setErroBusca] = useState<string | null>(null);
  const [prato, setPrato] = useState<ItemPrato[]>([]);
  const [nome, setNome] = useState(() => nomePorHora(horaEmBrasilia()));
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const titulo = useRef<HTMLHeadingElement>(null);
  // Quem chega pelo "+ Registrar": o botão saiu da tela, e o foco vem para cá (sem abrir o teclado).
  useEffect(() => {
    if (visivel) titulo.current?.focus();
  }, [visivel]);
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
  }, []);

  function adicionar(a: Alimento) {
    setErro(null);
    setAviso(null);
    setPrato((p) => {
      if (p.some((i) => i.alimento.id === a.id) || p.length >= MAX_ITENS) return p;
      return [...p, { alimento: a, gramas: a.porcao_g ? String(a.porcao_g) : GRAMAS_PADRAO }];
    });
    // Limpa a busca para o prato aparecer logo abaixo, e volta o foco para buscar o próximo.
    setTermo("");
    busca.current?.focus();
  }

  function mudarGramas(id: number, gramas: string) {
    setPrato((p) => p.map((i) => (i.alimento.id === id ? { ...i, gramas } : i)));
  }

  function remover(id: number) {
    setAviso(null);
    setPrato((p) => p.filter((i) => i.alimento.id !== id));
  }

  const total = prato.reduce(
    (t, { alimento: a, gramas }) => ({
      kcal: t.kcal + proporcional(a.kcal, gramas),
      proteina_g: t.proteina_g + proporcional(a.proteina_g, gramas),
      carbo_g: t.carbo_g + proporcional(a.carbo_g, gramas),
      gordura_g: t.gordura_g + proporcional(a.gordura_g, gramas),
    }),
    { kcal: 0, proteina_g: 0, carbo_g: 0, gordura_g: 0 },
  );
  const invalidos = prato.filter((i) => gramasValidas(i.gramas) === null).length;
  const podeSalvar = prato.length > 0 && invalidos === 0 && !salvando;

  async function salvar(ev: FormEvent) {
    ev.preventDefault();
    if (!podeSalvar) return;
    setSalvando(true);
    setErro(null);
    try {
      await api.addRefeicaoTaco({
        nome: nome.trim() || nomePorHora(horaEmBrasilia()),
        itens: prato.map((i) => ({ alimento_id: i.alimento.id, gramas: Number(i.gramas) })),
      });
      navegar("/");
    } catch (e) {
      if (e instanceof ApiError && e.status === 422 && e.detail === "alimento_inexistente") {
        setErro("Um alimento do prato não foi encontrado na tabela. Remova e busque de novo.");
      } else if (e instanceof ApiError && e.status === 422 && Object.keys(e.campos).length) {
        setErro(
          Object.entries(e.campos)
            .map(([c, m]) => `${NOME_CAMPO[c] ?? c}: ${m}`)
            .join(" · "),
        );
      } else {
        setErro(mensagemDeErro(e));
      }
      setSalvando(false);
    }
  }

  const noPrato = new Set(prato.map((i) => i.alimento.id));

  return (
    <div className="comida__diario">
      <header className="comida__topo">
        <div className="comida__cabeca">
          <div>
            <h1 className="comida__titulo" ref={titulo} tabIndex={-1}>
              Montar refeição
            </h1>
          </div>
          <button type="button" className="botao-foto" onClick={() => abrirCoachPorFoto(navegar)}>
            <Icone nome="camera" tamanho={16} />
            <span className="px">POR FOTO</span>
          </button>
        </div>
        <p className="mudo comida__intro">
          Busque na TACO, a tabela brasileira de alimentos, e nos seus produtos. Você escolhe as gramas; as calorias
          saem da tabela.
        </p>
      </header>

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
                  disabled={!noPrato.has(a.id) && prato.length >= MAX_ITENS}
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
              titulo.current?.focus();
            }}
            aoSalvar={(a, avisos) => {
              setCadastrando(false);
              adicionar(comoNaBusca(a));
              setAviso([`${a.nome} salvo em Meus alimentos.`, ...avisos.map((x) => `Confira: ${x}.`)].join(" "));
            }}
          />
        ) : (
          <button type="button" className="adicionar__abrir" onClick={() => setCadastrando(true)}>
            Não achou o produto? Cadastrar pelo rótulo
          </button>
        )}
        {aviso && <p role="status">{aviso}</p>}
      </section>

      <form className="prato" onSubmit={salvar} aria-labelledby="prato-titulo">
        <div className="linha">
          <h2 id="prato-titulo" className="rotulo px">
            PRATO
          </h2>
          <span className="vt mudo meta-num">
            {prato.length}/{MAX_ITENS}
          </span>
        </div>

        {prato.length === 0 ? (
          <div className="prato__vazio">
            <div className="prato__blocos" aria-hidden="true">
              {Array.from({ length: 5 }, (_, i) => (
                <i key={i} />
              ))}
            </div>
            <p className="mudo">Prato vazio. Toque num alimento da busca para adicionar.</p>
          </div>
        ) : (
          <ul className="prato__itens">
            {prato.map(({ alimento: a, gramas }) => {
              const invalido = gramasValidas(gramas) === null;
              return (
                <li key={a.id} className="prato__item">
                  <span className="prato__nome">{a.nome}</span>
                  <label className="prato__gramas">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={2000}
                      step="any"
                      aria-label={`Gramas de ${a.nome}`}
                      aria-invalid={invalido}
                      value={gramas}
                      onChange={(e) => mudarGramas(a.id, e.target.value)}
                    />
                    <span className="vt mudo">g</span>
                  </label>
                  <span className="vt prato__kcal">{Math.round(proporcional(a.kcal, gramas))}</span>
                  <button
                    type="button"
                    className="prato__remover"
                    aria-label={`Remover ${a.nome}`}
                    onClick={() => remover(a.id)}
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

        {invalidos > 0 && <p className="campo__erro">Gramas entre 1 e 2000 em cada item.</p>}

        <label className="campo">
          <span className="campo__rotulo">Nome da refeição</span>
          <input type="text" maxLength={120} value={nome} onChange={(e) => setNome(e.target.value)} />
        </label>

        {erro && (
          <p className="aviso" role="alert">
            {erro}
          </p>
        )}

        <button type="submit" className="botao" disabled={!podeSalvar}>
          {salvando ? "Salvando…" : "Salvar refeição"}
        </button>
      </form>
    </div>
  );
}

const ABAS = [
  { id: "cardapio", rotulo: "CARDÁPIO" },
  { id: "compras", rotulo: "COMPRAS" },
  { id: "alimentos", rotulo: "ALIMENTOS" },
] as const;
/** Registrar uma refeição é uma ação, não uma aba: abre pelo botão daqui ou do Hoje (?aba=diario). */
const PAINEIS = [...ABAS.map((a) => a.id), "diario"] as const;
type Painel = (typeof PAINEIS)[number];

/**
 * Tela Comida: o cardápio da semana, a lista de compras, os produtos do aluno e o registro do que comeu fora do
 * cardápio. O painel fica na URL (?aba=compras, ?aba=alimentos, ?aba=diario). Os
 * painéis já abertos ficam montados (o inativo escondido): ir ao Cardápio conferir não apaga o prato em montagem.
 */
export default function Comida() {
  const [busca, setBusca] = useSearchParams();
  const base = useId();
  const abas = useRef<(HTMLButtonElement | null)[]>([]);
  const pedida = busca.get("aba");
  const aba: Painel = PAINEIS.find((p) => p === pedida) ?? "cardapio";
  // Um painel só monta na primeira visita (as Compras não buscam nada para quem só olha o Cardápio).
  const [visitadas, setVisitadas] = useState(() => new Set<string>([aba]));
  if (!visitadas.has(aba)) setVisitadas(new Set(visitadas).add(aba));
  const escolher = (id: Painel) =>
    setBusca(id === "cardapio" ? {} : { aba: id }, { replace: true });

  function teclado(ev: KeyboardEvent<HTMLDivElement>) {
    const atual = Math.max(0, ABAS.findIndex((a) => a.id === aba));
    const destino =
      ev.key === "ArrowRight" ? (atual + 1) % ABAS.length
      : ev.key === "ArrowLeft" ? (atual - 1 + ABAS.length) % ABAS.length
      : ev.key === "Home" ? 0
      : ev.key === "End" ? ABAS.length - 1
      : null;
    if (destino === null) return;
    ev.preventDefault();
    escolher(ABAS[destino].id);
    abas.current[destino]?.focus();
  }

  return (
    <div className="comida">
      <div className="comida__cabeca">
        <div className="rotulo px">COMIDA</div>
        {aba !== "diario" && (
          <button type="button" className="botao-foto" onClick={() => escolher("diario")}>
            <span className="px">+ REGISTRAR</span>
          </button>
        )}
      </div>
      <div className="abas" role="tablist" aria-label="Comida" onKeyDown={teclado}>
        {ABAS.map((a, i) => (
          <button
            key={a.id}
            ref={(el) => {
              abas.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`${base}-${a.id}`}
            aria-selected={aba === a.id}
            aria-controls={`${base}-painel-${a.id}`}
            tabIndex={aba === a.id || (aba === "diario" && i === 0) ? 0 : -1}
            className={`abas__aba px${aba === a.id ? " abas__aba--on" : ""}`}
            onClick={() => escolher(a.id)}
          >
            {a.rotulo}
          </button>
        ))}
      </div>
      {PAINEIS.map((p) => (
        <div
          key={p}
          role={p === "diario" ? "region" : "tabpanel"}
          id={`${base}-painel-${p}`}
          aria-labelledby={p === "diario" ? undefined : `${base}-${p}`}
          aria-label={p === "diario" ? "Registrar refeição" : undefined}
          hidden={aba !== p}
        >
          {visitadas.has(p) &&
            (p === "cardapio" ? (
              <Cardapio />
            ) : p === "compras" ? (
              <Compras aoVerCardapio={() => escolher("cardapio")} />
            ) : p === "alimentos" ? (
              <MeusAlimentos visivel={aba === "alimentos"} />
            ) : (
              <Diario visivel={aba === "diario"} />
            ))}
        </div>
      ))}
    </div>
  );
}
