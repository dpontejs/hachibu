import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  api,
  mensagemDeErro,
  type ExercicioSessao,
  type ResumoSessao,
  type SessaoTreino as Sessao,
} from "../api";
import { bipe, destravarSom, useTelaAcesa } from "../aviso";
import { ativarPush, estadoPush, type EstadoPush } from "../push";
import { RASCUNHO, abrirRascunho, limparRascunhos } from "../sessaoAberta";

const DESCANSO_MIN = 15;
const DESCANSO_MAX = 600;
/** Teto do aviso por push no servidor: o descanso em andamento não passa dele. */
const DESCANSO_ATUAL_MAX = 900;

/** A primeira série planejada sem ✓ do exercício, ou -1. */
function primeiraLivre(e: ExercicioSessao): number {
  for (let ordem = 0; ordem < e.series_planejadas; ordem++)
    if (!e.feitas.some((f) => f.ordem === ordem)) return ordem;
  return -1;
}

/** A próxima série: do exercício marcado por último (`atual`), senão de um já começado, senão o primeiro que falta. */
function proximaSerie(exercicios: ExercicioSessao[], atual: number | null): { e: ExercicioSessao; ordem: number } | null {
  const faltam = exercicios.filter((e) => primeiraLivre(e) >= 0);
  const e = faltam.find((x) => x.ordem === atual) ?? faltam.find((x) => x.feitas.length > 0) ?? faltam[0];
  return e ? { e, ordem: primeiraLivre(e) } : null;
}

/** O que vem a seguir, para a barra e para a notificação de fim do descanso. */
function textoProxima(exercicios: ExercicioSessao[], atual: number | null): string {
  if (!exercicios.length) return "Acrescente um exercício para começar.";
  const p = proximaSerie(exercicios, atual);
  if (!p) return "Última série feita. Hora de finalizar?";
  if (atual !== null && p.e.ordem !== atual) return `Próximo: ${p.e.nome}`;
  return `${p.e.nome} · série ${p.ordem + 1} de ${p.e.series_planejadas}`;
}

/** Carga digitada: vazio = peso do corpo (null); "32,5" ou "32.5" = 32.5; qualquer outra coisa = inválida. */
export function lerCarga(texto: string): number | null | undefined {
  const t = texto.trim().replace(",", ".");
  if (t === "") return null;
  return /^\d{1,4}(\.\d{1,2})?$/.test(t) ? Number(t) : undefined;
}

const kg = (v: number | null) => (v === null ? "corpo" : String(v).replace(".", ","));
const relogio = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, s) % 60).padStart(2, "0")}`;

/** Valores iniciais de uma linha: o que já foi feito, senão a última vez, senão vazio. */
function inicial(e: ExercicioSessao, ordem: number): { carga: string; reps: string } {
  const feita = e.feitas.find((f) => f.ordem === ordem);
  const texto = (c: number | null) => (c === null ? "" : String(c).replace(".", ","));
  if (feita) return { carga: texto(feita.carga_kg), reps: String(feita.reps) };
  const anterior = e.ultima?.series[ordem] ?? e.ultima?.series.at(-1);
  if (anterior) return { carga: texto(anterior.carga_kg), reps: String(anterior.reps) };
  return { carga: "", reps: String(e.reps_min) };
}

function useRascunho<T>(chave: string, inicial: T) {
  const [valor, setValor] = useState<T>(() => {
    try {
      const salvo = localStorage.getItem(chave);
      return salvo === null ? inicial : (JSON.parse(salvo) as T);
    } catch {
      return inicial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(chave, JSON.stringify(valor));
    } catch {
      // aparelho sem espaço ou em modo privado: segue sem rascunho
    }
  }, [chave, valor]);
  return [valor, setValor] as const;
}

type Substituto = { id: string; nome: string; tipo: "movimento" | "musculo" };

function Buscar({
  onEscolher,
  onFechar,
  trocarDe,
  naSessao = [],
}: {
  onEscolher: (id: string) => void;
  onFechar: () => void;
  /** Exercício que vai ser trocado: mostra os substitutos dele antes da busca. */
  trocarDe?: string;
  /** Ids que já estão na sessão: não aparecem como substitutos. */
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
  const [achados, setAchados] = useState<{ id: string; nome: string; grupo: string }[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) return setAchados([]);
    let vivo = true;
    const t = window.setTimeout(() => {
      api
        .buscarExercicios(q.trim())
        .then((r) => vivo && setAchados(r.slice(0, 12)))
        .catch(() => vivo && setAchados([]));
    }, 200);
    return () => {
      vivo = false;
      window.clearTimeout(t);
    };
  }, [q]);
  return (
    <div className="sessao__busca">
      <input
        type="search"
        aria-label="Buscar exercício"
        placeholder={trocarDe ? "Buscar outro exercício" : "Buscar exercício (ex.: remada)"}
        // Na troca, os substitutos vêm primeiro: sem foco, o teclado do iPhone não os cobre.
        ref={busca}
        autoFocus={!trocarDe}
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
                    <button type="button" onClick={() => onEscolher(s.id)}>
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
            <button type="button" onClick={() => onEscolher(a.id)}>
              {a.nome}
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="sessao__link" onClick={onFechar}>
        cancelar
      </button>
    </div>
  );
}

/** Descanso do exercício: o botão mostra os segundos e abre o ajuste de 5 em 5. */
function DescansoPadrao({ segundos, onMudar }: { segundos: number; onMudar: (s: number) => Promise<boolean> }) {
  const [aberto, setAberto] = useState(false);
  const [valor, setValor] = useState(segundos);
  const mudar = useRef(onMudar);
  mudar.current = onMudar;
  // Espera os toques pararem: vários "+5" viram um salvamento só.
  useEffect(() => {
    if (valor === segundos) return;
    const t = window.setTimeout(() => {
      void mudar.current(valor).then((ok) => {
        if (!ok) setValor(segundos);
      });
    }, 400);
    return () => window.clearTimeout(t);
  }, [valor, segundos]);
  const somar = (n: number) => setValor((v) => Math.min(DESCANSO_MAX, Math.max(DESCANSO_MIN, v + n)));
  return (
    <>
      <button
        type="button"
        className="sessao__padrao"
        aria-expanded={aberto}
        aria-label={`Descanso: ${valor} s. Mudar`}
        onClick={() => setAberto((a) => !a)}
      >
        descanso {valor} s
      </button>
      {aberto && (
        <div className="sessao__ajuste-padrao" role="group" aria-label="Descanso deste exercício">
          <button type="button" aria-label="Menos 5 segundos" onClick={() => somar(-5)}>
            −5 s
          </button>
          {[60, 90, 120].map((s) => (
            <button key={s} type="button" aria-pressed={valor === s} onClick={() => setValor(s)}>
              {s} s
            </button>
          ))}
          <button type="button" aria-label="Mais 5 segundos" onClick={() => somar(5)}>
            +5 s
          </button>
          <p className="mudo">Vale só para o treino de hoje.</p>
        </div>
      )}
    </>
  );
}

function Exercicio({
  e,
  vez,
  rascunho,
  ocupado,
  somenteLeitura,
  onMarcar,
  onDesmarcar,
  onTrocar,
  onDescanso,
  naSessao,
}: {
  e: ExercicioSessao;
  /** A série que vem agora, se for deste exercício. */
  vez: number | null;
  /** Chave do rascunho deste exercício no aparelho. */
  rascunho: string;
  naSessao: string[];
  ocupado: boolean;
  somenteLeitura: boolean;
  onMarcar: (ordem: number, carga: number | null, reps: number) => void;
  onDesmarcar: (ordem: number) => void;
  onTrocar: (exercicioId: string) => void;
  onDescanso: (segundos: number) => Promise<boolean>;
}) {
  const feitasMax = e.feitas.reduce((m, f) => Math.max(m, f.ordem + 1), 0);
  const [extras, setExtras] = useRascunho(`${rascunho}:extras`, 0);
  const linhas = Math.max(e.series_planejadas + extras, feitasMax);
  const [valores, setValores] = useRascunho<Record<number, { carga: string; reps: string; editada?: boolean }>>(
    `${rascunho}:valores`,
    {},
  );
  const [trocando, setTrocando] = useState(false);
  const valor = (ordem: number) => valores[ordem] ?? inicial(e, ordem);
  const feita = (ordem: number) => e.feitas.some((f) => f.ordem === ordem);
  const mudarReps = (ordem: number, reps: string) =>
    setValores((atual) => ({ ...atual, [ordem]: { ...valor(ordem), reps } }));
  /** A carga desce para as séries de baixo que ainda não foram feitas nem editadas à mão. */
  const mudarCarga = (ordem: number, carga: string) =>
    setValores((atual) => {
      const novo = { ...atual, [ordem]: { ...valor(ordem), carga, editada: true } };
      for (let i = ordem + 1; i < linhas; i++)
        if (!feita(i) && !atual[i]?.editada) novo[i] = { ...valor(i), carga };
      return novo;
    });
  /** A série nova começa igual à de cima, que já tem a carga de hoje. */
  const acrescentar = () => {
    if (linhas > 0) setValores((atual) => ({ ...atual, [linhas]: { ...valor(linhas - 1), editada: false } }));
    setExtras((n) => n + 1);
  };

  return (
    <section className="sessao__exercicio" aria-label={e.nome}>
      <header>
        <h2>{e.nome}</h2>
        {!somenteLeitura && (
          <button
            type="button"
            className="sessao__link"
            aria-expanded={trocando}
            onClick={() => setTrocando((t) => !t)}
            disabled={ocupado}
          >
            trocar
          </button>
        )}
      </header>
      <div className="sessao__alvo">
        <p className="mudo sessao__meta">
          Alvo {e.reps_min}–{e.reps_max} reps ·{" "}
          {e.ultima
            ? `última vez: ${e.ultima.data.slice(8, 10)}/${e.ultima.data.slice(5, 7)}${e.ultima.local ? ` · ${e.ultima.local}` : ""}`
            : "primeira vez com este exercício"}
        </p>
        {!somenteLeitura && <DescansoPadrao segundos={e.descanso_s} onMudar={onDescanso} />}
      </div>
      {trocando && e.feitas.length > 0 && (
        <p className="mudo sessao__aviso-busca">
          {e.feitas.length === 1 ? "A série feita fica" : `As ${e.feitas.length} séries feitas ficam`} neste
          exercício; o novo entra logo abaixo
          {e.feitas.length < e.series_planejadas ? ", com as que faltam." : "."}
        </p>
      )}
      {trocando && (
        <Buscar
          trocarDe={e.exercicio_id}
          naSessao={naSessao}
          onFechar={() => setTrocando(false)}
          onEscolher={(id) => {
            setTrocando(false);
            // Com séries feitas, este exercício continua: só as linhas extras somem (o novo entra abaixo).
            if (e.feitas.length) setExtras(0);
            else setValores({});
            onTrocar(id);
          }}
        />
      )}
      <div className="sessao__cabecalho mudo" aria-hidden="true">
        <span>Série</span>
        <span>Anterior</span>
        <span>kg</span>
        <span>Reps</span>
      </div>
      <ol className="sessao__series">
        {Array.from({ length: linhas }, (_, ordem) => {
          const marcada = feita(ordem);
          const v = valor(ordem);
          const anterior = e.ultima?.series[ordem];
          const classe = marcada ? " sessao__serie--feita" : vez === ordem ? " sessao__serie--vez" : "";
          return (
            <li
              key={ordem}
              className={`sessao__serie${classe}`}
              aria-current={vez === ordem ? "step" : undefined}
            >
              <span className="vt sessao__n">{ordem + 1}</span>
              <span className="vt mudo sessao__anterior">
                <span className="so-leitor">Anterior: </span>
                {anterior ? `${kg(anterior.carga_kg)} × ${anterior.reps}` : "—"}
              </span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={`Carga da série ${ordem + 1} (kg)`}
                  aria-invalid={lerCarga(v.carga) === undefined}
                  placeholder="kg"
                  value={v.carga}
                  disabled={marcada || somenteLeitura}
                  onChange={(ev) => mudarCarga(ordem, ev.target.value)}
                />
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  aria-label={`Reps da série ${ordem + 1}`}
                  value={v.reps}
                  disabled={marcada || somenteLeitura}
                  onChange={(ev) => mudarReps(ordem, ev.target.value)}
                />
              {!somenteLeitura && (
                <button
                  type="button"
                  className={marcada ? "sessao__check sessao__check--on" : "sessao__check"}
                  aria-label={marcada ? `Desmarcar série ${ordem + 1}` : `Marcar série ${ordem + 1}`}
                  aria-pressed={marcada}
                  disabled={
                    ocupado ||
                    (!marcada &&
                      (!(Number.isInteger(Number(v.reps)) && Number(v.reps) >= 1) ||
                        lerCarga(v.carga) === undefined))
                  }
                  onClick={() =>
                    marcada ? onDesmarcar(ordem) : onMarcar(ordem, lerCarga(v.carga) ?? null, Number(v.reps))
                  }
                >
                  ✓
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {!somenteLeitura && (
        <button type="button" className="sessao__link" onClick={acrescentar}>
          + série
        </button>
      )}
    </section>
  );
}

/** A sessão de musculação: cada série marcada é salva na hora; dá para fechar o app e continuar depois. */
export default function SessaoTreino() {
  const { id } = useParams();
  const sessaoId = Number(id);
  const navegar = useNavigate();
  const [sessao, setSessao] = useState<Sessao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [locais, setLocais] = useState<string[]>([]);
  const [local, setLocal] = useState("");
  const [descansoFim, setDescansoFim] = useRascunho<number | null>(`${RASCUNHO}${sessaoId}:descanso`, null);
  const [agora, setAgora] = useState(Date.now());
  const [acrescentando, setAcrescentando] = useState(false);
  const [resumo, setResumo] = useState<ResumoSessao | null>(null);
  const [acabou, setAcabou] = useState(false);
  const [push, setPush] = useState<EstadoPush | null>(null);
  const [ativando, setAtivando] = useState(false);
  const chavePush = useRef<string | null>(null);
  // Push do descanso: `descansoId` numera os descansos, `pushPedido` diz se o atual pediu push ao servidor e
  // `canceladoId` guarda o descanso cancelado (pular, finalizar, tela aberta no fim). Um agendamento que
  // responde depois do cancelamento é desfeito na chegada.
  const descansoId = useRef(0);
  // Voltou à tela no meio do descanso: o aviso pode ter sido pedido antes de sair, e pular precisa cancelá-lo.
  const pushPedido = useRef(descansoFim !== null);
  // Exercício da última série marcada: a próxima sai dele enquanto faltar série.
  const [atual, setAtual] = useState<number | null>(null);
  const canceladoId = useRef(0);
  // O app foi para segundo plano durante o descanso: o push já avisou, então a volta não bipa.
  const escondido = useRef(false);
  const fimRef = useRef<number | null>(null);
  fimRef.current = descansoFim;

  useTelaAcesa(sessao !== null && sessao.finalizada_em === null && resumo === null);

  useEffect(() => {
    let vivo = true;
    estadoPush()
      .then(({ estado, chave }) => {
        if (!vivo) return;
        chavePush.current = chave;
        setPush(estado);
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, []);

  const cancelarPush = useCallback(() => {
    if (!pushPedido.current) return;
    pushPedido.current = false;
    canceladoId.current = descansoId.current;
    api.cancelarDescanso().catch(() => {});
  }, []);

  useEffect(() => {
    const mudou = () => {
      if (document.visibilityState === "hidden") escondido.current = true;
      // Voltou antes do fim: a tela aberta é que vai avisar (o push é cancelado perto do fim).
      else if (fimRef.current !== null && fimRef.current > Date.now()) escondido.current = false;
    };
    document.addEventListener("visibilitychange", mudou);
    return () => document.removeEventListener("visibilitychange", mudou);
  }, []);

  // Fim do descanso com a tela aberta: bipa e avisa. O push agendado é cancelado 1 s antes, para não chegar
  // também uma notificação enquanto o aluno olha a tela. (Com o app em segundo plano o JavaScript para e o
  // push segue.) Voltando ao app depois do fim, não bipa atrasado: só limpa.
  useEffect(() => {
    if (!descansoFim) return;
    if (descansoFim - agora <= 1000 && document.visibilityState === "visible") cancelarPush();
    if (agora < descansoFim) return;
    setDescansoFim(null);
    if (!escondido.current && agora - descansoFim < 3000) {
      bipe();
      setAcabou(true);
    }
  }, [agora, descansoFim, cancelarPush]);

  useEffect(() => {
    if (!acabou) return;
    const t = window.setTimeout(() => setAcabou(false), 6000);
    return () => window.clearTimeout(t);
  }, [acabou]);

  useEffect(() => {
    api
      .sessao(sessaoId)
      .then((s) => {
        if (!abrirRascunho(s)) setDescansoFim(null);
        setSessao(s);
        setLocal(s.local ?? "");
      })
      .catch((e) => setErro(mensagemDeErro(e)));
    api
      .locais()
      .then(setLocais)
      .catch(() => {});
  }, [sessaoId]);

  useEffect(() => {
    const t = window.setInterval(() => setAgora(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  // Uma por vez, na ordem dos toques: cada resposta traz a sessão inteira, e uma atrasada apagaria da tela o ✓ da outra.
  const ultimaAcao = useRef<Promise<unknown>>(Promise.resolve());
  const acao = useCallback((fazer: () => Promise<Sessao>) => {
    const executar = async () => {
      setOcupado(true);
      setErro(null);
      try {
        const nova = await fazer();
        setSessao(nova);
        return nova;
      } catch (e) {
        setErro(mensagemDeErro(e));
        return null;
      } finally {
        setOcupado(false);
      }
    };
    const resultado = ultimaAcao.current.then(executar);
    ultimaAcao.current = resultado;
    return resultado;
  }, []);

  if (resumo)
    return (
      <div className="sessao">
        <section className="sessao__resumo" aria-label="Treino concluído">
          <h1 className="rotulo px">TREINO CONCLUIDO</h1>
          <p className="vt sessao__resumo-num">{resumo.duracao_min} min</p>
          <p>
            {resumo.series} séries · {resumo.volume_kg.toLocaleString("pt-BR")} kg de volume
          </p>
          <button type="button" className="botao" onClick={() => navegar("/treino")}>
            VOLTAR AO TREINO
          </button>
        </section>
      </div>
    );

  if (!sessao)
    return erro ? (
      <p className="aviso" role="alert">
        {erro}
      </p>
    ) : (
      <p className="carregando px">CARREGANDO</p>
    );

  const somenteLeitura = sessao.finalizada_em !== null;
  const restante = descansoFim ? Math.round((descansoFim - agora) / 1000) : 0;
  const decorrido = Math.round((agora - new Date(sessao.iniciada_em).getTime()) / 1000);

  const vez = somenteLeitura ? null : proximaSerie(sessao.exercicios, atual);
  const total = sessao.exercicios.reduce((n, e) => n + Math.max(e.series_planejadas, e.feitas.length), 0);
  const feitas = sessao.exercicios.reduce((n, e) => n + e.feitas.length, 0);

  /** Começa (ou recomeça, no ±15 s) o descanso e o aviso por push, que no servidor substitui o anterior. */
  function descansar(segundos: number, corpo: string) {
    setAgora(Date.now());
    setAcabou(false);
    setDescansoFim(Date.now() + segundos * 1000);
    const meu = ++descansoId.current;
    escondido.current = false;
    // Reaberto no meio do descanso, o estado do push ainda pode não ter chegado: o aviso antigo é substituído assim mesmo.
    if (push !== "ativo" && !pushPedido.current) return;
    pushPedido.current = true;
    api
      .agendarDescanso({ segundos, corpo: corpo.slice(0, 120), sessao_id: sessaoId })
      .then((r) => {
        // Pulou ou finalizou antes de o servidor responder: o cancelamento chegou antes do agendamento.
        if (r.agendado && canceladoId.current === meu) api.cancelarDescanso().catch(() => {});
      })
      .catch(() => {});
  }

  function pularDescanso() {
    setDescansoFim(null);
    cancelarPush();
  }

  function ajustarDescanso(delta: number) {
    if (descansoFim === null) return;
    const segundos = Math.round((descansoFim - Date.now()) / 1000) + delta;
    if (segundos <= 0) pularDescanso();
    else descansar(Math.min(segundos, DESCANSO_ATUAL_MAX), textoProxima(sessao!.exercicios, atual));
  }

  async function ligarAviso() {
    if (!chavePush.current) return;
    setAtivando(true);
    try {
      setPush(await ativarPush(chavePush.current));
    } catch {
      setErro("Não consegui ligar o aviso agora. Tente de novo.");
    } finally {
      setAtivando(false);
    }
  }

  async function finalizar() {
    if (feitas === 0 && !window.confirm("Nenhuma série marcada. Finalizar mesmo assim?")) return;
    pularDescanso();
    setOcupado(true);
    try {
      const r = await api.finalizarSessao(sessaoId);
      limparRascunhos();
      setResumo(r);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setOcupado(false);
    }
  }

  async function descartar() {
    if (!window.confirm("Descartar este treino? As séries marcadas serão apagadas.")) return;
    pularDescanso();
    try {
      await api.descartarSessao(sessaoId);
      limparRascunhos();
      navegar("/treino");
    } catch (e) {
      setErro(mensagemDeErro(e));
    }
  }

  return (
    <div className="sessao">
      <header className="sessao__topo">
        <div>
          <span className="rotulo px">{somenteLeitura ? "TREINO" : "EM ANDAMENTO"}</span>
          <h1>{sessao.nome}</h1>
        </div>
        {!somenteLeitura && (
          <span className="vt sessao__tempo" aria-label="Tempo de treino">
            {relogio(decorrido)}
          </span>
        )}
      </header>
      {somenteLeitura && <p className="mudo">Treino finalizado: só leitura.</p>}
      {!somenteLeitura && (
        <div>
          <div className="sessao__progresso" aria-hidden="true">
            {Array.from({ length: total }, (_, i) => (
              <i key={i} className={i < feitas ? "on" : undefined} />
            ))}
          </div>
          <div className="sessao__sub">
            <span className="mudo">
              {feitas} de {total} séries
            </span>
            <Link to="/treino/musculacao" className="sessao__link">
              ver plano
            </Link>
          </div>
        </div>
      )}

      <label className="sessao__local">
        <span className="mudo">Local</span>
        <input
          list="locais-usados"
          disabled={somenteLeitura}
          placeholder="ex.: Smart Fit centro (opcional)"
          value={local}
          maxLength={60}
          onChange={(e) => setLocal(e.target.value)}
          onBlur={() => {
            if ((sessao.local ?? "") !== local.trim())
              void acao(() => api.mudarLocal(sessaoId, local.trim() || null));
          }}
        />
        <datalist id="locais-usados">
          {locais.map((l) => (
            <option key={l} value={l} />
          ))}
        </datalist>
      </label>

      {sessao.exercicios.map((e) => (
        <Exercicio
          key={`${e.ordem}-${e.exercicio_id}`}
          e={e}
          vez={vez?.e.ordem === e.ordem ? vez.ordem : null}
          rascunho={`${RASCUNHO}${sessaoId}:${e.ordem}-${e.exercicio_id}`}
          naSessao={sessao.exercicios.map((x) => x.exercicio_id)}
          ocupado={ocupado}
          somenteLeitura={somenteLeitura}
          onMarcar={(ordem, carga, reps) => {
            destravarSom(); // ainda dentro do toque: o iPhone só libera o som assim
            void acao(() =>
              api.marcarSerie(sessaoId, { ordem_exercicio: e.ordem, ordem, carga_kg: carga, reps }),
            ).then((nova) => {
              if (!nova) return;
              setAtual(e.ordem);
              descansar(e.descanso_s, textoProxima(nova.exercicios, e.ordem));
            });
          }}
          onDesmarcar={(ordem) => void acao(() => api.desmarcarSerie(sessaoId, e.ordem, ordem))}
          onDescanso={async (s) => (await acao(() => api.mudarDescanso(sessaoId, e.ordem, s))) !== null}
          onTrocar={(novo) =>
            void acao(() => api.trocarExercicio(sessaoId, e.ordem, novo)).then((nova) => {
              // A troca pode deslocar as posições: a vez passa para onde o exercício novo ficou.
              if (nova) setAtual(nova.exercicios.find((x) => x.exercicio_id === novo)?.ordem ?? null);
            })
          }
        />
      ))}

      {somenteLeitura ? null : acrescentando ? (
        <Buscar
          onFechar={() => setAcrescentando(false)}
          onEscolher={(novo) => {
            setAcrescentando(false);
            void acao(() => api.acrescentarExercicio(sessaoId, novo));
          }}
        />
      ) : (
        <button type="button" className="sessao__link" onClick={() => setAcrescentando(true)}>
          + exercício
        </button>
      )}

      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}

      {!somenteLeitura && push === "inativo" && (
        <div className="sessao__aviso">
          <button type="button" className="botao-fantasma" onClick={() => void ligarAviso()} disabled={ativando}>
            AVISAR NO FIM DO DESCANSO
          </button>
          <p className="mudo">Uma notificação no fim de cada descanso, mesmo com a tela bloqueada.</p>
        </div>
      )}
      {!somenteLeitura && push === "ativo" && (
        <p className="mudo sessao__aviso">Aviso ligado: notificação no fim de cada descanso.</p>
      )}
      {!somenteLeitura && push === "bloqueado" && (
        <p className="mudo sessao__aviso">
          As notificações do Hachibu estão bloqueadas. Para receber o aviso, libere em Ajustes › Notificações ›
          Hachibu.
        </p>
      )}
      {!somenteLeitura && push === "instalar" && (
        <p className="mudo sessao__aviso">
          Para receber o aviso com a tela bloqueada, adicione o Hachibu à tela inicial (Compartilhar › Adicionar à
          Tela de Início) e abra por lá.
        </p>
      )}

      {somenteLeitura ? (
        <button type="button" className="botao" onClick={() => navegar("/treino")}>
          VOLTAR AO TREINO
        </button>
      ) : (
        <div className="sessao__acoes">
          <button type="button" className="botao" onClick={() => void finalizar()} disabled={ocupado}>
            FINALIZAR
          </button>
          <button type="button" className="sessao__link" onClick={() => void descartar()} disabled={ocupado}>
            descartar treino
          </button>
        </div>
      )}

      {!somenteLeitura && (
        <div className="sessao__barra">
          {descansoFim && restante > 0 ? (
            <div className="sessao__descanso" role="timer" aria-label="Descanso">
              <span className="vt">{relogio(restante)}</span>
              <button type="button" aria-label="Tirar 15 segundos" onClick={() => ajustarDescanso(-15)}>
                −15
              </button>
              <button type="button" aria-label="Somar 15 segundos" onClick={() => ajustarDescanso(15)}>
                +15
              </button>
              <button type="button" onClick={pularDescanso}>
                Pular
              </button>
            </div>
          ) : (
            acabou && (
              <p className="sessao__descanso--fim px" role="status">
                DESCANSO ACABOU
              </p>
            )
          )}
          <p className="sessao__proxima">{textoProxima(sessao.exercicios, atual)}</p>
        </div>
      )}
    </div>
  );
}
