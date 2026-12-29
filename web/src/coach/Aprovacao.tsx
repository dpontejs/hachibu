import { useEffect, useId, useState, type CSSProperties } from "react";
import {
  api,
  type AjusteDoDia,
  type ArgsAjusteMetas,
  type ExercicioProprioIn,
  type Metas,
  type PendenciaCoach,
  type SemanaAjuste,
} from "../api";
import { resumoExercicio } from "../components/MeusExercicios";
import { DiasDaSemana } from "../components/SemanaAjustada";

const LINHAS: {
  campo: keyof Omit<ArgsAjusteMetas, "justificativa">;
  rotulo: string;
  nome: string;
  unidade: string;
  cor: string;
}[] = [
  {
    campo: "kcal",
    rotulo: "KCAL",
    nome: "kcal",
    unidade: "",
    cor: "var(--acento)",
  },
  {
    campo: "proteina_g",
    rotulo: "PROT",
    nome: "proteína",
    unidade: "g",
    cor: "var(--prot)",
  },
  {
    campo: "carbo_g",
    rotulo: "CARB",
    nome: "carbo",
    unidade: "g",
    cor: "var(--carb)",
  },
  {
    campo: "gordura_g",
    rotulo: "GORD",
    nome: "gordura",
    unidade: "g",
    cor: "var(--gord)",
  },
];

interface DiaResumo {
  dia: string;
  nome: string;
  itens: string[];
  corrida: string | null;
  cardio?: string | null;
  atividade?: string | null;
}

/** A semana proposta em blocos: um por dia, um exercício por linha, a corrida à parte. */
function Semana({ dias }: { dias: DiaResumo[] }) {
  return (
    <div className="aprovacao__semana">
      {dias.map((d) => (
        <section
          key={d.dia}
          role="group"
          aria-label={d.dia}
          className="aprovacao__dia"
        >
          <h4>
            <span className="px">{d.dia.slice(0, 3).toUpperCase()}</span>{" "}
            {d.nome}
          </h4>
          {(d.itens.length > 0 || d.corrida || d.cardio || d.atividade) && (
            <ul>
              {d.itens.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
              {d.corrida && <li className="aprovacao__corrida">{d.corrida}</li>}
              {d.cardio && <li className="aprovacao__corrida">{d.cardio}</li>}
              {d.atividade && (
                <li className="aprovacao__corrida">{d.atividade}</li>
              )}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

interface ModeloResumo {
  nome: string;
  dias: string[];
  kcal: number;
  proteina_g: number;
  refeicoes: {
    nome: string;
    itens: string[];
    obs?: string | null;
    opcoes?: { nome: string; itens: string[]; kcal: number; proteina_g: number }[];
  }[];
}

const milhar = (n: number) => new Intl.NumberFormat("pt-BR").format(n);

/** O cardápio proposto: um bloco por dia-modelo, uma refeição por linha. */
function Modelos({ modelos }: { modelos: ModeloResumo[] }) {
  return (
    <div className="aprovacao__semana">
      {modelos.map((m) => (
        <section
          key={m.nome}
          role="group"
          aria-label={`dia ${m.nome}`}
          className="aprovacao__dia"
        >
          <h4>
            <span className="px">DIA {m.nome.toUpperCase()}</span>{" "}
            {m.dias.map((d) => d.slice(0, 3)).join(", ")}
          </h4>
          <p className="aprovacao__totais vt">
            {milhar(m.kcal)} kcal · {m.proteina_g} g prot
          </p>
          <ul>
            {m.refeicoes.map((r, i) =>
              (r.opcoes?.length ?? 0) > 1 ? (
                <li key={i}>
                  <strong>{r.nome}:</strong>
                  <ul>
                    {r.opcoes!.map((o, j) => (
                      <li key={j}>
                        {o.nome}: {o.itens.join(" · ")} <span className="mudo">({milhar(o.kcal)} kcal)</span>
                      </li>
                    ))}
                  </ul>
                  {r.obs && <span className="mudo">{r.obs}</span>}
                </li>
              ) : (
                <li key={i}>
                  <strong>{r.nome}:</strong> {r.itens.join(" · ")}
                  {r.obs && <span className="mudo"> ({r.obs})</span>}
                </li>
              ),
            )}
          </ul>
        </section>
      ))}
    </div>
  );
}

interface DivisaoMudou {
  dia: string;
  tipo: "treino_novo" | "ajustes" | "nova" | "sai" | "renomeada";
  nome: string;
  antes: string | null;
  itens: string[];
  mudancas: string[];
}

const ROTULO_TIPO: Record<DivisaoMudou["tipo"], (d: DivisaoMudou) => string> = {
  treino_novo: () => "treino novo",
  nova: () => "divisão nova",
  sai: () => "sai",
  renomeada: () => "renomeada",
  ajustes: (d) => (d.mudancas.length === 1 ? "1 mudança" : `${d.mudancas.length} mudanças`),
};

/** Musculação por divisão (é um rodízio: sem dia da semana), um bloco fechado por divisão; corrida e
 * atividades, que são presas ao dia, numa lista por dia. */
function PlanoPorDivisao({ divisoes, aerobico }: { divisoes: DivisaoMudou[]; aerobico: string[] }) {
  return (
    <>
      <p className="mudo aprovacao__meta">
        {divisoes.length === 0
          ? "Só a corrida e as atividades mudam"
          : `${divisoes.length === 1 ? "1 divisão muda" : `${divisoes.length} divisões mudam`}${
              aerobico.length > 0 ? " · corrida e atividades também" : ""
            }`}
      </p>
      {divisoes.length > 0 && (
        <>
          <p className="rotulo px">DIVISÕES</p>
          <ul className="aprovacao__divisoes" aria-label="Divisões">
            {divisoes.map((d) => (
              <li key={`${d.tipo}-${d.dia}`}>
                <details>
                  <summary>
                    <span>{d.antes ? `${d.antes} → ${d.nome}` : d.nome}</span>{" "}
                    <span className="aprovacao__tag px">{ROTULO_TIPO[d.tipo](d)}</span>
                  </summary>
                  {d.tipo === "sai" ? (
                    <p className="mudo">Sai do rodízio.</p>
                  ) : d.tipo === "renomeada" ? (
                    <p className="mudo">Os mesmos exercícios, com outro nome.</p>
                  ) : (
                    <ul>
                      {(d.tipo === "ajustes" ? d.mudancas : d.itens).map((linha, i) => (
                        <li key={i}>{linha}</li>
                      ))}
                    </ul>
                  )}
                </details>
              </li>
            ))}
          </ul>
        </>
      )}
      {aerobico.length > 0 && (
        <>
          <p className="rotulo px">CORRIDA E ATIVIDADES</p>
          <ul className="aprovacao__mudancas" aria-label="Corrida e atividades">
            {aerobico.map((linha, i) => (
              <li key={i}>{linha}</li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function numero(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** O que entra fora do cardápio, as porções que mudam hoje e se o dia passa da meta. */
function PorcoesDeHoje({ ajuste }: { ajuste: AjusteDoDia }) {
  const { eventos, mudancas, meta, total, passa } = ajuste;
  return (
    <div className="aprovacao__semana">
      {eventos.map((e) => (
        <p key={e.nome}>
          <strong>{e.nome}</strong>: cerca de {milhar(Math.round(e.kcal))} kcal (estimativa),{" "}
          {e.no_lugar_de ? `no lugar de ${e.no_lugar_de}` : "além das refeições"}.
        </p>
      ))}
      {mudancas.map((m, i) => (
        <section key={i} className="aprovacao__dia">
          <h4>
            {m.nome}{" "}
            <span className="vt mudo">
              {milhar(m.kcal_antes)} → {milhar(m.kcal_depois)} kcal
            </span>
          </h4>
          <ul>
            {m.itens.map((item, j) => (
              <li key={j}>
                {item.nome}: {milhar(item.antes)} → {milhar(item.depois)} g
              </li>
            ))}
          </ul>
        </section>
      ))}
      {mudancas.length === 0 && <p>As outras refeições de hoje ficam como estão.</p>}
      {passa > 0 ? (
        <p className="aviso">
          Você vai passar cerca de {milhar(passa)} kcal da meta de hoje ({milhar(total)} de {milhar(meta)}).
        </p>
      ) : (
        <p className="mudo aprovacao__meta">
          O dia fica em {milhar(total)} de {milhar(meta)} kcal.
        </p>
      )}
      <p className="mudo aprovacao__meta">Só hoje. O cardápio e os outros dias não mudam.</p>
    </div>
  );
}

/**
 * Card de aprovação de uma ação que o coach quer fazer (ajustar a meta, propor o plano de treino).
 * Nada muda no plano até o aluno tocar em Aprovar.
 */
export default function Aprovacao({
  pendente,
  decidindo,
  onDecidir,
}: {
  pendente: PendenciaCoach;
  decidindo: boolean;
  onDecidir: (aprovar: boolean, motivo?: string) => void;
}) {
  const titulo = useId();
  const [metas, setMetas] = useState<Metas | null>(null);
  const [recusando, setRecusando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const ajuste = pendente.ferramenta === "ajustar_metas";
  const perfilTreino = pendente.ferramenta === "ajustar_perfil_treino";
  const planoImportado = pendente.ferramenta === "importar_plano";
  const plano = pendente.ferramenta === "propor_plano" || planoImportado;
  const importado = pendente.ferramenta === "importar_cardapio";
  const alteraDieta =
    pendente.ferramenta === "propor_cardapio" &&
    pendente.args.origem === "profissional";
  const cardapio = pendente.ferramenta === "propor_cardapio" || importado;
  const avisos = Array.isArray(pendente.args.avisos)
    ? pendente.args.avisos.filter((a): a is string => typeof a === "string")
    : [];
  const semanaAjustada = pendente.ferramenta === "propor_semana";
  const ajusteDoDia =
    pendente.ferramenta === "propor_ajuste_do_dia" ? (pendente.args as unknown as AjusteDoDia) : null;
  const treinoDoDia = pendente.ferramenta === "propor_treino_do_dia";
  const ciclo = pendente.ferramenta === "propor_ciclo";
  const exercicios =
    pendente.ferramenta === "propor_exercicios" ? (pendente.args.exercicios as ExercicioProprioIn[]) : null;
  const itensTreino = Array.isArray(pendente.args.itens)
    ? pendente.args.itens.filter((i): i is string => typeof i === "string")
    : [];
  const modelos = Array.isArray(pendente.args.modelos)
    ? (pendente.args.modelos as ModeloResumo[])
    : [];
  const metaCardapio = pendente.args.meta as
    { kcal?: number; proteina_g?: number } | undefined;
  const metaKcal = pendente.args.meta_kcal as { antes: number; depois: number } | undefined;
  const metaNova = pendente.args.meta_nova as
    { kcal: number; proteina_g: number } | null | undefined;
  const mudancas = Array.isArray(pendente.args.mudancas)
    ? pendente.args.mudancas.filter((m): m is string => typeof m === "string")
    : [];
  const semana = Array.isArray(pendente.args.semana)
    ? (pendente.args.semana as DiaResumo[])
    : [];
  const divisoes = Array.isArray(pendente.args.divisoes) ? (pendente.args.divisoes as DivisaoMudou[]) : null;
  const aerobico = Array.isArray(pendente.args.aerobico)
    ? pendente.args.aerobico.filter((a): a is string => typeof a === "string")
    : [];

  useEffect(() => {
    if (!ajuste) return;
    let vivo = true;
    api
      .hoje()
      .then((h) => vivo && setMetas(h.ajuste?.metas_normais ?? h.metas))
      .catch(() => {
        /* sem a meta atual o card mostra só a proposta */
      });
    return () => {
      vivo = false;
    };
  }, [ajuste]);

  const args = pendente.args;
  const justificativa =
    typeof args.justificativa === "string" ? args.justificativa : null;
  const linhas = ajuste
    ? LINHAS.filter((l) => numero(args[l.campo]) !== null)
    : [];

  return (
    <section className="aprovacao" role="region" aria-labelledby={titulo}>
      <header className="aprovacao__topo">
        <span className="aprovacao__sinal" aria-hidden="true" />
        <h3 id={titulo} className="rotulo px">
          {ajuste
            ? "PEDIDO DE AJUSTE"
            : perfilTreino
              ? "PERFIL DE TREINO"
            : planoImportado
              ? "PLANO IMPORTADO"
              : plano
              ? "PROPOSTA DE PLANO"
              : importado
                ? "DIETA DO PROFISSIONAL"
                : alteraDieta
                  ? "ALTERAÇÃO NA DIETA DO PROFISSIONAL"
                  : cardapio
                    ? "PROPOSTA DE CARDÁPIO"
                    : semanaAjustada
                      ? Array.isArray(pendente.args.dias) && pendente.args.dias.some((d) => d.delta > 0)
                        ? "DIAS EM QUE VOCÊ VAI COMER MAIS"
                        : "SEMANA VOLTA AO NORMAL"
                    : ajusteDoDia
                      ? "AJUSTE DE HOJE"
                    : ciclo
                      ? "CICLO DE TREINO"
                    : exercicios
                      ? "EXERCÍCIOS NOVOS"
                    : treinoDoDia
                      ? "TREINO DE HOJE"
                      : "PEDIDO DO COACH"}
        </h3>
      </header>

      {linhas.length > 0 ? (
        <dl className="aprovacao__metas">
          {linhas.map((l) => {
            const nova = numero(args[l.campo])!;
            const atual = metas ? numero(metas[l.campo]) : null;
            const delta = atual !== null ? Math.round(nova - atual) : null;
            return (
              <div
                key={l.campo}
                className="aprovacao__linha"
                style={{ "--c": l.cor } as CSSProperties}
              >
                <dt className="px aprovacao__rotulo">{l.rotulo}</dt>
                <dd
                  className="vt aprovacao__atual"
                  aria-label={`${l.nome} atual`}
                >
                  {atual !== null ? `${Math.round(atual)}${l.unidade}` : "…"}
                </dd>
                <dd className="px aprovacao__seta" aria-hidden="true">
                  &gt;
                </dd>
                <dd
                  className="vt aprovacao__nova"
                  aria-label={`${l.nome} proposta`}
                >
                  {Math.round(nova)}
                  {l.unidade}
                </dd>
                <dd className="vt aprovacao__delta" aria-hidden="true">
                  {delta === null || delta === 0
                    ? ""
                    : delta > 0
                      ? `+${delta}`
                      : `−${Math.abs(delta)}`}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : (perfilTreino || ciclo) && mudancas.length > 0 ? (
        <ul className="aprovacao__mudancas" aria-label="Mudanças">
          {mudancas.map((m, i) => (
            <li key={i}>{m}</li>
          ))}
        </ul>
      ) : plano && divisoes !== null && (divisoes.length > 0 || aerobico.length > 0) ? (
        <>
          <PlanoPorDivisao divisoes={divisoes} aerobico={aerobico} />
          {semana.length > 0 && (
            <details className="aprovacao__inteira">
              <summary>Ver a semana inteira</summary>
              <Semana dias={semana} />
            </details>
          )}
        </>
      ) : plano && mudancas.length > 0 ? (
        <>
          <p className="rotulo px">O QUE MUDA</p>
          <ul className="aprovacao__mudancas" aria-label="Mudanças">
            {mudancas.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
          {semana.length > 0 && (
            <details className="aprovacao__inteira">
              <summary>Ver a semana inteira</summary>
              <Semana dias={semana} />
            </details>
          )}
        </>
      ) : plano && semana.length > 0 ? (
        <Semana dias={semana} />
      ) : semanaAjustada && Array.isArray(args.dias) ? (
        <DiasDaSemana semana={args as unknown as Pick<SemanaAjuste, "dias" | "saldo">} />
      ) : ajusteDoDia ? (
        <PorcoesDeHoje ajuste={ajusteDoDia} />
      ) : exercicios ? (
        <ul className="aprovacao__mudancas" aria-label="Exercícios">
          {exercicios.map((e) => (
            <li key={e.nome}>
              {e.nome} <span className="mudo">({resumoExercicio(e)})</span>
            </li>
          ))}
        </ul>
      ) : treinoDoDia && itensTreino.length > 0 ? (
        <div className="aprovacao__semana">
          <section className="aprovacao__dia">
            <h4>
              {String(pendente.args.nome ?? "")}{" "}
              {numero(pendente.args.minutos) !== null && (
                <span className="vt mudo">
                  ~{numero(pendente.args.minutos)} min
                </span>
              )}
            </h4>
            <ul>
              {itensTreino.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </section>
          <p className="mudo aprovacao__meta">
            Só hoje, no lugar do{" "}
            {String(pendente.args.base ?? "treino da fila")}. O plano não muda.
          </p>
        </div>
      ) : cardapio && modelos.length > 0 ? (
        <>
          {importado && (
            <p className="mudo aprovacao__meta">
              Vale como foi prescrita: sem a trava da meta do app.
            </p>
          )}
          {alteraDieta && (
            <p className="mudo aprovacao__meta">
              A mudança é sua, sobre a dieta do profissional (sem a trava da
              meta).
            </p>
          )}
          {metaNova ? (
            <p className="aprovacao__meta">
              A meta do app passa a ser a da dieta: {milhar(metaNova.kcal)} kcal · {metaNova.proteina_g} g de
              proteína{metaCardapio?.kcal !== undefined && ` (hoje: ${milhar(metaCardapio.kcal)} kcal)`}.
            </p>
          ) : (
            metaCardapio?.kcal !== undefined && (
              <p className="mudo aprovacao__meta">
                Meta do app: {milhar(metaCardapio.kcal)} kcal · {metaCardapio.proteina_g} g de proteína
              </p>
            )
          )}
          {avisos.length > 0 && (
            <div className="treino__alerta" role="note">
              <p>Confira antes de aprovar:</p>
              <ul>
                {avisos.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            </div>
          )}
          <Modelos modelos={modelos} />
        </>
      ) : (
        <p className="aprovacao__descricao">{pendente.descricao}</p>
      )}

      {plano && metaKcal && (
        <p className="aprovacao__meta">
          Meta de calorias do dia: {milhar(metaKcal.antes)} → {milhar(metaKcal.depois)} kcal
        </p>
      )}

      {plano && avisos.length > 0 && (
        <div className="treino__alerta" role="note">
          <p>Foge do seu perfil, confira antes de aprovar:</p>
          <ul>
            {avisos.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </div>
      )}

      {justificativa && (
        <blockquote className="aprovacao__porque">{justificativa}</blockquote>
      )}

      {recusando ? (
        <div className="aprovacao__recusa">
          <label className="campo">
            <span className="campo__rotulo">
              Motivo da recusa <span className="mudo">(opcional)</span>
            </span>
            <textarea
              rows={2}
              maxLength={500}
              value={motivo}
              autoFocus
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ex.: semana de viagem, prefiro manter"
            />
          </label>
          <div className="aprovacao__botoes">
            <button
              type="button"
              className="botao-fantasma"
              onClick={() => setRecusando(false)}
              disabled={decidindo}
            >
              Voltar
            </button>
            <button
              type="button"
              className="botao botao--perigo"
              onClick={() => onDecidir(false, motivo)}
              disabled={decidindo}
            >
              {decidindo ? "Enviando…" : "Confirmar recusa"}
            </button>
          </div>
        </div>
      ) : (
        <div className="aprovacao__botoes">
          <button
            type="button"
            className="botao-fantasma"
            onClick={() => setRecusando(true)}
            disabled={decidindo}
          >
            Recusar
          </button>
          <button
            type="button"
            className="botao"
            onClick={() => onDecidir(true)}
            disabled={decidindo}
          >
            {decidindo ? "Aplicando…" : "Aprovar"}
          </button>
        </div>
      )}
    </section>
  );
}
