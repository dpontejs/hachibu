import type { SessaoTreino } from "./api";

/** Rascunho da sessão no aparelho: o que ainda não tem ✓ sobrevive a sair da tela ou ao iPhone descartar o app. */
export const RASCUNHO = "hachibu:sessao:";

export const isoLocal = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function abertaNesteAparelho(id: number): boolean {
  try {
    return Object.keys(localStorage).some((k) => k.startsWith(`${RASCUNHO}${id}:`));
  } catch {
    return false;
  }
}

/** Treino de hoje que o aluno já começou: o app abre nele. O do coach, aprovado e ainda não iniciado, não conta;
 * o que já foi aberto aqui conta, mesmo sem série marcada. */
export function emAndamento(s: SessaoTreino): boolean {
  return (
    s.data === isoLocal(new Date()) &&
    (s.plano_dia == null || s.exercicios.some((e) => e.feitas.length > 0) || abertaNesteAparelho(s.id))
  );
}
