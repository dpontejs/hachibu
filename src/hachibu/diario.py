"""Diário do dia: refeições, água e o saldo contra as metas."""

from datetime import UTC, date, datetime
from typing import Annotated
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Discriminator, Field, Tag, model_validator

from hachibu.alimentos import VISIVEL, alimentos_por_id
from hachibu.auth import UserId
from hachibu.db import Db
from hachibu.perfil import ler_metas
from hachibu.semana import DIAS, ler_deltas, metas_do_dia, segunda_da_semana

router = APIRouter(prefix="/api")


class RefeicaoManualIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    nome: str = Field(min_length=1, max_length=120)
    kcal: float = Field(ge=0, le=5000)
    proteina_g: float = Field(ge=0, le=500)
    carbo_g: float = Field(ge=0, le=1000)
    gordura_g: float = Field(ge=0, le=500)


class ItemTacoIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    alimento_id: int
    gramas: float = Field(gt=0, le=2000)


class RefeicaoTacoIn(BaseModel):
    """Refeição montada com alimentos da TACO: os macros são calculados aqui, nunca vêm do cliente."""

    model_config = ConfigDict(extra="forbid")

    nome: str = Field(min_length=1, max_length=120)
    itens: list[ItemTacoIn] = Field(min_length=1, max_length=30)


class AguaIn(BaseModel):
    ml: int = Field(ge=1, le=2000)


class LembreteAgua(BaseModel):
    """Lembrete de água por atraso, de hora em hora entre `inicio` e `fim` (horas cheias)."""

    ativo: bool = False
    inicio: int = Field(default=8, ge=0, le=20)
    fim: int = Field(default=22, ge=4, le=23)

    @model_validator(mode="after")
    def _janela(self):
        if self.fim - self.inicio < 4:
            raise ValueError("a janela precisa de pelo menos 4 horas")
        return self


def hoje(tz: str, agora: datetime | None = None) -> date:
    """A data local do usuário (o dia vira à meia-noite de Brasília, não de UTC)."""
    return (agora or datetime.now(UTC)).astimezone(ZoneInfo(tz)).date()


def _agora(request: Request) -> datetime:
    relogio = getattr(request.app.state, "agora", None)
    return relogio() if relogio else datetime.now(UTC)


def _hoje(request: Request) -> str:
    return hoje(request.app.state.settings.app_tz, _agora(request)).isoformat()


MACROS = ("kcal", "proteina_g", "carbo_g", "gordura_g")

# A presença de "itens" decide o formato. Sem isso, um corpo com itens e macros virava refeição manual
# (itens descartados, kcal do cliente gravado), e os erros de validação misturavam os dois formatos.
RefeicaoIn = Annotated[
    Annotated[RefeicaoTacoIn, Tag("taco")] | Annotated[RefeicaoManualIn, Tag("manual")],
    Discriminator(lambda v: "taco" if isinstance(v, dict) and "itens" in v else "manual"),
]


class AlimentoInexistente(ValueError):
    def __init__(self, alimento_id: int):
        super().__init__(f"alimento {alimento_id} não existe na TACO")
        self.alimento_id = alimento_id


def itens_da_taco(db, user_id: int, itens: list[tuple[int, float]]) -> list[dict]:
    """Calcula cada item (alimento_id, gramas) a partir da TACO ou dos alimentos do próprio aluno. Os
    macros nunca vêm de fora."""
    calculados = []
    for alimento_id, gramas in itens:
        alimento = db.execute(
            f"SELECT id, nome, kcal, proteina_g, carbo_g, gordura_g FROM foods WHERE id = ? AND {VISIVEL}",
            (alimento_id, user_id),
        ).fetchone()
        if alimento is None:
            raise AlimentoInexistente(alimento_id)
        fator = gramas / 100
        calculados.append(
            {"food_id": alimento["id"], "nome": alimento["nome"], "gramas": gramas}
            | {m: alimento[m] * fator for m in MACROS}
        )
    return calculados


class RefeicaoInexistente(LookupError):
    pass


def gravar_refeicao(
    db,
    user_id: int,
    dia: str,
    criado_em: str,
    nome: str,
    itens: list[dict],
    totais: dict,
    fonte: str,
    substitui: int | None = None,
) -> int:
    """Grava a refeição. Com `substitui`, troca o conteúdo da que existe (do usuário, do mesmo dia) na mesma
    transação: corrigir nunca deixa as duas, nem nenhuma. O id e a hora ficam, e com eles o vínculo com a dose
    do suplemento."""
    db.execute("BEGIN")
    try:
        valores = (nome, *(totais[m] for m in MACROS), fonte)
        if substitui is None:
            meal_id = db.execute(
                "INSERT INTO meals (nome, kcal, proteina_g, carbo_g, gordura_g, fonte, user_id, data, "
                "criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (*valores, user_id, dia, criado_em),
            ).lastrowid
        else:
            trocada = db.execute(
                "UPDATE meals SET nome = ?, kcal = ?, proteina_g = ?, carbo_g = ?, gordura_g = ?, fonte = ? "
                "WHERE id = ? AND user_id = ? AND data = ?",
                (*valores, substitui, user_id, dia),
            )
            if trocada.rowcount == 0:
                raise RefeicaoInexistente(substitui)
            db.execute("DELETE FROM meal_items WHERE meal_id = ?", (substitui,))
            meal_id = substitui
        db.executemany(
            "INSERT INTO meal_items (meal_id, food_id, nome, gramas, kcal, proteina_g, carbo_g, gordura_g) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            [(meal_id, i["food_id"], i["nome"], i["gramas"], *(i[m] for m in MACROS)) for i in itens],
        )
        db.execute("COMMIT")
    except BaseException:
        db.execute("ROLLBACK")
        raise
    return meal_id


def gravar_agua(db, user_id: int, dia: str, criado_em: str, ml: int) -> int:
    cur = db.execute(
        "INSERT INTO water_logs (user_id, data, criado_em, ml) VALUES (?, ?, ?, ?)",
        (user_id, dia, criado_em, ml),
    )
    return cur.lastrowid


def _conteudo(db, user_id: int, dados: RefeicaoIn) -> tuple[list[dict], dict, str]:
    """Itens, totais e fonte do que veio da tela."""
    if isinstance(dados, RefeicaoTacoIn):
        try:
            itens = itens_da_taco(db, user_id, [(i.alimento_id, i.gramas) for i in dados.itens])
        except AlimentoInexistente:
            raise HTTPException(422, "alimento_inexistente") from None
        totais = {m: sum(i[m] for i in itens) for m in MACROS}
        fonte = "taco"
    else:
        itens = []
        totais = {m: getattr(dados, m) for m in MACROS}
        fonte = "manual"
    return itens, totais, fonte


@router.post("/refeicoes", status_code=201)
def registrar_refeicao(dados: RefeicaoIn, user_id: UserId, request: Request, db: Db) -> dict:
    conteudo = _conteudo(db, user_id, dados)
    return {
        "id": gravar_refeicao(db, user_id, _hoje(request), _agora(request).isoformat(), dados.nome, *conteudo)
    }


def _refeicao(db, user_id: int, meal_id: int):
    row = db.execute("SELECT * FROM meals WHERE id = ? AND user_id = ?", (meal_id, user_id)).fetchone()
    if row is None:
        raise HTTPException(404, "refeicao_inexistente")
    return row


@router.get("/refeicoes/{meal_id}")
def ler_refeicao(meal_id: int, user_id: UserId, db: Db) -> dict:
    """A refeição para corrigir. Os alimentos vêm com os valores de hoje, os que valem ao salvar de novo."""
    row = _refeicao(db, user_id, meal_id)
    itens = db.execute(
        "SELECT food_id, gramas FROM meal_items WHERE meal_id = ? AND food_id IS NOT NULL ORDER BY id",
        (meal_id,),
    ).fetchall()
    alimentos = alimentos_por_id(db, [i["food_id"] for i in itens])
    return {
        "nome": row["nome"],
        "itens": [{"alimento": alimentos[i["food_id"]], "gramas": i["gramas"]} for i in itens],
    }


@router.put("/refeicoes/{meal_id}")
def corrigir_refeicao(meal_id: int, dados: RefeicaoIn, user_id: UserId, db: Db) -> dict:
    row = _refeicao(db, user_id, meal_id)
    conteudo = _conteudo(db, user_id, dados)
    try:
        gravar_refeicao(db, user_id, row["data"], row["criado_em"], dados.nome, *conteudo, substitui=meal_id)
    except RefeicaoInexistente:  # apagada no meio
        raise HTTPException(404, "refeicao_inexistente") from None
    return {"id": meal_id}


def apagar_refeicao(db, user_id: int, meal_id: int, dia: str | None = None) -> dict | None:
    """Apaga a refeição (os itens saem em cascata). Com `dia`, só se for desse dia. Devolve o que foi
    apagado, ou None se não é do usuário (ou de outro dia)."""
    filtro, args = ("", [meal_id, user_id]) if dia is None else (" AND data = ?", [meal_id, user_id, dia])
    row = db.execute(
        f"DELETE FROM meals WHERE id = ? AND user_id = ?{filtro} RETURNING id, data, nome, kcal, criado_em",
        args,
    ).fetchone()
    return dict(row) if row else None


@router.delete("/refeicoes/{meal_id}", status_code=204)
def delete_refeicao(meal_id: int, user_id: UserId, db: Db) -> Response:
    if apagar_refeicao(db, user_id, meal_id) is None:
        raise HTTPException(404, "refeicao_inexistente")
    return Response(status_code=204)


@router.post("/agua", status_code=201)
def registrar_agua(dados: AguaIn, user_id: UserId, request: Request, db: Db) -> dict:
    return {"id": gravar_agua(db, user_id, _hoje(request), _agora(request).isoformat(), dados.ml)}


def apagar_agua(db, user_id: int, agua_id: int, dia: str | None = None) -> dict | None:
    """Apaga um registro de água do usuário (só do `dia`, se dado). None se não existe."""
    filtro, args = ("", (agua_id, user_id)) if dia is None else (" AND data = ?", (agua_id, user_id, dia))
    row = db.execute(
        f"DELETE FROM water_logs WHERE id = ? AND user_id = ?{filtro} RETURNING id, ml", args
    ).fetchone()
    return dict(row) if row else None


@router.get("/agua/lembrete")
def ler_lembrete_agua(user_id: UserId, db: Db) -> LembreteAgua:
    row = db.execute("SELECT ativo, inicio, fim FROM lembrete_agua WHERE user_id = ?", (user_id,)).fetchone()
    return LembreteAgua(**dict(row)) if row else LembreteAgua()


@router.put("/agua/lembrete")
def salvar_lembrete_agua(dados: LembreteAgua, user_id: UserId, db: Db) -> LembreteAgua:
    db.execute(
        "INSERT INTO lembrete_agua (user_id, ativo, inicio, fim) VALUES (?, ?, ?, ?) ON CONFLICT (user_id) "
        "DO UPDATE SET ativo = excluded.ativo, inicio = excluded.inicio, fim = excluded.fim",
        (user_id, int(dados.ativo), dados.inicio, dados.fim),
    )
    return dados


@router.delete("/agua/{agua_id}", status_code=204)
def desfazer_agua(agua_id: int, user_id: UserId, db: Db) -> Response:
    """Desfaz um registro de água (ex.: digitou 3300 no lugar de 330)."""
    apagado = apagar_agua(db, user_id, agua_id)
    if apagado is None:
        raise HTTPException(404, "agua_inexistente")
    return Response(status_code=204)


@router.get("/hoje")
def obter_hoje(user_id: UserId, request: Request, db: Db) -> dict:
    resumo = resumo_do_dia(db, user_id, _hoje(request))
    if resumo is None:
        raise HTTPException(409, "perfil_incompleto")
    return resumo


def resumo_do_dia(db, user_id: int, dia: str) -> dict | None:
    """Metas, consumido, água e refeições do dia; None se o usuário ainda não tem perfil."""
    quando = date.fromisoformat(dia)
    metas, normais = metas_do_dia(db, user_id, quando), ler_metas(db, user_id)
    if metas is None:
        return None
    deltas = ler_deltas(db, user_id, segunda_da_semana(quando))
    delta = deltas[quando.weekday()]
    refeicoes = db.execute(
        "SELECT id, nome, kcal, proteina_g, carbo_g, gordura_g, criado_em FROM meals "
        "WHERE user_id = ? AND data = ? ORDER BY criado_em, id",
        (user_id, dia),
    ).fetchall()
    agua = db.execute(
        "SELECT COALESCE(SUM(ml), 0) AS total FROM water_logs WHERE user_id = ? AND data = ?", (user_id, dia)
    ).fetchone()["total"]
    itens_por_refeicao: dict[int, list[dict]] = {}
    for i in db.execute(
        "SELECT mi.meal_id, mi.nome, mi.gramas, mi.kcal FROM meal_items mi JOIN meals m ON m.id = mi.meal_id "
        "WHERE m.user_id = ? AND m.data = ? ORDER BY mi.id",
        (user_id, dia),
    ):
        itens_por_refeicao.setdefault(i["meal_id"], []).append(
            {"nome": i["nome"], "gramas": i["gramas"], "kcal": round(i["kcal"], 1)}
        )
    consumido = {campo: round(sum(r[campo] for r in refeicoes), 1) for campo in MACROS}
    return {
        "data": dia,
        "metas": metas.model_dump(),
        # Semana com dias altos: quanto a meta de hoje mudou, por causa de quais dias, e a meta normal.
        "ajuste": {
            "delta": delta,
            "dias_altos": [DIAS[d] for d, x in enumerate(deltas) if x > 0],
            "metas_normais": normais.model_dump(),
        }
        if delta
        else None,
        "consumido": consumido,
        "agua_ml": agua,
        "refeicoes": [
            {
                "id": r["id"],
                "nome": r["nome"],
                "kcal": round(r["kcal"], 1),
                "proteina_g": round(r["proteina_g"], 1),
                "carbo_g": round(r["carbo_g"], 1),
                "gordura_g": round(r["gordura_g"], 1),
                "criado_em": r["criado_em"],
                "itens": itens_por_refeicao.get(r["id"], []),
            }
            for r in refeicoes
        ],
    }
