import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { EVENTO_CARDAPIO, EVENTO_REGISTRO } from "../coach/abrir";
import { api, ApiError, mensagemDeErro, type Hoje as DadosHoje, type RefeicaoResumo } from "../api";
import { horaMinuto, litros, rotuloDoDia, rotuloOrigem, saudacao } from "../formato";
import { Barra, Icone } from "../ui";
import PlanejadoHoje from "./PlanejadoHoje";
import SuplementosHoje from "../components/SuplementosHoje";

const GOTAS = 12;

/** Por quanto tempo o "desfazer" da água fica na tela. */
const DESFAZER_MS = 8000;

export function gotasCheias(aguaMl: number, metaMl: number): number {
  if (!metaMl || metaMl <= 0) return 0;
  return Math.max(0, Math.min(GOTAS, Math.round((aguaMl / metaMl) * GOTAS)));
}

export default function Hoje() {
  const [dados, setDados] = useState<DadosHoje | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [bebendo, setBebendo] = useState(false);

  const carregar = useCallback(async () => {
    try {
      setDados(await api.hoje());
      setErro(null);
    } catch (e) {
      setErro(mensagemDeErro(e));
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  // Refeição ou água registradas pelo coach (painel do desktop): o dia mostrado muda junto.
  useEffect(() => {
    const recarregar = () => void carregar();
    window.addEventListener(EVENTO_REGISTRO, recarregar);
    // Dieta importada muda a meta: o topo da tela acompanha.
    window.addEventListener(EVENTO_CARDAPIO, recarregar);
    return () => {
      window.removeEventListener(EVENTO_REGISTRO, recarregar);
      window.removeEventListener(EVENTO_CARDAPIO, recarregar);
    };
  }, [carregar]);

  const [apagando, setApagando] = useState<number | null>(null);
  async function apagar(r: RefeicaoResumo) {
    if (apagando !== null) return;
    if (!window.confirm(`Apagar "${r.nome}" (${Math.round(r.kcal)} kcal) de hoje?`)) return;
    setApagando(r.id);
    setErro(null);
    try {
      await api.apagarRefeicao(r.id);
      await carregar();
      // A refeição sumiu da lista: o foco vai para o título, e não para o fim da página.
      document.getElementById("refeicoes-titulo")?.focus();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setApagando(null);
    }
  }

  /** Último registro de água, para desfazer por alguns segundos. */
  const [ultimoAgua, setUltimoAgua] = useState<{ id: number; ml: number } | null>(null);
  const timerDesfazer = useRef<number | undefined>(undefined);
  const botaoDesfazer = useRef<HTMLButtonElement>(null);
  const botaoOutro = useRef<HTMLButtonElement>(null);
  const campoMl = useRef<HTMLInputElement>(null);
  const [aguaManual, setAguaManual] = useState(false);
  const [mlTexto, setMlTexto] = useState("");
  const [erroMl, setErroMl] = useState<string | null>(null);
  useEffect(() => () => window.clearTimeout(timerDesfazer.current), []);
  // O "desfazer" acabou de aparecer: o foco vai para ele (o botão que o aluno tocou pode ter sumido). Só depois
  // do envio: durante ele o botão está desativado, e o navegador ignora foco em botão desativado.
  const focarDesfazer = useRef(false);
  useEffect(() => {
    if (ultimoAgua && !bebendo && focarDesfazer.current) {
      focarDesfazer.current = false;
      botaoDesfazer.current?.focus();
    }
  }, [ultimoAgua, bebendo]);

  function esconderDesfazer() {
    window.clearTimeout(timerDesfazer.current);
    // Se o foco estava no "desfazer", ele volta para o "outro" em vez de cair no fim da página.
    if (document.activeElement === botaoDesfazer.current) botaoOutro.current?.focus();
    setUltimoAgua(null);
  }

  /** Registra; devolve a mensagem de erro (ou null), para o campo manual mostrá-la junto dele. */
  async function beber(ml: number): Promise<string | null> {
    setBebendo(true);
    try {
      const { id } = await api.addAgua(ml);
      window.clearTimeout(timerDesfazer.current);
      focarDesfazer.current = true;
      setUltimoAgua({ id, ml });
      timerDesfazer.current = window.setTimeout(esconderDesfazer, DESFAZER_MS);
      await carregar();
      return null;
    } catch (e) {
      const msg = mensagemDeErro(e);
      setErro(msg);
      return msg;
    } finally {
      setBebendo(false);
    }
  }

  async function beberManual(ev: FormEvent) {
    ev.preventDefault();
    const texto = mlTexto.trim();
    const ml = Number(texto);
    // Texto e não type="number": vírgula ou decimal ganham mensagem, em vez de um botão travado sem motivo.
    if (!/^\d+$/.test(texto) || ml < 1 || ml > 2000) {
      setErroMl("Use um número inteiro de 1 a 2000 ml.");
      campoMl.current?.focus();
      return;
    }
    setErroMl(null);
    const falha = await beber(ml);
    if (falha) {
      setErroMl(falha); // o valor digitado fica, para tentar de novo
      return;
    }
    setMlTexto("");
    setAguaManual(false);
  }

  async function desfazerAgua() {
    if (!ultimoAgua) return;
    setBebendo(true);
    try {
      await api.desfazerAgua(ultimoAgua.id);
      esconderDesfazer();
      await carregar();
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        esconderDesfazer(); // já não existe (outra aba?): o botão sai e o dia recarrega
        await carregar();
      } else setErro(mensagemDeErro(e));
    } finally {
      setBebendo(false);
    }
  }

  if (!dados) {
    return (
      <div className="hoje">
        {erro ? (
          <p className="aviso" role="alert">
            {erro}
          </p>
        ) : (
          <p className="carregando px">CARREGANDO</p>
        )}
      </div>
    );
  }

  const { metas, consumido } = dados;
  const restantes = Math.round(metas.kcal - consumido.kcal);
  const cheias = gotasCheias(dados.agua_ml, metas.agua_ml);

  return (
    <div className="hoje">
      <header className="hoje__topo">
        <div>
          <div className="rotulo px">{rotuloDoDia(dados.data)}</div>
          <h1 className="hoje__titulo">{saudacao()}</h1>
        </div>
        <div className="hoje__topo-dir">
          <span
            className="streak px"
            title="A sequência de dias no plano chega junto com a gamificação"
          >
            ▲ 0 DIAS
          </span>
          <Link to="/perfil" className="botao-perfil" aria-label="Perfil e metas">
            <Icone nome="perfil" tamanho={14} />
          </Link>
        </div>
      </header>

      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}

      <section className="card card--kcal" aria-labelledby="kcal-titulo">
        <div className="linha">
          <h2 id="kcal-titulo" className="rotulo px">
            KCAL
          </h2>
          <span className="kcal__meta">
            <span className="vt mudo meta-num">meta {metas.kcal}</span>
            <span className="meta-origem" title="De onde veio a meta do dia">
              {rotuloOrigem(metas.origem)}
            </span>
          </span>
        </div>
        <div className="linha kcal__numeros">
          <span className="vt kcal__grande">{Math.round(consumido.kcal)}</span>
          {restantes >= 0 ? (
            <span className="vt kcal__resto">{restantes} restantes</span>
          ) : (
            <span className="vt kcal__resto kcal__resto--acima">{-restantes} acima</span>
          )}
        </div>
        {dados.ajuste && (
          <p className="mudo">
            {dados.ajuste.delta > 0
              ? `Dia mais alto: +${dados.ajuste.delta} kcal. O cardápio não vale hoje.`
              : `−${-dados.ajuste.delta} kcal hoje, para compensar ${new Intl.ListFormat("pt-BR").format(dados.ajuste.dias_altos)}.`}
          </p>
        )}
        <Barra
          valor={consumido.kcal}
          meta={metas.kcal}
          cor="var(--acento)"
          rotulo="Calorias do dia"
          alta
        />
      </section>

      <section className="card card--macros" aria-label="Macronutrientes">
        <Macro nome="PROT" valor={consumido.proteina_g} meta={metas.proteina_g} cor="var(--prot)" />
        <Macro nome="CARB" valor={consumido.carbo_g} meta={metas.carbo_g} cor="var(--carb)" />
        <Macro nome="GORD" valor={consumido.gordura_g} meta={metas.gordura_g} cor="var(--gord)" />
      </section>

      <section className="card card--agua" aria-labelledby="agua-titulo">
        <div className="linha">
          <h2 id="agua-titulo" className="rotulo px">
            AGUA
          </h2>
          <span className="vt valor-num">
            {litros(dados.agua_ml)} / {litros(metas.agua_ml)} L
          </span>
        </div>
        <div
          className="gotas"
          role="img"
          aria-label={`${cheias} de ${GOTAS} gotas: ${litros(dados.agua_ml)} de ${litros(metas.agua_ml)} litros`}
        >
          {Array.from({ length: GOTAS }, (_, i) => (
            <b key={i} className={i < cheias ? "gota gota--cheia" : "gota"} data-gota={i < cheias ? "cheia" : "vazia"} />
          ))}
        </div>
        <div className="agua__botoes">
          <button type="button" className="botao-agua" disabled={bebendo} onClick={() => beber(250)}>
            +250 ml
          </button>
          <button type="button" className="botao-agua" disabled={bebendo} onClick={() => beber(500)}>
            +500 ml
          </button>
          <button
            ref={botaoOutro}
            type="button"
            className="botao-agua"
            aria-expanded={aguaManual}
            disabled={bebendo}
            onClick={() => {
              setAguaManual((a) => !a);
              setErroMl(null);
            }}
          >
            outro
          </button>
        </div>
        {aguaManual && (
          <form className="agua__manual" onSubmit={beberManual} noValidate>
            <label className="campo campo--num">
              <span className="campo__caixa">
                <input
                  ref={campoMl}
                  type="text"
                  aria-label="Quantos ml"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  placeholder="1 a 2000"
                  autoComplete="off"
                  autoFocus
                  value={mlTexto}
                  onChange={(e) => {
                    setMlTexto(e.target.value);
                    setErroMl(null);
                  }}
                  aria-invalid={erroMl !== null}
                  aria-describedby={erroMl ? "erro-agua" : undefined}
                />
                <span className="campo__unidade vt" aria-hidden="true">
                  ml
                </span>
              </span>
              {erroMl && (
                <span className="campo__erro" id="erro-agua" role="alert">
                  {erroMl}
                </span>
              )}
            </label>
            <button type="submit" className="botao-agua" disabled={bebendo || mlTexto === ""}>
              adicionar
            </button>
          </form>
        )}
        <div role="status" className="agua__status">
          {ultimoAgua && (
            <>
              <span className="mudo">+{ultimoAgua.ml} ml registrados</span>
              <button
                ref={botaoDesfazer}
                type="button"
                className="link-acento agua__desfazer"
                aria-label={`desfazer +${ultimoAgua.ml} ml`}
                disabled={bebendo}
                onClick={desfazerAgua}
              >
                desfazer
              </button>
            </>
          )}
        </div>
      </section>

      <SuplementosHoje aoMudar={() => void carregar()} versao={dados.refeicoes.map((r) => r.id).join(",")} />

      <PlanejadoHoje registradas={dados.refeicoes.map((r) => r.id).join(",")} aoRegistrar={carregar} />

      <section className="refeicoes" aria-labelledby="refeicoes-titulo">
        <div className="linha">
          <h2 id="refeicoes-titulo" className="rotulo px" tabIndex={-1}>
            REFEICOES
          </h2>
          <span className="vt mudo meta-num">{dados.refeicoes.length}</span>
        </div>
        {dados.refeicoes.length === 0 ? (
          <p className="refeicoes__vazio">Nada registrado hoje ainda.</p>
        ) : (
          <ul className="refeicoes__lista">
            {dados.refeicoes.map((r) => (
              <Refeicao
                key={r.id}
                r={r}
                apagando={apagando === r.id}
                aoApagar={() => void apagar(r)}
                aoCorrigir={carregar}
              />
            ))}
          </ul>
        )}
      </section>

      <Link to="/comida?aba=diario" className="botao botao--link">
        Registrar refeição
      </Link>
      <AdicionarManual aoSalvar={carregar} />
    </div>
  );
}

function Refeicao({
  r,
  apagando,
  aoApagar,
  aoCorrigir,
}: {
  r: RefeicaoResumo;
  apagando: boolean;
  aoApagar: () => void;
  aoCorrigir: () => Promise<void>;
}) {
  const [aberta, setAberta] = useState(false);
  const [corrigindo, setCorrigindo] = useState(false);
  const itens = r.itens ?? [];
  const linha = (
    <>
      <span className="vt refeicao__hora">{horaMinuto(r.criado_em)}</span>
      <span className="refeicao__nome">{r.nome}</span>
      <span className="vt refeicao__kcal">{Math.round(r.kcal)}</span>
    </>
  );
  const idItens = `refeicao-${r.id}-itens`;
  return (
    <li className={aberta ? "refeicao refeicao--aberta" : "refeicao"}>
      <button
        type="button"
        className="refeicao__abrir"
        aria-expanded={aberta}
        aria-controls={idItens}
        onClick={() => setAberta((a) => !a)}
      >
        {linha}
        <span className="refeicao__seta px" aria-hidden="true">
          {aberta ? "-" : "+"}
        </span>
      </button>
      {aberta && (
        <div id={idItens} className="refeicao__detalhe">
          {itens.length > 0 && (
            <ul className="refeicao__itens">
              {itens.map((i, n) => (
                <li key={n}>
                  <span className="refeicao__item-nome">{i.nome}</span>
                  <span className="vt mudo">{Math.round(i.gramas)} g</span>
                  <span className="vt">{Math.round(i.kcal)}</span>
                </li>
              ))}
            </ul>
          )}
          {corrigindo ? (
            <FormManual atual={r} aoSalvar={aoCorrigir} aoFechar={() => setCorrigindo(false)} />
          ) : itens.length > 0 ? (
            <Link
              to={`/comida?aba=diario&refeicao=${r.id}`}
              className="refeicao__apagar"
              aria-label={`corrigir ${r.nome}`}
            >
              corrigir
            </Link>
          ) : (
            <button
              type="button"
              className="refeicao__apagar"
              aria-label={`corrigir ${r.nome}`}
              onClick={() => setCorrigindo(true)}
            >
              corrigir
            </button>
          )}
          <button
            type="button"
            className="refeicao__apagar"
            onClick={aoApagar}
            disabled={apagando}
            aria-label={`apagar ${r.nome}`}
          >
            {apagando ? "apagando…" : "apagar"}
          </button>
        </div>
      )}
    </li>
  );
}

function Macro({ nome, valor, meta, cor }: { nome: string; valor: number; meta: number; cor: string }) {
  return (
    <div className="macro">
      <div className="linha">
        <span className="rotulo px">{nome}</span>
        <span className="vt valor-num">
          {Math.round(valor)}/{meta}g
        </span>
      </div>
      <Barra valor={valor} meta={meta} cor={cor} rotulo={nome} />
    </div>
  );
}

const VAZIO = { nome: "", kcal: "", proteina_g: "", carbo_g: "", gordura_g: "" };
type CampoRefeicao = keyof typeof VAZIO;

function AdicionarManual({ aoSalvar }: { aoSalvar: () => Promise<void> }) {
  const [aberto, setAberto] = useState(false);
  return aberto ? (
    <FormManual aoSalvar={aoSalvar} aoFechar={() => setAberto(false)} />
  ) : (
    <button type="button" className="adicionar__abrir" onClick={() => setAberto(true)}>
      <span className="px">+</span> só as calorias, sem buscar alimento
    </button>
  );
}

/** Refeição só com os números: registrar uma nova ou corrigir a `atual`. */
function FormManual({
  atual,
  aoSalvar,
  aoFechar,
}: {
  atual?: RefeicaoResumo;
  aoSalvar: () => Promise<void>;
  aoFechar: () => void;
}) {
  const [form, setForm] = useState(() =>
    atual
      ? {
          nome: atual.nome,
          kcal: String(atual.kcal),
          proteina_g: String(atual.proteina_g),
          carbo_g: String(atual.carbo_g),
          gordura_g: String(atual.gordura_g),
        }
      : VAZIO,
  );
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  function mudar(campo: CampoRefeicao, valor: string) {
    setForm((f) => ({ ...f, [campo]: valor }));
  }

  async function enviar(ev: FormEvent) {
    ev.preventDefault();
    setSalvando(true);
    setErro(null);
    setCampos({});
    try {
      const refeicao = {
        nome: form.nome.trim(),
        kcal: Number(form.kcal),
        proteina_g: Number(form.proteina_g || 0),
        carbo_g: Number(form.carbo_g || 0),
        gordura_g: Number(form.gordura_g || 0),
      };
      await (atual ? api.corrigirRefeicao(atual.id, refeicao) : api.addRefeicao(refeicao));
      aoFechar();
      await aoSalvar();
    } catch (e) {
      if (e instanceof ApiError) setCampos(e.campos);
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  const num = (campo: CampoRefeicao, rotulo: string, unidade: string, max: number) => (
    <label className="campo campo--num">
      <span className="campo__rotulo">
        {rotulo} <span className="mudo">{unidade}</span>
      </span>
      <input
        type="number"
        inputMode="decimal"
        min={0}
        max={max}
        step="any"
        required={campo === "kcal"}
        value={form[campo]}
        onChange={(e) => mudar(campo, e.target.value)}
        aria-invalid={campo in campos}
      />
      {campos[campo] && <span className="campo__erro">{campos[campo]}</span>}
    </label>
  );

  return (
    <form className="adicionar" onSubmit={enviar} aria-label={atual ? `Corrigir ${atual.nome}` : "Adicionar refeição manual"}>
      <div className="linha">
        <h2 className="rotulo px">{atual ? "CORRIGIR" : "ADICIONAR MANUAL"}</h2>
        <button type="button" className="link-mudo" onClick={aoFechar}>
          cancelar
        </button>
      </div>
      <label className="campo">
        <span className="campo__rotulo">Nome</span>
        <input
          type="text"
          required
          maxLength={120}
          placeholder="Ex.: arroz, feijão e frango"
          value={form.nome}
          onChange={(e) => mudar("nome", e.target.value)}
          aria-invalid={"nome" in campos}
        />
        {campos.nome && <span className="campo__erro">{campos.nome}</span>}
      </label>
      <div className="adicionar__grade">
        {num("kcal", "Kcal", "", 5000)}
        {num("proteina_g", "Proteína", "g", 500)}
        {num("carbo_g", "Carbo", "g", 500)}
        {num("gordura_g", "Gordura", "g", 500)}
      </div>
      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}
      <button type="submit" className="botao" disabled={salvando}>
        {salvando ? "Salvando…" : atual ? "Salvar correção" : "Registrar"}
      </button>
    </form>
  );
}
