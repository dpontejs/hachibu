import { Fragment, useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { api, ApiError, ConexaoPerdida, mensagemDeErro, Redirecionado, type ConversaCoach, type MensagemCoach, type PendenciaCoach, type RespostaCoach } from "../api";
import { Icone } from "../ui";
import {
  avisarSeRegistrou,
  EVENTO_FOTO,
  EVENTO_MENSAGEM,
  EVENTO_CARDAPIO,
  EVENTO_PLANO,
  EVENTO_REGISTRO,
  gravarThread,
  lerThread,
} from "./abrir";
import Aprovacao from "./Aprovacao";

export { CHAVE_THREAD } from "./abrir";

export const MENSAGEM_FOTO = "Registra essa refeição";
/** Mensagem padrão quando o anexo é um PDF (a dieta do nutricionista, em geral). */
export const MENSAGEM_DOCUMENTO = "Segue a minha dieta";
const ehPdf = (f: File | null) => f?.type === "application/pdf";
// O mesmo limite do servidor: cabe uma dieta inteira colada.
const LIMITE_TEXTO = 8000;
const LIMITE_FOTO = 5 * 1024 * 1024;
const LADO_MAX_FOTO = 1600;

/** O que o coach está fazendo, pela ferramenta que ele acabou de pedir (passos reais, não enfeite). */
const FRASES: Record<string, string> = {
  ler_perfil: "Lendo seu perfil…",
  ler_diagnostico: "Olhando seu diagnóstico…",
  saldo_do_dia: "Conferindo seu dia…",
  buscar_alimento_taco: "Procurando na tabela TACO…",
  registrar_refeicao: "Registrando a refeição…",
  corrigir_refeicao: "Corrigindo a refeição…",
  apagar_refeicao: "Apagando a refeição…",
  registrar_agua: "Registrando a água…",
  ajustar_metas: "Preparando a proposta de meta…",
  propor_semana: "Distribuindo as calorias da semana…",
  propor_ajuste_do_dia: "Ajustando o resto do seu dia…",
  analisar_foto_refeicao: "Olhando a foto do prato…",
  avaliar_pratos: "Comparando os pratos com o seu dia…",
  ler_documento_anexo: "Lendo o documento…",
  lembrar: "Anotando…",
  esquecer_gosto: "Atualizando suas preferências…",
  "skill:nutricao": "Consultando o guia de nutrição…",
  "skill:musculacao": "Consultando o guia de musculação…",
  "skill:corrida": "Consultando o guia de corrida…",
  rascunho_plano: "Montando um rascunho do seu plano…",
  ler_plano: "Lendo seu plano de treino…",
  buscar_exercicio: "Procurando exercícios…",
  propor_exercicios: "Preparando os exercícios novos…",
  propor_ciclo: "Preparando o ciclo de treino…",
  propor_plano: "Preparando a proposta do plano…",
  importar_plano: "Transcrevendo o treino que você trouxe…",
  ajustar_perfil_treino: "Anotando o seu perfil de treino…",
  registrar_corrida: "Registrando a corrida…",
  registrar_cardio: "Registrando o cardio…",
  registrar_atividade: "Registrando a atividade…",
  registrar_peso: "Registrando seu peso…",
  apagar_agua: "Desfazendo o registro de água…",
  historico_exercicio: "Olhando seu histórico do exercício…",
  treinos_da_semana: "Vendo o que você treinou na semana…",
};

export function frasePasso(ferramenta: string | null): string {
  if (!ferramenta) return "pensando…";
  return FRASES[ferramenta] ?? "Trabalhando nisso…";
}

const DEMORA_MS = 15_000;
const INTERVALO_RECUPERAR_MS = 3_000;
const LIMITE_RECUPERAR_MS = 3 * 60_000;

const esperar = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** Id da conversa nova, escolhido aqui: se a resposta se perder, o app sabe qual conversa buscar. */
function novoId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

const SUGESTOES = ["Como está meu dia?", "O que janto para bater a proteína?", "Monta um treino de 30 min"];

/** `ler_dia` → "ler dia"; `skill:corrida` → "skill corrida", marcado como skill. */
const NOMES: Record<string, string> = { lembrar: "lembrei", esquecer_gosto: "esqueci" };

export function nomeFerramenta(f: string): { texto: string; skill: boolean } {
  if (f in NOMES) return { texto: NOMES[f], skill: false };
  const skill = f.startsWith("skill:");
  const nome = (skill ? f.slice("skill:".length) : f).replace(/_/g, " ").trim();
  return { texto: skill ? `skill ${nome}` : nome, skill };
}

/** Agrupa repetições mantendo a ordem: ["a","b","a"] → [a×2, b×1]. */
function agrupar(ferramentas: string[]): { nome: string; vezes: number }[] {
  const contagem = new Map<string, number>();
  for (const f of ferramentas) contagem.set(f, (contagem.get(f) ?? 0) + 1);
  return [...contagem].map(([nome, vezes]) => ({ nome, vezes }));
}

/** **negrito** dentro de uma linha; o resto vira texto puro (nunca HTML). */
function negrito(linha: string): ReactNode[] {
  return linha.split(/(\*\*[^*]+\*\*)/g).map((parte, i) =>
    parte.startsWith("**") && parte.endsWith("**") && parte.length > 4 ? (
      <strong key={i}>{parte.slice(2, -2)}</strong>
    ) : (
      <Fragment key={i}>{parte}</Fragment>
    ),
  );
}

/** Markdown mínimo do modelo: parágrafos, listas com "-"/"*" e negrito. */
function Texto({ texto }: { texto: string }) {
  const blocos = texto.trim().split(/\n{2,}/);
  return (
    <>
      {blocos.map((bloco, i) => {
        const linhas = bloco.split("\n");
        if (linhas.every((l) => /^\s*[-*•]\s+/.test(l)))
          return (
            <ul key={i}>
              {linhas.map((l, j) => (
                <li key={j}>{negrito(l.replace(/^\s*[-*•]\s+/, ""))}</li>
              ))}
            </ul>
          );
        return (
          <p key={i}>
            {linhas.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {negrito(l)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </>
  );
}

function Chips({ ferramentas }: { ferramentas: string[] }) {
  if (ferramentas.length === 0) return null;
  return (
    <ul className="chips" aria-label="Ferramentas usadas">
      {agrupar(ferramentas).map(({ nome, vezes }) => {
        const { texto, skill } = nomeFerramenta(nome);
        return (
          <li key={nome} className={skill ? "chip chip--skill px" : "chip px"} title={nome}>
            {texto}
            {vezes > 1 && <span className="chip__vezes">×{vezes}</span>}
          </li>
        );
      })}
    </ul>
  );
}

function criarPrevia(foto: Blob): string | null {
  return typeof URL.createObjectURL === "function" ? URL.createObjectURL(foto) : null;
}

function soltarPrevia(url: string | null) {
  if (url && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url);
}

/** Foto de celular acima de 5 MB: reduz para JPEG no navegador antes de mandar. */
async function reduzir(foto: File): Promise<File> {
  const img = await createImageBitmap(foto);
  const escala = Math.min(1, LADO_MAX_FOTO / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * escala);
  canvas.height = Math.round(img.height * escala);
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  img.close();
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.85));
  if (!blob) throw new Error("sem blob");
  return new File([blob], foto.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
}

function quando(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

function Conversas({
  conversas,
  atual,
  onAbrir,
}: {
  conversas: ConversaCoach[];
  atual: string | null;
  onAbrir: (id: string) => void;
}) {
  if (conversas.length === 0)
    return <p className="mudo coach__sem-conversas">Nenhuma conversa ainda. Mande a primeira mensagem!</p>;
  return (
    <ul className="conversas" aria-label="Conversas anteriores">
      {conversas.map((c) => (
        <li key={c.thread_id}>
          <button
            type="button"
            className={c.thread_id === atual ? "conversa conversa--atual" : "conversa"}
            onClick={() => onAbrir(c.thread_id)}
          >
            <span className="conversa__titulo">{c.titulo}</span>
            <span className="conversa__meta">
              {c.pendente && <span className="conversa__pendente px">FALTA APROVAR</span>}
              <span className="vt">{quando(c.atualizado_em)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

interface Envio {
  texto: string;
  previa: string | null;
  /** Nome do PDF anexado (não tem prévia de imagem). */
  pdf?: string | null;
}

/** O que foi enviado, para devolver à caixa se o coach não chegar a responder. */
interface Enviado {
  mensagem: string;
  digitado: string;
  sugestao: boolean;
  foto: File | null;
  previa: string | null;
}

/** A conversa tem a mensagem enviada e algo do coach depois dela (resposta ou proposta)? */
function respondida(r: RespostaCoach, mensagem: string): boolean {
  const i = r.mensagens.map((m) => m.papel === "usuario" && m.texto === mensagem).lastIndexOf(true);
  if (i < 0) return false;
  return r.pendente !== null || r.mensagens.slice(i + 1).some((m) => m.papel === "coach");
}

/** Vale tentar de novo: sem rede, ou o proxy no meio de um deploy. */
function transitorio(e: unknown): boolean {
  return !(e instanceof ApiError) || e.status === 502 || e.status === 504;
}

const SEM_SINAL_MS = 60_000; // sem nem a batida de 15 s: a conexão morreu
const FORA_MS = 20_000; // voltou do segundo plano e o stream está mudo há mais que isso

/**
 * O coach: o mesmo componente no painel do desktop e em /coach no celular.
 * A conversa vive no servidor; aqui só fica o `thread_id` (sessionStorage: some quando o app fecha).
 */
export default function Coach({
  abrirCamera = false,
  mensagemInicial,
}: {
  abrirCamera?: boolean;
  /** Pedido de outra tela (ex.: "montar meu plano"): fica escrito na caixa, sem enviar. */
  mensagemInicial?: string;
}) {
  // Com um pedido vindo de outra tela, começa uma conversa nova (a anterior continua na lista).
  const [threadId, setThreadId] = useState<string | null>(() => (mensagemInicial ? null : lerThread()));
  const [mensagens, setMensagens] = useState<MensagemCoach[]>([]);
  const [pendente, setPendente] = useState<PendenciaCoach | null>(null);
  const [carregando, setCarregando] = useState(() => !mensagemInicial && lerThread() !== null);
  const [envio, setEnvio] = useState<Envio | null>(null);
  const [decidindo, setDecidindo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [texto, setTexto] = useState(mensagemInicial ?? "");
  const [foto, setFoto] = useState<File | null>(null);
  const [previa, setPrevia] = useState<string | null>(null);
  const [previaQuebrada, setPreviaQuebrada] = useState(false);
  const [dicaCamera, setDicaCamera] = useState(abrirCamera);
  const [chamado, setChamado] = useState(false);
  /** Última ferramenta pedida pelo coach e quando; `agora` anda de segundo em segundo durante a espera. */
  const [passo, setPasso] = useState<string | null>(null);
  const [passoEm, setPassoEm] = useState(0);
  const [agora, setAgora] = useState(0);
  /** A resposta se perdeu no caminho (rede, app em segundo plano): esperando pelo histórico. */
  const [aguardando, setAguardando] = useState(false);
  const abortar = useRef<AbortController | null>(null);
  const ultimoSinal = useRef(0);
  const montado = useRef(true);
  /** `null`: painel na conversa; lista: painel mostrando as conversas anteriores. */
  const [conversas, setConversas] = useState<ConversaCoach[] | null>(null);
  const [listando, setListando] = useState(false);
  /** Cada carregamento de conversa pega um número; só o mais recente pode aplicar o resultado. */
  const geracao = useRef(0);

  const lista = useRef<HTMLDivElement>(null);
  /** Estado atual para os ouvintes de evento registrados uma vez só. */
  const estado = useRef({ texto: "", temConversa: false, ocupado: false, novaConversa: () => {} });
  const seletor = useRef<HTMLInputElement>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const previaAtual = useRef<string | null>(null);
  previaAtual.current = previa;

  const aplicar = useCallback((r: RespostaCoach) => {
    setThreadId(r.thread_id);
    gravarThread(r.thread_id);
    setMensagens(r.mensagens);
    setPendente(r.pendente);
  }, []);

  /** Devolve texto e foto à caixa quando o coach não chegou a responder. */
  function devolver(e: Enviado) {
    if (!e.sugestao) setTexto(e.digitado);
    setFoto(e.foto);
    setPrevia(e.previa);
  }

  /** Consulta o histórico até o servidor terminar a resposta (ou desistir em 3 min). */
  const recuperar = useCallback(
    async (id: string, acabouDeConsultar = false, enviado?: Enviado) => {
      const minha = ++geracao.current;
      const vivo = () => geracao.current === minha;
      setAguardando(true);
      setPassoEm(Date.now());
      const limite = Date.now() + LIMITE_RECUPERAR_MS;
      if (acabouDeConsultar) await esperar(INTERVALO_RECUPERAR_MS);
      while (vivo()) {
        try {
          const r = await api.coachHistorico(id);
          if (!vivo()) return;
          if (!r) {
            // O pedido nem chegou ao servidor: segue como conversa nova, com o texto de volta na caixa.
            gravarThread(null);
            setThreadId(null);
            setAguardando(false);
            setErro("A mensagem não chegou ao coach. Ela voltou para a caixa: tente de novo.");
            if (enviado) devolver(enviado);
            return;
          }
          if (!r.processando) {
            aplicar(r);
            setAguardando(false);
            if (enviado && !respondida(r, enviado.mensagem)) {
              setErro("O coach não chegou a responder. A mensagem voltou para a caixa: tente de novo.");
              devolver(enviado);
            } else if (enviado) {
              soltarPrevia(enviado.previa);
              avisarSeRegistrou(r.mensagens); // a resposta a esta mensagem: abrir conversa antiga não avisa
            }
            return;
          }
          if (r.mensagens.length) setMensagens(r.mensagens);
        } catch (e) {
          if (!vivo()) return;
          if (e instanceof Redirecionado) return;
          if (!transitorio(e)) {
            // Sessão, coach fora do ar etc.: insistir não resolve.
            setAguardando(false);
            setErro(mensagemDeErro(e));
            if (enviado) devolver(enviado);
            return;
          }
        }
        if (Date.now() > limite) {
          setAguardando(false);
          setErro("O coach está demorando demais. Abra a conversa de novo daqui a pouco.");
          if (enviado) devolver(enviado);
          return;
        }
        await esperar(INTERVALO_RECUPERAR_MS);
      }
    },
    [aplicar],
  );

  const recarregar = useCallback(
    async (id: string, vivo: () => boolean = () => true) => {
      try {
        const r = await api.coachHistorico(id);
        if (!vivo()) return;
        if (r) {
          aplicar(r);
          if (r.processando) {
            setCarregando(false);
            void recuperar(id, true);
          }
        } else {
          // Thread apagada ou de outra conta: segue como conversa nova.
          gravarThread(null);
          setThreadId(null);
          setMensagens([]);
          setPendente(null);
        }
      } catch (e) {
        if (vivo()) setErro(mensagemDeErro(e));
      } finally {
        if (vivo()) setCarregando(false);
      }
    },
    [aplicar, recuperar],
  );

  // Durante a espera, o relógio anda para o aviso de passo demorado.
  const esperando = envio !== null || aguardando || decidindo;
  useEffect(() => {
    if (!esperando) return;
    setAgora(Date.now());
    const t = window.setInterval(() => {
      setAgora(Date.now());
      if (abortar.current && Date.now() - ultimoSinal.current > SEM_SINAL_MS) abortar.current.abort();
    }, 1000);
    return () => window.clearInterval(t);
  }, [esperando]);

  // App voltou do segundo plano no meio de uma resposta: o iOS pode ter matado a conexão sem avisar.
  // Se o stream está mudo (nem a batida de 15 s chegou), corta e passa a buscar pelo histórico.
  useEffect(() => {
    function mudou() {
      if (document.visibilityState === "visible" && Date.now() - ultimoSinal.current > FORA_MS)
        abortar.current?.abort();
    }
    document.addEventListener("visibilitychange", mudou);
    return () => document.removeEventListener("visibilitychange", mudou);
  }, []);

  // Saiu da tela (no celular o coach é uma rota): nada desta instância mexe mais na conversa salva.
  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
      geracao.current++;
      abortar.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (mensagemInicial) {
      gravarThread(null);
      return;
    }
    const id = lerThread();
    if (!id) return;
    let vivo = true;
    const minha = geracao.current;
    void recarregar(id, () => vivo && geracao.current === minha);
    return () => {
      vivo = false;
    };
    // Só na montagem: o pedido inicial não muda depois.
  }, [recarregar]);

  // Câmera pedida pela tela de comida: no celular ao montar, no desktop por evento.
  useEffect(() => {
    if (abrirCamera) seletor.current?.click();
  }, [abrirCamera]);

  useEffect(() => {
    let t = 0;
    function abrir() {
      seletor.current?.click();
      setChamado(true);
      window.clearTimeout(t);
      t = window.setTimeout(() => setChamado(false), 900);
    }
    function escrever(ev: Event) {
      const pedido = (ev as CustomEvent<string>).detail;
      if (typeof pedido !== "string") return;
      campo.current?.focus();
      // Não apaga o que o aluno já estava escrevendo.
      if (estado.current.texto.trim()) return;
      // Outro assunto numa conversa aberta (ou com aprovação pendente): começa uma nova.
      if (estado.current.temConversa && !estado.current.ocupado) estado.current.novaConversa();
      setTexto(pedido);
      setChamado(true);
      window.clearTimeout(t);
      t = window.setTimeout(() => setChamado(false), 900);
    }
    window.addEventListener(EVENTO_FOTO, abrir);
    window.addEventListener(EVENTO_MENSAGEM, escrever);
    return () => {
      window.removeEventListener(EVENTO_FOTO, abrir);
      window.removeEventListener(EVENTO_MENSAGEM, escrever);
      window.clearTimeout(t);
    };
  }, []);

  useEffect(() => () => soltarPrevia(previaAtual.current), []);

  useEffect(() => {
    const el = lista.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [mensagens, envio, pendente, erro]);

  // A caixa cresce com o texto até ~5 linhas.
  useEffect(() => {
    const el = campo.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [texto]);

  function trocarFoto(nova: File | null, url: string | null) {
    if (previa && previa !== url) soltarPrevia(previa);
    setFoto(nova);
    setPrevia(url);
    setPreviaQuebrada(false);
  }

  async function escolherFoto(ev: ChangeEvent<HTMLInputElement>) {
    const escolhida = ev.target.files?.[0];
    ev.target.value = ""; // permite escolher a mesma foto de novo
    if (!escolhida) return;
    setDicaCamera(false);
    setErro(null);
    let final = escolhida;
    if (ehPdf(escolhida)) {
      // PDF não se reduz no aparelho: acima do limite, pede um menor.
      if (escolhida.size > LIMITE_FOTO) {
        setErro("Esse PDF passa de 5 MB. Tente um menor ou mande fotos das páginas.");
        return;
      }
      trocarFoto(escolhida, null);
      campo.current?.focus();
      return;
    }
    if (final.size > LIMITE_FOTO) {
      try {
        final = await reduzir(escolhida);
      } catch {
        final = escolhida;
      }
      if (final.size > LIMITE_FOTO) {
        setErro("Essa foto passa de 5 MB. Tente uma menor ou com menos resolução.");
        return;
      }
    }
    trocarFoto(final, criarPrevia(final));
    campo.current?.focus();
  }

  const ocupado = envio !== null || decidindo;
  const bloqueado = pendente !== null;

  async function enviar(sugestao?: string) {
    const digitado = texto;
    const padrao = foto ? (ehPdf(foto) ? MENSAGEM_DOCUMENTO : MENSAGEM_FOTO) : "";
    const mensagem = (sugestao ?? digitado).trim().slice(0, LIMITE_TEXTO) || padrao;
    if (!mensagem || ocupado || bloqueado || listando || aguardando) return;
    const fotoEnviada = foto;
    const previaEnviada = previa;
    setEnvio({ texto: mensagem, previa: previaEnviada, pdf: ehPdf(foto) ? foto!.name : null });
    setErro(null);
    setDicaCamera(false);
    if (!sugestao) setTexto("");
    setFoto(null);
    setPrevia(null);
    const nova = !threadId;
    const id = threadId ?? novoId();
    if (nova) {
      setThreadId(id);
      gravarThread(id);
    }
    setPasso(null);
    setPassoEm(Date.now());
    ultimoSinal.current = Date.now();
    const controle = new AbortController();
    abortar.current = controle;
    const enviado: Enviado = {
      mensagem,
      digitado,
      sugestao: sugestao !== undefined,
      foto: fotoEnviada,
      previa: previaEnviada,
    };
    try {
      const r = await api.coachEnviar(mensagem, fotoEnviada, id, {
        aoPasso: (f) => {
          setPasso(f);
          setPassoEm(Date.now());
        },
        aoSinal: () => {
          ultimoSinal.current = Date.now();
        },
        sinal: controle.signal,
      });
      if (!montado.current) return;
      aplicar(r);
      avisarSeRegistrou(r.mensagens);
      soltarPrevia(previaEnviada);
    } catch (e) {
      if (!montado.current) return;
      if (e instanceof ConexaoPerdida) {
        // O servidor segue trabalhando: a resposta vem pelo histórico.
        void recuperar(id, false, enviado);
      } else if (e instanceof ApiError && e.status === 409 && e.detail === "em_andamento") {
        // A conversa ainda responde outra mensagem (outra aba, ou uma resposta que se perdeu).
        devolver(enviado);
        void recuperar(id);
      } else {
        setErro(mensagemDeErro(e));
        devolver(enviado);
        if (nova) {
          gravarThread(null);
          setThreadId(null);
        }
      }
    } finally {
      if (abortar.current === controle) abortar.current = null;
      if (montado.current) {
        setEnvio(null);
        setPasso(null);
      }
    }
  }

  async function decidir(aprovar: boolean, motivo?: string) {
    if (!threadId || decidindo || aguardando) return;
    const id = threadId;
    setDecidindo(true);
    setErro(null);
    setPasso(null);
    setPassoEm(Date.now());
    // O mesmo vigia das mensagens: sem nem a batida de 15 s (o iOS matou a conexão), corta e busca no histórico.
    ultimoSinal.current = Date.now();
    const controle = new AbortController();
    abortar.current = controle;
    const eraPlano = ["propor_plano", "importar_plano", "propor_exercicios", "propor_ciclo"].includes(pendente?.ferramenta ?? "");
    const eraCardapio = pendente?.ferramenta === "propor_cardapio" || pendente?.ferramenta === "importar_cardapio";
    const eraTreinoDoDia = pendente?.ferramenta === "propor_treino_do_dia";
    // Perfil de treino aprovado: a meta de kcal e a modalidade mudam (Hoje e Treino recarregam).
    const eraPerfilTreino = pendente?.ferramenta === "ajustar_perfil_treino";
    // Dias altos: mudam a meta do Hoje (que ouve o mesmo evento), o cardápio e as compras.
    const eraSemana = pendente?.ferramenta === "propor_semana";
    const eraAjusteDoDia = pendente?.ferramenta === "propor_ajuste_do_dia";
    const avisarPlano = () => {
      if ((eraPlano || eraPerfilTreino) && aprovar) window.dispatchEvent(new Event(EVENTO_PLANO));
      if (eraPerfilTreino && aprovar) window.dispatchEvent(new Event(EVENTO_REGISTRO));
      if ((eraCardapio || eraSemana || eraAjusteDoDia) && aprovar) window.dispatchEvent(new Event(EVENTO_CARDAPIO));
      // A sessão de hoje foi aberta: a tela Treino mostra "continuar treino".
      if (eraTreinoDoDia && aprovar) window.dispatchEvent(new Event(EVENTO_REGISTRO));
    };
    try {
      const r = await api.coachDecidir(id, aprovar, motivo, {
        aoPasso: (f) => {
          setPasso(f);
          setPassoEm(Date.now());
        },
        aoSinal: () => {
          ultimoSinal.current = Date.now();
        },
        sinal: controle.signal,
      });
      if (!montado.current) return;
      aplicar(r);
      avisarPlano();
      avisarSeRegistrou(r.mensagens);
    } catch (e) {
      if (!montado.current) return;
      // Conexão perdida: o servidor pode ter aplicado a decisão sem a resposta chegar; ela vem pelo
      // histórico, sem "sem conexão" na tela. 409: a pendência já foi resolvida (outra aba?).
      const perdida = e instanceof ConexaoPerdida;
      const jaDecidida = e instanceof ApiError && e.status === 409;
      // 409 (outra aba decidiu, ou duas decisões juntas): o recarregar mostra o estado real, sem texto cru.
      if (!perdida && !jaDecidida) setErro(mensagemDeErro(e));
      if (perdida || !(e instanceof ApiError) || e.status === 409) {
        const minha = ++geracao.current;
        await recarregar(id, () => geracao.current === minha);
        avisarPlano(); // se foi aprovado, o plano mudou: a aba Treino recarrega
        // A decisão pode ter gravado (meta, registro) sem a resposta chegar: as outras telas recarregam.
        if (perdida) window.dispatchEvent(new Event(EVENTO_REGISTRO));
      }
    } finally {
      if (abortar.current === controle) abortar.current = null;
      if (montado.current) {
        setDecidindo(false);
        setPasso(null);
      }
    }
  }

  function novaConversa() {
    if (ocupado) return;
    geracao.current++;
    setAguardando(false);
    gravarThread(null);
    setThreadId(null);
    setMensagens([]);
    setPendente(null);
    setErro(null);
    setCarregando(false);
    trocarFoto(null, null);
    campo.current?.focus();
  }

  async function verConversas() {
    if (ocupado || listando) return;
    setListando(true);
    setErro(null);
    try {
      setConversas((await api.coachConversas()).conversas);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setListando(false);
    }
  }

  async function abrirConversa(id: string) {
    if (ocupado) return;
    setConversas(null);
    setErro(null);
    if (id === threadId) return; // já é a conversa na tela (ou a que está carregando)
    const minha = ++geracao.current;
    const vivo = () => geracao.current === minha;
    setAguardando(false);
    const antes = { mensagens, pendente, carregando };
    setMensagens([]);
    setPendente(null);
    setCarregando(true);
    try {
      const r = await api.coachHistorico(id);
      if (!vivo()) return;
      if (r) {
        aplicar(r);
        setCarregando(false);
        return;
      }
      setErro("Essa conversa não existe mais.");
    } catch (e) {
      if (!vivo()) return;
      setErro(mensagemDeErro(e));
    }
    // Falhou: a tela volta para a conversa de antes, que continua sendo a do threadId.
    setMensagens(antes.mensagens);
    setPendente(antes.pendente);
    if (antes.carregando && threadId) {
      const nova = ++geracao.current;
      await recarregar(threadId, () => geracao.current === nova);
    } else setCarregando(false);
  }

  estado.current = {
    texto,
    temConversa: mensagens.length > 0 || pendente !== null || threadId !== null,
    ocupado,
    novaConversa,
  };

  function aoEnviar(ev: FormEvent) {
    ev.preventDefault();
    void enviar();
  }

  function aoTeclar(ev: KeyboardEvent<HTMLTextAreaElement>) {
    if (ev.key === "Enter" && !ev.shiftKey && !ev.nativeEvent.isComposing) {
      ev.preventDefault();
      void enviar();
    }
  }

  const vazio = mensagens.length === 0 && !envio && !carregando;
  // Sem esperar o histórico carregar, uma mensagem poderia furar uma aprovação pendente.
  const podeEnviar = !ocupado && !bloqueado && !carregando && !listando && !aguardando && (texto.trim() !== "" || foto !== null);

  const demorou = agora - passoEm > DEMORA_MS;
  const pensando = (
    <div className="msg msg--coach" role="status">
      <div className="msg__balao pensando">
        <span className="pensando__blocos" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="pensando__frase">
          {frasePasso(passo)}
          {demorou && <span className="mudo"> ainda trabalhando nisso…</span>}
        </span>
      </div>
    </div>
  );

  const topo = (
    <header className="coach__topo">
      <span className="coach__marca">
        <span className="coach__luz" aria-hidden="true" />
        <span className="rotulo px">COACH</span>
      </span>
      <span className="coach__acoes">
        {conversas ? (
          <button type="button" className="coach__nova px" onClick={() => setConversas(null)}>
            VOLTAR
          </button>
        ) : (
          <>
            <button
              type="button"
              className="coach__nova px"
              onClick={() => void verConversas()}
              disabled={ocupado || listando}
            >
              CONVERSAS
            </button>
            {(mensagens.length > 0 || threadId) && (
              <button
                type="button"
                className="coach__nova px"
                aria-label="Nova conversa"
                onClick={novaConversa}
                disabled={ocupado}
              >
                + NOVA
              </button>
            )}
          </>
        )}
      </span>
    </header>
  );

  if (conversas)
    return (
      <div className="coach">
        {topo}
        <div className="coach__lista">
          <Conversas conversas={conversas} atual={threadId} onAbrir={(id) => void abrirConversa(id)} />
        </div>
      </div>
    );

  return (
    <div className={chamado ? "coach coach--chamado" : "coach"}>
      {topo}

      <div className="coach__lista" ref={lista} aria-live="polite">
        {carregando && mensagens.length === 0 && <p className="carregando px">CARREGANDO</p>}

        {vazio && (
          <div className="coach__vazio">
            <p className="coach__ola">Oi! Eu leio seu dia, registro refeições e ajusto o plano com você.</p>
            <p className="mudo">Mudança de meta só acontece depois que você aprovar.</p>
            <ul className="coach__sugestoes">
              {SUGESTOES.map((s) => (
                <li key={s}>
                  <button type="button" onClick={() => void enviar(s)} disabled={ocupado}>
                    {s}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {mensagens.map((m, i) =>
          m.papel === "usuario" ? (
            <div key={i} className="msg msg--usuario">
              <div className="msg__balao">
                {m.foto && (
                  <span className="msg__selo px" title="A foto não fica guardada">
                    FOTO
                  </span>
                )}
                <Texto texto={m.texto} />
              </div>
            </div>
          ) : (
            <div key={i} className="msg msg--coach">
              <div className="msg__balao">
                <Texto texto={m.texto} />
              </div>
              <Chips ferramentas={m.ferramentas} />
            </div>
          ),
        )}

        {envio && (
          <>
            <div className="msg msg--usuario">
              <div className="msg__balao">
                {envio.previa && <img className="msg__foto" src={envio.previa} alt="Foto enviada" />}
                {envio.pdf && <span className="msg__selo px">PDF: {envio.pdf}</span>}
                <Texto texto={envio.texto} />
              </div>
            </div>
            {pensando}
          </>
        )}

        {/* Esperando uma resposta (outra aba) ou o coach trabalhando depois de aprovar ou recusar. */}
        {(aguardando || decidindo) && !envio && pensando}

        {pendente && !envio && <Aprovacao
            // Cada proposta é um card novo: recusar e receber outra não deixa o motivo antigo aberto.
            key={JSON.stringify(pendente)}
            pendente={pendente}
            decidindo={decidindo}
            onDecidir={decidir}
          />}

        {erro && (
          <p className="aviso coach__erro" role="alert">
            {erro}
          </p>
        )}
      </div>

      <form className={bloqueado ? "compositor compositor--bloqueado" : "compositor"} onSubmit={aoEnviar}>
        {dicaCamera && !foto && (
          <p className="compositor__dica">
            Toque na <span className="px">CAMERA</span> para tirar ou escolher a foto do prato.
          </p>
        )}
        {foto && (
          <div className="compositor__previa">
            {ehPdf(foto) ? (
              <span className="compositor__sem-previa compositor__pdf">
                <span className="px" aria-hidden="true">
                  PDF
                </span>
                <span className="compositor__arquivo">{foto.name}</span>
              </span>
            ) : previa && !previaQuebrada ? (
              <img src={previa} alt="Prévia da foto" onError={() => setPreviaQuebrada(true)} />
            ) : (
              <span className="compositor__sem-previa px" role="img" aria-label="Prévia da foto">
                FOTO
              </span>
            )}
            <button
              type="button"
              className="compositor__tirar px"
              aria-label={ehPdf(foto) ? "Remover PDF" : "Remover foto"}
              onClick={() => trocarFoto(null, null)}
              disabled={ocupado}
            >
              ×
            </button>
            <span className="compositor__info mudo">
              {texto.trim()
                ? "Vai junto com a mensagem"
                : `Enviar como “${ehPdf(foto) ? MENSAGEM_DOCUMENTO : MENSAGEM_FOTO}”`}
            </span>
          </div>
        )}

        <div className="compositor__linha">
          <input
            ref={seletor}
            className="so-leitor"
            type="file"
            accept="image/*,application/pdf"
            aria-label="Foto da refeição ou PDF da dieta"
            tabIndex={-1}
            onChange={escolherFoto}
          />
          <button
            type="button"
            className={dicaCamera ? "compositor__camera compositor__camera--dica" : "compositor__camera"}
            aria-label="Foto: câmera ou galeria"
            onClick={() => seletor.current?.click()}
            disabled={ocupado || bloqueado}
          >
            <Icone nome="camera" tamanho={18} />
          </button>
          <textarea
            ref={campo}
            rows={1}
            aria-label="Mensagem para o coach"
            placeholder={bloqueado ? "Use o card acima" : "Pergunte ao coach…"}
            maxLength={LIMITE_TEXTO}
            enterKeyHint="send"
            value={texto}
            disabled={bloqueado || decidindo}
            onChange={(e) => setTexto(e.target.value)}
            onPaste={(e) => {
              // O navegador corta em silêncio o que passar do limite: avisa, para não sumir metade da dieta.
              const alvo = e.currentTarget;
              // A caixa guarda cada quebra de linha como "\n": um "\r\n" copiado do Windows conta como um.
              const colado = e.clipboardData.getData("text").replace(/\r\n?/g, "\n").length;
              const fica = alvo.value.length - (alvo.selectionEnd - alvo.selectionStart);
              if (fica + colado > LIMITE_TEXTO)
                setErro(
                  `O texto colado passa de ${LIMITE_TEXTO.toLocaleString("pt-BR")} caracteres e foi cortado. ` +
                    "Mande o resto numa segunda mensagem ou anexe o PDF.",
                );
            }}
            onKeyDown={aoTeclar}
          />
          <button type="submit" className="compositor__enviar" aria-label="Enviar" disabled={!podeEnviar}>
            <Icone nome="enviar" tamanho={18} />
          </button>
        </div>
        {texto.length > LIMITE_TEXTO - 200 && (
          <span className="compositor__conta vt">
            {texto.length}/{LIMITE_TEXTO}
          </span>
        )}
      </form>
    </div>
  );
}
