"""Progresso de treino: força pela melhor série da semana (carga estimada para 1 repetição) e corrida."""

from datetime import date, timedelta

import pytest

from hachibu.db import connect
from hachibu.diario import hoje as hoje_em
from hachibu.progresso import e1rm, resumo_forca


def test_e1rm_de_epley():
    assert e1rm(40, 10) == pytest.approx(53.3, abs=0.1)
    assert e1rm(100, 1) == pytest.approx(103.3, abs=0.1)


def _serie(data: date, ex: str, carga, reps: int) -> dict:
    return {"data": data.isoformat(), "exercicio_id": ex, "carga_kg": carga, "reps": reps}


def test_melhor_serie_da_semana_e_evolucao():
    seg = date(2026, 11, 2)
    series = [
        _serie(seg, "supino_reto", 40, 10),
        _serie(seg, "supino_reto", 42, 6),  # pior que 40×10 em carga estimada
        _serie(seg + timedelta(days=7), "supino_reto", 42.5, 10),
        _serie(seg + timedelta(days=14), "supino_reto", 45, 8),
        _serie(seg, "flexao", None, 15),
        _serie(seg + timedelta(days=7), "flexao", None, 20),
        _serie(seg, "rosca_direta", 10, 12),  # uma semana só: sem evolução para mostrar
    ]
    forca = resumo_forca(series)
    supino = next(f for f in forca if f["exercicio_id"] == "supino_reto")
    assert supino["unidade"] == "kg" and len(supino["semanas"]) == 3
    assert supino["semanas"][0]["valor"] == pytest.approx(53.3, abs=0.1)  # 40×10, não 42×6
    assert supino["atual"] == pytest.approx(57.0, abs=0.1) and supino["variacao"] > 0
    flexao = next(f for f in forca if f["exercicio_id"] == "flexao")
    assert flexao["unidade"] == "reps" and (flexao["inicio"], flexao["atual"]) == (15, 20)
    assert not any(f["exercicio_id"] == "rosca_direta" for f in forca)


def test_rota_progresso_de_treino(aluno, settings):
    hoje = hoje_em("America/Sao_Paulo")
    db = connect(settings.db_path)
    for semana, carga in enumerate([40, 42.5, 45]):
        d = (hoje - timedelta(days=7 * (3 - semana))).isoformat()
        sid = db.execute(
            "INSERT INTO sessoes (user_id, tipo, data, nome, iniciada_em, finalizada_em) "
            "VALUES (1, 'musculacao', ?, 'Superior A', 'x', 'y') RETURNING id",
            (d,),
        ).fetchone()["id"]
        db.execute("INSERT INTO series VALUES (?, 0, 0, 'supino_reto', ?, 8, 'x')", (sid, carga))
        db.execute(
            "INSERT INTO sessoes (user_id, tipo, data, nome, iniciada_em, finalizada_em, duracao_min, "
            "distancia_km, esforco) VALUES (1, 'corrida', ?, 'Corrida', 'x', 'y', 30, 5, 5)",
            (d,),
        )
    # Sessão em andamento não conta.
    sid = db.execute(
        "INSERT INTO sessoes (user_id, tipo, data, nome, iniciada_em) "
        "VALUES (1, 'musculacao', ?, 'A', 'x') RETURNING id",
        (hoje.isoformat(),),
    ).fetchone()["id"]
    db.execute("INSERT INTO series VALUES (?, 0, 0, 'supino_reto', 200, 8, 'x')", (sid,))
    db.close()
    r = aluno.get("/api/progresso/treino").json()
    supino = r["forca"][0]
    assert supino["nome"] == "Supino reto com barra" and supino["atual"] == pytest.approx(
        45 * (1 + 8 / 30), abs=0.1
    )
    semanas = [s for s in r["corrida"]["semanas"] if s["corridas"]]
    assert len(semanas) == 3 and all(s["ritmo_min_km"] == pytest.approx(6.0) for s in semanas)
    assert all(s["minutos"] == 30 for s in semanas)
