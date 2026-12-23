"""Gasto real: quanto o aluno gasta de verdade, pelo que comeu e pelo que o peso fez.

    gasto ≈ média do que comeu − (variação do peso em kg/dia × 7.700 kcal/kg)

A fórmula (TMB × fator + treinos) erra ±10% por pessoa; isto mede. Mas só com dados suficientes: com
poucas pesagens ou refeições faltando, o número engana (um dia sem registro parece um dia sem comer).

Viés conhecido: quem registra só parte do que come todo dia passa na régua do dia completo e o gasto sai
subestimado. Por isso, nos limites de segurança da meta, o gasto medido fica preso a ±15% da fórmula
(coach/ferramentas.py: validar_ajuste_metas).
"""

from datetime import date, timedelta

from fastapi import APIRouter, Request

from hachibu.auth import UserId
from hachibu.db import Db
from hachibu.diario import _hoje as data_de_hoje
from hachibu.metas import gasto_diario
from hachibu.perfil import ler_metas, ler_perfil, plano_das_metas
from hachibu.peso import inclinacao_por_dia

router = APIRouter(prefix="/api")

KCAL_POR_KG = 7700
JANELA_DIAS = 28
MIN_INTERVALO_PESAGENS_DIAS = 21
MIN_COBERTURA = 0.8
# Um dia com menos da metade da meta registrada provavelmente teve refeições sem registro: não conta.
DIA_COMPLETO = 0.5
PLAUSIVEL = (1200, 5000)


def estimar(
    pesagens: list[dict], consumo: dict[str, float], hoje: date, meta_kcal: float, formula_kcal: float = 0
) -> dict:
    """`pesagens`: dicts com data e peso_kg; `consumo`: kcal por dia (ISO). Hoje não conta (pela metade)."""
    inicio = hoje - timedelta(days=JANELA_DIAS)
    janela = sorted(
        (p for p in pesagens if inicio.isoformat() <= p["data"] < hoje.isoformat()), key=lambda p: p["data"]
    )
    base = {"disponivel": False, "janela_dias": JANELA_DIAS}
    # Uma pesagem em cada semana da janela: pesagens amontoadas deixariam uma só dominar a regressão.
    semanas_sem = [
        k
        for k in range(JANELA_DIAS // 7)
        if not any(
            (hoje - timedelta(days=7 * (k + 1))).isoformat()
            <= p["data"]
            < (hoje - timedelta(days=7 * k)).isoformat()
            for p in janela
        )
    ]
    if semanas_sem:
        return base | {
            "motivo": "Faltam pesagens: precisa de pelo menos uma em cada semana dos últimos "
            f"{JANELA_DIAS} dias (faltam {len(semanas_sem)} de {JANELA_DIAS // 7} semanas)."
        }
    primeiro = date.fromisoformat(janela[0]["data"])
    ultimo = date.fromisoformat(janela[-1]["data"])
    if (ultimo - primeiro).days < MIN_INTERVALO_PESAGENS_DIAS:
        return base | {
            "motivo": f"As pesagens cobrem só {(ultimo - primeiro).days} dias: precisa de pelo menos "
            f"{MIN_INTERVALO_PESAGENS_DIAS} entre a primeira e a última."
        }
    # A comida do mesmo período que o peso (da primeira à última pesagem). A régua do dia completo é a maior
    # entre a meta e a fórmula: uma meta baixa (nutricionista) não pode tornar "completo" um dia de 600 kcal.
    dias = [(primeiro + timedelta(days=i)).isoformat() for i in range((ultimo - primeiro).days + 1)]
    regua = max(meta_kcal, formula_kcal) * DIA_COMPLETO
    completos = [consumo[d] for d in dias if consumo.get(d, 0) >= regua]
    if len(completos) < MIN_COBERTURA * len(dias):
        return base | {
            "motivo": f"Registre as refeições em mais dias: {len(completos)} de {len(dias)} dias completos "
            f"(precisa de {round(MIN_COBERTURA * 100)}%).",
            "dias_completos": len(completos),
            "dias": len(dias),
        }
    ingestao = sum(completos) / len(completos)
    kg_por_dia = inclinacao_por_dia(janela, hoje)
    gasto = ingestao - kg_por_dia * KCAL_POR_KG
    # Incerteza: o erro-padrão da inclinação (pela dispersão das pesagens em volta da reta) × 7.700.
    xs = [(date.fromisoformat(p["data"]) - hoje).days for p in janela]
    mx = sum(xs) / len(xs)
    my = sum(p["peso_kg"] for p in janela) / len(janela)
    residuos = [p["peso_kg"] - (my + kg_por_dia * (x - mx)) for p, x in zip(janela, xs, strict=True)]
    sxx = sum((x - mx) ** 2 for x in xs)
    erro = (sum(r * r for r in residuos) / (len(janela) - 2)) ** 0.5 / sxx**0.5 * KCAL_POR_KG
    if not PLAUSIVEL[0] <= gasto <= PLAUSIVEL[1]:
        return base | {
            "motivo": "Os registros não fecham com o peso: confira se as refeições estão completas.",
        }
    return {
        "disponivel": True,
        "janela_dias": JANELA_DIAS,
        "gasto_kcal": round(gasto),
        "erro_kcal": round(erro),
        "ingestao_media": round(ingestao),
        "variacao_semanal_kg": round(kg_por_dia * 7, 2),
        "dias_completos": len(completos),
        "dias": len(dias),
        "pesagens": len(janela),
    }


def do_usuario(db, user_id: int, hoje: date) -> dict:
    """Estimativa do aluno com os dados do banco, ao lado do gasto pela fórmula (para comparar)."""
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
    formula = gasto_diario(perfil, *plano_das_metas(db, user_id))
    meta = metas.kcal if metas else formula
    return estimar(pesagens, consumo, hoje, meta, formula) | {"formula_kcal": round(formula)}


@router.get("/gasto-real")
def get_gasto_real(request: Request, user_id: UserId, db: Db) -> dict:
    return do_usuario(db, user_id, date.fromisoformat(data_de_hoje(request)))
