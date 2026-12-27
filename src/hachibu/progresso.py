"""Progresso de treino para a tela Progresso: força e corrida ao longo das semanas.

Força: a melhor série de cada semana vira uma carga estimada para 1 repetição (Epley: carga × (1 + reps/30)),
o que torna comparáveis "40 kg × 10" e "45 kg × 6". Peso corporal (sem carga) usa as repetições.
Corrida: corridas, minutos e ritmo médio (só das corridas com distância) por semana.
"""

from collections import defaultdict
from datetime import date, timedelta

from fastapi import APIRouter, Request

from hachibu.auth import UserId
from hachibu.db import Db
from hachibu.diario import _hoje as data_de_hoje
from hachibu.treino import aerobico
from hachibu.treino.exercicios import por_id

router = APIRouter(prefix="/api")

SEMANAS = 12
MAX_EXERCICIOS = 6
SEMANAS_CORRIDA = 6


# Acima disso Epley superestima e fica instável: repetições extras não sobem a estimativa.
MAX_REPS_EPLEY = 12


def e1rm(carga: float, reps: int) -> float:
    if reps <= 1:
        return round(carga, 1)
    return round(carga * (1 + min(reps, MAX_REPS_EPLEY) / 30), 1)


def _segunda(d: date) -> date:
    return d - timedelta(days=d.weekday())


def resumo_forca(series: list[dict]) -> list[dict]:
    """`series`: dicts com data, exercicio_id, carga_kg (None ou 0 = peso corporal), reps e sessao_id."""
    # Uma unidade por exercício: kg se houve alguma série com carga na janela, senão repetições. Misturar
    # as duas daria "12 → 6 kg ▼" (repetições comparadas com kg).
    com_carga = {s["exercicio_id"] for s in series if s["carga_kg"]}
    por_ex: dict[str, dict[str, dict]] = defaultdict(dict)
    sessoes: dict[str, set] = defaultdict(set)
    for s in series:
        semana = _segunda(date.fromisoformat(s["data"])).isoformat()
        corporal = not s["carga_kg"]
        if corporal == (s["exercicio_id"] in com_carga):
            continue  # série da outra unidade
        valor = float(s["reps"]) if corporal else e1rm(s["carga_kg"], s["reps"])
        atual = por_ex[s["exercicio_id"]].get(semana)
        if atual is None or valor > atual["valor"]:
            por_ex[s["exercicio_id"]][semana] = {
                "semana": semana,
                "valor": valor,
                "carga_kg": s["carga_kg"],
                "reps": s["reps"],
                "corporal": corporal,
            }
        sessoes[s["exercicio_id"]].add(s.get("sessao_id", s["data"]))
    saida = []
    for ex_id, semanas in por_ex.items():
        if len(semanas) < 2:
            continue  # uma semana só: nada para comparar ainda
        lista = [semanas[k] for k in sorted(semanas)]
        exercicio = por_id(ex_id)
        saida.append(
            {
                "exercicio_id": ex_id,
                "nome": exercicio.nome if exercicio else ex_id,
                "unidade": "reps" if lista[-1]["corporal"] else "kg",
                "semanas": [{k: v for k, v in s.items() if k != "corporal"} for s in lista],
                "inicio": lista[0]["valor"],
                "atual": lista[-1]["valor"],
                "variacao": round(lista[-1]["valor"] - lista[0]["valor"], 1),
                "_sessoes": len(sessoes[ex_id]),
            }
        )
    saida.sort(key=lambda f: (-f["_sessoes"], f["nome"]))
    return [{k: v for k, v in f.items() if k != "_sessoes"} for f in saida[:MAX_EXERCICIOS]]


def resumo_corrida(db, user_id: int, hoje: date) -> dict:
    inicio = _segunda(hoje) - timedelta(weeks=SEMANAS_CORRIDA - 1)
    por_semana = {
        (inicio + timedelta(weeks=i)).isoformat(): {"corridas": 0, "minutos": 0.0, "min_dist": 0.0, "km": 0.0}
        for i in range(SEMANAS_CORRIDA)
    }
    for r in db.execute(
        "SELECT data, duracao_min, distancia_km FROM sessoes WHERE user_id = ? AND tipo = 'corrida' "
        "AND finalizada_em IS NOT NULL AND data >= ? AND data <= ?",
        (user_id, inicio.isoformat(), hoje.isoformat()),
    ):
        s = por_semana.get(_segunda(date.fromisoformat(r["data"])).isoformat())
        if s is None:
            continue
        s["corridas"] += 1
        s["minutos"] += r["duracao_min"] or 0
        if r["distancia_km"] and r["duracao_min"]:
            s["min_dist"] += r["duracao_min"] or 0
            s["km"] += r["distancia_km"]
    semanas = [
        {
            "semana": k,
            "corridas": v["corridas"],
            "minutos": round(v["minutos"]),
            "ritmo_min_km": round(v["min_dist"] / v["km"], 2) if v["km"] else None,
        }
        for k, v in sorted(por_semana.items())
    ]
    progressao = aerobico.estado_progressao(db, user_id) if aerobico.tem_progressao(db, user_id) else None
    return {
        "semanas": semanas,
        "progressao": progressao,
        "total_semanas_progressao": aerobico.SEMANA_CONCLUIDA - 1,
    }


def forca(db, user_id: int, hoje: date) -> list[dict]:
    """Evolução de força das últimas SEMANAS: a da aba Progresso e a do PDF exportado (a mesma conta)."""
    series = [
        dict(r)
        for r in db.execute(
            "SELECT s.data, x.sessao_id, x.exercicio_id, x.carga_kg, x.reps FROM series x "
            "JOIN sessoes s ON s.id = x.sessao_id "
            "WHERE s.user_id = ? AND s.finalizada_em IS NOT NULL AND s.data >= ? AND s.data <= ? "
            "AND x.tipo != 'aquecimento'",
            (user_id, (_segunda(hoje) - timedelta(weeks=SEMANAS - 1)).isoformat(), hoje.isoformat()),
        )
    ]
    return resumo_forca(series)


@router.get("/progresso/treino")
def get_progresso_treino(request: Request, user_id: UserId, db: Db) -> dict:
    hoje = date.fromisoformat(data_de_hoje(request))
    return {"forca": forca(db, user_id, hoje), "corrida": resumo_corrida(db, user_id, hoje)}
