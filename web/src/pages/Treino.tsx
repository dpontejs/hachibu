import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import {
  api,
  mensagemDeErro,
  type AtividadeDia,
  type CardioDia,
  type CorridaDia,
  type PassoCorrida,
  type PedalDia,
  type CorridaRegistrada,
  type DiaTreino,
  type PlanoTreino,
  type SessaoFeita,
  type SessaoTreino,
} from "../api";
import { abrirCoachCom, EVENTO_PLANO, EVENTO_REGISTRO } from "../coach/abrir";
import ZonasCiclismo from "../components/ZonasCiclismo";
import ZonasCorrida from "../components/ZonasCorrida";
import { emAndamento, isoLocal } from "../sessaoAberta";
import { textoReserva } from "../series";
import Ciclo, { ComecarCiclo } from "../components/Ciclo";
import EditarDia from "../components/EditarDia";
import MeusExercicios from "../components/MeusExercicios";

const PEDIDO_MONTAR = "Quero montar meu plano de treino e corrida.";
/** Abas da tela: a musculação e a da modalidade do cardio (o nome segue a modalidade do perfil). */
const ABAS = ["musculacao", "corrida", "cardio", "ciclismo"];
const PEDIDO_AJUSTAR = "Meu plano de treino não cabe mais no meu perfil. Me ajuda a ajustar?";

const DIAS = ["SEG", "TER", "QUA", "QUI", "SEX", "SAB", "DOM"];
const SEMANAS_PROGRESSAO = 9;

/** 0 = segunda, pelo relógio do aparelho (o fuso de quem treina). */
const diaDeHoje = () => (new Date().getDay() + 6) % 7;

/** Segunda e domingo desta semana, em datas locais. */
function semanaAtual(): [string, string] {
  const seg = new Date();
  seg.setDate(seg.getDate() - diaDeHoje());
  const dom = new Date(seg);
  dom.setDate(seg.getDate() + 6);
  return [isoLocal(seg), isoLocal(dom)];
}

const minutos = (n: number) => `${String(n).replace(".", ",")} min`;

/** Texto da corrida do dia: blocos de corrida e caminhada, ou tipo e duração. */
export function descreverCorrida(c: CorridaDia): string {
  if (c.tipo === "corrida_caminhada" && c.corre_min) {
    if (!c.anda_min) return `${minutos(c.corre_min)} correndo sem parar`;
    return `${minutos(c.corre_min)} correndo + ${minutos(c.anda_min)} andando × ${c.repeticoes ?? 1}`;
  }
  const nome = { leve: "Leve", intervalado: "Intervalado", longao: "Longão", corrida_caminhada: "Corrida" }[c.tipo];
  return `${nome} · ${minutos(c.duracao_min)}`;
}

const MODALIDADES: Record<CardioDia["modalidade"], string> = {
  bicicleta: "Bicicleta",
  eliptico: "Elíptico",
  caminhada: "Caminhada",
  escada: "Escada",
  remo: "Remo",
};

export function descreverCardio(c: CardioDia): string {
  return `${MODALIDADES[c.modalidade]} ${c.intensidade} · ${minutos(c.duracao_min)}`;
}

function Cardio({ c }: { c: CardioDia }) {
  return (
    <div className="treino__corrida">
      <span className="rotulo px">CARDIO</span>
      <p>{descreverCardio(c)}</p>
    </div>
  );
}

export function descreverAtividade(a: AtividadeDia): string {
  return `${a.nome} ${a.intensidade} · ${minutos(a.duracao_min)}`;
}

function Atividade({ a }: { a: AtividadeDia }) {
  return (
    <div className="treino__corrida">
      <span className="rotulo px">ATIVIDADE</span>
      <p>{descreverAtividade(a)}</p>
    </div>
  );
}

function resumo(d: DiaTreino): string {
  const partes: string[] = [];
  if (d.exercicios.length) partes.push(`${d.exercicios.length} exercícios`);
  if (d.corrida) partes.push(d.corrida.tipo === "corrida_caminhada" ? `corrida ${d.corrida.duracao_min} min` : descreverCorrida(d.corrida));
  if (d.pedal) partes.push(`pedal ${TIPOS_PEDAL[d.pedal.tipo].toLowerCase()} ${d.pedal.duracao_min} min`);
  if (d.cardio) partes.push(descreverCardio(d.cardio).toLowerCase());
  if (d.atividade) partes.push(descreverAtividade(d.atividade));
  return partes.join(" + ");
}

// Até 6 algarismos, como o `:g` do Python: a tela e o PDF escrevem o mesmo número.
const decimal = (n: number) => String(Number(n.toPrecision(6))).replace(".", ",");

/** "5 min Z1 (9:24–8:12) · 6 × (2 min Z4 (6:19–5:53) + 1 min Z1)": o mesmo texto do card e do PDF. */
export function descreverBlocos(blocos: PassoCorrida[], zonas?: { zona: number; pace: string }[] | null): string {
  const ritmo = new Map((zonas ?? []).map((z) => [z.zona, z.pace]));
  const zona = (n: number) => (ritmo.has(n) ? `Z${n} (${ritmo.get(n)})` : `Z${n}`);
  return blocos
    .map((p) => {
      const quanto =
        p.distancia_m !== null
          ? p.distancia_m >= 1000
            ? `${decimal(p.distancia_m / 1000)} km`
            : `${p.distancia_m} m`
          : `${decimal(p.duracao_min ?? 0)} min`;
      const esforco = `${quanto} ${zona(p.zona)}`;
      if (p.repeticoes === 1 && !p.recuperacao_min) return esforco;
      const rec = p.recuperacao_min ? ` + ${decimal(p.recuperacao_min)} min Z1` : "";
      return `${p.repeticoes} × (${esforco}${rec})`;
    })
    .join(" · ");
}

function Corrida({ c, zonas }: { c: CorridaDia; zonas?: { zona: number; pace: string }[] | null }) {
  return (
    <div className="treino__corrida">
      <span className="rotulo px">CORRIDA</span>
      <p>{descreverCorrida(c)}</p>
      {/* Corre/anda já está em palavras acima: a caminhada não ganha ritmo de corrida. */}
      {c.tipo !== "corrida_caminhada" && c.blocos && c.blocos.length > 0 && (
        <p className="vt treino__blocos">{descreverBlocos(c.blocos, zonas)}</p>
      )}
      <p className="mudo">
        {c.tipo === "corrida_caminhada" && "5 min de caminhada antes · "}
        esforço {c.esforco_alvo} de 10 · {minutos(c.duracao_min)} no total
      </p>
    </div>
  );
}

const TIPOS_PEDAL: Record<PedalDia["tipo"], string> = {
  base: "Base",
  ritmo: "Ritmo",
  intervalado: "Intervalado",
  longo: "Longo",
};

function Pedal({ p, zonas }: { p: PedalDia; zonas?: { zona: number; pace: string }[] | null }) {
  return (
    <div className="treino__corrida">
      <span className="rotulo px">PEDAL</span>
      <p>
        {TIPOS_PEDAL[p.tipo]} · {minutos(p.duracao_min)}
      </p>
      {p.blocos && p.blocos.length > 0 && <p className="vt treino__blocos">{descreverBlocos(p.blocos, zonas)}</p>}
      <p className="mudo">esforço {p.esforco_alvo} de 10</p>
    </div>
  );
}

/** O pedal feito entra no registro como bicicleta (o mesmo registro do cardio). */
const pedalComoCardio = (p: PedalDia): CardioDia => ({
  modalidade: "bicicleta",
  duracao_min: p.duracao_min,
  intensidade: p.tipo === "base" ? "leve" : "moderada",
});

const ESFORCOS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** O que a progressão respondeu, em linguagem de gente: avançar, repetir sem culpa, ou quanto falta. */
export function mensagemProgressao(p: CorridaRegistrada["progressao"]): string {
  if (!p) return "Corrida registrada.";
  if (p.evento === "avancou") return `Semana ${p.semana} liberada! A próxima corrida já mostra o treino novo.`;
  if (p.evento === "repetiu")
    return `Vamos repetir a semana ${p.semana}: duas das últimas três corridas foram no limite (esforço 9 ou 10). Sem pressa, o corpo está se adaptando.`;
  if (p.evento === "concluiu")
    return "Você completou as 9 semanas da progressão! Converse com o coach sobre o próximo passo.";
  if (p.faltam <= 0) return "Corrida registrada.";
  return p.faltam === 1
    ? "Corrida registrada. Falta 1 corrida para decidir a próxima semana."
    : `Corrida registrada. Faltam ${p.faltam} corridas para decidir a próxima semana.`;
}

const numero = (texto: string) => Number(texto.trim().replace(",", "."));

function detalheCorrida(f: SessaoFeita): string {
  const partes = [minutos(f.duracao_min ?? 0), `esforço ${f.esforco}`];
  if (f.distancia_km) partes.push(`${String(f.distancia_km).replace(".", ",")} km`);
  if (f.fc_media) partes.push(`FC ${f.fc_media}`);
  return partes.join(" · ");
}

/** Registro da corrida do dia: minutos já preenchidos com o plano, distância opcional e esforço de 1 a 10. */
function RegistroCorrida(props: {
  c: CorridaDia;
  dia: number;
  feita: SessaoFeita | undefined;
  aoRegistrar: (r: CorridaRegistrada) => void;
  aoApagar: (id: number) => void;
}) {
  const { c, dia, feita, aoRegistrar, aoApagar } = props;
  const [aberto, setAberto] = useState(false);
  const [duracao, setDuracao] = useState(String(c.duracao_min));
  const [distancia, setDistancia] = useState("");
  const [fc, setFc] = useState("");
  const [esforco, setEsforco] = useState<number | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  if (feita)
    return (
      <div className="treino__registro">
        <p className="treino__feito px">✓ CORRIDA FEITA</p>
        <p className="mudo">{detalheCorrida(feita)}</p>
        <button type="button" className="treino__livre" onClick={() => aoApagar(feita.id)}>
          apagar registro
        </button>
      </div>
    );
  if (!aberto)
    return (
      <button type="button" className="botao treino__registrar" onClick={() => setAberto(true)}>
        REGISTRAR CORRIDA
      </button>
    );

  const minutosOk = numero(duracao) >= 1 && numero(duracao) <= 300;
  const km = distancia.trim() ? numero(distancia) : undefined;
  const distanciaOk = km === undefined || (km > 0 && km <= 100);
  const bpm = fc.trim() ? Number(fc) : undefined;
  const fcOk = bpm === undefined || (Number.isInteger(bpm) && bpm >= 40 && bpm <= 230);

  async function salvar() {
    if (esforco === null) return;
    setSalvando(true);
    setErro(null);
    try {
      aoRegistrar(
        await api.registrarCorrida({
          duracao_min: numero(duracao),
          esforco,
          ...(km !== undefined && { distancia_km: km }),
          ...(bpm !== undefined && { fc_media: bpm }),
          plano_dia: dia,
          data: isoLocal(new Date()),
        }),
      );
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form
      className="treino__registro"
      onSubmit={(e) => {
        e.preventDefault();
        void salvar();
      }}
    >
      <div className="treino__registro-linha">
        <label className="campo campo--num">
          <span className="campo__rotulo">Minutos</span>
          <input
            type="text"
            inputMode="decimal"
            value={duracao}
            onChange={(e) => setDuracao(e.target.value)}
            aria-invalid={!minutosOk}
          />
        </label>
        <label className="campo campo--num">
          <span className="campo__rotulo">Distância (km, opcional)</span>
          <input
            type="text"
            inputMode="decimal"
            value={distancia}
            onChange={(e) => setDistancia(e.target.value)}
            aria-invalid={!distanciaOk}
          />
        </label>
        <label className="campo campo--num">
          <span className="campo__rotulo">FC média (bpm, opcional)</span>
          <input
            type="text"
            inputMode="numeric"
            value={fc}
            onChange={(e) => setFc(e.target.value)}
            aria-invalid={!fcOk}
          />
        </label>
      </div>
      <fieldset className="treino__esforco">
        <legend className="campo__rotulo">Esforço (1 = muito leve · 10 = máximo)</legend>
        {ESFORCOS.map((n) => (
          <label key={n} className={esforco === n ? "treino__esforco-op treino__esforco-op--on" : "treino__esforco-op"}>
            <input type="radio" name={`esforco-${dia}`} checked={esforco === n} onChange={() => setEsforco(n)} />
            {n}
          </label>
        ))}
      </fieldset>
      <div className="treino__iniciar">
        <button
          type="submit"
          className="botao"
          disabled={salvando || esforco === null || !minutosOk || !distanciaOk || !fcOk}
          aria-label="Salvar corrida"
        >
          {salvando ? "SALVANDO…" : "SALVAR"}
        </button>
        <button type="button" className="treino__livre" onClick={() => setAberto(false)}>
          cancelar
        </button>
      </div>
      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}
    </form>
  );
}

/** Corridas, cardios e atividades registrados no dia (pela tela ou pelo coach), com "apagar" para corrigir engano. */
function Registros({ feitas, aoApagar }: { feitas: SessaoFeita[]; aoApagar: (id: number) => void }) {
  if (!feitas.length) return null;
  return (
    <ul className="treino__registros">
      {feitas.map((f) => (
        <li key={f.id}>
          <span>
            ✓ {f.tipo === "corrida" ? `Corrida · ${detalheCorrida(f)}` : `${f.nome} · ${minutos(f.duracao_min ?? 0)}`}
          </span>
          <button type="button" className="treino__livre" onClick={() => aoApagar(f.id)} aria-label={`apagar ${f.nome}`}>
            apagar
          </button>
        </li>
      ))}
    </ul>
  );
}

const INTENSIDADES: [AtividadeDia["intensidade"], string][] = [
  ["leve", "Leve"],
  ["moderada", "Moderada"],
  ["intensa", "Intensa"],
];

/** Registro da atividade do dia (jiu-jitsu, futebol...): duração e intensidade, as do plano já preenchidas.
 * Sem `a`, é uma atividade fora do plano: o aluno diz qual, e ela não fica presa a um dia do plano. */
function RegistroAtividade(props: {
  a?: AtividadeDia;
  dia: number;
  feita: SessaoFeita | undefined;
  aoRegistrar: (s: SessaoFeita) => void;
  aoApagar: (id: number) => void;
}) {
  const { a, dia, feita, aoRegistrar, aoApagar } = props;
  const [aberto, setAberto] = useState(false);
  const [nome, setNome] = useState(a?.nome ?? "");
  const [duracao, setDuracao] = useState(String(a?.duracao_min ?? 60));
  const [intensidade, setIntensidade] = useState<AtividadeDia["intensidade"]>(a?.intensidade ?? "moderada");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  if (feita)
    return (
      <div className="treino__registro">
        <p className="treino__feito px">✓ FEITO: {feita.nome.toUpperCase()}</p>
        <p className="mudo">
          {minutos(feita.duracao_min ?? 0)}
          {feita.intensidade ? ` · ${feita.intensidade}` : ""}
        </p>
        <button type="button" className="treino__livre" onClick={() => aoApagar(feita.id)}>
          apagar registro
        </button>
      </div>
    );
  if (!aberto)
    return a ? (
      <button type="button" className="botao treino__registrar" onClick={() => setAberto(true)}>
        REGISTRAR {a.nome.toUpperCase()}
      </button>
    ) : (
      <button type="button" className="treino__livre" onClick={() => setAberto(true)}>
        registrar outra atividade
      </button>
    );

  // Os mesmos limites do servidor (AtividadeIn): nome de 2 a 30 letras, de 1 a 300 min.
  const minutosOk = numero(duracao) >= 1 && numero(duracao) <= 300;
  const nomeOk = nome.trim().length >= 2;
  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      const r = await api.registrarAtividade({
        nome: nome.trim(),
        duracao_min: numero(duracao),
        intensidade,
        ...(a ? { plano_dia: dia } : {}),
        data: isoLocal(new Date()),
      });
      aoRegistrar(r.sessao);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form
      className="treino__registro"
      onSubmit={(e) => {
        e.preventDefault();
        void salvar();
      }}
    >
      {!a && (
        <label className="campo">
          <span className="campo__rotulo">Qual atividade</span>
          <input
            type="text"
            maxLength={30}
            placeholder="Ex.: jiu-jitsu, futebol, natação"
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            aria-invalid={!nomeOk}
          />
        </label>
      )}
      <label className="campo campo--num">
        <span className="campo__rotulo">Minutos{a ? ` de ${a.nome.toLowerCase()}` : ""}</span>
        <input
          type="text"
          inputMode="decimal"
          value={duracao}
          onChange={(e) => setDuracao(e.target.value)}
          aria-invalid={!minutosOk}
        />
      </label>
      <fieldset className="treino__esforco treino__esforco--texto">
        <legend className="campo__rotulo">Intensidade</legend>
        {INTENSIDADES.map(([v, texto]) => (
          <label
            key={v}
            className={intensidade === v ? "treino__esforco-op treino__esforco-op--on" : "treino__esforco-op"}
          >
            <input
              type="radio"
              name={`intensidade-${a ? dia : "livre"}`}
              checked={intensidade === v}
              onChange={() => setIntensidade(v)}
            />
            {texto}
          </label>
        ))}
      </fieldset>
      <div className="treino__iniciar">
        <button
          type="submit"
          className="botao"
          disabled={salvando || !minutosOk || !nomeOk}
          aria-label={`Salvar ${nome.trim() || "atividade"}`}
        >
          {salvando ? "SALVANDO…" : "SALVAR"}
        </button>
        <button type="button" className="treino__livre" onClick={() => setAberto(false)}>
          cancelar
        </button>
      </div>
      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}
    </form>
  );
}

/** Registro do cardio do dia: um toque, com os minutos do plano (dá para mudar). */
function RegistroCardio(props: {
  c: CardioDia;
  dia: number;
  feito: SessaoFeita | undefined;
  aoRegistrar: (s: SessaoFeita) => void;
  aoApagar: (id: number) => void;
}) {
  const { c, dia, feito, aoRegistrar, aoApagar } = props;
  const [aberto, setAberto] = useState(false);
  const [duracao, setDuracao] = useState(String(c.duracao_min));
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  if (feito)
    return (
      <div className="treino__registro">
        <p className="treino__feito px">✓ CARDIO FEITO</p>
        <p className="mudo">{minutos(feito.duracao_min ?? 0)}</p>
        <button type="button" className="treino__livre" onClick={() => aoApagar(feito.id)}>
          apagar registro
        </button>
      </div>
    );
  if (!aberto)
    return (
      <button type="button" className="botao treino__registrar" onClick={() => setAberto(true)}>
        REGISTRAR CARDIO
      </button>
    );

  const minutosOk = numero(duracao) >= 1 && numero(duracao) <= 300;
  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      const r = await api.registrarCardio({
        modalidade: c.modalidade,
        duracao_min: numero(duracao),
        plano_dia: dia,
        data: isoLocal(new Date()),
      });
      aoRegistrar(r.sessao);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form
      className="treino__registro"
      onSubmit={(e) => {
        e.preventDefault();
        void salvar();
      }}
    >
      <label className="campo campo--num">
        <span className="campo__rotulo">Minutos de {MODALIDADES[c.modalidade].toLowerCase()}</span>
        <input
          type="text"
          inputMode="decimal"
          value={duracao}
          onChange={(e) => setDuracao(e.target.value)}
          aria-invalid={!minutosOk}
        />
      </label>
      <div className="treino__iniciar">
        <button type="submit" className="botao" disabled={salvando || !minutosOk} aria-label="Salvar cardio">
          {salvando ? "SALVANDO…" : "SALVAR"}
        </button>
        <button type="button" className="treino__livre" onClick={() => setAberto(false)}>
          cancelar
        </button>
      </div>
      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}
    </form>
  );
}

const TECNICA = { drop_set: "drop set na última", rest_pause: "rest-pause na última", falha: "última até a falha" };

function Exercicios({ d, reservas }: { d: DiaTreino; reservas?: (number | null)[] }) {
  if (!d.exercicios.length) return null;
  return (
    <ol className="treino__exercicios">
      {d.exercicios.map((e, i) => (
        <li key={`${e.exercicio_id}-${i}`}>
          <span>{e.nome}</span>
          <span className="vt mudo">
            {e.series} × {e.reps_min}–{e.reps_max}
            {!e.biset && ` · ${e.descanso_s} s`}
          </span>
          {reservas?.[i] != null && <span className="treino__tecnica">{textoReserva(reservas[i], e.tecnica)}</span>}
          {(e.tecnica || e.biset) && (
            <span className="treino__tecnica">
              {[e.tecnica && TECNICA[e.tecnica], e.biset && "biset com o próximo"].filter(Boolean).join(" · ")}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

const QUANDO = ["hoje", "ontem", "anteontem"];

/** "Fiz um treino e não registrei": a divisão e o dia (até 7 dias), sem as cargas. Anda a fila. Com as
 * cargas, o caminho é contar ao coach. */
function RegistroPassado({ divisoes, aoRegistrar }: { divisoes: DiaTreino[]; aoRegistrar: () => void }) {
  const [aberto, setAberto] = useState(false);
  const [dia, setDia] = useState(divisoes[0]?.dia ?? 0);
  const datas = Array.from({ length: 8 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - i);
    return { iso: isoLocal(d), rotulo: QUANDO[i] ?? `${DIAS[(d.getDay() + 6) % 7].toLowerCase()} ${d.getDate()}/${d.getMonth() + 1}` };
  });
  const [data, setData] = useState(datas[1].iso);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [feito, setFeito] = useState<{ id: number; texto: string } | null>(null);
  const botao = useRef<HTMLButtonElement>(null);

  function fechar() {
    setAberto(false);
    setErro(null);
    // O formulário some: o foco volta ao botão que o abriu.
    requestAnimationFrame(() => botao.current?.focus());
  }

  async function registrar(ev: FormEvent) {
    ev.preventDefault();
    setSalvando(true);
    setErro(null);
    try {
      const r = await api.registrarTreinoPassado({ plano_dia: dia, data });
      setFeito({ id: r.sessao_id, texto: `${r.nome} registrado em ${r.data.slice(8, 10)}/${r.data.slice(5, 7)}, sem as cargas.` });
      fechar();
      aoRegistrar();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  async function desfazer() {
    if (!feito) return;
    try {
      await api.descartarSessao(feito.id);
      setFeito(null);
      aoRegistrar();
    } catch (e) {
      setErro(mensagemDeErro(e));
    }
  }

  // A região de aviso fica sempre montada: o leitor de tela anuncia quando o texto muda.
  const aviso = (
    <div className="treino__progresso treino__passado-aviso" role="status" hidden={!feito}>
      {feito && (
        <>
          {feito.texto}{" "}
          <button type="button" className="treino__livre" onClick={() => void desfazer()}>
            desfazer
          </button>
        </>
      )}
    </div>
  );

  if (!aberto)
    return (
      <>
        {aviso}
        {erro && (
          <p className="aviso" role="alert">
            {erro}
          </p>
        )}
        <button
          ref={botao}
          type="button"
          className="treino__livre treino__passado-abrir"
          onClick={() => {
            setAberto(true);
            setFeito(null);
          }}
        >
          fiz um treino que não registrei
        </button>
      </>
    );

  return (
    <form className="treino__passado" aria-label="Treino que não registrei" onSubmit={registrar}>
      <label className="campo">
        <span className="campo__rotulo">Divisão</span>
        <select value={dia} onChange={(e) => setDia(Number(e.target.value))}>
          {divisoes.map((d) => (
            <option key={d.dia} value={d.dia}>
              {d.nome}
            </option>
          ))}
        </select>
      </label>
      <label className="campo">
        <span className="campo__rotulo">Quando</span>
        <select value={data} onChange={(e) => setData(e.target.value)}>
          {datas.map((d) => (
            <option key={d.iso} value={d.iso}>
              {d.rotulo}
            </option>
          ))}
        </select>
      </label>
      <p className="mudo">Fica sem as cargas (fora da evolução de força). Lembra delas? Conte ao coach.</p>
      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}
      <div className="treino__passado-botoes">
        <button type="button" className="botao-fantasma" onClick={fechar} disabled={salvando}>
          Cancelar
        </button>
        <button type="submit" className="botao" disabled={salvando}>
          {salvando ? "Registrando…" : "Registrar"}
        </button>
      </div>
    </form>
  );
}

/** A semana de treino: o de hoje em destaque, os outros dias abaixo. */
export default function Treino() {
  const [plano, setPlano] = useState<PlanoTreino | null | undefined>(undefined);
  const [erro, setErro] = useState<string | null>(null);
  const navegar = useNavigate();
  const { aba } = useParams();
  const pedir = (texto: string) => abrirCoachCom(texto, navegar);
  const [apagando, setApagando] = useState(false);
  const [aberta, setAberta] = useState<SessaoTreino | null>(null);
  const [procurouAberta, setProcurouAberta] = useState(false);
  const [feitas, setFeitas] = useState<SessaoFeita[]>([]);
  const [iniciando, setIniciando] = useState(false);
  // Divisão tocada na trilha: aparece abaixo dela e, se ainda não treinou hoje, é a que o "iniciar" abre.
  const [tocado, setTocado] = useState<{ dia: number; fila: string } | null>(null);
  // Divisão (dia) com a edição à mão aberta.
  const [editando, setEditando] = useState<number | null>(null);
  const [avisoCorrida, setAvisoCorrida] = useState<string | null>(null);

  // Sessão em andamento e treinos feitos na semana: opcionais (se falhar, a semana aparece sem as marcas).
  const carregarSessoes = useCallback(() => {
    const [de, ate] = semanaAtual();
    api
      .sessaoAberta()
      .then(setAberta)
      .catch(() => {})
      .finally(() => setProcurouAberta(true));
    api.sessoesFeitas(de, ate).then(setFeitas).catch(() => {});
  }, []);

  useEffect(() => {
    carregarSessoes();
    // PWA aberto de um dia (ou semana) para o outro: as marcas acompanham.
    const atualizar = () => document.visibilityState === "visible" && carregarSessoes();
    document.addEventListener("visibilitychange", atualizar);
    return () => document.removeEventListener("visibilitychange", atualizar);
  }, [carregarSessoes]);

  async function resolverAberta(fazer: "finalizar" | "descartar") {
    if (!aberta) return;
    if (fazer === "descartar" && !window.confirm("Descartar o treino aberto? As séries marcadas serão apagadas."))
      return;
    setErro(null);
    try {
      await (fazer === "finalizar" ? api.finalizarSessao(aberta.id) : api.descartarSessao(aberta.id));
      setAberta(null);
      carregarSessoes();
      void carregar(); // finalizar anda a fila
    } catch (e) {
      setErro(mensagemDeErro(e));
    }
  }

  /** Musculação conta com pelo menos uma série (sessão vazia não conta); corrida e cardio, sempre. */
  const conta = (f: SessaoFeita) => f.tipo !== "musculacao" || f.series > 0 || Boolean(f.sem_detalhes);
  const feitoNoDia = (dia: number, data?: string, tipo?: SessaoFeita["tipo"]) =>
    feitas.some(
      (f) =>
        f.plano_dia === dia &&
        conta(f) &&
        (tipo === undefined || f.tipo === tipo) &&
        (data === undefined || f.data === data),
    );
  const registroDeHoje = (dia: number, tipo: "corrida" | "cardio" | "atividade") =>
    feitas.find((f) => f.tipo === tipo && f.plano_dia === dia && f.data === hojeIso);
  /** O dia da semana ganha ✓ quando a corrida, o cardio e a atividade planejados nele foram feitos. */
  const aerobicoCompleto = (d: DiaTreino) =>
    (!d.corrida || feitoNoDia(d.dia, undefined, "corrida")) &&
    (!(d.cardio || d.pedal) || feitoNoDia(d.dia, undefined, "cardio")) &&
    (!d.atividade || feitoNoDia(d.dia, undefined, "atividade"));

  /** O registro entra na tela na hora: se a recarga falhar, o formulário não fica convidando a salvar de novo. */
  function registrado(s: SessaoFeita) {
    setFeitas((atuais) => [...atuais.filter((f) => f.id !== s.id), s]);
    carregarSessoes();
  }

  function corridaRegistrada(r: CorridaRegistrada) {
    setAvisoCorrida(mensagemProgressao(r.progressao));
    registrado(r.sessao);
    void carregar(); // a semana da progressão pode ter mudado
  }

  async function apagarRegistro(id: number) {
    if (!window.confirm("Apagar este registro?")) return;
    setErro(null);
    try {
      await api.apagarRegistro(id);
      setFeitas((atuais) => atuais.filter((f) => f.id !== id));
      setAvisoCorrida(null);
      carregarSessoes();
      void carregar();
    } catch (e) {
      setErro(mensagemDeErro(e));
    }
  }

  const hojeIso = isoLocal(new Date());
  const abertaVelha = aberta !== null && aberta.data !== hojeIso;
  // Aberta pelo coach (treino do dia aprovado) e sem série marcada: para o aluno, ainda é o treino a iniciar.
  const naoComecada = aberta !== null && !abertaVelha && !emAndamento(aberta);
  const blocoSessao = (temTreinoHoje: boolean, planoDia: number = hojeIdx) => (
    <div className="treino__iniciar">
      {aberta && abertaVelha ? (
        <div className="treino__aberta">
          <p>
            Você tem um treino aberto de {aberta.data.slice(8, 10)}/{aberta.data.slice(5, 7)} ({aberta.nome}).
          </p>
          <button type="button" className="botao" onClick={() => void resolverAberta("finalizar")}>
            FINALIZAR ESSE
          </button>
          <button type="button" className="treino__livre" onClick={() => navegar(`/treino/sessao/${aberta.id}`)}>
            continuar
          </button>
          <button type="button" className="treino__livre" onClick={() => void resolverAberta("descartar")}>
            descartar
          </button>
        </div>
      ) : aberta && naoComecada ? (
        <button type="button" className="botao" onClick={() => void comecar(aberta.id)} disabled={iniciando}>
          INICIAR TREINO
        </button>
      ) : aberta ? (
        <>
          <button type="button" className="botao" onClick={() => navegar(`/treino/sessao/${aberta.id}`)}>
            CONTINUAR TREINO
          </button>
          <span className="mudo">em andamento: {aberta.nome}</span>
        </>
      ) : (
        temTreinoHoje && (
          <button type="button" className="botao" onClick={() => void iniciar(planoDia)} disabled={iniciando}>
            INICIAR TREINO
          </button>
        )
      )}
      {!aberta && (
        <button type="button" className="treino__livre" onClick={() => void iniciar()} disabled={iniciando}>
          treino livre
        </button>
      )}
    </div>
  );

  async function iniciar(planoDia?: number) {
    setIniciando(true);
    setErro(null);
    try {
      const s = await api.iniciarSessao(planoDia === undefined ? {} : { plano_dia: planoDia });
      navegar(`/treino/sessao/${s.id}`);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setIniciando(false);
    }
  }

  /** Treino do dia aprovado no coach: a sessão já existe; começar só acerta o relógio e abre. */
  async function comecar(id: number) {
    setIniciando(true);
    setErro(null);
    try {
      await api.comecarSessao(id);
      navegar(`/treino/sessao/${id}`);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setIniciando(false);
    }
  }

  async function recomecar() {
    if (!window.confirm("Apagar o plano atual e montar outro com o coach? O atual fica guardado no histórico."))
      return;
    setApagando(true);
    setErro(null);
    try {
      await api.apagarPlano();
      await carregar();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setApagando(false);
    }
  }
  const [hojeIdx, setHojeIdx] = useState(diaDeHoje);
  // Virou o dia com o app aberto: a troca era de ontem.
  // Também quando a fila anda (treino finalizado, registrado depois ou pelo coach): a escolha era sobre a de antes.
  const filaAtual = `${hojeIdx}/${plano?.fila?.proximo}/${plano?.fila?.feito_hoje}`;
  // Na renderização, e não num efeito: o efeito roda depois da tela pronta e apagava um toque feito nesse meio-tempo.
  if (tocado && tocado.fila !== filaAtual) setTocado(null);
  const escolhido = tocado?.fila === filaAtual ? tocado.dia : null;

  const carregar = useCallback(async () => {
    try {
      setPlano(await api.plano());
      setErro(null);
    } catch (e) {
      setErro(mensagemDeErro(e));
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  // Plano aprovado no painel do coach (desktop): a semana mostrada muda junto.
  useEffect(() => {
    const recarregar = () => void carregar();
    window.addEventListener(EVENTO_PLANO, recarregar);
    return () => window.removeEventListener(EVENTO_PLANO, recarregar);
  }, [carregar]);

  // Corrida, cardio ou atividade registrados pelo coach (painel do desktop): os feitos e a progressão mudam.
  useEffect(() => {
    const recarregar = () => {
      carregarSessoes();
      void carregar();
    };
    window.addEventListener(EVENTO_REGISTRO, recarregar);
    return () => window.removeEventListener(EVENTO_REGISTRO, recarregar);
  }, [carregar, carregarSessoes]);

  // PWA aberto de um dia para o outro: o "hoje" muda quando a tela volta.
  useEffect(() => {
    // A fila (feito hoje, próximo) é calculada no servidor para o dia em que veio: recarrega o plano também.
    const atualizar = () => {
      if (document.visibilityState !== "visible") return;
      setHojeIdx(diaDeHoje());
      void carregar();
    };
    document.addEventListener("visibilitychange", atualizar);
    return () => document.removeEventListener("visibilitychange", atualizar);
  }, [carregar]);

  if (aba !== undefined && !ABAS.includes(aba)) return <Navigate to="/treino/musculacao" replace />;
  // Pelo menu (/treino), o treino em andamento vem na frente; o plano fica em /treino/musculacao ("ver plano").
  if (aba === undefined && aberta && emAndamento(aberta)) return <Navigate to={`/treino/sessao/${aberta.id}`} replace />;
  if ((plano === undefined && !erro) || (aba === undefined && !procurouAberta)) return <p className="carregando px">CARREGANDO</p>;

  if (plano === null)
    return (
      <div className="treino">
        <h1 className="rotulo px">TREINO</h1>
        <section className="treino__vazio">
          <p>
            O seu plano de musculação e corrida nasce de uma conversa com o coach. Ele parte do seu perfil, das suas
            preferências e do que já sabe de você, explica cada escolha e pergunta o que estiver em aberto. Nada vale
            antes de você aprovar.
          </p>
          <p className="mudo">
            Vale conferir antes o <Link to="/perfil">Perfil</Link>: dias, minutos de musculação e de corrida, e quando
            correr.
          </p>
          <button type="button" className="botao" onClick={() => pedir(PEDIDO_MONTAR)}>
            MONTAR COM O COACH
          </button>
        </section>
        {blocoSessao(false)}
        <MeusExercicios />
        {erro && (
          <p className="aviso" role="alert">
            {erro}
          </p>
        )}
      </div>
    );

  if (!plano)
    return (
      <div className="treino">
        <h1 className="rotulo px">TREINO</h1>
        <p className="aviso" role="alert">
          {erro}
        </p>
        <button type="button" className="botao" onClick={() => void carregar()}>
          TENTAR DE NOVO
        </button>
      </div>
    );

  const hoje = plano.dias[hojeIdx];
  const amanhaIdx = (hojeIdx + 1) % 7;
  const amanha = plano.dias[amanhaIdx];
  // Musculação segue a fila (o próximo depois do último feito); corrida e atividades seguem o dia da semana.
  // Sem fila (plano sem musculação, ou API antiga), vale o dia da semana.
  const fila = plano.fila ?? null;
  const feitoHoje = fila ? fila.feito_hoje !== null : feitoNoDia(hojeIdx, hojeIso, "musculacao");
  // Sessão aberta hoje de uma divisão do plano: é ela que está sendo feita.
  const abertaHoje = aberta !== null && !abertaVelha && aberta.plano_dia != null ? aberta.plano_dia : null;
  const daFila = fila ? (fila.feito_hoje ?? fila.proximo) : hojeIdx;
  const divisoes = plano.dias.filter((d) => d.exercicios.length > 0);
  const deHoje = abertaHoje ?? daFila;
  const noPlano = (dia: number | null): dia is number => divisoes.some((d) => d.dia === dia);
  const escolha = noPlano(escolhido) ? escolhido : deHoje;
  // O que a tela mostra: a divisão tocada na trilha ou a de hoje; com a edição aberta, a que está sendo editada.
  const visto = noPlano(editando) ? editando : escolha;
  // A escolha só troca o treino antes de iniciar: com uma sessão aberta (qualquer uma) ou o treino feito, é só para
  // olhar.
  const trocado = aberta === null && !feitoHoje && escolha !== daFila;
  // O segundo treino do dia, ainda aberto, não está feito.
  const deHojeFeito = feitoHoje && abertaHoje === null;
  // "Superior A" duas vezes na semana: na trilha e nos avisos, cada um com o seu número.
  const rotulo = (dia: number) => {
    const iguais = divisoes.filter((d) => d.nome === plano.dias[dia].nome);
    return plano.dias[dia].nome + (iguais.length > 1 ? ` (${iguais.findIndex((d) => d.dia === dia) + 1})` : "");
  };
  // A sessão aberta pode ter outros exercícios que o plano (treino do dia do coach, troca): vale o que ela tem.
  const muscHoje =
    abertaHoje !== null && aberta && visto === abertaHoje
      ? {
          ...plano.dias[abertaHoje],
          nome: aberta.nome,
          exercicios: aberta.exercicios.map((e) => ({
            exercicio_id: e.exercicio_id,
            nome: e.nome,
            grupo: null,
            series: e.series_planejadas,
            reps_min: e.reps_min,
            reps_max: e.reps_max,
            descanso_s: e.descanso_s,
            tecnica: e.tecnica,
            biset: e.biset,
          })),
        }
      : plano.dias[visto];
  const noCiclo = plano.ciclo && !plano.ciclo.concluido ? plano.ciclo : null;
  // Séries, técnica e reserva desta semana do ciclo; na sessão aberta, as que ela já tem.
  const daSemana =
    abertaHoje !== null && aberta && visto === abertaHoje
      ? aberta.exercicios.map((e) => ({ series: e.series_planejadas, tecnica: e.tecnica, rir: e.rir ?? null }))
      : // Já feito hoje: a semana pode ter virado com ele, e estas séries seriam as da próxima.
        deHojeFeito && visto === deHoje
        ? undefined
        : noCiclo?.dias[visto];
  // Trocou hoje: a divisão da fila fica para o próximo treino (a fila se ajusta ao finalizar).
  const aSeguir = fila ? (deHojeFeito || trocado ? fila.proximo : fila.depois) : null;
  // Também entra o dia com registro fora do plano (ex.: corrida registrada pelo coach num dia livre): dá para apagar.
  const aerobicos = plano.dias.filter(
    (d) => d.corrida || d.pedal || d.cardio || d.atividade || feitas.some((f) => f.plano_dia === d.dia && f.tipo !== "musculacao"),
  );
  const temProgressao = plano.dias.some((d) => d.corrida?.progressao);
  // A aba da modalidade mostra tudo o que não é musculação: corrida, cardio e outras atividades.
  const modalidade = plano.modalidade ?? "corrida";
  const naModalidade = aba === "corrida" || aba === "cardio" || aba === "ciclismo";
  const nomeModalidade = modalidade;
  const aerobicoHoje = Boolean(hoje.corrida || hoje.pedal || hoje.cardio || hoje.atividade);
  const foraDoPlanoHoje = feitas.filter((f) => f.tipo === "atividade" && f.plano_dia == null && f.data === hojeIso);

  /** A edição é um rascunho: pergunta antes de jogar fora. */
  function sairDaEdicao(): boolean {
    if (noPlano(editando) && !window.confirm("Sair da edição sem salvar?")) return false;
    setEditando(null);
    return true;
  }

  return (
    <div className="treino">
      <header className="treino__topo">
        <h1 className="rotulo px">TREINO</h1>
        {naModalidade && temProgressao && (
          <span className="treino__semana mudo">
            {plano.progressao?.concluida
              ? "Corrida: progressão concluída"
              : `Corrida: semana ${plano.semana_corrida} de ${SEMANAS_PROGRESSAO}`}
          </span>
        )}
      </header>

      <nav className="abas" aria-label="Abas do treino">
        <Link
          to="/treino/musculacao"
          className={`abas__aba px${naModalidade ? "" : " abas__aba--on"}`}
          aria-current={naModalidade ? undefined : "page"}
        >
          MUSCULAÇÃO
        </Link>
        <Link
          to={`/treino/${nomeModalidade}`}
          onClick={(ev) => {
            if (!sairDaEdicao()) ev.preventDefault();
          }}
          className={`abas__aba px${naModalidade ? " abas__aba--on" : ""}`}
          aria-current={naModalidade ? "page" : undefined}
        >
          {nomeModalidade.toUpperCase()}
        </Link>
      </nav>

      {plano.avisos.length > 0 && (
        <section className="aviso treino__avisos" role="status">
          <p>O plano não cabe no seu perfil atual:</p>
          <ul>
            {plano.avisos.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
          <button type="button" className="botao" onClick={() => pedir(PEDIDO_AJUSTAR)}>
            AJUSTAR COM O COACH
          </button>
        </section>
      )}

      {plano.tem_condicoes && (
        <p className="treino__condicoes mudo">
          Você tem condições físicas registradas: confira com o coach se o plano as respeita.
        </p>
      )}

      <section className="treino__hoje" aria-labelledby="treino-hoje">
        <h2 id="treino-hoje" className="rotulo px">
          HOJE · {DIAS[hojeIdx]}
        </h2>
        {!naModalidade && (
          <>
            {divisoes.length > 0 && plano.ciclo && <Ciclo ciclo={plano.ciclo} aoMudar={carregar} />}
            {divisoes.length > 0 && (
              <Trilha
                divisoes={divisoes.map(({ dia }) => ({ dia, nome: rotulo(dia) }))}
                feitas={fila?.feitas_na_volta ?? []}
                hoje={trocado ? escolha : deHoje}
                feitoHoje={deHojeFeito}
                aSeguir={aSeguir}
                visto={visto}
                aoTocar={(dia) => {
                  if (dia === visto) return;
                  if (!sairDaEdicao()) return;
                  // Tocar no de hoje é voltar a ele, não uma escolha: se a fila andar, a tela acompanha.
                  setTocado(dia === deHoje ? null : { dia, fila: filaAtual });
                }}
              />
            )}
            <h3 className="treino__nome">{muscHoje.exercicios.length ? muscHoje.nome : "Descanso da musculação"}</h3>
            {!muscHoje.exercicios.length && !aerobicoHoje && (
              <p className="mudo">Dia de descanso. Recuperar também é treino.</p>
            )}
            {deHojeFeito && visto === deHoje && muscHoje.exercicios.length > 0 && <p className="treino__feito px">✓ FEITO</p>}
            {fila?.alerta && !feitoHoje && (
              <p className="treino__alerta" role="note">
                {fila.alerta}
              </p>
            )}
            {trocado && editando !== visto && (
              <p className="mudo">
                No lugar do {rotulo(daFila)}: ele fica para o próximo treino.{" "}
                <button type="button" className="treino__livre" onClick={() => setTocado(null)}>
                  voltar ao da fila
                </button>
              </p>
            )}
            {editando === visto && noCiclo && (
              <p className="mudo">Aqui você muda o plano base. O ciclo ajusta as séries por cima dele.</p>
            )}
            {editando === visto ? (
              <EditarDia
                key={visto}
                dia={plano.dias[visto]}
                versao={plano.versao}
                aoFechar={() => setEditando(null)}
                aoSalvar={(p) => {
                  setPlano(p);
                  setEditando(null);
                }}
              />
            ) : (
              <>
                <Exercicios
                  d={{ ...muscHoje, exercicios: muscHoje.exercicios.map((e, i) => ({ ...e, ...daSemana?.[i] })) }}
                  reservas={daSemana?.map((a) => a.rir)}
                />
                {plano.dias[visto].exercicios.length > 0 && (
                  <button
                    type="button"
                    className="treino__livre treino__editar"
                    aria-label={`Editar ${plano.dias[visto].nome}`}
                    onClick={() => setEditando(visto)}
                  >
                    editar no plano: exercícios, séries e técnicas
                  </button>
                )}
              </>
            )}
            {aerobicoHoje && (
              <p className="mudo">
                Hoje tem {resumo({ ...hoje, exercicios: [] })}.{" "}
                <Link to={`/treino/${nomeModalidade}`}>Ver na aba {nomeModalidade}</Link>
              </p>
            )}
          </>
        )}
        {naModalidade && !aerobicoHoje && <h3 className="treino__nome">Nada de {nomeModalidade} hoje</h3>}
        {naModalidade && hoje.atividade && (
          <>
            <Atividade a={hoje.atividade} />
            <RegistroAtividade
              key={`atividade-${hojeIdx}-${registroDeHoje(hojeIdx, "atividade")?.id ?? "novo"}`}
              a={hoje.atividade}
              dia={hojeIdx}
              feita={registroDeHoje(hojeIdx, "atividade")}
              aoRegistrar={registrado}
              aoApagar={(id) => void apagarRegistro(id)}
            />
          </>
        )}
        {naModalidade && hoje.corrida && (
          <>
            <Corrida c={hoje.corrida} zonas={plano.zonas_corrida} />
            <RegistroCorrida
              key={`corrida-${hojeIdx}-${registroDeHoje(hojeIdx, "corrida")?.id ?? "novo"}`}
              c={hoje.corrida}
              dia={hojeIdx}
              feita={registroDeHoje(hojeIdx, "corrida")}
              aoRegistrar={corridaRegistrada}
              aoApagar={(id) => void apagarRegistro(id)}
            />
          </>
        )}
        {naModalidade && avisoCorrida && (
          <p className="treino__progresso" role="status">
            {avisoCorrida}
          </p>
        )}
        {naModalidade && hoje.pedal && (
          <>
            <Pedal p={hoje.pedal} zonas={plano.zonas_ciclismo} />
            {!hoje.cardio && (
              <RegistroCardio
                key={`pedal-${hojeIdx}-${registroDeHoje(hojeIdx, "cardio")?.id ?? "novo"}`}
                c={pedalComoCardio(hoje.pedal)}
                dia={hojeIdx}
                feito={registroDeHoje(hojeIdx, "cardio")}
                aoRegistrar={registrado}
                aoApagar={(id) => void apagarRegistro(id)}
              />
            )}
          </>
        )}
        {naModalidade && hoje.cardio && (
          <>
            <Cardio c={hoje.cardio} />
            <RegistroCardio
              key={`cardio-${hojeIdx}-${registroDeHoje(hojeIdx, "cardio")?.id ?? "novo"}`}
              c={hoje.cardio}
              dia={hojeIdx}
              feito={registroDeHoje(hojeIdx, "cardio")}
              aoRegistrar={registrado}
              aoApagar={(id) => void apagarRegistro(id)}
            />
          </>
        )}
        {!naModalidade &&
          editando !== visto &&
          // Olhando outra divisão, o "continuar" some; se a da sessão saiu do plano, não há como voltar a ela: fica.
          (visto === deHoje || !noPlano(abertaHoje)) &&
          blocoSessao(muscHoje.exercicios.length > 0 && !(fila && feitoHoje), visto)}
        {!naModalidade && fila && feitoHoje && !aberta && (
          <button
            type="button"
            className="treino__livre"
            onClick={() => void iniciar(visto === deHoje ? fila.proximo : visto)}
            disabled={iniciando}
          >
            fazer também o {plano.dias[visto === deHoje ? fila.proximo : visto].nome}
          </button>
        )}
        {/* Fora do plano (jiu-jitsu, pelada…): registra pela tela, sem o coach. */}
        <Registros feitas={foraDoPlanoHoje} aoApagar={(id) => void apagarRegistro(id)} />
        <RegistroAtividade
          key={`livre-${foraDoPlanoHoje.length}`}
          dia={hojeIdx}
          feita={undefined}
          aoRegistrar={registrado}
          aoApagar={(id) => void apagarRegistro(id)}
        />
      </section>

      {naModalidade && (
        <section className="treino__amanha" aria-labelledby="treino-amanha">
          <h2 id="treino-amanha" className="rotulo px">
            AMANHÃ · {DIAS[amanhaIdx]}
          </h2>
          <details>
            <summary>
              <span className="treino__nome">
                {resumo({ ...amanha, exercicios: [] }) || `Nada de ${nomeModalidade}`}
              </span>
            </summary>
            {amanha.corrida && <Corrida c={amanha.corrida} zonas={plano.zonas_corrida} />}
            {amanha.pedal && <Pedal p={amanha.pedal} zonas={plano.zonas_ciclismo} />}
            {amanha.cardio && <Cardio c={amanha.cardio} />}
            {amanha.atividade && <Atividade a={amanha.atividade} />}
          </details>
        </section>
      )}

      {naModalidade && nomeModalidade === "corrida" && <ZonasCorrida hojeIso={hojeIso} />}
      {naModalidade && nomeModalidade === "ciclismo" && <ZonasCiclismo hojeIso={hojeIso} />}

      {!naModalidade && divisoes.length === 0 && (
        <section className="treino__vazio">
          <p>Nada de musculação no plano ainda.</p>
          <button type="button" className="botao" onClick={() => pedir("Quero incluir musculação no meu plano.")}>
            AJUSTAR COM O COACH
          </button>
        </section>
      )}

      {!naModalidade && divisoes.length > 0 && (
        <RegistroPassado
          divisoes={divisoes}
          aoRegistrar={() => {
            void carregar();
            carregarSessoes();
          }}
        />
      )}

      {!naModalidade && divisoes.length > 0 && !plano.ciclo && <ComecarCiclo aoMudar={carregar} />}
      {!naModalidade && <MeusExercicios />}

      {naModalidade && aerobicos.length === 0 && (
        <section className="treino__vazio">
          <p>Nada de {nomeModalidade} no plano ainda.</p>
          <button type="button" className="botao" onClick={() => pedir(`Quero incluir ${nomeModalidade} no meu plano.`)}>
            AJUSTAR COM O COACH
          </button>
        </section>
      )}

      {naModalidade && aerobicos.length > 0 && (
        <section aria-labelledby="treino-semana">
          <h2 id="treino-semana" className="rotulo px">
            {nomeModalidade.toUpperCase()} E ATIVIDADES NA SEMANA
          </h2>
          <ul className="treino__dias" aria-label="Semana">
            {aerobicos.map((d) => (
              <li
                key={d.dia}
                className={d.dia === hojeIdx ? "treino__dia treino__dia--hoje" : "treino__dia"}
                aria-current={d.dia === hojeIdx ? "date" : undefined}
              >
                <details>
                  <summary>
                    <span className="px">{DIAS[d.dia]}</span>
                    <span className="treino__dia-nome">
                      {resumo({ ...d, exercicios: [] }) || "fora do plano"}
                      {(d.corrida || d.pedal || d.cardio || d.atividade) && aerobicoCompleto(d) && (
                        <span className="treino__ok"> ✓</span>
                      )}
                    </span>
                  </summary>
                  {d.corrida && <Corrida c={d.corrida} zonas={plano.zonas_corrida} />}
                  {d.pedal && <Pedal p={d.pedal} zonas={plano.zonas_ciclismo} />}
                  {d.cardio && <Cardio c={d.cardio} />}
                  {d.atividade && <Atividade a={d.atividade} />}
                  <Registros
                    feitas={feitas.filter((f) => f.plano_dia === d.dia && f.tipo !== "musculacao")}
                    aoApagar={(id) => void apagarRegistro(id)}
                  />
                </details>
              </li>
            ))}
          </ul>
        </section>
      )}

      <button type="button" className="treino__recomecar" onClick={() => void recomecar()} disabled={apagando}>
        {apagando ? "APAGANDO…" : "RECOMEÇAR PLANO"}
      </button>

      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}
    </div>
  );
}


/** O rodízio da musculação em ordem: o que já foi feito nesta volta, o de hoje e o que vem depois. Tocar mostra a
 * divisão; antes de treinar, é também como se troca o treino de hoje. Não tem dia da semana: faltou um dia, a fila
 * continua de onde parou. */
function Trilha({
  divisoes,
  feitas,
  hoje,
  feitoHoje,
  aSeguir,
  visto,
  aoTocar,
}: {
  divisoes: { dia: number; nome: string }[];
  feitas: number[];
  hoje: number;
  feitoHoje: boolean;
  aSeguir: number | null;
  visto: number;
  aoTocar: (dia: number) => void;
}) {
  return (
    <>
      <ol className="trilha" aria-label="Sequência dos treinos">
        {divisoes.map(({ dia, nome }) => {
          const estado =
            dia === hoje ? (feitoHoje ? "✓ hoje" : "hoje")
            : dia === aSeguir ? "a seguir"
            : feitas.includes(dia) ? "✓ feito"
            : "";
          return (
            <li key={dia} aria-current={dia === hoje ? "step" : undefined}>
              <button type="button" className="trilha__treino" aria-pressed={dia === visto} onClick={() => aoTocar(dia)}>
                <span>{nome}</span> <span className="trilha__estado">{estado}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <p className="mudo treino__explica">Em rodízio: faltou um dia, continua de onde parou. Toque num treino para ver.</p>
    </>
  );
}
