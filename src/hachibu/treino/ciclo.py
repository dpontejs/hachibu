"""Ciclo de 12 semanas da musculação: três blocos com o volume subindo e uma semana leve no fim de cada um.

O plano não muda: é a base, e a semana do ciclo só ajusta as séries, a técnica e a reserva (RIR) na hora de
treinar. A "semana" é uma volta do rodízio, não sete dias: quem falta não chega à semana leve sem ter cansado.
"""

from datetime import UTC, datetime
from fractions import Fraction

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field

from hachibu.auth import UserId
from hachibu.db import Db
from hachibu.metas import PerfilIn
from hachibu.treino.exercicios import por_id
from hachibu.treino.modelos import DE_TRABALHO, ExercicioPlano, PlanoIn
from hachibu.treino.repositorio import plano_ativo
from hachibu.treino.validador import validar_plano

SEMANAS = 12
BLOCOS = ("Base técnica", "Progressão", "Intensificação")
# Na semana leve. Só nela: a sugestão de carga reconhece por aqui as sessões leves.
RIR_LEVE = 3
# Repetições na reserva em cada semana. Zero só nos isolados e máquinas simples, onde falhar é seguro.
RIR_COMPOSTO = (2, 2, 1, RIR_LEVE, 2, 1, 1, RIR_LEVE, 2, 1, 1, RIR_LEVE)
RIR_ISOLADO = (2, 1, 1, RIR_LEVE, 2, 1, 0, RIR_LEVE, 2, 1, 0, RIR_LEVE)
# Semana leve: de um terço a metade das séries a menos, pelo arredondamento.
PARTE_LEVE = 0.6


class ExercicioDoCiclo(ExercicioPlano):
    rir: int | None = None


def leve(semana: int) -> bool:
    return semana % 4 == 0


def _composto(exercicio_id: str) -> bool:
    ex = por_id(exercicio_id)
    return ex is not None and ex.padrao not in ("isolado", "panturrilha", "core")


def rir_alvo(exercicio_id: str, semana: int) -> int | None:
    """None no core: prancha e afins não têm repetição na reserva que se conte."""
    ex = por_id(exercicio_id)
    if ex is None or ex.padrao == "core":
        return None
    return (RIR_COMPOSTO if _composto(exercicio_id) else RIR_ISOLADO)[semana - 1]


def rir_na_troca(novo: str, rir: int | None) -> int | None:
    """A reserva pedida passa ao exercício que entra no lugar, mas zero não vale num composto."""
    ex = por_id(novo)
    if rir is None or ex is None or ex.padrao == "core":
        return None
    return max(rir, 1) if _composto(novo) else rir


def com_rir(exercicios: list[ExercicioPlano], semana: int) -> list[ExercicioDoCiclo]:
    return [ExercicioDoCiclo(**e.model_dump(), rir=rir_alvo(e.exercicio_id, semana)) for e in exercicios]


def _erros(plano: PlanoIn, perfil: PerfilIn) -> set[str]:
    # Treino curto demais não é motivo para recusar uma série a mais.
    return {e for e in validar_plano(plano, perfil) if "abaixo do mínimo" not in e}


def _com_mais_series(plano: PlanoIn, perfil: PerfilIn, quantos: int) -> PlanoIn:
    """Uma série a mais nos primeiros `quantos` exercícios principais de cada divisão, se ainda couber nas
    regras do plano (tempo da sessão, séries por músculo). Biset fica de fora: os dois exercícios precisam ter
    as mesmas séries."""
    atual = plano.model_copy(deep=True)
    for dia in range(7):
        faltam = quantos
        exercicios = plano.dias[dia].exercicios
        for i, e in enumerate(exercicios):
            em_biset = e.biset or (i > 0 and exercicios[i - 1].biset)
            if not faltam or em_biset or e.series >= 10 or not _composto(e.exercicio_id):
                continue
            tentativa = atual.model_copy(deep=True)
            tentativa.dias[dia].exercicios[i].series += 1
            if _erros(tentativa, perfil) <= _erros(atual, perfil):
                atual = tentativa
                faltam -= 1
    return atual


def ajustar(plano: PlanoIn, perfil: PerfilIn, semana: int) -> list[list[ExercicioDoCiclo]]:
    """Os exercícios de cada dia do plano como ficam nesta semana, na mesma ordem."""
    if leve(semana):
        dias = [
            [
                e.model_copy(update={"series": max(1, round(e.series * PARTE_LEVE)), "tecnica": None})
                for e in d.exercicios
            ]
            for d in plano.dias
        ]
    else:
        dias = [d.exercicios for d in _com_mais_series(plano, perfil, (semana - 1) // 4).dias]
    return [com_rir(d, semana) for d in dias]


def _voltas(db, user_id: int, desde: str) -> Fraction:
    """Voltas do rodízio feitas desde então: cada treino vale 1/N, com o N do plano em que foi feito. Trocar
    de 6 para 4 divisões no meio do ciclo não faz a semana pular."""
    # O mesmo critério da fila: sessão vazia não conta. A aberta antes da mudança tinha as séries de antes.
    # O treino registrado depois leva o meio-dia do dia dele, que pode ser antes de `desde`: nele vale a data.
    feitos = db.execute(
        "SELECT p.id, p.dados, COUNT(*) AS n FROM sessoes s JOIN planos p ON p.id = s.plano_id "
        "WHERE s.user_id = ? AND s.tipo = 'musculacao' AND s.plano_dia IS NOT NULL "
        "AND s.finalizada_em IS NOT NULL "
        "AND (s.iniciada_em > ? OR (s.iniciada_em = s.data || 'T12:00:00+00:00' AND s.data >= ?)) "
        f"AND (s.sem_detalhes = 1 OR EXISTS (SELECT 1 FROM series WHERE sessao_id = s.id AND {DE_TRABALHO})) "
        "GROUP BY p.id",
        (user_id, desde, desde[:10]),
    ).fetchall()
    return sum(
        (Fraction(r["n"], _divisoes(PlanoIn.model_validate_json(r["dados"]))) for r in feitos), Fraction()
    )


def _divisoes(plano: PlanoIn) -> int:
    return max(1, sum(1 for d in plano.dias if d.exercicios))


def ler_ciclo(db, user_id: int, plano: PlanoIn) -> dict | None:
    row = db.execute("SELECT semana, desde FROM ciclos WHERE user_id = ?", (user_id,)).fetchone()
    if row is None:
        return None
    voltas = _voltas(db, user_id, row["desde"])
    semana = row["semana"] + int(voltas)
    if semana > SEMANAS:
        return {"concluido": True}
    treinos = _divisoes(plano)
    return {
        "concluido": False,
        "semana": semana,
        "bloco": (semana - 1) // 4 + 1,
        "nome": BLOCOS[(semana - 1) // 4],
        "leve": leve(semana),
        "treinos": treinos,
        "treinos_feitos": int((voltas % 1) * treinos),
    }


def semana_do_ciclo(db, user_id: int, plano: PlanoIn) -> int | None:
    """A semana que vale para o próximo treino; None sem ciclo ou com ele concluído."""
    ciclo = ler_ciclo(db, user_id, plano)
    return ciclo.get("semana") if ciclo else None


def ir_para(db, user_id: int, semana: int) -> None:
    """Começa o ciclo, ou muda a semana dele (pular ou antecipar a leve)."""
    db.execute(
        "INSERT INTO ciclos (user_id, semana, desde) VALUES (?, ?, ?) "
        "ON CONFLICT (user_id) DO UPDATE SET semana = excluded.semana, desde = excluded.desde",
        (user_id, semana, datetime.now(UTC).isoformat()),
    )


def encerrar(db, user_id: int) -> bool:
    return db.execute("DELETE FROM ciclos WHERE user_id = ?", (user_id,)).rowcount > 0


router = APIRouter(prefix="/api/ciclo")


class CicloIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    semana: int = Field(default=1, ge=1, le=SEMANAS)


@router.put("", status_code=204)
def rota_ir_para(dados: CicloIn, user_id: UserId, db: Db) -> Response:
    ativo = plano_ativo(db, user_id)
    if ativo is None or not any(d.exercicios for d in ativo[1].dias):
        raise HTTPException(409, "sem_musculacao")
    ir_para(db, user_id, dados.semana)
    return Response(status_code=204)


@router.delete("", status_code=204)
def rota_encerrar(user_id: UserId, db: Db) -> Response:
    if not encerrar(db, user_id):
        raise HTTPException(404, "ciclo_inexistente")
    return Response(status_code=204)
