"""Lista de compras: soma da semana do cardápio, cozido vira cru, ovo em unidades, marcação por semana."""

from datetime import UTC, date, datetime

import pytest

from hachibu.cardapio import CardapioIn, gravar
from hachibu.compras import quantidade, segunda_da_semana
from hachibu.db import connect
from tests.test_cardapio import cardapio


@pytest.fixture
def com_cardapio(settings, aluno):
    db = connect(settings.db_path)
    try:
        gravar(db, 1, CardapioIn.model_validate(cardapio()), None)
    finally:
        db.close()
    return aluno


def item(lista: dict, nome: str) -> dict:
    return next(i for g in lista["grupos"] for i in g["itens"] if i["nome"] == nome)


def test_sem_cardapio_nao_ha_lista(aluno):
    assert aluno.get("/api/compras").json() == {"lista": None}


def test_soma_a_semana_e_converte_cozido_em_cru(com_cardapio):
    lista = com_cardapio.get("/api/compras").json()["lista"]
    # Arroz cozido: 450 g por dia × 7 = 3.150 g. Pela energia da TACO (128 → 358 kcal/100 g), ~1,13 kg cru.
    arroz = item(lista, "Arroz, tipo 1, cru")
    assert arroz["de"] == ["Arroz, tipo 1, cozido"]
    assert 1120 <= arroz["gramas"] <= 1140 and arroz["quantidade"] == "1,2 kg"
    # Carne grelhada perde água: compra-se mais do que se come.
    frango = item(lista, "Frango, peito, sem pele, cru")
    assert 1860 <= frango["gramas"] <= 1880
    assert item(lista, "Pão, trigo, francês")["quantidade"] == "700 g"
    assert item(lista, "Pão, trigo, francês")["de"] == []
    assert item(lista, "Azeite, de oliva, extra virgem")["quantidade"] == "180 g"


def test_ovo_em_unidades(com_cardapio):
    lista = com_cardapio.get("/api/compras").json()["lista"]
    assert item(lista, "Ovo, de galinha, inteiro, cru")["quantidade"] == "14 un"


def test_grupos_pela_categoria_da_taco_na_ordem_do_mercado(com_cardapio):
    lista = com_cardapio.get("/api/compras").json()["lista"]
    categorias = [g["categoria"] for g in lista["grupos"]]
    assert categorias.index("Carnes e derivados") < categorias.index("Cereais e derivados")
    assert set(categorias) >= {"Frutas e derivados", "Leguminosas e derivados", "Gorduras e óleos"}


def test_quantidade_arredonda_para_cima():
    assert quantidade(173, "Azeite") == "180 g"
    assert quantidade(999.2, "Arroz") == "1 kg"
    assert quantidade(1001, "Arroz") == "1,1 kg"
    assert quantidade(101, "Ovo, de galinha, inteiro, cru") == "3 un"


def test_semana_comeca_na_segunda():
    assert segunda_da_semana(date(2026, 12, 6)) == date(2026, 11, 30)  # domingo
    assert segunda_da_semana(date(2026, 11, 30)) == date(2026, 11, 30)


def test_marcar_comprado_vale_na_semana(app, com_cardapio):
    arroz = item(com_cardapio.get("/api/compras").json()["lista"], "Arroz, tipo 1, cru")
    r = com_cardapio.put(f"/api/compras/{arroz['alimento_id']}", json={"comprado": True})
    assert r.status_code == 200 and r.json()["comprado"] is True
    assert item(com_cardapio.get("/api/compras").json()["lista"], "Arroz, tipo 1, cru")["comprado"] is True
    # Semana seguinte: lista nova, nada marcado.
    app.state.agora = lambda: datetime(2026, 12, 14, 12, tzinfo=UTC)
    lista = com_cardapio.get("/api/compras").json()["lista"]
    assert lista["semana"] == "2026-12-14"
    assert item(lista, "Arroz, tipo 1, cru")["comprado"] is False
    del app.state.agora


def test_desmarcar(com_cardapio):
    arroz = item(com_cardapio.get("/api/compras").json()["lista"], "Arroz, tipo 1, cru")
    com_cardapio.put(f"/api/compras/{arroz['alimento_id']}", json={"comprado": True})
    com_cardapio.put(f"/api/compras/{arroz['alimento_id']}", json={"comprado": False})
    assert item(com_cardapio.get("/api/compras").json()["lista"], "Arroz, tipo 1, cru")["comprado"] is False


def test_marcar_item_fora_da_lista_404(com_cardapio):
    assert com_cardapio.put("/api/compras/285", json={"comprado": True}).status_code == 404
    # O cozido não é item da lista: quem vai ao mercado compra o cru.
    assert com_cardapio.put("/api/compras/3", json={"comprado": True}).status_code == 404


def test_lista_de_outro_usuario(com_cardapio, make_user):
    outro = make_user("b@x.com")
    assert outro.get("/api/compras").json() == {"lista": None}
    assert outro.put("/api/compras/4", json={"comprado": True}).status_code == 404


def test_coach_le_a_lista(settings, com_cardapio):
    from hachibu.coach.tools import criar_tools

    tools = {t.name: t for t in criar_tools(settings.db_path, 1, lambda: datetime(2026, 12, 1, tzinfo=UTC))}
    texto = tools["ler_lista_compras"].invoke({})
    assert "Arroz, tipo 1, cru" in texto and "1,2 kg" in texto
