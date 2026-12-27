// Peças do coach usadas fora dele (Shell, Comida): chave do thread, evento
// "abrir com câmera" e a consulta de layout que decide painel × tela cheia.
import { useEffect, useState } from "react";

export const CHAVE_THREAD = "hachibu.coach.thread";
/** Disparado no desktop, onde o coach já está montado no painel lateral. */
export const EVENTO_FOTO = "hachibu:coach-foto";
/** Desktop: outra tela pede para abrir o coach com uma mensagem já escrita (`detail` = texto). */
export const EVENTO_MENSAGEM = "hachibu:coach-mensagem";
/** Um plano de treino foi aprovado no coach: as telas que o mostram recarregam. */
export const EVENTO_PLANO = "hachibu:plano-mudou";
/** Um cardápio foi aprovado no coach: a aba Cardápio recarrega. */
export const EVENTO_CARDAPIO = "hachibu:cardapio-mudou";
/** O aluno corrigiu um produto (`detail` = o produto): o prato em montagem usa os valores novos. */
export const EVENTO_ALIMENTO = "hachibu:alimento-mudou";
/** O coach registrou ou apagou algo (treino, refeição, água): Hoje e Treino recarregam (painel do desktop). */
export const EVENTO_REGISTRO = "hachibu:registro-mudou";

/** Ferramentas do coach que gravam no diário ou nos treinos feitos. */
const FERRAMENTAS_QUE_REGISTRAM = new Set([
  "registrar_refeicao",
  "corrigir_refeicao",
  "salvar_alimento",
  "apagar_refeicao",
  "registrar_agua",
  "apagar_agua",
  "registrar_corrida",
  "registrar_cardio",
  "registrar_atividade",
  "registrar_peso",
  "ajustar_metas",
]);

/** A última resposta (depois da última fala do aluno) usou alguma ferramenta que grava? Então avisa. */
export function avisarSeRegistrou(mensagens: { papel: string; ferramentas?: string[] }[]): void {
  const ultimaDoAluno = mensagens.map((m) => m.papel).lastIndexOf("usuario");
  const resposta = mensagens.slice(ultimaDoAluno + 1);
  if (resposta.some((m) => (m.ferramentas ?? []).some((f) => FERRAMENTAS_QUE_REGISTRAM.has(f))))
    window.dispatchEvent(new Event(EVENTO_REGISTRO));
  // Um produto corrigido muda as contas do cardápio e o nome na lista de compras.
  if (resposta.some((m) => m.ferramentas?.includes("salvar_alimento"))) window.dispatchEvent(new Event(EVENTO_CARDAPIO));
}

const CONSULTA_DESKTOP = "(min-width: 1024px)";

export function ehDesktop(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(CONSULTA_DESKTOP).matches
    : false;
}

/** Acompanha o breakpoint do painel fixo (mesmo valor do theme.css). */
export function useDesktop(): boolean {
  const [desktop, setDesktop] = useState(ehDesktop);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(CONSULTA_DESKTOP);
    const mudar = () => setDesktop(mq.matches);
    mudar();
    mq.addEventListener("change", mudar);
    return () => mq.removeEventListener("change", mudar);
  }, []);
  return desktop;
}

/**
 * "Por foto": no desktop abre o seletor no painel (ainda dentro do clique, para o
 * navegador permitir); no celular leva para /coach com a câmera pedida.
 */
export function abrirCoachPorFoto(navegar: (para: string) => void): void {
  if (ehDesktop()) window.dispatchEvent(new Event(EVENTO_FOTO));
  else navegar("/coach?foto=1");
}

/**
 * Abre o coach com a mensagem já escrita na caixa, sem enviar (o aluno revisa e manda). No desktop vai para
 * o painel; no celular, para /coach.
 */
export function abrirCoachCom(texto: string, navegar: (para: string) => void): void {
  if (ehDesktop()) window.dispatchEvent(new CustomEvent(EVENTO_MENSAGEM, { detail: texto }));
  else navegar(`/coach?msg=${encodeURIComponent(texto)}`);
}

/**
 * A conversa em andamento vale enquanto o app está aberto (trocar de aba ou recarregar continua nela). Fechou
 * o app, a próxima abertura começa uma conversa nova, como no Claude e no Gemini; as anteriores ficam em
 * CONVERSAS. Por isso o id fica no sessionStorage, que o navegador apaga quando o app fecha.
 */
export function lerThread(): string | null {
  try {
    localStorage.removeItem(CHAVE_THREAD); // versões antigas guardavam aqui, para sempre
    return sessionStorage.getItem(CHAVE_THREAD);
  } catch {
    return null;
  }
}

export function gravarThread(id: string | null): void {
  try {
    if (id) sessionStorage.setItem(CHAVE_THREAD, id);
    else sessionStorage.removeItem(CHAVE_THREAD);
  } catch {
    /* modo privado: a conversa só não sobrevive ao recarregar */
  }
}
