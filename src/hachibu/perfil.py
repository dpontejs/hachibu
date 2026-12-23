"""Rotas do perfil: gravar o perfil recalcula e grava as metas."""

from fastapi import APIRouter, HTTPException

from hachibu.auth import UserId
from hachibu.db import Db
from hachibu.metas import Diagnostico, Metas, PerfilIn, calcular_metas, diagnostico
from hachibu.treino.repositorio import plano_ativo, semana_corrida

router = APIRouter(prefix="/api")

CAMPOS = list(PerfilIn.model_fields)
# Campos do treino: quem os manda (o formulário antigo, o coach) já conversou sobre o treino.
TREINO = {
    "nivel",
    "dias_semana",
    "minutos_sessao",
    "equipamento",
    "nivel_corrida",
    "corrida_quando",
    "corridas_semana",
    "minutos_corrida",
    "minutos_cardio",
}
# Perfil gravado antes da migração 011 (sem atividade_diaria) conta como não preenchido.
COMPLETO = "atividade_diaria IS NOT NULL"


def plano_das_metas(db, user_id: int) -> tuple:
    """O plano aprovado e a semana da corrida: com plano, o gasto de treino das metas sai dele."""
    ativo = plano_ativo(db, user_id)
    return (ativo[1], semana_corrida(db, user_id)) if ativo else (None, 1)


def recalcular_pela_formula(db, user_id: int) -> Metas | None:
    """O plano mudou: recalcula a meta que veio da fórmula. A do profissional e a ajustada pelo coach (uma
    escolha deliberada, com macros próprios) ficam até o aluno ou o coach mudarem."""
    metas, perfil = ler_metas(db, user_id), ler_perfil(db, user_id)
    if perfil is None or (metas is not None and metas.origem != "formula"):
        return metas
    return gravar_perfil(db, user_id, perfil)


def ler_metas(db, user_id: int) -> Metas | None:
    row = db.execute(
        "SELECT kcal, proteina_g, carbo_g, gordura_g, agua_ml, origem FROM goals WHERE user_id = ?",
        (user_id,),
    ).fetchone()
    return Metas(**dict(row)) if row else None


@router.put("/perfil")
def salvar_perfil(perfil: PerfilIn, user_id: UserId, db: Db) -> dict:
    # O que não veio fica como está: o formulário curto não apaga o que a conversa com o coach preencheu.
    enviados = perfil.model_fields_set
    atual = ler_perfil(db, user_id)
    dados = (atual.model_dump() if atual else {}) | perfil.model_dump(include=enviados)
    # Conversou sobre o treino quem mudou algum campo dele (reenviar o perfil inteiro, como faz a aba
    # Progresso ao trocar o peso, não conta: senão o coach pularia a conversa).
    anterior = atual.model_dump() if atual else {}
    if any(anterior.get(c) != dados.get(c) for c in enviados & TREINO) and (atual or enviados & TREINO):
        dados["treino_conversado"] = True
    perfil = PerfilIn(**dados)
    metas = gravar_perfil(db, user_id, perfil)
    return {"perfil": perfil.model_dump(), "metas": metas.model_dump()}


def gravar_perfil(db, user_id: int, perfil: PerfilIn) -> Metas:
    """Grava o perfil e recalcula as metas (a do profissional, se houver, tem prioridade sobre a fórmula)."""
    metas = calcular_metas(perfil, *plano_das_metas(db, user_id))
    colunas = ", ".join(CAMPOS)
    marcadores = ", ".join("?" for _ in CAMPOS)
    atualizar = ", ".join(f"{c} = excluded.{c}" for c in CAMPOS)
    db.execute("BEGIN")
    db.execute(
        f"INSERT INTO profiles (user_id, {colunas}) VALUES (?, {marcadores}) "
        f"ON CONFLICT(user_id) DO UPDATE SET {atualizar}",
        (user_id, *(getattr(perfil, c) for c in CAMPOS)),
    )
    db.execute(
        "INSERT INTO goals (user_id, kcal, proteina_g, carbo_g, gordura_g, agua_ml, origem, ajustada_em) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, NULL) "
        "ON CONFLICT(user_id) DO UPDATE SET kcal = excluded.kcal, proteina_g = excluded.proteina_g, "
        "carbo_g = excluded.carbo_g, gordura_g = excluded.gordura_g, agua_ml = excluded.agua_ml, "
        "origem = excluded.origem, ajustada_em = NULL",
        (user_id, metas.kcal, metas.proteina_g, metas.carbo_g, metas.gordura_g, metas.agua_ml, metas.origem),
    )
    db.execute("COMMIT")
    return metas


@router.get("/perfil")
def obter_perfil(user_id: UserId, db: Db) -> dict:
    row = db.execute(
        f"SELECT {', '.join(CAMPOS)} FROM profiles WHERE user_id = ? AND {COMPLETO}", (user_id,)
    ).fetchone()
    if row is None:
        raise HTTPException(404, "perfil_inexistente")
    return {"perfil": PerfilIn(**dict(row)).model_dump(), "metas": ler_metas(db, user_id).model_dump()}


def ler_perfil(db, user_id: int) -> PerfilIn | None:
    row = db.execute(
        f"SELECT {', '.join(CAMPOS)} FROM profiles WHERE user_id = ? AND {COMPLETO}", (user_id,)
    ).fetchone()
    return PerfilIn(**dict(row)) if row else None


@router.get("/diagnostico")
def obter_diagnostico(user_id: UserId, db: Db) -> Diagnostico:
    perfil = ler_perfil(db, user_id)
    if perfil is None:
        raise HTTPException(409, "perfil_incompleto")
    return diagnostico(perfil, *plano_das_metas(db, user_id))
