import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import {
  api,
  ApiError,
  mensagemDeErro,
  type AtividadeDiaria,
  type Diagnostico as DadosDiagnostico,
  type Metas,
  type Objetivo,
  type Perfil as DadosPerfil,
  type Sexo,
} from "../api";
import { abrirCoachCom } from "../coach/abrir";
import Diagnostico from "../components/Diagnostico";
import Memorias from "../components/Memorias";
import LembreteAgua from "../components/LembreteAgua";
import LigarGeral from "../components/LigarGeral";
import SuplementosPerfil from "../components/SuplementosPerfil";
import { litros, rotuloOrigem } from "../formato";

/** Depois do cadastro, o plano nasce da conversa: nível, dias, tempo e onde treina vêm do coach. */
const PEDIDO_PLANO = "Acabei o cadastro. Vamos montar meu plano de treino?";

interface Form {
  sexo: Sexo | "";
  idade: string;
  altura_cm: string;
  peso_kg: string;
  objetivo: Objetivo | "";
  atividade_diaria: AtividadeDiaria | "";
  /** Cardio principal: corrida (evoluir no esporte) ou cardio de apoio à academia. */
  modalidade: "corrida" | "cardio" | "ciclismo" | "";
  percentual_gordura: string;
  cintura_cm: string;
  fc_repouso: string;
  fc_max: string;
  condicoes_saude: string;
  meta_profissional_kcal: string;
  meta_profissional_proteina_g: string;
  meta_profissional_carbo_g: string;
  meta_profissional_gordura_g: string;
}

const VAZIO: Form = {
  sexo: "",
  idade: "",
  altura_cm: "",
  peso_kg: "",
  objetivo: "",
  atividade_diaria: "",
  modalidade: "",
  percentual_gordura: "",
  cintura_cm: "",
  fc_repouso: "",
  fc_max: "",
  condicoes_saude: "",
  meta_profissional_kcal: "",
  meta_profissional_proteina_g: "",
  meta_profissional_carbo_g: "",
  meta_profissional_gordura_g: "",
};

function deApi(p: DadosPerfil): Form {
  const s = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));
  return {
    sexo: p.sexo,
    idade: s(p.idade),
    altura_cm: s(p.altura_cm),
    peso_kg: s(p.peso_kg),
    objetivo: p.objetivo,
    atividade_diaria: p.atividade_diaria ?? "",
    // Sem a escolha gravada (perfil antigo), vale a de antes: quem não corria fica com o cardio de apoio.
    modalidade: p.modalidade ?? (p.corridas_semana === 0 ? "cardio" : "corrida"),
    percentual_gordura: s(p.percentual_gordura),
    cintura_cm: s(p.cintura_cm),
    fc_repouso: s(p.fc_repouso),
    fc_max: s(p.fc_max),
    condicoes_saude: p.condicoes_saude ?? "",
    meta_profissional_kcal: s(p.meta_profissional_kcal),
    meta_profissional_proteina_g: s(p.meta_profissional_proteina_g),
    meta_profissional_carbo_g: s(p.meta_profissional_carbo_g),
    meta_profissional_gordura_g: s(p.meta_profissional_gordura_g),
  };
}

/** Só o que o formulário pergunta: o servidor mantém o que a conversa com o coach preencheu. */
function paraApi(f: Form): DadosPerfil {
  const opcional = (v: string) => (v.trim() === "" ? null : Number(v));
  return {
    sexo: f.sexo as Sexo,
    idade: Number(f.idade),
    altura_cm: Number(f.altura_cm),
    peso_kg: Number(f.peso_kg),
    objetivo: f.objetivo as Objetivo,
    atividade_diaria: f.atividade_diaria as AtividadeDiaria,
    modalidade: f.modalidade as "corrida" | "cardio" | "ciclismo",
    percentual_gordura: opcional(f.percentual_gordura),
    cintura_cm: opcional(f.cintura_cm),
    fc_repouso: opcional(f.fc_repouso),
    fc_max: opcional(f.fc_max),
    condicoes_saude: f.condicoes_saude.trim() || null,
    // Campo vazio manda null: apagar a meta profissional volta para a fórmula.
    meta_profissional_kcal: opcional(f.meta_profissional_kcal),
    meta_profissional_proteina_g: opcional(f.meta_profissional_proteina_g),
    meta_profissional_carbo_g: opcional(f.meta_profissional_carbo_g),
    meta_profissional_gordura_g: opcional(f.meta_profissional_gordura_g),
  };
}

/** Escolhas obrigatórias que ainda faltam. */
function faltando(f: Form): (keyof Form)[] {
  const campos: (keyof Form)[] = ["sexo", "objetivo", "atividade_diaria", "modalidade"];
  return campos.filter((c) => f[c] === "");
}

function resumoMedidas(f: Form): string {
  const partes = [
    f.percentual_gordura && `${f.percentual_gordura}% de gordura`,
    f.cintura_cm && `cintura ${f.cintura_cm} cm`,
    f.fc_repouso && `FC de repouso ${f.fc_repouso}`,
    f.condicoes_saude.trim() && "condições de saúde",
  ].filter(Boolean);
  return partes.length ? partes.join(" · ") : "não informado";
}

// Campos de cada seção recolhida: com erro em algum deles, a seção abre para o erro aparecer.
const CAMPOS_MEDIDAS = ["percentual_gordura", "cintura_cm", "fc_repouso", "fc_max", "condicoes_saude"];
const CAMPOS_NUTRI = [
  "meta_profissional_kcal",
  "meta_profissional_proteina_g",
  "meta_profissional_carbo_g",
  "meta_profissional_gordura_g",
];

export default function Perfil() {
  const [form, setForm] = useState<Form>(VAZIO);
  const [metas, setMetas] = useState<Metas | null>(null);
  const [novo, setNovo] = useState(true);
  const navegar = useNavigate();
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [salvo, setSalvo] = useState(false);
  // Cadastro acabou de ser feito: o próximo passo é montar o plano com o coach.
  const [recemCadastrado, setRecemCadastrado] = useState(false);
  const [diag, setDiag] = useState<DadosDiagnostico | null>(null);
  // Opcionais recolhidos; abrem sozinhos quando já têm dado, para nada ficar escondido sem você ver.
  const [abertoMedidas, setAbertoMedidas] = useState(false);
  const [abertoNutri, setAbertoNutri] = useState(false);
  const topo = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    let vivo = true;
    api
      .getPerfil()
      .then((r) => {
        if (!vivo || !r) return;
        const f = deApi(r.perfil);
        setForm(f);
        setMetas(r.metas);
        setNovo(false);
        setAbertoMedidas(resumoMedidas(f) !== "não informado");
        setAbertoNutri(f.meta_profissional_kcal !== "");
      })
      .catch((e) => vivo && setErro(mensagemDeErro(e)));
    return () => {
      vivo = false;
    };
  }, []);

  function mudar<K extends keyof Form>(campo: K, valor: Form[K]) {
    setForm((f) => ({ ...f, [campo]: valor }));
    setCampos(({ [campo]: _, ...resto }) => resto);
    // O aviso vale para o envio que falhou; ao responder de novo, quem fala são os erros de cada campo.
    setErro(null);
    setSalvo(false);
  }

  /** Mostra os erros e abre as seções recolhidas que tiverem algum. */
  function mostrarErros(erros: Record<string, string>) {
    setCampos(erros);
    const temErro = (lista: string[]) => lista.some((c) => c in erros);
    if (temErro(CAMPOS_MEDIDAS)) setAbertoMedidas(true);
    if (temErro(CAMPOS_NUTRI)) setAbertoNutri(true);
  }

  async function enviar(ev: FormEvent) {
    ev.preventDefault();
    const falta = { ...Object.fromEntries(faltando(form).map((c) => [c, "Escolha uma opção."])), ...numerosInvalidos() };
    if (Object.keys(falta).length) {
      mostrarErros(falta);
      setErro("Faltam algumas respostas.");
      // No celular a primeira pendência pode estar longe: leva até ela.
      requestAnimationFrame(() =>
        formRef.current?.querySelector('[aria-invalid="true"]')?.scrollIntoView?.({ behavior: "smooth", block: "center" }),
      );
      return;
    }
    setSalvando(true);
    setErro(null);
    setCampos({});
    try {
      const r = await api.putPerfil(paraApi(form));
      setMetas(r.metas);
      if (novo) setRecemCadastrado(true);
      setNovo(false);
      setSalvo(true);
      // O diagnóstico é um extra: se falhar, as metas novas já estão na tela.
      setDiag(await api.diagnostico().catch(() => null));
      topo.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    } catch (e) {
      if (e instanceof ApiError) mostrarErros(e.campos);
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  /** Números vazios ou fora da faixa, com a mesma mensagem em tela das escolhas (não o balão do navegador). */
  function numerosInvalidos(): Record<string, string> {
    const erros: Record<string, string> = {};
    for (const el of formRef.current?.querySelectorAll<HTMLInputElement>('input[type="number"]') ?? []) {
      if (el.validity.valid) continue;
      erros[el.name] = el.validity.valueMissing ? "Preencha este campo." : `Entre ${el.min} e ${el.max}.`;
    }
    return erros;
  }

  const numero = (campo: keyof Form, rotulo: string, unidade: string, min: number, max: number, obrigatorio = true) => (
    <Numero
      nome={campo}
      rotulo={rotulo}
      unidade={unidade}
      min={min}
      max={max}
      obrigatorio={obrigatorio}
      valor={form[campo]}
      erro={campos[campo]}
      aoMudar={(v) => mudar(campo, v)}
    />
  );

  const escolha = (campo: keyof Form, rotulo: string, opcoes: [string, string][], numerica = false) => (
    <Escolha
      nome={campo}
      rotulo={rotulo}
      valor={form[campo]}
      erro={campos[campo]}
      opcoes={opcoes}
      numerica={numerica}
      aoMudar={(v) => mudar(campo, v as Form[typeof campo])}
    />
  );

  return (
    <div className="perfil">
      <header className="perfil__topo">
        <div className="rotulo px">{novo ? "ETAPA 1 DE 2" : "PERFIL"}</div>
        <h1 className="perfil__titulo">{novo ? "Vamos calibrar suas metas" : "Seu perfil"}</h1>
        <p className="mudo perfil__intro">
          {novo
            ? "Suas metas saem destas respostas. A entrevista com o coach vem na próxima etapa."
            : "Mudou alguma coisa? Salve para recalcular as metas."}
        </p>
      </header>

      <div ref={topo} className="perfil__resultado">
        {metas && <PainelMetas metas={metas} destaque={salvo} />}
        {salvo && diag && <Diagnostico dados={diag} />}
        {recemCadastrado && (
          <div className="perfil__proximo">
            <p>Agora o plano: o coach pergunta como você treina e monta com você.</p>
            <button type="button" className="botao" onClick={() => abrirCoachCom(PEDIDO_PLANO, navegar)}>
              MONTAR MEU PLANO COM O COACH
            </button>
          </div>
        )}
      </div>

      <form ref={formRef} className="formulario perfil__form" onSubmit={enviar} noValidate>
        <Grupo titulo="CORPO">
          {escolha("sexo", "Sexo", [
            ["M", "Masculino"],
            ["F", "Feminino"],
          ])}
          <div className="grade-3">
            {numero("idade", "Idade", "anos", 14, 90)}
            {numero("altura_cm", "Altura", "cm", 120, 230)}
            {numero("peso_kg", "Peso", "kg", 30, 250)}
          </div>
        </Grupo>

        <Grupo titulo="OBJETIVO">
          {escolha("objetivo", "Objetivo", [
            ["perder", "Perder gordura"],
            ["manter", "Manter"],
            ["ganhar", "Ganhar massa"],
          ])}
        </Grupo>

        <Grupo titulo="DIA A DIA">
          {escolha("atividade_diaria", "Fora do treino, seu dia é", [
            ["sentado", "Quase todo sentado"],
            ["em_pe", "Em pé ou andando"],
            ["fisico", "Trabalho físico"],
          ])}
        </Grupo>

        <Grupo titulo="CARDIO">
          {escolha("modalidade", "Seu cardio principal", [
            ["corrida", "Corrida: quero evoluir"],
            ["ciclismo", "Ciclismo: quero evoluir"],
            ["cardio", "Cardio de apoio à academia"],
          ])}
          <p className="campo__dica">
            Experiência, dias, tempo de treino e onde você treina, o coach pergunta na conversa.
          </p>
        </Grupo>

        <Recolhivel
          titulo="MEDIDAS E SAÚDE"
          resumo={resumoMedidas(form)}
          aberto={abertoMedidas}
          aoAlternar={setAbertoMedidas}
        >
          <div className="grade-2">
            {numero("percentual_gordura", "Gordura", "%", 3, 60, false)}
            {numero("cintura_cm", "Cintura", "cm", 40, 200, false)}
          </div>
          {/* Para as zonas de corrida por FC (relógio): sem a de repouso, as zonas ficam só com ritmo. */}
          <div className="grade-2">
            {numero("fc_repouso", "FC de repouso", "bpm", 30, 110, false)}
            {numero("fc_max", "FC máxima (se souber)", "bpm", 120, 230, false)}
          </div>
          <label className="campo">
            <span className="campo__rotulo">Condições de saúde</span>
            <textarea
              rows={3}
              maxLength={500}
              placeholder="ex.: hipertensão, dor no joelho esquerdo"
              value={form.condicoes_saude}
              onChange={(e) => mudar("condicoes_saude", e.target.value)}
              aria-invalid={"condicoes_saude" in campos}
            />
            <span className="campo__dica">
              Fica só no seu perfil, para o coach adaptar o plano.{" "}
              <span className="vt">{form.condicoes_saude.length}/500</span>
            </span>
            {campos.condicoes_saude && <span className="campo__erro">{campos.condicoes_saude}</span>}
          </label>
        </Recolhivel>

        <Recolhivel
          titulo="META DO NUTRICIONISTA"
          resumo={form.meta_profissional_kcal ? `${form.meta_profissional_kcal} kcal` : "usando a fórmula"}
          aberto={abertoNutri}
          aoAlternar={setAbertoNutri}
        >
          {numero("meta_profissional_kcal", "Calorias por dia", "kcal", 1000, 5000, false)}
          <div className="grade-3">
            {numero("meta_profissional_proteina_g", "Proteína", "g", 0, 500, false)}
            {numero("meta_profissional_carbo_g", "Carbo", "g", 0, 1000, false)}
            {numero("meta_profissional_gordura_g", "Gordura", "g", 0, 300, false)}
          </div>
          <p className="campo__dica">Vale no lugar da fórmula. Macros em branco são calculados; sem kcal, volta a fórmula.</p>
        </Recolhivel>

        {erro && (
          <p className="aviso" role="alert">
            {erro}
          </p>
        )}
        <div className="perfil__acoes">
          <button type="submit" className="botao" disabled={salvando}>
            {salvando ? "Calculando…" : novo ? "Calcular minhas metas" : "Salvar e recalcular"}
          </button>
        </div>
      </form>

      {!novo && <Memorias />}
      {!novo && <LembreteAgua />}
      {!novo && <SuplementosPerfil />}
      {!novo && <LigarGeral />}
      {!novo && <Exportar />}
    </div>
  );
}

/** PDF com o plano e a dieta, para compartilhar ou guardar de backup. O link abre o arquivo direto: no
 * celular, o visualizador do sistema já tem o compartilhar. */
function Exportar() {
  // Só o que existe entra: um link para "nada" abriria um erro em JSON, sem saída no PWA.
  const [tem, setTem] = useState<{ plano: boolean; dieta: boolean; historico: boolean } | null>(null);
  // Histórico desmarcado: é a parte mais longa, e o plano e a dieta bastam para compartilhar.
  const [partes, setPartes] = useState({ plano: true, dieta: true, historico: false });
  const [semanas, setSemanas] = useState("4");
  useEffect(() => {
    let vivo = true;
    Promise.all([api.plano().catch(() => null), api.cardapio().catch(() => ({ cardapio: null }))]).then(
      // Quem tem plano tem onde registrar treino: o histórico vem junto (vazio, o PDF diz isso).
      ([plano, dieta]) =>
        vivo && setTem({ plano: plano !== null, dieta: dieta.cardapio !== null, historico: plano !== null }),
    );
    return () => {
      vivo = false;
    };
  }, []);
  if (tem === null) return null;
  const opcoes = (
    [
      ["plano", "Plano de treino"],
      ["dieta", "Dieta"],
      ["historico", "Histórico de treinos"],
    ] as const
  ).filter(([chave]) => tem[chave]);
  const marcadas = opcoes.map(([chave]) => chave).filter((p) => partes[p]);
  return (
    <section className="memorias" aria-labelledby="exportar-titulo">
      <h2 id="exportar-titulo" className="rotulo px">
        EXPORTAR
      </h2>
      <p className="mudo memorias__nota">
        Um PDF para compartilhar com seu personal ou nutricionista, ou guardar de backup.
      </p>
      {opcoes.length === 0 && (
        <p className="mudo memorias__nota">Ainda não há plano nem dieta para exportar: monte com o coach.</p>
      )}
      <div className="exportar__partes">
        {opcoes.map(([chave, rotulo]) => (
          <label key={chave} className="exportar__parte">
            <input
              type="checkbox"
              checked={partes[chave]}
              onChange={(e) => setPartes((atual) => ({ ...atual, [chave]: e.target.checked }))}
            />
            {rotulo}
          </label>
        ))}
      </div>
      {partes.historico && tem.historico && (
        <label className="exportar__parte">
          Período
          <select value={semanas} onChange={(e) => setSemanas(e.target.value)}>
            <option value="4">últimas 4 semanas</option>
            <option value="8">últimas 8 semanas</option>
            <option value="12">últimas 12 semanas</option>
          </select>
        </label>
      )}
      {marcadas.length > 0 ? (
        // Nova aba e sem `download`: no iPhone abre o visualizador do Safari, com OK e compartilhar.
        <a className="botao" href={`/api/exportar.pdf?partes=${marcadas.join(",")}${marcadas.includes("historico") ? `&semanas=${semanas}` : ""}`} target="_blank" rel="noopener">
          BAIXAR PDF
        </a>
      ) : (
        opcoes.length > 0 && <p className="mudo memorias__nota">Marque o que vai no PDF.</p>
      )}
    </section>
  );
}

function Grupo({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <fieldset className="grupo">
      <legend className="rotulo px">{titulo}</legend>
      {children}
    </fieldset>
  );
}

/** Grupo opcional, recolhido; o resumo mostra o que já está preenchido. */
function Recolhivel({
  titulo,
  resumo,
  aberto,
  aoAlternar,
  children,
}: {
  titulo: string;
  resumo: string;
  aberto: boolean;
  aoAlternar: (aberto: boolean) => void;
  children: ReactNode;
}) {
  return (
    <details className="recolhivel" open={aberto} onToggle={(e) => aoAlternar(e.currentTarget.open)}>
      <summary className="recolhivel__topo">
        <span className="rotulo px">{titulo}</span>
        <span className="etiqueta-opcional px">OPCIONAL</span>
        <span className="mudo recolhivel__resumo">{resumo}</span>
      </summary>
      <div className="recolhivel__corpo">{children}</div>
    </details>
  );
}

function Numero({
  nome,
  rotulo,
  unidade,
  min,
  max,
  obrigatorio,
  valor,
  erro,
  aoMudar,
}: {
  nome: string;
  rotulo: string;
  unidade: string;
  min: number;
  max: number;
  obrigatorio: boolean;
  valor: string;
  erro?: string;
  aoMudar: (v: string) => void;
}) {
  return (
    <label className="campo campo--num">
      <span className="campo__rotulo">{rotulo}</span>
      <span className="campo__caixa">
        <input
          type="number"
          name={nome}
          inputMode="decimal"
          step="any"
          min={min}
          max={max}
          required={obrigatorio}
          value={valor}
          onChange={(e) => aoMudar(e.target.value)}
          aria-invalid={erro !== undefined}
          aria-describedby={erro ? `erro-${nome}` : undefined}
        />
        {unidade && (
          <span className="campo__unidade vt" aria-hidden="true">
            {unidade}
          </span>
        )}
      </span>
      {erro && (
        <span className="campo__erro" id={`erro-${nome}`}>
          {erro}
        </span>
      )}
    </label>
  );
}

/** Um padrão só para toda escolha: colunas iguais, 44 px de altura; números em VT323. */
function Escolha({
  nome,
  rotulo,
  valor,
  opcoes,
  aoMudar,
  erro,
  numerica = false,
}: {
  nome: string;
  rotulo: string;
  valor: string;
  opcoes: [string, string][];
  aoMudar: (v: string) => void;
  erro?: string;
  numerica?: boolean;
}) {
  return (
    <div className="campo">
      <span className="campo__rotulo" id={`rotulo-${nome}`}>
        {rotulo}
      </span>
      <div
        className={numerica ? "escolha escolha--num" : "escolha"}
        role="radiogroup"
        aria-labelledby={`rotulo-${nome}`}
        aria-invalid={erro !== undefined}
        aria-describedby={erro ? `erro-${nome}` : undefined}
        style={{ gridTemplateColumns: `repeat(${opcoes.length}, minmax(0, 1fr))` }}
      >
        {opcoes.map(([v, texto]) => (
          <label key={v} className={valor === v ? "escolha__op escolha__op--on" : "escolha__op"}>
            <input type="radio" name={nome} value={v} checked={valor === v} onChange={() => aoMudar(v)} />
            <span className={numerica ? "vt" : undefined}>{texto}</span>
          </label>
        ))}
      </div>
      {erro && (
        <span className="campo__erro" id={`erro-${nome}`}>
          {erro}
        </span>
      )}
    </div>
  );
}

function PainelMetas({ metas, destaque }: { metas: Metas; destaque: boolean }) {
  return (
    <section className={destaque ? "metas metas--nova" : "metas"} aria-label="Suas metas diárias" aria-live="polite">
      <div className="linha">
        <h2 className="rotulo px">{destaque ? "METAS NOVAS" : "METAS DO DIA"}</h2>
        {destaque && (
          <Link to="/" className="link-acento">
            ir para Hoje →
          </Link>
        )}
      </div>
      <div className="metas__kcal">
        <span className="vt metas__grande">{metas.kcal}</span>
        <span className="vt mudo">kcal/dia</span>
        <span className="meta-origem">{rotuloOrigem(metas.origem)}</span>
      </div>
      <dl className="metas__grade">
        <div style={{ color: "var(--prot)" }}>
          <dt className="px">PROT</dt>
          <dd className="vt">{metas.proteina_g}g</dd>
        </div>
        <div style={{ color: "var(--carb)" }}>
          <dt className="px">CARB</dt>
          <dd className="vt">{metas.carbo_g}g</dd>
        </div>
        <div style={{ color: "var(--gord)" }}>
          <dt className="px">GORD</dt>
          <dd className="vt">{metas.gordura_g}g</dd>
        </div>
        <div style={{ color: "var(--agua)" }}>
          <dt className="px">AGUA</dt>
          <dd className="vt">{litros(metas.agua_ml)} L</dd>
        </div>
      </dl>
    </section>
  );
}
