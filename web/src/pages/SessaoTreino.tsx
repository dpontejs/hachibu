import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  api,
  mensagemDeErro,
  type ExercicioSessao,
  type ResumoSessao,
  type SerieFeita,
  type SessaoTreino as Sessao,
  type TipoSerie,
} from "../api";
import { bipe, destravarSom, useTelaAcesa } from "../aviso";
import { FormExercicio } from "../components/MeusExercicios";
import { ativarPush, estadoPush, type EstadoPush } from "../push";
import {
  SEM_MUDANCA,
  TIPOS,
  anteriorDe,
  continua,
  descansoAntesDe,
  deTrabalho,
  gruposDe,
  proximaSerie,
  linhasDoPlano,
  rotuloDe,
  semLinha,
  tiposDe,
  type Linhas,
  textoReserva,
} from "../series";
import { RASCUNHO, abrirRascunho, limparRascunhos } from "../sessaoAberta";

const DESCANSO_MIN = 15;
const DESCANSO_MAX = 600;
/** Teto do aviso por push no servidor: o descanso em andamento não passa dele. */
const DESCANSO_ATUAL_MAX = 900;

type LinhasDe = (e: ExercicioSessao) => Linhas;

/** O que vem a seguir, para a barra e para a notificação de fim do descanso. */
function textoProxima(exercicios: ExercicioSessao[], atual: number | null, linhasDe: LinhasDe): string {
  if (!exercicios.length) return "Acrescente um exercício para começar.";
  const p = proximaSerie(exercicios, atual, linhasDe);
  if (!p) return "Última série feita. Hora de finalizar?";
  const { e, ordem, tipo } = p;
  if (atual !== null && e.ordem !== atual) {
    const noBiset = gruposDe(exercicios).some((g) => g.includes(e) && g.some((x) => x.ordem === atual));
    return `${noBiset && e.ordem > atual ? "Sem descanso" : "Próximo"}: ${e.nome}`;
  }
  if (tipo === "drop") return `${e.nome} · drop, sem descanso`;
  if (tipo === "rest_pause") return `${e.nome} · rest-pause, mesma carga`;
  if (tipo === "aquecimento") return `${e.nome} · aquecimento`;
  const trabalho = tiposDe(e, linhasDe(e)).map((t, i) => (deTrabalho(t) ? i : -1)).filter((i) => i >= 0);
  return `${e.nome} · série ${trabalho.indexOf(ordem) + 1} de ${trabalho.length}`;
}

/** Carga digitada: vazio = peso do corpo (null); "32,5" ou "32.5" = 32.5; qualquer outra coisa = inválida. */
export function lerCarga(texto: string): number | null | undefined {
  const t = texto.trim().replace(",", ".");
  if (t === "") return null;
  return /^\d{1,4}(\.\d{1,2})?$/.test(t) ? Number(t) : undefined;
}

const kg = (v: number | null) => (v === null ? "corpo" : String(v).replace(".", ","));
const relogio = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, s) % 60).padStart(2, "0")}`;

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
    return <FormExercicio nomeInicial={q.trim()} aoSalvar={(e) => onEscolher(e.id)} aoCancelar={() => setCriando(false)} />;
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

const textoCarga = (c: number | null) => (c === null ? "" : String(c).replace(".", ","));
/** Sugestão da queda quando não há uma anterior: 80% da carga de cima, de 0,5 em 0,5 kg. */
const QUEDA = 0.8;
const MOTIVO_SUGESTAO = {
  subir: "Você chegou ao topo em todas as séries. Dá para subir.",
  leve: "Semana leve: alivie um pouco a carga.",
  voltar: "Acabou a semana leve: volte à carga de antes.",
};

/** `editada` e `repsEditadas`: digitadas à mão, não vindas da última vez nem da série de cima. */
type Valor = { carga: string; reps: string; editada?: boolean; repsEditadas?: boolean };
/** O aquecimento e a queda do drop têm carga própria: não passam nem recebem a das outras. */
const cargaPropria = (t: TipoSerie) => t === "aquecimento" || t === "drop";

function Exercicio({
  e,
  vez,
  linhas,
  onLinhas,
  mostrarDescanso,
  rascunho,
  ocupado,
  somenteLeitura,
  onMarcar,
  onDesmarcar,
  onTipo,
  onTirar,
  onTrocar,
  onDescanso,
  naSessao,
}: {
  e: ExercicioSessao;
  /** A série que vem agora, se for deste exercício. */
  vez: number | null;
  linhas: Linhas;
  onLinhas: (l: Linhas) => void;
  /** No biset, só o último exercício tem descanso. */
  mostrarDescanso: boolean;
  /** Chave do rascunho deste exercício no aparelho. */
  rascunho: string;
  naSessao: string[];
  ocupado: boolean;
  somenteLeitura: boolean;
  onMarcar: (ordem: number, carga: number | null, reps: number, tipo: TipoSerie) => void;
  onDesmarcar: (ordem: number) => void;
  /** Troca o tipo de uma série já feita. */
  onTipo: (feita: SerieFeita, tipo: TipoSerie) => void;
  /** Tira a linha; devolve o exercício como ficou, ou null se não deu. */
  onTirar: (ordem: number) => Promise<ExercicioSessao | null>;
  onTrocar: (exercicioId: string) => void;
  onDescanso: (segundos: number) => Promise<boolean>;
}) {
  const tipos = tiposDe(e, linhas);
  const [valores, setValores] = useRascunho<Record<number, Valor>>(`${rascunho}:valores`, {});
  const [trocando, setTrocando] = useState(false);
  const [tipoAberto, setTipoAberto] = useState<number | null>(null);
  const feitaEm = (ordem: number) => e.feitas.find((f) => f.ordem === ordem);

  /** O que a linha mostra: o digitado, senão o feito, senão a série correspondente da última vez. */
  const valor = (ordem: number): Valor => valores[ordem] ?? sugestao(ordem, tipos);
  function sugestao(ordem: number, tipos: TipoSerie[]): Valor {
    const base = feitaEm(ordem) ?? anteriorDe(e, tipos, ordem).igual;
    if (base) return { carga: textoCarga(base.carga_kg), reps: String(base.reps) };
    if (ordem > 0 && continua(tipos[ordem])) {
      const { carga } = valor(ordem - 1);
      const n = lerCarga(carga);
      return {
        carga: n && tipos[ordem] === "drop" ? textoCarga(Math.round(n * QUEDA * 2) / 2) : carga,
        reps: String(e.reps_min),
      };
    }
    const { ultimaDoTipo } = anteriorDe(e, tipos, ordem);
    return { carga: ultimaDoTipo ? textoCarga(ultimaDoTipo.carga_kg) : "", reps: String(ultimaDoTipo?.reps ?? e.reps_min) };
  }
  const mudarReps = (ordem: number, reps: string) =>
    setValores((atual) => ({ ...atual, [ordem]: { ...valor(ordem), reps, repsEditadas: true } }));
  /** A carga desce para as séries de baixo que ainda não foram feitas nem editadas à mão. */
  const mudarCarga = (ordem: number, carga: string) =>
    setValores((atual) => {
      const novo = { ...atual, [ordem]: { ...valor(ordem), carga, editada: true } };
      if (!cargaPropria(tipos[ordem]))
        for (let i = ordem + 1; i < tipos.length; i++)
          if (!cargaPropria(tipos[i]) && !feitaEm(i) && !atual[i]?.editada) novo[i] = { ...valor(i), carga };
      return novo;
    });
  /** A série nova começa igual à de cima, que já tem a carga de hoje; depois de uma queda, vem outra queda. */
  const acrescentar = () => {
    const nova = tipos.length;
    const tipo = nova > 0 && continua(tipos[nova - 1]) ? tipos[nova - 1] : "normal";
    if (nova > 0 && tipo !== "drop") setValores((atual) => ({ ...atual, [nova]: { ...valor(nova - 1), editada: false } }));
    onLinhas({ extras: linhas.extras + 1, tipos: { ...linhas.tipos, [nova]: tipo } });
  };
  // Some quando já há série de trabalho feita (a carga de hoje está decidida) ou quando já foi usada. O que o aluno
  // digitou fica como está.
  const semCarga = tipos
    .map((_, i) => i)
    .filter((i) => !cargaPropria(tipos[i]) && !feitaEm(i) && !valores[i]?.editada);
  const sugerida =
    e.sugestao &&
    !e.feitas.some((f) => !cargaPropria(f.tipo ?? "normal")) &&
    semCarga.some((i) => lerCarga(valor(i).carga) !== e.sugestao!.carga_kg)
      ? e.sugestao
      : null;
  const secao = useRef<HTMLElement>(null);
  /** Subiu a carga: as reps voltam para a base da faixa. */
  const usarSugestao = ({ carga_kg, motivo }: NonNullable<ExercicioSessao["sugestao"]>) => {
    setValores((atual) => {
      const novo = { ...atual };
      for (const i of semCarga) {
        const v = valor(i);
        const naBase = motivo === "subir" && !continua(tipos[i]) && !v.repsEditadas;
        novo[i] = { ...v, carga: textoCarga(carga_kg), ...(naBase && { reps: String(e.reps_min) }) };
      }
      return novo;
    });
    // O botão some: o foco vai para o título, sem abrir o teclado.
    secao.current?.querySelector("h2")?.focus();
  };
  const mudarTipo = (ordem: number, tipo: TipoSerie) => {
    setTipoAberto(null);
    // Também na série já feita: se ela for desmarcada, a linha guarda o tipo.
    onLinhas({ ...linhas, tipos: { ...linhas.tipos, [ordem]: tipo } });
    const feita = feitaEm(ordem);
    if (feita) return onTipo(feita, tipo);
    const v = valor(ordem);
    if (v.editada || (!cargaPropria(tipo) && !cargaPropria(tipos[ordem]))) return;
    // Passou a ter (ou deixou de ter) carga própria: a sugestão muda; o que foi digitado fica.
    // Sem reps digitadas, a linha fica sem rascunho e a queda acompanha a carga de cima.
    if (cargaPropria(tipo) && !v.repsEditadas) return setValores(({ [ordem]: _, ...resto }) => resto);
    const novos = tipos.map((t, i) => (i === ordem ? tipo : t));
    const deCima = novos.slice(0, ordem).map(cargaPropria).lastIndexOf(false);
    const nova = sugestao(ordem, novos);
    setValores((atual) => ({
      ...atual,
      [ordem]: {
        ...nova,
        ...(!cargaPropria(tipo) && deCima >= 0 && { carga: valor(deCima).carga }),
        ...(v.repsEditadas && { reps: v.reps, repsEditadas: true }),
      },
    }));
  };

  async function tirar(ordem: number) {
    if (feitaEm(ordem) && !window.confirm("Tirar esta série? O que você marcou nela será apagado.")) return;
    const ficou = await onTirar(ordem);
    if (!ficou) return;
    setTipoAberto(null);
    // Era do plano: o servidor já conta uma a menos. Senão, era uma das acrescentadas na tela.
    const extras = linhasDoPlano(ficou) < linhasDoPlano(e) ? linhas.extras : Math.max(0, linhas.extras - 1);
    onLinhas({ extras, tipos: semLinha(linhas.tipos, ordem) });
    setValores((atual) => semLinha(atual, ordem));
    secao.current?.querySelector("h2")?.focus();
  }

  return (
    <section ref={secao} className="sessao__exercicio" aria-label={e.nome}>
      <header>
        <h2 tabIndex={-1}>{e.nome}</h2>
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
          Alvo {e.reps_min}–{e.reps_max} reps{e.rir != null && `, ${textoReserva(e.rir, e.tecnica)}`} ·{" "}
          {e.ultima
            ? `última vez: ${e.ultima.data.slice(8, 10)}/${e.ultima.data.slice(5, 7)}${e.ultima.local ? ` · ${e.ultima.local}` : ""}`
            : "primeira vez com este exercício"}
        </p>
        {!somenteLeitura && mostrarDescanso && <DescansoPadrao segundos={e.descanso_s} onMudar={onDescanso} />}
      </div>
      {!somenteLeitura && sugerida && (
        <p className="sessao__sugestao">
          <span>{MOTIVO_SUGESTAO[sugerida.motivo]}</span>
          <button type="button" onClick={() => usarSugestao(sugerida)}>
            usar {kg(sugerida.carga_kg)} kg
          </button>
        </p>
      )}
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
            if (e.feitas.length) onLinhas(SEM_MUDANCA);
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
        {tipos.map((tipo, ordem) => {
          const marcada = feitaEm(ordem) !== undefined;
          const v = valor(ordem);
          const anterior = anteriorDe(e, tipos, ordem).igual;
          const classe = marcada ? " sessao__serie--feita" : vez === ordem ? " sessao__serie--vez" : "";
          return (
            <li key={ordem} className={`sessao__serie${classe}`} aria-current={vez === ordem ? "step" : undefined}>
              <button
                type="button"
                className={`vt sessao__n sessao__n--${tipo}`}
                aria-label={`Tipo da linha ${ordem + 1}: ${TIPOS[tipo].nome}. Mudar ou tirar`}
                aria-expanded={tipoAberto === ordem}
                disabled={somenteLeitura || ocupado}
                onClick={() => setTipoAberto((t) => (t === ordem ? null : ordem))}
              >
                {rotuloDe(tipos, ordem)}
              </button>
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
                    marcada ? onDesmarcar(ordem) : onMarcar(ordem, lerCarga(v.carga) ?? null, Number(v.reps), tipo)
                  }
                >
                  ✓
                </button>
              )}
              {tipoAberto === ordem && (
                <div className="sessao__tipos" role="group" aria-label={`Tipo da linha ${ordem + 1}`}>
                  {(Object.keys(TIPOS) as TipoSerie[]).map((t) => (
                    <button key={t} type="button" aria-pressed={t === tipo} disabled={ocupado} onClick={() => mudarTipo(ordem, t)}>
                      <span className={`vt sessao__n--${t}`} aria-hidden="true">
                        {TIPOS[t].letra}
                      </span>
                      <span>
                        {TIPOS[t].nome} <span className="mudo">{TIPOS[t].explica}</span>
                      </span>
                    </button>
                  ))}
                  {tipos.length > 1 && (
                    <button type="button" className="sessao__tirar" disabled={ocupado} onClick={() => void tirar(ordem)}>
                      <span className="vt" aria-hidden="true">
                        ×
                      </span>
                      <span>
                        Tirar esta série <span className="mudo">só no treino de hoje</span>
                      </span>
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {!somenteLeitura && (
        <button type="button" className="sessao__link" onClick={acrescentar} disabled={ocupado}>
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
  // Linhas a mais e tipos trocados, por exercício: ficam aqui porque decidem a próxima série e o descanso.
  const [linhas, setLinhas] = useRascunho<Record<string, Linhas>>(`${RASCUNHO}${sessaoId}:linhas`, {});
  const chaveDe = (e: ExercicioSessao) => `${e.ordem}-${e.exercicio_id}`;
  const linhasDe = (e: ExercicioSessao) => linhas[chaveDe(e)] ?? SEM_MUDANCA;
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
        if (!abrirRascunho(s)) {
          setDescansoFim(null);
          setLinhas({});
        }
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

  const vez = somenteLeitura ? null : proximaSerie(sessao.exercicios, atual, linhasDe);
  // A barra anda a cada linha; o texto conta só séries de trabalho, como o resumo do fim.
  const todas = sessao.exercicios.flatMap((e) =>
    tiposDe(e, linhasDe(e)).map((tipo, i) => ({ tipo, feita: e.feitas.some((f) => f.ordem === i) })),
  );
  const feitas = todas.filter((l) => l.feita).length;
  const trabalho = todas.filter((l) => deTrabalho(l.tipo));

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
    else descansar(Math.min(segundos, DESCANSO_ATUAL_MAX), textoProxima(sessao!.exercicios, atual, linhasDe));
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
            {todas.map((_, i) => (
              <i key={i} className={i < feitas ? "on" : undefined} />
            ))}
          </div>
          <div className="sessao__sub">
            <span className="mudo">
              {trabalho.filter((l) => l.feita).length} de {trabalho.length} séries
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

      {!somenteLeitura && sessao.exercicios.length > 0 && (
        <p className="mudo sessao__aviso-busca">
          Toque no número da série para marcar aquecimento, drop set ou falha, ou para tirá-la.
        </p>
      )}
      {gruposDe(sessao.exercicios).map((grupo) => {
        const itens = grupo.map((e, i) => (
          <Exercicio
            key={chaveDe(e)}
            e={e}
            vez={vez?.e.ordem === e.ordem ? vez.ordem : null}
            linhas={linhasDe(e)}
            onLinhas={(l) => setLinhas((todas) => ({ ...todas, [chaveDe(e)]: l }))}
            mostrarDescanso={i === grupo.length - 1}
            rascunho={`${RASCUNHO}${sessaoId}:${chaveDe(e)}`}
            naSessao={sessao.exercicios.map((x) => x.exercicio_id)}
            ocupado={ocupado}
            somenteLeitura={somenteLeitura}
            onMarcar={(ordem, carga, reps, tipo) => {
              destravarSom(); // ainda dentro do toque: o iPhone só libera o som assim
              void acao(() =>
                api.marcarSerie(sessaoId, { ordem_exercicio: e.ordem, ordem, carga_kg: carga, reps, tipo }),
              ).then((nova) => {
                if (!nova) return;
                setAtual(e.ordem);
                const segundos = descansoAntesDe(nova.exercicios, e, proximaSerie(nova.exercicios, e.ordem, linhasDe));
                if (segundos > 0) return descansar(segundos, textoProxima(nova.exercicios, e.ordem, linhasDe));
                setAcabou(false);
                pularDescanso();
              });
            }}
            onDesmarcar={(ordem) => void acao(() => api.desmarcarSerie(sessaoId, e.ordem, ordem))}
            onTipo={({ ordem, carga_kg, reps }, tipo) =>
              void acao(() => api.marcarSerie(sessaoId, { ordem_exercicio: e.ordem, ordem, carga_kg, reps, tipo }))
            }
            onTirar={async (ordem) => {
              const nova = await acao(() => api.tirarSerie(sessaoId, e, ordem));
              const ficou = nova?.exercicios.find((x) => x.ordem === e.ordem);
              if (!ficou) return null;
              const esperadas = Object.keys(semLinha(Object.fromEntries(e.feitas.map((f) => [f.ordem, f])), ordem));
              if (ficou.feitas.map((f) => String(f.ordem)).join() === esperadas.join()) return ficou;
              // Havia séries marcadas que esta tela não conhecia (outro aparelho): o servidor não tirou nada.
              setErro("O treino mudou em outro lugar. Confira as séries e tire de novo.");
              return null;
            }}
            onDescanso={async (s) => (await acao(() => api.mudarDescanso(sessaoId, e.ordem, s))) !== null}
            onTrocar={(novo) =>
              void acao(() => api.trocarExercicio(sessaoId, e.ordem, novo)).then((nova) => {
                // A troca pode deslocar as posições: a vez passa para onde o exercício novo ficou.
                if (nova) setAtual(nova.exercicios.find((x) => x.exercicio_id === novo)?.ordem ?? null);
              })
            }
          />
        ));
        if (grupo.length === 1) return itens[0];
        // Quem entrou no lugar de outro não aumenta o grupo.
        const membros = grupo.filter((e) => !e.volta).length;
        const nome = membros <= 2 ? "BISET" : membros === 3 ? "TRISET" : "CIRCUITO";
        return (
          <div key={`grupo-${chaveDe(grupo[0])}`} className="sessao__biset" role="group" aria-label={nome.toLowerCase()}>
            <p className="px">{nome}</p>
            <p className="mudo">Uma série de cada, sem descanso entre elas.</p>
            {itens}
          </div>
        );
      })}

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
          <p className="sessao__proxima">{textoProxima(sessao.exercicios, atual, linhasDe)}</p>
        </div>
      )}
    </div>
  );
}
