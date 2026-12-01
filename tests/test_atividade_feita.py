"""Outras modalidades feitas (jiu-jitsu, futebol...): registradas como os aeróbicos, já feitas."""

from datetime import UTC, datetime

import pytest

from hachibu.coach import ferramentas as f
from hachibu.db import connect

JIU = {"nome": "Jiu-jitsu", "duracao_min": 60, "intensidade": "intensa", "plano_dia": 1}


def _plano_com_jiu(settings):
    from hachibu.metas import PerfilIn
    from hachibu.treino.base import plano_base
    from hachibu.treino.modelos import AtividadePlano
    from hachibu.treino.repositorio import gravar_plano
    from tests.test_metas import BASE

    plano = plano_base(PerfilIn(**BASE))
    plano.dias[1].atividade = AtividadePlano(nome="Jiu-jitsu", duracao_min=60, intensidade="intensa")
    db = connect(settings.db_path)
    gravar_plano(db, 1, plano, "coach")
    db.close()


def test_registra_atividade_feita(aluno, settings):
    _plano_com_jiu(settings)
    r = aluno.post("/api/atividades", json=JIU)
    assert r.status_code == 201
    s = r.json()["sessao"]
    assert (s["tipo"], s["nome"], s["duracao_min"], s["intensidade"], s["plano_dia"]) == (
        "atividade",
        "Jiu-jitsu",
        60,
        "intensa",
        1,
    )
    assert s["finalizada_em"] is not None


def test_aparece_na_semana_e_pode_ser_apagada(aluno):
    id_ = aluno.post("/api/atividades", json=JIU).json()["sessao"]["id"]
    semana = aluno.get("/api/sessoes", params={"de": "2000-01-01", "ate": "2100-01-01"}).json()
    assert [(x["tipo"], x["nome"], x["intensidade"]) for x in semana] == [
        ("atividade", "Jiu-jitsu", "intensa")
    ]
    assert aluno.delete(f"/api/sessoes/{id_}").status_code == 204
    assert aluno.get("/api/sessoes", params={"de": "2000-01-01", "ate": "2100-01-01"}).json() == []


@pytest.mark.parametrize(
    "corpo",
    [
        {**JIU, "intensidade": "absurda"},
        {**JIU, "nome": "x"},
        {**JIU, "duracao_min": 0},
        {**JIU, "duracao_min": 301},
        {**JIU, "nome": "   "},
        {k: v for k, v in JIU.items() if k != "nome"},
    ],
)
def test_valores_invalidos(aluno, corpo):
    assert aluno.post("/api/atividades", json=corpo).status_code == 422


def test_coach_registra_e_a_semana_mostra(settings, aluno):
    db = connect(settings.db_path)
    agora = datetime.now(UTC)
    r = f.registrar_atividade(db, 1, agora, "Futebol", 90, "moderada")
    assert r["sessao"]["tipo"] == "atividade" and r["sessao"]["nome"] == "Futebol"
    feitos = f.treinos_da_semana(db, 1, agora)["feitos"]
    assert feitos[-1]["tipo"] == "atividade" and feitos[-1]["intensidade"] == "moderada"
    db.close()
