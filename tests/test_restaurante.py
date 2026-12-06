"""Restaurante: o coach decompõe as opções em alimentos da TACO; o servidor compara com o que falta no dia."""

import json
from datetime import UTC, datetime

import pytest

from hachibu.coach.tools import criar_tools

AGORA = datetime(2026, 12, 2, 15, tzinfo=UTC)
# Perfil BASE: meta 2692 kcal e 144 g de proteína; nada registrado hoje.
SALMAO = {
    "nome": "Salmão grelhado com arroz",
    "itens": [{"alimento_id": 317, "gramas": 200}, {"alimento_id": 3, "gramas": 150}],
}
MASSA = {
    "nome": "Macarrão ao sugo",
    "itens": [{"alimento_id": 40, "gramas": 250}, {"alimento_id": 260, "gramas": 20}],
}


@pytest.fixture
def tools(settings, aluno):
    return {t.name: t for t in criar_tools(settings.db_path, 1, lambda: AGORA)}


def test_calcula_cada_prato_pela_taco_e_compara_com_o_dia(tools):
    r = json.loads(tools["avaliar_pratos"].invoke({"pratos": [SALMAO, MASSA]}))
    assert r["faltam"]["kcal"] == 2692 and r["faltam"]["proteina_g"] == 144
    salmao, massa = r["pratos"]
    assert salmao["nome"] == "Salmão grelhado com arroz"
    assert 500 <= salmao["kcal"] <= 700 and salmao["proteina_g"] >= 50
    assert salmao["itens"][0].startswith("Salmão")
    # Proteína por 100 kcal: o salmão rende muito mais que a massa.
    assert salmao["proteina_por_100_kcal"] > massa["proteina_por_100_kcal"]
    assert salmao["cabe"] is True


def test_prato_que_passa_do_que_falta(app, aluno, tools):
    app.state.agora = lambda: AGORA
    aluno.post(
        "/api/refeicoes",
        json={"nome": "Café", "kcal": 2500, "proteina_g": 100, "carbo_g": 300, "gordura_g": 80},
    )
    del app.state.agora
    r = json.loads(tools["avaliar_pratos"].invoke({"pratos": [SALMAO]}))
    assert r["pratos"][0]["cabe"] is False


def test_nada_e_registrado(aluno, tools):
    tools["avaliar_pratos"].invoke({"pratos": [SALMAO, MASSA]})
    assert aluno.get("/api/hoje").json()["refeicoes"] == []


def test_alimento_fora_da_taco(tools):
    prato = {"nome": "X", "itens": [{"alimento_id": 99999, "gramas": 100}]}
    assert "99999" in tools["avaliar_pratos"].invoke({"pratos": [prato]})


@pytest.mark.parametrize("pratos", [[], [SALMAO] * 11])
def test_quantidade_de_pratos(tools, pratos):
    assert tools["avaliar_pratos"].invoke({"pratos": pratos}).startswith("erro")


@pytest.mark.parametrize("gramas", [-150, 0, 2001])
def test_gramas_fora_do_limite(tools, gramas):
    prato = {"nome": "X", "itens": [{"alimento_id": 3, "gramas": gramas}]}
    assert tools["avaliar_pratos"].invoke({"pratos": [prato]}).startswith("erro")


@pytest.mark.parametrize("itens", [[], [{"alimento_id": 3, "gramas": 10}] * 31])
def test_itens_por_prato(tools, itens):
    assert tools["avaliar_pratos"].invoke({"pratos": [{"nome": "X", "itens": itens}]}).startswith("erro")


@pytest.mark.parametrize("nome", ["  ", "x" * 121])
def test_nome_do_prato(tools, nome):
    prato = {**SALMAO, "nome": nome}
    assert tools["avaliar_pratos"].invoke({"pratos": [prato]}).startswith("erro")
