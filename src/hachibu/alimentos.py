"""Alimentos: a TACO (4ª ed., NEPA-UNICAMP 2011), os complementos e os do próprio aluno (rótulo de produto).

Os três ficam na tabela `foods`; o que tem `user_id` só existe para o dono. Quem lê por id vindo de fora
(rota ou coach) filtra com VISIVEL.
"""

import csv
import re
import sqlite3
import unicodedata
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from hachibu.auth import UserId
from hachibu.db import Db

TACO_CSV = Path(__file__).parent / "data" / "taco.csv"
# O que a TACO não tem (leite líquido, whey), com a fonte de cada valor no arquivo. Ids a partir de 10001.
EXTRAS_CSV = Path(__file__).parent / "data" / "alimentos_extra.csv"
VISIVEL = "(user_id IS NULL OR user_id = ?)"
MEUS = "Meus alimentos"
# Longe dos ids da TACO e dos complementos, que ainda podem crescer.
PRIMEIRO_ID_PROPRIO = 1_000_000
LIMITE_PROPRIOS = 300
VALORES = ("kcal", "proteina_g", "carbo_g", "gordura_g", "fibra_g")


def normalizar(texto: str) -> str:
    """Minúsculas, sem acento, só letras, dígitos e espaços simples."""
    sem_acento = unicodedata.normalize("NFKD", texto).encode("ascii", "ignore").decode()
    return " ".join(re.sub(r"[^a-z0-9]+", " ", sem_acento.lower()).split())


def carregar_taco(conn: sqlite3.Connection) -> int:
    """Insere a TACO se a tabela estiver vazia. Devolve quantos alimentos inseriu."""
    if conn.execute("SELECT 1 FROM foods LIMIT 1").fetchone():
        return 0
    with TACO_CSV.open(encoding="utf-8") as f:
        linhas = [
            (int(r["id"]), r["nome"], normalizar(r["nome"]), r["categoria"], *(float(r[v]) for v in VALORES))
            for r in csv.DictReader(f)
        ]
    conn.execute("BEGIN")
    conn.executemany(
        "INSERT INTO foods (id, nome, nome_busca, categoria, kcal, proteina_g, carbo_g, gordura_g, fibra_g) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        linhas,
    )
    conn.execute("COMMIT")
    return len(linhas)


def carregar_extras(conn: sqlite3.Connection) -> int:
    """Insere os complementos que faltarem (a cada partida: entram também num banco que já tem a TACO)."""
    with EXTRAS_CSV.open(encoding="utf-8") as f:
        linhas = [
            (int(r["id"]), r["nome"], normalizar(r["nome"]), r["categoria"], *(float(r[v]) for v in VALORES))
            for r in csv.DictReader(f)
        ]
    antes = conn.execute("SELECT COUNT(*) FROM foods").fetchone()[0]
    conn.execute("BEGIN")
    conn.executemany(
        "INSERT OR IGNORE INTO foods (id, nome, nome_busca, categoria, kcal, proteina_g, carbo_g, gordura_g, "
        "fibra_g) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        linhas,
    )
    conn.execute("COMMIT")
    return conn.execute("SELECT COUNT(*) FROM foods").fetchone()[0] - antes


def buscar_alimentos(
    conn: sqlite3.Connection, q: str, limite: int = 20, user_id: int | None = None
) -> list[dict]:
    """Todos os termos precisam aparecer no nome. Sem `user_id`, só os alimentos de todos.

    Ordem: os do aluno, quem começa pelo 1º termo, depois o nome mais curto.
    """
    termos = normalizar(q).split()
    if not termos:
        return []
    filtros = " AND ".join("nome_busca LIKE ?" for _ in termos)

    def buscar(dono: int | None) -> list[dict]:
        linhas = conn.execute(
            "SELECT id, nome, categoria, kcal, proteina_g, carbo_g, gordura_g, porcao_g FROM foods "
            f"WHERE {filtros} AND apagado = 0 AND user_id IS ? "
            "ORDER BY nome_busca NOT LIKE ?, length(nome_busca), nome_busca LIMIT ?",
            (*(f"%{t}%" for t in termos), dono, f"{termos[0]}%", limite),
        ).fetchall()
        return [dict(r) for r in linhas]

    de_todos = buscar(None)
    proprios = buscar(user_id) if user_id is not None else []
    # Os do aluno vêm primeiro, mas dividem o espaço: oito marcas de leite não podem esconder o leite da TACO.
    proprios = proprios[: max(limite // 2, limite - len(de_todos))]
    return proprios + de_todos[: limite - len(proprios)]


def alimentos_por_id(db, ids: list[int]) -> dict[int, dict]:
    """Os alimentos como a busca os devolve, inclusive os apagados que ainda são usados. Só para ids que já
    foram conferidos (VISIVEL) quando entraram."""
    linhas = db.execute(
        "SELECT id, nome, categoria, kcal, proteina_g, carbo_g, gordura_g, porcao_g FROM foods "
        f"WHERE id IN ({', '.join('?' for _ in ids)})",
        ids,
    )
    return {r["id"]: dict(r) for r in linhas}


router = APIRouter(prefix="/api")


@router.get("/alimentos")
def rota_buscar(user_id: UserId, db: Db, q: Annotated[str, Query(min_length=2, max_length=60)]) -> list[dict]:
    return buscar_alimentos(db, q, user_id=user_id)


# ---------- meus alimentos ----------


class AlimentoIn(BaseModel):
    """Um produto como está no rótulo: os valores são da porção."""

    model_config = ConfigDict(extra="forbid")
    nome: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=80)] = Field(
        description="produto e marca, ex.: Iogurte natural Marca X"
    )
    porcao_g: float = Field(ge=1, le=2000, description="porção do rótulo em gramas (ou ml)")
    kcal: float = Field(ge=0, le=5000, description="kcal da porção (kcal, não kJ)")
    proteina_g: float = Field(ge=0, le=500)
    carbo_g: float = Field(ge=0, le=1000)
    gordura_g: float = Field(ge=0, le=500)

    @model_validator(mode="after")
    def _possivel(self):
        # 5% de folga: o rótulo arredonda.
        if self.proteina_g + self.carbo_g + self.gordura_g > self.porcao_g * 1.05:
            raise ValueError("proteína, carbo e gordura somam mais do que a porção")
        if self.kcal > self.porcao_g * 9 * 1.05:
            raise ValueError("calorias demais para a porção (confira se não é o valor em kJ)")
        return self

    def avisos(self) -> list[str]:
        """Fibra, álcool e adoçantes afastam a conta do rótulo, então a diferença só avisa."""
        conta = 4 * self.proteina_g + 4 * self.carbo_g + 9 * self.gordura_g
        if abs(conta - self.kcal) <= max(20, 0.25 * self.kcal):
            return []
        return [f"pelos macros, a porção teria cerca de {conta:.0f} kcal, e o cadastro diz {self.kcal:.0f}"]


class NomeRepetido(Exception):
    def __init__(self, alimento_id: int):
        super().__init__(alimento_id)
        self.alimento_id = alimento_id


class LimiteDeAlimentos(Exception):
    pass


def _por_porcao(r: sqlite3.Row) -> dict:
    macros = ("kcal", "proteina_g", "carbo_g", "gordura_g")
    return {"id": r["id"], "nome": r["nome"], "porcao_g": r["porcao_g"]} | {
        m: round(r[m] * r["porcao_g"] / 100, 2) for m in macros
    }


def meus_alimentos(db, user_id: int) -> list[dict]:
    linhas = db.execute(
        "SELECT * FROM foods WHERE user_id = ? AND apagado = 0 ORDER BY nome_busca", (user_id,)
    )
    return [_por_porcao(r) for r in linhas]


def salvar_alimento(db, user_id: int, dados: AlimentoIn, id_: int | None = None) -> dict | None:
    """Cria, ou corrige o de `id_` (None se ele não é do aluno). O que já foi registrado não muda: cada
    refeição guarda os próprios valores."""
    busca = normalizar(dados.nome)
    por_100 = [
        getattr(dados, m) * 100 / dados.porcao_g for m in ("kcal", "proteina_g", "carbo_g", "gordura_g")
    ]
    db.execute("BEGIN IMMEDIATE")
    try:
        repetido = db.execute(
            "SELECT id FROM foods WHERE user_id = ? AND apagado = 0 AND nome_busca = ? AND id IS NOT ?",
            (user_id, busca, id_),
        ).fetchone()
        if repetido:
            raise NomeRepetido(repetido["id"])
        if id_ is None:
            total = db.execute(
                "SELECT COUNT(*) AS n FROM foods WHERE user_id = ? AND apagado = 0", (user_id,)
            ).fetchone()["n"]
            if total >= LIMITE_PROPRIOS:
                raise LimiteDeAlimentos
            linha = db.execute(
                "INSERT INTO foods (id, user_id, categoria, nome, nome_busca, porcao_g, kcal, proteina_g, "
                "carbo_g, gordura_g, fibra_g) SELECT MAX(COALESCE(MAX(id) + 1, 0), ?), ?, ?, ?, ?, ?, ?, ?, "
                "?, ?, 0 FROM foods RETURNING *",
                (PRIMEIRO_ID_PROPRIO, user_id, MEUS, dados.nome, busca, dados.porcao_g, *por_100),
            ).fetchone()
        else:
            linha = db.execute(
                "UPDATE foods SET nome = ?, nome_busca = ?, porcao_g = ?, kcal = ?, proteina_g = ?, "
                "carbo_g = ?, gordura_g = ? WHERE id = ? AND user_id = ? AND apagado = 0 RETURNING *",
                (dados.nome, busca, dados.porcao_g, *por_100, id_, user_id),
            ).fetchone()
        db.execute("COMMIT")
    except BaseException:
        db.execute("ROLLBACK")
        raise
    return _por_porcao(linha) | {"avisos": dados.avisos()} if linha else None


@router.get("/alimentos/meus")
def rota_meus(user_id: UserId, db: Db) -> list[dict]:
    return meus_alimentos(db, user_id)


def _salvar_pela_rota(db, user_id: int, dados: AlimentoIn, id_: int | None = None) -> dict:
    try:
        salvo = salvar_alimento(db, user_id, dados, id_)
    except NomeRepetido:
        raise HTTPException(409, "alimento_repetido") from None
    except LimiteDeAlimentos:
        raise HTTPException(409, "limite_de_alimentos") from None
    if salvo is None:
        raise HTTPException(404, "alimento_inexistente")
    return salvo


@router.post("/alimentos/meus", status_code=201)
def rota_criar(dados: AlimentoIn, user_id: UserId, db: Db) -> dict:
    return _salvar_pela_rota(db, user_id, dados)


@router.put("/alimentos/meus/{id_}")
def rota_corrigir(id_: int, dados: AlimentoIn, user_id: UserId, db: Db) -> dict:
    return _salvar_pela_rota(db, user_id, dados, id_)


@router.delete("/alimentos/meus/{id_}", status_code=204)
def rota_apagar(id_: int, user_id: UserId, db: Db) -> Response:
    apagado = db.execute(
        "UPDATE foods SET apagado = 1 WHERE id = ? AND user_id = ? AND apagado = 0", (id_, user_id)
    )
    if apagado.rowcount == 0:
        raise HTTPException(404, "alimento_inexistente")
    return Response(status_code=204)
