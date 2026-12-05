"""Planejado de hoje: o dia-modelo do cardápio na data local, com ids e gramas para registrar num toque."""

from datetime import UTC, datetime

import pytest

from hachibu.cardapio import CardapioIn, gravar
from hachibu.db import connect
from tests.test_cardapio import cardapio


@pytest.fixture
def relogio(app):
    # Terça, 01/12/2026, 15h em Brasília. Na semana de teste, terça é o dia B.
    app.state.agora = lambda: datetime(2026, 12, 1, 18, 0, tzinfo=UTC)
    yield
    del app.state.agora


@pytest.fixture
def com_cardapio(settings, aluno):
    dados = cardapio()
    dados["modelos"][1]["refeicoes"][2]["nome"] = "Jantar leve"
    db = connect(settings.db_path)
    try:
        gravar(db, 1, CardapioIn.model_validate(dados), None)
    finally:
        db.close()
    return aluno


def test_sem_cardapio(relogio, aluno):
    assert aluno.get("/api/cardapio/hoje").json() == {"hoje": None}


def test_dia_modelo_de_hoje_com_itens_registraveis(relogio, com_cardapio):
    hoje = com_cardapio.get("/api/cardapio/hoje").json()["hoje"]
    assert hoje["dia"] == "terça" and hoje["modelo"] == "B"
    assert [r["nome"] for r in hoje["refeicoes"]] == ["Café", "Almoço", "Jantar leve"]
    cafe = hoje["refeicoes"][0]
    assert cafe["itens"][0] == {"alimento_id": 53, "nome": "Pão, trigo, francês", "gramas": 100}
    assert cafe["feita"] is False and 750 <= cafe["kcal"] <= 850
    assert hoje["kcal"] == sum(r["kcal"] for r in hoje["refeicoes"])


def test_refeicao_registrada_com_o_mesmo_nome_conta_como_feita(relogio, com_cardapio):
    almoco = {"nome": "almoço", "itens": [{"alimento_id": 3, "gramas": 200}]}
    assert com_cardapio.post("/api/refeicoes", json=almoco).status_code == 201
    hoje = com_cardapio.get("/api/cardapio/hoje").json()["hoje"]
    feitas = {r["nome"]: r["feita"] for r in hoje["refeicoes"]}
    assert feitas == {"Café": False, "Almoço": True, "Jantar leve": False}


def test_dia_segue_o_fuso_do_app(app, com_cardapio):
    # Segunda 23h30 em Brasília já é terça em UTC: ainda vale o dia A (segunda).
    app.state.agora = lambda: datetime(2026, 12, 1, 2, 30, tzinfo=UTC)
    try:
        assert com_cardapio.get("/api/cardapio/hoje").json()["hoje"]["modelo"] == "A"
    finally:
        del app.state.agora


def test_de_outro_usuario(relogio, com_cardapio, make_user):
    assert make_user("b@x.com").get("/api/cardapio/hoje").json() == {"hoje": None}


def test_duas_refeicoes_com_o_mesmo_nome_contam_uma_a_uma(app, settings, aluno):
    lanche = {"nome": "Lanche", "itens": [{"alimento_id": 182, "gramas": 120}]}
    dados = cardapio()
    for m in dados["modelos"]:
        m["refeicoes"] += [lanche, lanche]
    db = connect(settings.db_path)
    try:
        gravar(db, 1, CardapioIn.model_validate(dados), None)
    finally:
        db.close()
    app.state.agora = lambda: datetime(2026, 12, 1, 18, 0, tzinfo=UTC)
    try:
        aluno.post("/api/refeicoes", json={"nome": "Lanche", "itens": [{"alimento_id": 182, "gramas": 120}]})
        feitas = [r["feita"] for r in aluno.get("/api/cardapio/hoje").json()["hoje"]["refeicoes"]]
        assert feitas == [False, False, False, True, False]
    finally:
        del app.state.agora


def test_alimento_que_sumiu_da_taco_nao_derruba_o_planejado(relogio, settings, com_cardapio):
    db = connect(settings.db_path)
    try:
        db.execute("DELETE FROM foods WHERE id = 53")
    finally:
        db.close()
    cafe = com_cardapio.get("/api/cardapio/hoje").json()["hoje"]["refeicoes"][0]
    assert [i["alimento_id"] for i in cafe["itens"]] == [488, 182, 7]
