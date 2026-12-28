import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { api, ApiError, mensagemDeErro } from "../api";
import { abrirCoachPorFoto } from "../coach/abrir";
import { horaEmBrasilia } from "../formato";
import EditorItens, { itemPrato, paraEnvio, type ItemPrato } from "../components/EditorItens";
import MeusAlimentos from "../components/MeusAlimentos";
import { Icone } from "../ui";
import Cardapio from "./Cardapio";
import Compras from "./Compras";

const MAX_ITENS = 30;
const MAX_GRAMAS = 2000;

/** Nome sugerido pela hora de Brasília. */
export function nomePorHora(h: number): string {
  if (h < 10) return "Café da manhã";
  if (h < 15) return "Almoço";
  if (h < 18) return "Lanche";
  return "Jantar";
}

const NOME_CAMPO: Record<string, string> = {
  nome: "Nome",
  gramas: "Gramas",
  alimento_id: "Alimento",
  itens: "Itens",
};

/** Montar uma refeição, ou corrigir a de id `corrigir`. */
function Diario({ visivel, corrigir }: { visivel: boolean; corrigir: number | null }) {
  const navegar = useNavigate();
  const [prato, setPrato] = useState<ItemPrato[]>([]);
  const [nome, setNome] = useState(() => nomePorHora(horaEmBrasilia()));
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [carregando, setCarregando] = useState(corrigir !== null);
  const titulo = useRef<HTMLHeadingElement>(null);
  // Quem chega pelo "+ Registrar": o botão saiu da tela, e o foco vem para cá (sem abrir o teclado).
  useEffect(() => {
    if (visivel) titulo.current?.focus();
  }, [visivel]);

  useEffect(() => {
    if (corrigir === null) return;
    let vivo = true;
    api
      .refeicao(corrigir)
      .then((r) => {
        if (!vivo) return;
        setNome(r.nome);
        setPrato(r.itens.map((i) => itemPrato(i.alimento, i.gramas)));
        setCarregando(false);
      })
      .catch((e) => vivo && setErro(mensagemDeErro(e)));
    return () => {
      vivo = false;
    };
  }, [corrigir]);

  const idForm = useId();
  // Mexer no prato apaga o erro do salvamento anterior.
  const mudarPrato = useCallback((mudar: (p: ItemPrato[]) => ItemPrato[]) => {
    setErro(null);
    setPrato(mudar);
  }, []);
  const itens = paraEnvio(prato, MAX_GRAMAS);
  const podeSalvar = itens !== null && !salvando;

  async function salvar(ev: FormEvent) {
    ev.preventDefault();
    if (!itens || salvando) return;
    setSalvando(true);
    setErro(null);
    const refeicao = { nome: nome.trim() || nomePorHora(horaEmBrasilia()), itens };
    try {
      await (corrigir === null ? api.addRefeicaoTaco(refeicao) : api.corrigirRefeicao(corrigir, refeicao));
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

  const avisoErro = erro && (
    <p className="aviso" role="alert">
      {erro}
    </p>
  );
  return (
    <div className="comida__diario">
      <header className="comida__topo">
        <div className="comida__cabeca">
          <div>
            <h1 className="comida__titulo" ref={titulo} tabIndex={-1}>
              {corrigir === null ? "Montar refeição" : "Corrigir refeição"}
            </h1>
          </div>
          {corrigir !== null && <Link to="/">cancelar</Link>}
          {corrigir === null && (
            <button type="button" className="botao-foto" onClick={() => abrirCoachPorFoto(navegar)}>
              <Icone nome="camera" tamanho={16} />
              <span className="px">POR FOTO</span>
            </button>
          )}
        </div>
        <p className="mudo comida__intro">
          Busque na TACO, a tabela brasileira de alimentos, e nos seus produtos. Você escolhe as gramas; as calorias
          saem da tabela.
        </p>
      </header>
      {carregando ? (
        avisoErro || <p className="mudo">Carregando…</p>
      ) : (
        <EditorItens itens={prato} aoMudar={mudarPrato} maxItens={MAX_ITENS} maxGramas={MAX_GRAMAS} idForm={idForm}>
          <form id={idForm} className="prato__salvar" onSubmit={salvar}>
            <label className="campo">
              <span className="campo__rotulo">Nome da refeição</span>
              <input type="text" maxLength={120} value={nome} onChange={(e) => setNome(e.target.value)} />
            </label>
            {avisoErro}
            <button type="submit" className="botao" disabled={!podeSalvar}>
              {salvando ? "Salvando…" : corrigir === null ? "Salvar refeição" : "Salvar correção"}
            </button>
          </form>
        </EditorItens>
      )}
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
  const pedidaCorrigir = Number(busca.get("refeicao"));
  const corrigir = pedidaCorrigir > 0 ? pedidaCorrigir : null;
  const aba: Painel = PAINEIS.find((p) => p === pedida) ?? "cardapio";
  // Um painel só monta na primeira visita (as Compras não buscam nada para quem só olha o Cardápio).
  const [visitadas, setVisitadas] = useState(() => new Set<string>([aba]));
  if (!visitadas.has(aba)) setVisitadas(new Set(visitadas).add(aba));
  // Com uma correção aberta, o id dela fica na URL: ir a outra aba não a perde.
  const escolher = (id: Painel) =>
    setBusca(
      { ...(id !== "cardapio" && { aba: id }), ...(corrigir !== null && { refeicao: String(corrigir) }) },
      { replace: true },
    );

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
            <span className="px">{corrigir === null ? "+ REGISTRAR" : "VOLTAR À CORREÇÃO"}</span>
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
              // Corrigir outra refeição (ou voltar a registrar) recomeça a tela.
              <Diario key={corrigir ?? "nova"} visivel={aba === "diario"} corrigir={corrigir} />
            ))}
        </div>
      ))}
    </div>
  );
}
