"""Rotina de suplementos: a lista do aluno (nome, dose, horários), o check de cada dose do dia e, para o que
tem valor nutricional (ex.: whey), a refeição que entra no diário ao marcar e sai ao desmarcar."""

import json
import re

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from hachibu.alimentos import VISIVEL
from hachibu.auth import UserId
from hachibu.db import Db
from hachibu.diario import (
    MACROS,
    AlimentoInexistente,
    _agora,
    _hoje,
    apagar_refeicao,
    gravar_refeicao,
    itens_da_taco,
)

router = APIRouter(prefix="/api")
HORA = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


class SuplementoIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    nome: str = Field(min_length=2, max_length=40)
    dose: str = Field(min_length=1, max_length=40)
    horarios: list[str] = Field(min_length=1, max_length=6)
    # Conta na dieta: o alimento da base (TACO e extras) e quantos gramas por dose.
    alimento_id: int | None = None
    gramas: float | None = Field(default=None, gt=0, le=200)

    @field_validator("horarios")
    @classmethod
    def _horas(cls, v: list[str]) -> list[str]:
        if any(not HORA.match(h) for h in v):
            raise ValueError("horários no formato HH:MM (ex.: 08:00)")
        return sorted(set(v))

    @model_validator(mode="after")
    def _alimento_com_gramas(self):
        if (self.alimento_id is None) != (self.gramas is None):
            raise ValueError("para contar na dieta, informe o alimento e os gramas por dose")
        return self


class TomadoIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    horario: str


class ErroSuplemento(Exception):
    def __init__(self, status: int, mensagem: str):
        self.status, self.mensagem = status, mensagem


def _dict(row, db) -> dict:
    alimento = None
    if row["alimento_id"] is not None:
        a = db.execute("SELECT nome FROM foods WHERE id = ?", (row["alimento_id"],)).fetchone()
        alimento = a["nome"] if a else None
    return {
        "id": row["id"],
        "nome": row["nome"],
        "dose": row["dose"],
        "horarios": json.loads(row["horarios"]),
        "alimento_id": row["alimento_id"],
        "gramas": row["gramas"],
        "alimento": alimento,
    }


def _conferir_alimento(db, user_id: int, dados: SuplementoIn) -> None:
    if (
        dados.alimento_id is not None
        and not db.execute(
            f"SELECT 1 FROM foods WHERE id = ? AND {VISIVEL}", (dados.alimento_id, user_id)
        ).fetchone()
    ):
        raise ErroSuplemento(422, "alimento_inexistente")


def listar(db, user_id: int) -> list[dict]:
    rows = db.execute(
        "SELECT * FROM suplementos WHERE user_id = ? AND ativo = 1 ORDER BY id", (user_id,)
    ).fetchall()
    return [_dict(r, db) for r in rows]


def salvar(db, user_id: int, dados: SuplementoIn, criado_em: str, id_: int | None = None) -> dict:
    """Cadastra (sem `id_`) ou edita um suplemento do aluno."""
    _conferir_alimento(db, user_id, dados)
    valores = (dados.nome, dados.dose, json.dumps(dados.horarios), dados.alimento_id, dados.gramas)
    if id_ is None:
        cur = db.execute(
            "INSERT INTO suplementos (user_id, nome, dose, horarios, alimento_id, gramas, criado_em) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (user_id, *valores, criado_em),
        )
        id_ = cur.lastrowid
    elif not db.execute(
        "UPDATE suplementos SET nome = ?, dose = ?, horarios = ?, alimento_id = ?, gramas = ? "
        "WHERE id = ? AND user_id = ? AND ativo = 1",
        (*valores, id_, user_id),
    ).rowcount:
        raise ErroSuplemento(404, "suplemento_inexistente")
    return _dict(db.execute("SELECT * FROM suplementos WHERE id = ?", (id_,)).fetchone(), db)


def remover(db, user_id: int, id_: int) -> None:
    """Sai da lista (o histórico das doses fica)."""
    if not db.execute(
        "UPDATE suplementos SET ativo = 0 WHERE id = ? AND user_id = ? AND ativo = 1", (id_, user_id)
    ).rowcount:
        raise ErroSuplemento(404, "suplemento_inexistente")


def doses_do_dia(db, user_id: int, dia: str) -> list[dict]:
    """Cada horário de cada suplemento ativo, na ordem do dia, com o check (tomado_id) se já foi tomado."""
    tomados = {
        (r["suplemento_id"], r["horario"]): r["id"]
        for r in db.execute(
            "SELECT id, suplemento_id, horario FROM suplementos_tomados WHERE user_id = ? AND data = ?",
            (user_id, dia),
        )
    }
    doses = [
        {
            "suplemento_id": s["id"],
            "nome": s["nome"],
            "dose": s["dose"],
            "horario": h,
            "tomado_id": tomados.get((s["id"], h)),
        }
        for s in listar(db, user_id)
        for h in s["horarios"]
    ]
    # Tomadas hoje e que saíram da rotina (horário trocado, suplemento removido): continuam no dia, para
    # desmarcar (senão a refeição ficaria no diário sem check, e marcar o horário novo contaria em dobro).
    na_rotina = {(d["suplemento_id"], d["horario"]) for d in doses}
    for t in db.execute(
        "SELECT t.id, t.suplemento_id, t.horario, s.nome, s.dose FROM suplementos_tomados t "
        "JOIN suplementos s ON s.id = t.suplemento_id WHERE t.user_id = ? AND t.data = ?",
        (user_id, dia),
    ):
        if (t["suplemento_id"], t["horario"]) not in na_rotina:
            doses.append(
                {
                    "suplemento_id": t["suplemento_id"],
                    "nome": t["nome"],
                    "dose": t["dose"],
                    "horario": t["horario"],
                    "tomado_id": t["id"],
                }
            )
    return sorted(doses, key=lambda d: (d["horario"], d["nome"]))


def marcar_tomado(db, user_id: int, id_: int, horario: str, dia: str, criado_em: str) -> dict:
    """Marca a dose (uma por dia e horário: marcar de novo devolve a mesma). Com alimento, entra no diário."""
    row = db.execute(
        "SELECT * FROM suplementos WHERE id = ? AND user_id = ? AND ativo = 1", (id_, user_id)
    ).fetchone()
    if row is None:
        raise ErroSuplemento(404, "suplemento_inexistente")
    if horario not in json.loads(row["horarios"]):
        raise ErroSuplemento(422, "horario_fora_da_lista")
    # Reserva a dose primeiro: com dois "marcar" ao mesmo tempo (duas abas, o coach e o aluno), só quem
    # reservou grava a refeição; o outro recebe a mesma dose (o UNIQUE do banco decide).
    reservada = db.execute(
        "INSERT INTO suplementos_tomados (suplemento_id, user_id, data, horario, criado_em) "
        "VALUES (?, ?, ?, ?, ?) ON CONFLICT (suplemento_id, data, horario) DO NOTHING RETURNING id",
        (id_, user_id, dia, horario, criado_em),
    ).fetchone()
    if reservada is None:
        existente = db.execute(
            "SELECT id, meal_id FROM suplementos_tomados "
            "WHERE suplemento_id = ? AND data = ? AND horario = ?",
            (id_, dia, horario),
        ).fetchone()
        return {"id": existente["id"], "meal_id": existente["meal_id"]}
    meal_id = None
    if row["alimento_id"] is not None:
        try:
            itens = itens_da_taco(db, user_id, [(row["alimento_id"], row["gramas"])])
            totais = {m: sum(i[m] for i in itens) for m in MACROS}
            meal_id = gravar_refeicao(
                db, user_id, dia, criado_em, f"{row['nome']} (suplemento)", itens, totais, "taco"
            )
        except BaseException as e:
            db.execute("DELETE FROM suplementos_tomados WHERE id = ?", (reservada["id"],))  # desfaz a reserva
            if isinstance(e, AlimentoInexistente):
                raise ErroSuplemento(422, "alimento_inexistente") from None
            raise
        db.execute("UPDATE suplementos_tomados SET meal_id = ? WHERE id = ?", (meal_id, reservada["id"]))
    return {"id": reservada["id"], "meal_id": meal_id}


def desmarcar(db, user_id: int, tomado_id: int) -> None:
    row = db.execute(
        "DELETE FROM suplementos_tomados WHERE id = ? AND user_id = ? RETURNING meal_id", (tomado_id, user_id)
    ).fetchone()
    if row is None:
        raise ErroSuplemento(404, "dose_inexistente")
    if row["meal_id"] is not None:
        apagar_refeicao(db, user_id, row["meal_id"])  # a dose sai da dieta junto


def _http(funcao, *args):
    try:
        return funcao(*args)
    except ErroSuplemento as e:
        raise HTTPException(e.status, e.mensagem) from None


@router.get("/suplementos")
def get_suplementos(user_id: UserId, db: Db) -> list[dict]:
    return listar(db, user_id)


@router.post("/suplementos", status_code=201)
def post_suplemento(dados: SuplementoIn, request: Request, user_id: UserId, db: Db) -> dict:
    return _http(salvar, db, user_id, dados, _agora(request).isoformat())


@router.put("/suplementos/{id_}")
def put_suplemento(id_: int, dados: SuplementoIn, request: Request, user_id: UserId, db: Db) -> dict:
    return _http(salvar, db, user_id, dados, _agora(request).isoformat(), id_)


@router.delete("/suplementos/{id_}", status_code=204)
def delete_suplemento(id_: int, user_id: UserId, db: Db) -> Response:
    _http(remover, db, user_id, id_)
    return Response(status_code=204)


@router.get("/suplementos/hoje")
def get_doses(request: Request, user_id: UserId, db: Db) -> list[dict]:
    return doses_do_dia(db, user_id, _hoje(request))


@router.post("/suplementos/{id_}/tomado", status_code=201)
def post_tomado(id_: int, dados: TomadoIn, request: Request, user_id: UserId, db: Db) -> dict:
    return _http(marcar_tomado, db, user_id, id_, dados.horario, _hoje(request), _agora(request).isoformat())


@router.delete("/suplementos/tomado/{tomado_id}", status_code=204)
def delete_tomado(tomado_id: int, user_id: UserId, db: Db) -> Response:
    _http(desmarcar, db, user_id, tomado_id)
    return Response(status_code=204)
