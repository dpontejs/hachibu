"""Exercícios criados pelo aluno: ficam no banco e entram no catálogo só para ele (treino/exercicios.py)."""

import secrets
import sqlite3
import threading
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from hachibu.alimentos import normalizar
from hachibu.auth import UserId
from hachibu.db import Db
from hachibu.treino.exercicios import (
    ACADEMIA,
    CATALOGO,
    CORPO,
    HALTERES,
    Exercicio,
    esconder_proprio,
    esquecer_proprios,
    guardar_proprio,
)

LIMITE_PROPRIOS = 200
EQUIPAMENTOS = {"academia": ACADEMIA, "casa_halteres": HALTERES, "peso_corporal": CORPO}
# O banco e a cópia em memória mudam juntos: sem isso, apagar e corrigir ao mesmo tempo os desencontraria.
_TRAVA = threading.Lock()
_DO_CATALOGO = {normalizar(e.nome): e.id for e in CATALOGO}

Grupo = Literal[
    "peito",
    "costas",
    "ombros",
    "biceps",
    "triceps",
    "antebraco",
    "quadriceps",
    "posterior",
    "gluteos",
    "adutores",
    "panturrilha",
    "core",
]
Padrao = Literal[
    "isolado",
    "empurrar_horizontal",
    "empurrar_vertical",
    "puxar_horizontal",
    "puxar_vertical",
    "agachar",
    "afundo",
    "dobrar_quadril",
    "panturrilha",
    "core",
]


class ExercicioProprioIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    nome: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=60)] = Field(
        description="nome curto em português, com o equipamento, ex.: Remada alta na polia"
    )
    grupo: Grupo = Field(description="músculo principal: é onde as séries contam no volume da semana")
    padrao: Padrao = Field(
        description="tipo de movimento (define as trocas sugeridas); isolado = uma articulação só"
    )
    equipamento: Literal["academia", "casa_halteres", "peso_corporal"] = Field(
        description="o mínimo para fazer: academia (máquina, barra, polia), casa_halteres ou peso_corporal"
    )

    @field_validator("nome")
    @classmethod
    def _com_letras(cls, nome: str) -> str:
        if len(normalizar(nome)) < 2:
            raise ValueError("o nome precisa de letras")
        return " ".join(nome.split())

    @model_validator(mode="after")
    def _um_tipo_so(self):
        if self.grupo in ("core", "panturrilha"):
            self.padrao = self.grupo
        elif self.padrao in ("core", "panturrilha"):
            self.padrao = "isolado"
        return self


class ExercicioJaExiste(Exception):
    def __init__(self, id_: str):
        super().__init__(id_)
        self.id = id_


class LimiteDeExercicios(Exception):
    pass


def _exercicio(r: sqlite3.Row) -> Exercicio:
    return Exercicio(
        r["id"],
        r["nome"],
        r["grupo"],
        r["padrao"],
        EQUIPAMENTOS[r["equipamento"]],
        dono=r["user_id"],
        apagado=bool(r["apagado"]),
    )


def carregar(db) -> None:
    """Na subida do app: os exercícios de todos os alunos deste banco."""
    esquecer_proprios()
    for r in db.execute("SELECT * FROM exercicios_proprios"):
        guardar_proprio(_exercicio(r))


def _saida(r: sqlite3.Row) -> dict:
    return {k: r[k] for k in ("id", "nome", "grupo", "padrao", "equipamento")}


def meus_exercicios(db, user_id: int) -> list[dict]:
    linhas = db.execute(
        "SELECT * FROM exercicios_proprios WHERE user_id = ? AND apagado = 0 ORDER BY nome_busca", (user_id,)
    )
    return [_saida(r) for r in linhas]


def conferir(db, user_id: int, nome: str, id_: str | None = None) -> None:
    """Dois exercícios com o mesmo nome partiriam a "última carga" em duas."""
    busca = normalizar(nome)
    repetido = db.execute(
        "SELECT id FROM exercicios_proprios WHERE user_id = ? AND apagado = 0 AND nome_busca = ? "
        "AND id IS NOT ?",
        (user_id, busca, id_),
    ).fetchone()
    if existente := _DO_CATALOGO.get(busca) or (repetido and repetido["id"]):
        raise ExercicioJaExiste(existente)


def _criar(db, user_id: int, dados: ExercicioProprioIn) -> sqlite3.Row:
    """Criar de novo um que foi apagado traz o mesmo de volta, com o histórico de cargas."""
    conferir(db, user_id, dados.nome)
    total = db.execute(
        "SELECT COUNT(*) AS n FROM exercicios_proprios WHERE user_id = ? AND apagado = 0", (user_id,)
    ).fetchone()["n"]
    if total >= LIMITE_PROPRIOS:
        raise LimiteDeExercicios
    busca = normalizar(dados.nome)
    antigo = db.execute(
        "SELECT id FROM exercicios_proprios WHERE user_id = ? AND nome_busca = ? ORDER BY rowid DESC LIMIT 1",
        (user_id, busca),
    ).fetchone()
    id_ = antigo["id"] if antigo else f"meu_{secrets.token_hex(6)}"
    return db.execute(
        "INSERT INTO exercicios_proprios (id, user_id, nome, nome_busca, grupo, padrao, equipamento) "
        "VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET nome = excluded.nome, "
        "grupo = excluded.grupo, padrao = excluded.padrao, equipamento = excluded.equipamento, "
        "apagado = 0 RETURNING *",
        (id_, user_id, dados.nome, busca, dados.grupo, dados.padrao, dados.equipamento),
    ).fetchone()


def _corrigir(db, user_id: int, dados: ExercicioProprioIn, id_: str) -> sqlite3.Row | None:
    conferir(db, user_id, dados.nome, id_)
    return db.execute(
        "UPDATE exercicios_proprios SET nome = ?, nome_busca = ?, grupo = ?, padrao = ?, "
        "equipamento = ? WHERE id = ? AND user_id = ? AND apagado = 0 RETURNING *",
        (dados.nome, normalizar(dados.nome), dados.grupo, dados.padrao, dados.equipamento, id_, user_id),
    ).fetchone()


def salvar_exercicios(
    db, user_id: int, exercicios: list[ExercicioProprioIn], id_: str | None = None
) -> list[dict]:
    """Cria todos ou nenhum; com `id_`, corrige esse (lista vazia se ele não é do aluno)."""
    with _TRAVA:
        db.execute("BEGIN IMMEDIATE")
        try:
            linhas = [
                _corrigir(db, user_id, e, id_) if id_ is not None else _criar(db, user_id, e)
                for e in exercicios
            ]
            db.execute("COMMIT")
        except BaseException:
            db.execute("ROLLBACK")
            raise
        linhas = [r for r in linhas if r is not None]
        for r in linhas:
            guardar_proprio(_exercicio(r))
    return [_saida(r) for r in linhas]


# ---------- rotas ----------

router = APIRouter(prefix="/api/exercicios/meus")


def _salvar_pela_rota(db, user_id: int, dados: ExercicioProprioIn, id_: str | None = None) -> dict:
    try:
        salvos = salvar_exercicios(db, user_id, [dados], id_)
    except ExercicioJaExiste:
        raise HTTPException(409, "exercicio_ja_existe") from None
    except LimiteDeExercicios:
        raise HTTPException(409, "limite_de_exercicios") from None
    if not salvos:
        raise HTTPException(404, "exercicio_inexistente")
    return salvos[0]


@router.get("")
def rota_meus(user_id: UserId, db: Db) -> list[dict]:
    return meus_exercicios(db, user_id)


@router.post("", status_code=201)
def rota_criar(dados: ExercicioProprioIn, user_id: UserId, db: Db) -> dict:
    return _salvar_pela_rota(db, user_id, dados)


@router.put("/{id_}")
def rota_corrigir(id_: str, dados: ExercicioProprioIn, user_id: UserId, db: Db) -> dict:
    return _salvar_pela_rota(db, user_id, dados, id_)


@router.delete("/{id_}", status_code=204)
def rota_apagar(id_: str, user_id: UserId, db: Db) -> Response:
    with _TRAVA:
        apagado = db.execute(
            "UPDATE exercicios_proprios SET apagado = 1 WHERE id = ? AND user_id = ? AND apagado = 0",
            (id_, user_id),
        )
        if apagado.rowcount == 0:
            raise HTTPException(404, "exercicio_inexistente")
        esconder_proprio(id_)
    return Response(status_code=204)
