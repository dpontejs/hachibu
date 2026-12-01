"""Pesagens e a tendência do peso.

O peso do dia oscila 1 a 2 kg com água e sal: o que importa é a tendência. Ela funciona com pesagem
semanal: o "atual" é a média dos últimos 7 dias (ou a última pesagem, se tiver até 28 dias) e a variação
por semana é a inclinação de uma regressão linear sobre as pesagens das últimas 8 semanas.
"""

from datetime import UTC, date, datetime, timedelta

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from hachibu.auth import UserId
from hachibu.db import Db
from hachibu.diario import _hoje as data_de_hoje  # o mesmo relógio do diário (fuso do app)
from hachibu.perfil import ler_metas, ler_perfil

router = APIRouter(prefix="/api")

JANELA_ATUAL_DIAS = 7
JANELA_TENDENCIA_DIAS = 56
# Com 2 pesagens a uma semana, a "tendência" é quase só o ruído do dia: 3 pesagens, ou 2 semanas de intervalo.
MIN_PESAGENS_TENDENCIA = 3
MIN_INTERVALO_TENDENCIA_DIAS = 14
# Uma pesagem mais velha que isso não é "o peso de agora" (nem motivo para mexer no Perfil).
VALIDADE_ATUAL_DIAS = 28
DIAS_PARA_TRAS = 365
# A partir de quanto o peso do Perfil (e as metas) ficam desatualizados: abaixo disso é oscilação.
AFASTAMENTO_PERFIL_KG = 2.0


class PesoIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    peso_kg: float = Field(ge=30, le=250)
    data: date | None = None


def _dias(d: str, hoje: date) -> int:
    return (hoje - date.fromisoformat(d)).days


def inclinacao_por_dia(pesagens: list[dict], hoje: date) -> float:
    """Inclinação (kg por dia) da regressão linear das pesagens. Exige pelo menos 2 datas diferentes."""
    xs = [-_dias(p["data"], hoje) for p in pesagens]
    ys = [p["peso_kg"] for p in pesagens]
    mx, my = sum(xs) / len(xs), sum(ys) / len(ys)
    return sum((x - mx) * (y - my) for x, y in zip(xs, ys, strict=True)) / sum((x - mx) ** 2 for x in xs)


def resumo_peso(pesagens: list[dict], hoje: date, peso_perfil: float, origem_metas: str = "formula") -> dict:
    """`pesagens`: dicts com data (ISO) e peso_kg, em qualquer ordem."""
    ordenadas = sorted(pesagens, key=lambda p: p["data"])
    atual = None
    if ordenadas:
        recentes = [p["peso_kg"] for p in ordenadas if _dias(p["data"], hoje) < JANELA_ATUAL_DIAS]
        if recentes:
            atual = round(sum(recentes) / len(recentes), 1)
        elif _dias(ordenadas[-1]["data"], hoje) <= VALIDADE_ATUAL_DIAS:
            atual = ordenadas[-1]["peso_kg"]
    janela = [p for p in ordenadas if _dias(p["data"], hoje) < JANELA_TENDENCIA_DIAS]
    variacao = None
    intervalo = _dias(janela[0]["data"], hoje) - _dias(janela[-1]["data"], hoje) if janela else 0
    if (
        len(janela) >= 2
        and intervalo >= 7
        and (len(janela) >= MIN_PESAGENS_TENDENCIA or intervalo >= MIN_INTERVALO_TENDENCIA_DIAS)
    ):
        variacao = round(inclinacao_por_dia(janela, hoje) * 7, 2)  # kg por semana
    return {
        "atual_kg": atual,
        "ultima_data": ordenadas[-1]["data"] if ordenadas else None,
        "variacao_semanal_kg": variacao,
        "peso_perfil": peso_perfil,
        "atualizar_perfil": atual is not None and abs(atual - peso_perfil) >= AFASTAMENTO_PERFIL_KG,
        # A tela avisa antes: atualizar o Perfil recalcula a meta pela fórmula (some o ajuste do coach;
        # a do nutricionista continua valendo).
        "origem_metas": origem_metas,
    }


def _perfil(db, user_id: int):
    perfil = ler_perfil(db, user_id)
    if perfil is None:
        raise HTTPException(409, "perfil_incompleto")
    return perfil


def registrar_peso(db, user_id: int, hoje: date, dados: PesoIn) -> dict:
    """Grava a pesagem do dia (ou corrige a desse dia). Hoje ou até um ano atrás; até 1 dia à frente (folga
    para quem pesa perto da meia-noite em outro fuso)."""
    _perfil(db, user_id)
    dia = dados.data or hoje
    if dia > hoje + timedelta(days=1) or dia < hoje - timedelta(days=DIAS_PARA_TRAS):
        raise ValueError("a data da pesagem precisa ser de hoje ou de até um ano atrás")
    row = db.execute(
        "INSERT INTO pesagens (user_id, data, peso_kg, criado_em) VALUES (?, ?, ?, ?) "
        "ON CONFLICT(user_id, data) DO UPDATE SET peso_kg = excluded.peso_kg "
        "RETURNING id, data, peso_kg",
        (user_id, dia.isoformat(), round(dados.peso_kg, 1), datetime.now(UTC).isoformat()),
    ).fetchone()
    return dict(row)


def ler_pesos(db, user_id: int, hoje: date) -> dict:
    perfil = _perfil(db, user_id)
    pesagens = [
        dict(r)
        for r in db.execute(
            "SELECT id, data, peso_kg FROM pesagens WHERE user_id = ? AND data >= ? ORDER BY data DESC",
            (user_id, (hoje - timedelta(days=DIAS_PARA_TRAS)).isoformat()),
        )
    ]
    metas = ler_metas(db, user_id)
    origem = metas.origem if metas else "formula"
    return {"pesagens": pesagens, **resumo_peso(pesagens, hoje, perfil.peso_kg, origem)}


def _hoje(request: Request) -> date:
    return date.fromisoformat(data_de_hoje(request))


@router.post("/pesos", status_code=201)
def post_peso(dados: PesoIn, request: Request, user_id: UserId, db: Db) -> dict:
    try:
        return registrar_peso(db, user_id, _hoje(request), dados)
    except ValueError:
        raise HTTPException(422, "data_invalida") from None


@router.get("/pesos")
def get_pesos(request: Request, user_id: UserId, db: Db) -> dict:
    return ler_pesos(db, user_id, _hoje(request))


@router.delete("/pesos/{peso_id}", status_code=204)
def delete_peso(peso_id: int, user_id: UserId, db: Db) -> Response:
    apagado = db.execute(
        "DELETE FROM pesagens WHERE id = ? AND user_id = ? RETURNING id", (peso_id, user_id)
    ).fetchone()
    if apagado is None:
        raise HTTPException(404, "pesagem_inexistente")
    return Response(status_code=204)
