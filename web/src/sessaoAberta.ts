import type { SessaoTreino } from "./api";

/** Rascunho da sessão no aparelho: o que ainda não tem ✓ sobrevive a sair da tela ou ao iPhone descartar o app. */
export const RASCUNHO = "hachibu:sessao:";

export const isoLocal = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const marca = (id: number) => `${RASCUNHO}${id}:aberta`;

/** O início da sessão que este aparelho abriu com esse id. O id sozinho não basta: o SQLite reaproveita o de uma
 * sessão descartada, e o rascunho antigo faria a nova parecer começada. */
function inicioGuardado(id: number): string | null {
  try {
    return localStorage.getItem(marca(id));
  } catch {
    return null;
  }
}

/** Apaga os rascunhos de sessões, menos os da sessão `manter`. */
export function limparRascunhos(manter?: number) {
  const fica = manter === undefined ? null : `${RASCUNHO}${manter}:`;
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(RASCUNHO) && !(fica && k.startsWith(fica)))
      .forEach((k) => localStorage.removeItem(k));
  } catch {
    // sem acesso ao armazenamento: nada a limpar
  }
}

/** A tela da sessão abriu: limpa rascunhos de outras e marca esta. Devolve false se o rascunho guardado com este id
 * era de outra sessão (e foi apagado). */
export function abrirRascunho(s: SessaoTreino): boolean {
  const antes = inicioGuardado(s.id);
  const mesma = antes === null || antes === s.iniciada_em;
  limparRascunhos(s.finalizada_em === null && mesma ? s.id : undefined);
  if (s.finalizada_em === null) {
    try {
      localStorage.setItem(marca(s.id), s.iniciada_em);
    } catch {
      // sem armazenamento: a sessão conta como começada a partir da primeira série
    }
  }
  return mesma;
}

/** Treino de hoje que o aluno já começou: o app abre nele. O do coach, aprovado e ainda não iniciado, não conta;
 * o que já foi aberto aqui conta, mesmo sem série marcada. */
export function emAndamento(s: SessaoTreino): boolean {
  return (
    s.data === isoLocal(new Date()) &&
    (s.plano_dia == null || s.exercicios.some((e) => e.feitas.length > 0) || inicioGuardado(s.id) === s.iniciada_em)
  );
}
