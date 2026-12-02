// Aviso com o app aberto: bipe no fim do descanso e tela acesa durante a sessão. O iPhone não vibra pela web
// e só toca som depois de um toque do usuário: destravarSom vai no toque de marcar a série.
import { useEffect } from "react";

let contexto: AudioContext | null = null;

export function destravarSom(): void {
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return;
  if (!contexto || contexto.state === "closed") contexto = new Ctor();
  // O WebKit usa também "interrupted" (tela bloqueada, ligação, troca de app): qualquer estado parado retoma.
  if (contexto.state !== "running") void contexto.resume();
}

/** Três bipes curtos e agudos, audíveis com barulho de academia. */
export function bipe(): void {
  if (!contexto) return;
  const inicio = contexto.currentTime;
  for (let i = 0; i < 3; i++) {
    const osc = contexto.createOscillator();
    const volume = contexto.createGain();
    osc.frequency.value = 1046;
    const t = inicio + i * 0.25;
    volume.gain.setValueAtTime(0.0001, t);
    volume.gain.exponentialRampToValueAtTime(0.4, t + 0.01);
    volume.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    osc.connect(volume).connect(contexto.destination);
    osc.start(t);
    osc.stop(t + 0.2);
  }
}

/** Mantém a tela acesa enquanto `ativo` (Wake Lock; o iOS solta ao sair do app, então pede de novo na volta). */
export function useTelaAcesa(ativo: boolean): void {
  useEffect(() => {
    if (!ativo || !("wakeLock" in navigator)) return;
    let trava: WakeLockSentinel | null = null;
    let vivo = true;
    const pedir = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock
        .request("screen")
        .then((t) => {
          if (!vivo) return void t.release();
          trava = t;
          // O sistema pode soltar com a tela visível (modo de economia): pede de novo.
          t.addEventListener("release", () => {
            if (vivo && trava === t) pedir();
          });
        })
        .catch(() => {});
    };
    pedir();
    document.addEventListener("visibilitychange", pedir);
    return () => {
      vivo = false;
      document.removeEventListener("visibilitychange", pedir);
      void trava?.release();
    };
  }, [ativo]);
}
