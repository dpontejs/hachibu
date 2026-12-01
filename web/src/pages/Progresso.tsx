import { useCallback, useEffect, useRef, useState, type FormEvent, type PointerEvent } from "react";
import { useNavigate } from "react-router";
import { api, mensagemDeErro, type GastoReal, type Pesagem, type ProgressoTreino, type ResumoPeso } from "../api";
import { abrirCoachCom, EVENTO_REGISTRO } from "../coach/abrir";
import { decimal } from "../formato";

/** Cor da série do peso: verde do app escurecido para caber na faixa de luminosidade do fundo escuro
 * (validado com o validador de paleta da skill dataviz contra o card #1b1e27). Os números ficam na cor do texto. */
const COR_PESO = "#34a96a";

/** O gráfico e a lista mostram as mesmas pesagens (a lista é a versão em texto do gráfico). */
const PONTOS_GRAFICO = 16;

const diaMes = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const comSinal = (n: number) => (n > 0 ? `+${decimal(n)}` : n < 0 ? `−${decimal(-n)}` : decimal(0));

export default function Progresso() {
  const [dados, setDados] = useState<ResumoPeso | null>(null);
  const [gasto, setGasto] = useState<GastoReal | null>(null);
  const [treino, setTreino] = useState<ProgressoTreino | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const carregar = useCallback(async () => {
    // O gasto real é um extra: se ele falhar, o peso continua na tela.
    void api
      .gastoReal()
      .then(setGasto)
      .catch(() => setGasto(null));
    void api
      .progressoTreino()
      .then(setTreino)
      .catch(() => setTreino(null));
    try {
      setDados(await api.pesos());
      setErro(null);
    } catch (e) {
      setErro(mensagemDeErro(e));
    }
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);
  // Pesagem registrada pelo coach (painel do desktop): a tela muda junto.
  useEffect(() => {
    const recarregar = () => void carregar();
    window.addEventListener(EVENTO_REGISTRO, recarregar);
    return () => window.removeEventListener(EVENTO_REGISTRO, recarregar);
  }, [carregar]);

  return (
    <div className="progresso">
      <header className="progresso__topo">
        <h1 className="rotulo px">PROGRESSO</h1>
      </header>
      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}
      {dados && <CardPeso dados={dados} aoMudar={carregar} />}
      {gasto && <CardGasto g={gasto} />}
      {treino && <CardForca forca={treino.forca} />}
      {treino && <CardCorrida corrida={treino.corrida} />}
    </div>
  );
}

const kcal = (n: number) => new Intl.NumberFormat("pt-BR").format(Math.round(n));

/** Gasto medido (comida × peso) ao lado do da fórmula. Ajustar a meta é com o coach, com aprovação. */
function CardGasto({ g }: { g: GastoReal }) {
  const navegar = useNavigate();
  return (
    <section className="card progresso__gasto" aria-labelledby="gasto-titulo">
      <h2 id="gasto-titulo" className="rotulo px">
        GASTO REAL
      </h2>
      {g.disponivel && g.gasto_kcal !== undefined ? (
        <>
          <p
            className="progresso__atual"
            role="group"
            aria-label={
              `Gasto real: ${kcal(g.gasto_kcal)} kcal por dia` +
              (g.erro_kcal ? `, mais ou menos ${kcal(g.erro_kcal)} (faixa provável)` : "")
            }
          >
            <span className="vt progresso__numero">{kcal(g.gasto_kcal)}</span>
            <span className="vt mudo"> kcal/dia</span>
            {g.erro_kcal ? (
              <span className="vt mudo progresso__erro" title="faixa provável: diminui com mais pesagens">
                {" "}
                ± {kcal(g.erro_kcal)}
              </span>
            ) : null}
          </p>
          <p className="mudo progresso__variacao">
            Em {g.dias} dias ({g.dias_completos} com refeições completas) você comeu em média{" "}
            <span className="vt">{kcal(g.ingestao_media ?? 0)}</span> kcal
            e o peso variou <span className="vt">{comSinal(g.variacao_semanal_kg ?? 0)}</span> kg/semana. Pela
            fórmula: <span className="vt">{kcal(g.formula_kcal ?? 0)}</span> kcal.
          </p>
          <button
            type="button"
            className="botao"
            onClick={() =>
              abrirCoachCom(
                `Meu gasto real deu ${kcal(g.gasto_kcal ?? 0)} kcal por dia (a fórmula dá ${kcal(g.formula_kcal ?? 0)}). Vale ajustar minha meta?`,
                navegar,
              )
            }
          >
            Ajustar com o coach
          </button>
        </>
      ) : (
        <>
          <p className="mudo progresso__variacao">
            Quanto você gasta de verdade, pelo que comeu e pelo que o peso fez. {g.motivo}
          </p>
          {g.formula_kcal !== undefined && (
            <p className="mudo progresso__variacao">
              Por enquanto vale a estimativa da fórmula: <span className="vt">{kcal(g.formula_kcal)}</span> kcal/dia.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function CardPeso({ dados, aoMudar }: { dados: ResumoPeso; aoMudar: () => Promise<void> }) {
  const [texto, setTexto] = useState("");
  const [erroCampo, setErroCampo] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [atualizando, setAtualizando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const campo = useRef<HTMLInputElement>(null);

  async function registrar(ev: FormEvent) {
    ev.preventDefault();
    const peso = Number(texto.trim().replace(",", "."));
    if (!texto.trim() || !Number.isFinite(peso) || peso < 30 || peso > 250) {
      setErroCampo("Use um peso de 30 a 250 kg (ex.: 78,4).");
      campo.current?.focus();
      return;
    }
    setErroCampo(null);
    setSalvando(true);
    try {
      await api.registrarPeso(Math.round(peso * 10) / 10);
      setTexto("");
      await aoMudar();
    } catch (e) {
      setErroCampo(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  async function atualizarPerfil(peso: number) {
    // Salvar o Perfil recalcula a meta pela fórmula: um ajuste aprovado com o coach não some calado.
    if (
      dados.origem_metas === "coach" &&
      !window.confirm(
        `Suas metas vêm de um ajuste feito com o coach. Atualizar o peso recalcula pela fórmula e esse ajuste deixa de valer. Continuar?`,
      )
    )
      return;
    setAtualizando(true);
    setAviso(null);
    try {
      const atual = await api.getPerfil();
      if (!atual) {
        setAviso("Complete o Perfil antes.");
        return;
      }
      await api.putPerfil({ ...atual.perfil, peso_kg: peso });
      setAviso(
        dados.origem_metas === "profissional"
          ? `Peso do Perfil atualizado para ${decimal(peso)} kg. A meta do seu nutricionista continua valendo.`
          : `Metas recalculadas com ${decimal(peso)} kg.`,
      );
      await aoMudar();
    } catch (e) {
      setAviso(mensagemDeErro(e));
    } finally {
      setAtualizando(false);
    }
  }

  async function apagar(p: Pesagem) {
    if (!window.confirm(`Apagar a pesagem de ${diaMes(p.data)} (${decimal(p.peso_kg)} kg)?`)) return;
    try {
      await api.apagarPeso(p.id);
      await aoMudar();
    } catch (e) {
      setAviso(mensagemDeErro(e));
    }
  }

  const { atual_kg: atual, variacao_semanal_kg: variacao } = dados;
  return (
    <section className="card progresso__peso" aria-labelledby="peso-titulo">
      <h2 id="peso-titulo" className="rotulo px">
        PESO
      </h2>
      {atual === null ? (
        <p className="mudo">
          {dados.ultima_data
            ? `Sua última pesagem foi em ${diaMes(dados.ultima_data)}. Registre a de hoje para ver o peso atual.`
            : "Registre seu peso para acompanhar a tendência. Uma vez por semana, pela manhã, já basta."}
        </p>
      ) : (
        <>
          <p className="progresso__atual" aria-label={`Peso atual: ${decimal(atual)} kg`}>
            <span className="vt progresso__numero">{decimal(atual)}</span>
            <span className="vt mudo"> kg</span>
          </p>
          <p className="mudo progresso__variacao">
            {variacao === null ? (
              "A tendência aparece com 3 pesagens, ou 2 com duas semanas de intervalo."
            ) : (
              <>
                <span className="vt progresso__delta">{comSinal(variacao)}</span> kg/semana nas últimas 8 semanas
              </>
            )}
          </p>
        </>
      )}
      {dados.atualizar_perfil && atual !== null && (
        <div className="progresso__perfil" role="status">
          <p>
            Seu peso está a {decimal(Math.abs(atual - dados.peso_perfil))} kg do peso do Perfil ({decimal(dados.peso_perfil)}{" "}
            kg): as metas foram calculadas com ele.
          </p>
          <button type="button" className="botao" disabled={atualizando} onClick={() => void atualizarPerfil(atual)}>
            {dados.origem_metas === "profissional"
              ? `Atualizar peso do Perfil para ${decimal(atual)} kg`
              : `Atualizar metas com ${decimal(atual)} kg`}
          </button>
        </div>
      )}
      {aviso && <p className="mudo" role="status">{aviso}</p>}
      {dados.pesagens.length >= 2 && <GraficoPeso pesagens={dados.pesagens} />}
      <form className="progresso__form" onSubmit={registrar} noValidate>
        <label className="campo campo--num">
          <span className="campo__rotulo">Peso de hoje</span>
          <span className="campo__caixa">
            <input
              ref={campo}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="78,4"
              value={texto}
              onChange={(e) => {
                setTexto(e.target.value);
                setErroCampo(null);
              }}
              aria-invalid={erroCampo !== null}
              aria-describedby={erroCampo ? "erro-peso" : undefined}
            />
            <span className="campo__unidade vt" aria-hidden="true">
              kg
            </span>
          </span>
          {erroCampo && (
            <span className="campo__erro" id="erro-peso" role="alert">
              {erroCampo}
            </span>
          )}
        </label>
        <button type="submit" className="botao" disabled={salvando}>
          {salvando ? "SALVANDO…" : "REGISTRAR PESO"}
        </button>
      </form>
      {dados.pesagens.length > 0 && (
        <ul className="progresso__lista" aria-label="Pesagens">
          {dados.pesagens.slice(0, PONTOS_GRAFICO).map((p) => (
            <li key={p.id}>
              <span className="vt">{diaMes(p.data)}</span>
              <span className="vt">{decimal(p.peso_kg)} kg</span>
              <button
                type="button"
                className="treino__livre"
                aria-label={`apagar ${decimal(p.peso_kg)} kg de ${diaMes(p.data)}`}
                onClick={() => void apagar(p)}
              >
                apagar
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Linha do peso ao longo do tempo: pontos nas pesagens, toque ou mouse mostra a mais próxima. */
function GraficoPeso({ pesagens }: { pesagens: Pesagem[] }) {
  const pontos = [...pesagens].reverse().slice(-PONTOS_GRAFICO); // as mais recentes, da mais antiga à mais nova
  const [sel, setSel] = useState<number | null>(null);
  const L = 320;
  const A = 120;
  const M = { e: 40, d: 8, c: 12, b: 12 }; // margem esquerda: a escala fica fora da área dos pontos
  const tempo = pontos.map((p) => Date.parse(p.data));
  const t0 = Math.min(...tempo);
  const t1 = Math.max(...tempo);
  const pesos = pontos.map((p) => p.peso_kg);
  const minimo = Math.min(...pesos) - 0.5;
  const maximo = Math.max(...pesos) + 0.5;
  const x = (t: number) => M.e + ((t - t0) / Math.max(t1 - t0, 1)) * (L - M.e - M.d);
  const y = (kg: number) => M.c + ((maximo - kg) / (maximo - minimo)) * (A - M.c - M.b);
  const xs = tempo.map(x);
  const ys = pesos.map(y);
  const caminho = xs.map((px, i) => `${i ? "L" : "M"}${px.toFixed(1)},${ys[i].toFixed(1)}`).join(" ");

  function mover(ev: PointerEvent<SVGSVGElement>) {
    const caixa = ev.currentTarget.getBoundingClientRect();
    const px = ((ev.clientX - caixa.left) / caixa.width) * L;
    let melhor = 0;
    xs.forEach((v, i) => {
      if (Math.abs(v - px) < Math.abs(xs[melhor] - px)) melhor = i;
    });
    setSel(melhor);
  }

  const atual = sel ?? pontos.length - 1;
  return (
    <figure className="progresso__grafico">
      <p className="mudo progresso__leitura">
        {diaMes(pontos[atual].data)} · <span className="vt">{decimal(pontos[atual].peso_kg)} kg</span>
      </p>
      <svg
        viewBox={`0 0 ${L} ${A}`}
        role="img"
        aria-label={`Peso de ${diaMes(pontos[0].data)} a ${diaMes(pontos[pontos.length - 1].data)}: de ${decimal(pesos[0])} para ${decimal(pesos[pesos.length - 1])} kg`}
        onPointerMove={mover}
        onPointerDown={mover}
        onPointerLeave={() => setSel(null)}
      >
        {[...new Set([minimo + 0.5, maximo - 0.5])].map((kg) => (
          <g key={kg}>
            <line x1={M.e} x2={L - M.d} y1={y(kg)} y2={y(kg)} className="progresso__grade" />
            <text x={M.e - 8} y={y(kg) + 4} textAnchor="end" className="progresso__escala">
              {decimal(kg)}
            </text>
          </g>
        ))}
        <line x1={xs[atual]} x2={xs[atual]} y1={M.c} y2={A - M.b} className="progresso__mira" />
        <path d={caminho} fill="none" stroke={COR_PESO} strokeWidth={2} strokeLinejoin="round" />
        {xs.map((px, i) => (
          <circle key={pontos[i].id} cx={px} cy={ys[i]} r={i === atual ? 5 : 4} fill={COR_PESO} stroke="var(--card)" strokeWidth={2} />
        ))}
      </svg>
    </figure>
  );
}

/** "Supino 53,3 → 57 kg ▲": carga estimada para 1 repetição da melhor série, da 1ª à última semana. */
function CardForca({ forca }: { forca: ProgressoTreino["forca"] }) {
  return (
    <section className="card progresso__treino" aria-labelledby="forca-titulo">
      <h2 id="forca-titulo" className="rotulo px">
        FORÇA
      </h2>
      {forca.length === 0 ? (
        <p className="mudo progresso__variacao">
          A evolução aparece depois de 2 semanas com o mesmo exercício registrado.
        </p>
      ) : (
        <>
          <p className="mudo progresso__variacao">
            Carga estimada para 1 repetição, pela melhor série de cada semana (12 semanas).
          </p>
          <ul className="progresso__linhas">
            {forca.map((f) => (
              <li key={f.exercicio_id}>
                <span className="progresso__nome">{f.nome}</span>
                <span className="vt">
                  {decimal(f.inicio)} → {decimal(f.atual)} {f.unidade}
                </span>
                <span className="vt progresso__seta" aria-hidden="true">
                  {f.variacao > 0 ? "▲" : f.variacao < 0 ? "▼" : "="}
                </span>
                <span className="sr-only">{f.variacao > 0 ? "subiu" : f.variacao < 0 ? "caiu" : "igual"}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

const ritmo = (minKm: number) => {
  const total = Math.round(minKm * 60); // em segundos antes de dividir: nunca "6:60"
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}/km`;
};

function CardCorrida({ corrida }: { corrida: ProgressoTreino["corrida"] }) {
  const comCorrida = corrida.semanas.filter((s) => s.corridas > 0);
  const p = corrida.progressao;
  return (
    <section className="card progresso__treino" aria-labelledby="corrida-titulo">
      <h2 id="corrida-titulo" className="rotulo px">
        CORRIDA
      </h2>
      {p && (
        <p className="mudo progresso__variacao">
          {p.concluida
            ? "Progressão de iniciante concluída."
            : `Progressão: semana ${p.semana} de ${corrida.total_semanas_progressao} (${
                p.faltam === 1 ? "falta 1 corrida" : `faltam ${p.faltam} corridas`
              } para a próxima).`}
        </p>
      )}
      {comCorrida.length === 0 ? (
        <p className="mudo progresso__variacao">Nenhuma corrida nas últimas 6 semanas.</p>
      ) : (
        <ul className="progresso__linhas">
          {[...corrida.semanas].reverse().map((s) => (
            <li key={s.semana}>
              <span className="vt mudo">
                <span className="sr-only">semana de </span>
                {diaMes(s.semana)}
              </span>
              <span className="vt">
                {s.corridas} {s.corridas === 1 ? "corrida" : "corridas"} · {s.minutos} min
              </span>
              <span className="vt">{s.ritmo_min_km ? ritmo(s.ritmo_min_km) : "—"}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
