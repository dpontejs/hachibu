"""Planejado de hoje: o dia-modelo do cardápio na data local, com ids e gramas para registrar num toque."""

import json
from datetime import UTC, datetime

import pytest

from hachibu.cardapio import CardapioIn, gravar
from hachibu.coach.tools import criar_tools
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


def pular(cliente, indice: int, nome: str, pulada: bool = True, data: str = "2026-12-01"):
    corpo = {"data": data, "indice": indice, "nome": nome, "pulada": pulada}
    return cliente.put("/api/cardapio/hoje/pulada", json=corpo)


def estado(hoje: dict) -> list[tuple]:
    return [(r["nome"], r["feita"], r["pulada"]) for r in hoje["refeicoes"]]


def test_pular_vale_so_hoje_e_da_para_desfazer(app, relogio, com_cardapio):
    antes = com_cardapio.get("/api/cardapio/hoje").json()["hoje"]
    for _ in range(2):  # repetir o pedido não muda nada
        r = pular(com_cardapio, 0, "Café")
        assert r.status_code == 200
    esperado = [("Café", False, True), ("Almoço", False, False), ("Jantar leve", False, False)]
    assert estado(r.json()["hoje"]) == esperado
    hoje = com_cardapio.get("/api/cardapio/hoje").json()["hoje"]
    assert estado(hoje) == esperado
    assert hoje["kcal"] == antes["kcal"] - antes["refeicoes"][0]["kcal"]  # o total é o que ele vai comer

    app.state.agora = lambda: datetime(2026, 12, 2, 18, 0, tzinfo=UTC)
    amanha = com_cardapio.get("/api/cardapio/hoje").json()["hoje"]
    assert not any(r["pulada"] for r in amanha["refeicoes"])

    app.state.agora = lambda: datetime(2026, 12, 1, 18, 0, tzinfo=UTC)
    assert pular(com_cardapio, 0, "Café", False).json()["hoje"] == antes


def test_registrar_uma_refeicao_pulada_vale_o_registro(relogio, com_cardapio):
    pular(com_cardapio, 1, "Almoço")
    com_cardapio.post("/api/refeicoes", json={"nome": "almoço", "itens": [{"alimento_id": 3, "gramas": 200}]})
    hoje = com_cardapio.get("/api/cardapio/hoje").json()["hoje"]
    assert estado(hoje)[1] == ("Almoço", True, False)


@pytest.fixture
def dois_lanches(settings, aluno):
    lanche = {"nome": "Lanche", "itens": [{"alimento_id": 182, "gramas": 120}]}
    dados = cardapio()
    for m in dados["modelos"]:
        m["refeicoes"] += [lanche, lanche]
    db = connect(settings.db_path)
    try:
        gravar(db, 1, CardapioIn.model_validate(dados), None)
    finally:
        db.close()
    return aluno


def comer_lanche(cliente):
    cliente.post("/api/refeicoes", json={"nome": "Lanche", "itens": [{"alimento_id": 182, "gramas": 120}]})


def lanches(cliente) -> list[tuple]:
    hoje = cliente.get("/api/cardapio/hoje").json()["hoje"]
    return [(feita, pulada) for _, feita, pulada in estado(hoje)[3:]]


def test_pular_um_de_dois_lanches_e_registrar_o_outro(relogio, dois_lanches):
    pular(dois_lanches, 3, "Lanche")
    assert lanches(dois_lanches) == [(False, True), (False, False)]
    comer_lanche(dois_lanches)  # o registro é do lanche que não foi pulado
    assert lanches(dois_lanches) == [(False, True), (True, False)]


def test_pular_os_dois_lanches_comer_um_e_desfazer_o_outro(relogio, dois_lanches):
    pular(dois_lanches, 3, "Lanche")
    pular(dois_lanches, 4, "Lanche")
    comer_lanche(dois_lanches)
    assert lanches(dois_lanches) == [(True, False), (False, True)]
    pular(dois_lanches, 4, "Lanche", False)
    assert lanches(dois_lanches) == [(True, False), (False, False)]


def test_refeicao_ja_registrada_nao_pode_ser_pulada(relogio, dois_lanches):
    comer_lanche(dois_lanches)
    assert pular(dois_lanches, 3, "Lanche").status_code == 409
    assert lanches(dois_lanches) == [(True, False), (False, False)]


def test_tela_aberta_desde_ontem_nao_pula_a_refeicao_de_hoje(relogio, com_cardapio):
    assert com_cardapio.get("/api/cardapio/hoje").json()["hoje"]["data"] == "2026-12-01"
    assert pular(com_cardapio, 0, "Café", data="2026-11-30").status_code == 409


@pytest.mark.parametrize(("indice", "nome"), [(0, "Almoço"), (9, "Café")])
def test_pular_com_a_tela_velha_e_recusado(relogio, com_cardapio, indice, nome):
    assert pular(com_cardapio, indice, nome).status_code == 409
    hoje = com_cardapio.get("/api/cardapio/hoje").json()["hoje"]
    assert not any(r["pulada"] for r in hoje["refeicoes"])


def test_pular_e_so_do_proprio_aluno(relogio, settings, com_cardapio, make_user):
    outro = make_user("b@x.com")
    assert pular(outro, 0, "Café").status_code == 409  # sem cardápio
    db = connect(settings.db_path)
    try:
        gravar(db, 2, CardapioIn.model_validate(cardapio()), None)
    finally:
        db.close()
    assert pular(outro, 0, "Café").status_code == 200
    assert not any(r["pulada"] for r in com_cardapio.get("/api/cardapio/hoje").json()["hoje"]["refeicoes"])


def test_coach_ve_o_que_foi_pulado(relogio, settings, com_cardapio):
    tools = {
        t.name: t for t in criar_tools(settings.db_path, 1, lambda: datetime(2026, 12, 1, 18, 0, tzinfo=UTC))
    }
    assert json.loads(tools["saldo_do_dia"].invoke({}))["puladas"] == []
    pular(com_cardapio, 0, "Café")
    assert json.loads(tools["saldo_do_dia"].invoke({}))["puladas"] == ["Café"]
