// Aviso de fim do descanso por Web Push. No iPhone só funciona no app instalado na tela inicial (iOS 16.4+), e
// a permissão só pode ser pedida a partir de um toque.
import { api } from "./api";

export type EstadoPush = "ativo" | "inativo" | "bloqueado" | "instalar" | "indisponivel";

function temSuporte(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

function iosForaDoApp(): boolean {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const instalado =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return ios && !instalado;
}

export function registrarServiceWorker(): void {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
}

function bytes(b64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64url.length % 4)) % 4);
  const bruto = atob((b64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bruto, (c) => c.charCodeAt(0));
}

/** Onde este aparelho está. Também devolve a chave do servidor, que ativarPush usa sem novo await. */
export async function estadoPush(): Promise<{ estado: EstadoPush; chave: string | null }> {
  if (!temSuporte()) return { estado: iosForaDoApp() ? "instalar" : "indisponivel", chave: null };
  let chave: string;
  try {
    chave = (await api.pushChave()).chave;
  } catch {
    // 404: o servidor está sem as chaves VAPID. Outro erro: melhor não oferecer o botão agora.
    return { estado: "indisponivel", chave: null };
  }
  if (Notification.permission === "denied") return { estado: "bloqueado", chave };
  const registro = await navigator.serviceWorker.ready;
  const inscricao = await registro.pushManager.getSubscription();
  if (inscricao && Notification.permission === "granted") {
    // Mantém a cópia do servidor em dia (a conta pode ter mudado neste aparelho, as chaves podem rodar).
    api.pushInscrever(inscricao.toJSON()).catch(() => {});
    return { estado: "ativo", chave };
  }
  return { estado: "inativo", chave };
}

/** Chamada direto do toque no botão: o pedido de permissão precisa ser o primeiro await. */
export async function ativarPush(chave: string): Promise<EstadoPush> {
  const permissao = await Notification.requestPermission();
  if (permissao === "denied") return "bloqueado";
  if (permissao !== "granted") return "inativo";
  const registro = await navigator.serviceWorker.ready;
  const inscricao = await registro.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: bytes(chave),
  });
  await api.pushInscrever(inscricao.toJSON());
  return "ativo";
}
