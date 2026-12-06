"""Treino feito e não registrado: registrar depois (com ou sem as cargas) anda a fila da musculação."""

from datetime import UTC, datetime

import pytest

from hachibu.db import connect
from hachibu.metas import PerfilIn
from hachibu.treino.base import plano_base
from hachibu.treino.repositorio import gravar_plano
from tests.test_metas import BASE

AGORA = datetime(2026, 12, 2, 15, 0, tzinfo=UTC)  # quarta em Brasília


@pytest.fixture
def com_plano(app, settings, aluno):
    db = connect(settings.db_path)
    try:
        gravar_plano(db, 1, plano_base(PerfilIn(**BASE)), "coach")
    finally:
        db.close()
    app.state.agora = lambda: AGORA
    yield aluno
    del app.state.agora


def test_sem_detalhes_anda_a_fila(com_plano):
    r = com_plano.post("/api/sessoes/passada", json={"plano_dia": 0, "data": "2026-12-01"})
    assert r.status_code == 201
    assert com_plano.get("/api/plano").json()["fila"]["proximo"] == 1


def test_registrado_hoje_conta_como_feito_hoje(com_plano):
    com_plano.post("/api/sessoes/passada", json={"plano_dia": 1, "data": "2026-12-02"})
    fila = com_plano.get("/api/plano").json()["fila"]
    assert fila["feito_hoje"] == 1 and fila["proximo"] == 3


def test_com_as_cargas_grava_as_series(settings, com_plano):
    series = [
        {"exercicio_id": "supino_reto", "carga_kg": 40, "reps": 10},
        {"exercicio_id": "supino_reto", "carga_kg": 40, "reps": 8},
    ]
    r = com_plano.post("/api/sessoes/passada", json={"plano_dia": 0, "data": "2026-12-01", "series": series})
    assert r.status_code == 201
    db = connect(settings.db_path)
    try:
        linhas = db.execute(
            "SELECT exercicio_id, carga_kg, reps, ordem FROM series ORDER BY ordem"
        ).fetchall()
        sessao = db.execute("SELECT sem_detalhes, finalizada_em, data FROM sessoes").fetchone()
    finally:
        db.close()
    assert [(r["exercicio_id"], r["carga_kg"], r["reps"], r["ordem"]) for r in linhas] == [
        ("supino_reto", 40, 10, 0),
        ("supino_reto", 40, 8, 1),
    ]
    assert sessao["sem_detalhes"] == 0 and sessao["finalizada_em"] and sessao["data"] == "2026-12-01"


@pytest.mark.parametrize(
    ("corpo", "status"),
    [
        ({"plano_dia": 0, "data": "2026-12-03"}, 422),  # amanhã
        ({"plano_dia": 0, "data": "2026-11-24"}, 422),  # mais de 7 dias
        ({"plano_dia": 2, "data": "2026-12-01"}, 422),  # quarta é descanso no plano
        ({"plano_dia": 0, "data": "2026-12-01", "series": [{"exercicio_id": "voo", "reps": 10}]}, 422),
    ],
)
def test_registro_invalido(com_plano, corpo, status):
    assert com_plano.post("/api/sessoes/passada", json=corpo).status_code == status


def test_mesmo_treino_no_mesmo_dia_nao_duplica(com_plano):
    corpo = {"plano_dia": 0, "data": "2026-12-01"}
    assert com_plano.post("/api/sessoes/passada", json=corpo).status_code == 201
    assert com_plano.post("/api/sessoes/passada", json=corpo).status_code == 409


def test_sem_plano(aluno):
    assert aluno.post("/api/sessoes/passada", json={"plano_dia": 0, "data": "2026-12-01"}).status_code == 404


def test_coach_registra_o_treino_que_o_aluno_contou(settings, com_plano):
    from hachibu.coach.tools import criar_tools

    tools = {t.name: t for t in criar_tools(settings.db_path, 1, lambda: AGORA)}
    resposta = tools["registrar_musculacao_feita"].invoke({"plano_dia": 0, "data": "2026-12-01"})
    assert '"sem_detalhes": true' in resposta and '"proximo": 1' in resposta
    assert "erro" in tools["registrar_musculacao_feita"].invoke({"plano_dia": 0, "data": "2026-12-01"})
