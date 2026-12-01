"""Gasto real: quanto o aluno gasta de verdade, pelo que comeu e pelo que o peso fez.

    gasto ≈ média do que comeu − (variação do peso em kg/dia × 7.700 kcal/kg)

A fórmula (TMB × fator + treinos) erra ±10% por pessoa; isto mede. Mas só com dados suficientes: com
poucas pesagens ou refeições faltando, o número engana (um dia sem registro parece um dia sem comer).
"""

from datetime import date, timedelta

from fastapi import APIRouter, Request

from hachibu.auth import UserId
from hachibu.db import Db
from hachibu.diario import _hoje as data_de_hoje
from hachibu.peso import inclinacao_por_dia

router = APIRouter(prefix="/api")

KCAL_POR_KG = 7700
JANELA_DIAS = 28
MIN_PESAGENS = 4
MIN_INTERVALO_PESAGENS_DIAS = 21
MIN_COBERTURA = 0.8
# Um dia com menos da metade da meta registrada provavelmente teve refeições sem registro: não conta.
DIA_COMPLETO = 0.5
PLAUSIVEL = (1200, 5000)


def estimar(pesagens: list[dict], consumo: dict[str, float], hoje: date, meta_kcal: float) -> dict:
    """`pesagens`: dicts com data e peso_kg; `consumo`: kcal por dia (ISO). Hoje não conta (pela metade)."""
    inicio = hoje - timedelta(days=JANELA_DIAS)
    janela = sorted(
        (p for p in pesagens if inicio.isoformat() <= p["data"] < hoje.isoformat()), key=lambda p: p["data"]
    )
    base = {"disponivel": False, "janela_dias": JANELA_DIAS}
    intervalo = (
        (date.fromisoformat(janela[-1]["data"]) - date.fromisoformat(janela[0]["data"])).days if janela else 0
    )
    if len(janela) < MIN_PESAGENS or intervalo < MIN_INTERVALO_PESAGENS_DIAS:
        return base | {
            "motivo": f"faltam pesagens: {len(janela)} de {MIN_PESAGENS}, em pelo menos 3 semanas "
            f"(nos últimos {JANELA_DIAS} dias)."
        }
    primeiro = date.fromisoformat(janela[0]["data"])
    dias = [(primeiro + timedelta(days=i)).isoformat() for i in range((hoje - primeiro).days)]
    completos = [consumo[d] for d in dias if consumo.get(d, 0) >= meta_kcal * DIA_COMPLETO]
    if len(completos) < MIN_COBERTURA * len(dias):
        return base | {
            "motivo": f"registre as refeições em mais dias: {len(completos)} de {len(dias)} dias completos "
            f"(precisa de {round(MIN_COBERTURA * 100)}%).",
            "dias_completos": len(completos),
            "dias": len(dias),
        }
    ingestao = sum(completos) / len(completos)
    kg_por_dia = inclinacao_por_dia(janela, hoje)
    gasto = ingestao - kg_por_dia * KCAL_POR_KG
    if not PLAUSIVEL[0] <= gasto <= PLAUSIVEL[1]:
        return base | {
            "motivo": "os registros não fecham com o peso: confira se as refeições estão completas.",
        }
    return {
        "disponivel": True,
        "janela_dias": JANELA_DIAS,
        "gasto_kcal": round(gasto),
        "ingestao_media": round(ingestao),
        "variacao_semanal_kg": round(kg_por_dia * 7, 2),
        "dias_completos": len(completos),
        "dias": len(dias),
        "pesagens": len(janela),
    }


def do_usuario(db, user_id: int, hoje: date) -> dict:
    """Estimativa do aluno com os dados do banco, ao lado do gasto pela fórmula (para comparar)."""
    from hachibu.metas import gasto_diario
    from hachibu.perfil import ler_metas, ler_perfil

    perfil = ler_perfil(db, user_id)
    if perfil is None:
        return {"disponivel": False, "motivo": "complete o Perfil antes."}
    metas = ler_metas(db, user_id)
    inicio = (hoje - timedelta(days=JANELA_DIAS)).isoformat()
    pesagens = [
        dict(r)
        for r in db.execute(
            "SELECT data, peso_kg FROM pesagens WHERE user_id = ? AND data >= ?", (user_id, inicio)
        )
    ]
    consumo = {
        r["data"]: r["kcal"]
        for r in db.execute(
            "SELECT data, SUM(kcal) AS kcal FROM meals WHERE user_id = ? AND data >= ? GROUP BY data",
            (user_id, inicio),
        )
    }
    meta = metas.kcal if metas else gasto_diario(perfil)
    return estimar(pesagens, consumo, hoje, meta) | {"formula_kcal": round(gasto_diario(perfil))}


@router.get("/gasto-real")
def get_gasto_real(request: Request, user_id: UserId, db: Db) -> dict:
    return do_usuario(db, user_id, date.fromisoformat(data_de_hoje(request)))
