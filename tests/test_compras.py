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
    assert quantidade(173) == "180 g"
    assert quantidade(999.2) == "1 kg"
    assert quantidade(1001) == "1,1 kg"
    assert quantidade(101, unidades=True) == "3 un"


def test_fatores_de_conversao_plausiveis(settings, aluno):
    """Grão cozido absorve água (cru bem menor), legume muda pouco. Carne e peixe perdem água (cru entre 1,1×
    e 1,8× o cozido). Par fora disso (gordura que pinga, cru da TACO diluído) faria comprar errado."""
    from hachibu.compras import CRU_DE, OVOS

    db = connect(settings.db_path)
    try:
        kcal = {
            r["id"]: (r["kcal"], r["categoria"]) for r in db.execute("SELECT id, kcal, categoria FROM foods")
        }
    finally:
        db.close()
    for cozido, cru in CRU_DE.items():
        if cozido in OVOS:
            continue
        fator = kcal[cozido][0] / kcal[cru][0]
        if kcal[cozido][1] in ("Carnes e derivados", "Pescados e frutos do mar"):
            assert 1.1 <= fator <= 1.8, (cozido, cru, fator)
        else:
            assert 0.15 <= fator <= 1.15, (cozido, cru, fator)


def _lista_de(settings, aluno, itens):
    db = connect(settings.db_path)
    try:
        gravar(
            db,
            1,
            CardapioIn.model_validate(
                {
                    "modelos": [{"nome": "A", "refeicoes": [{"nome": "X", "itens": itens}]}],
                    "semana": ["A"] * 7,
                }
            ),
            None,
        )
    finally:
        db.close()
    return aluno.get("/api/compras").json()["lista"]


def test_duas_formas_do_mesmo_alimento_somam_num_item(settings, aluno):
    lista = _lista_de(
        settings, aluno, [{"alimento_id": 408, "gramas": 100}, {"alimento_id": 410, "gramas": 100}]
    )
    frango = item(lista, "Frango, peito, sem pele, cru")
    assert frango["de"] == ["Frango, peito, sem pele, cozido", "Frango, peito, sem pele, grelhado"]
    assert len([i for g in lista["grupos"] for i in g["itens"]]) == 1


def test_clara_em_gramas_nao_em_ovos(settings, aluno):
    lista = _lista_de(settings, aluno, [{"alimento_id": 486, "gramas": 100}])
    assert item(lista, "Ovo, de galinha, clara, cozida/10minutos")["quantidade"] == "700 g"


def test_alimento_desconhecido_nao_derruba_a_lista(settings, aluno):
    """Cardápio digitado pelo aluno (nutricionista) pode trazer um id que a TACO não tem."""
    lista = _lista_de(
        settings, aluno, [{"alimento_id": 99999, "gramas": 100}, {"alimento_id": 53, "gramas": 100}]
    )
    assert item(lista, "Pão, trigo, francês")["quantidade"] == "700 g"


def test_semana_comeca_na_segunda():
    assert segunda_da_semana(date(2026, 12, 6)) == date(2026, 11, 30)  # domingo
    assert segunda_da_semana(date(2026, 11, 30)) == date(2026, 11, 30)


@pytest.fixture
def relogio(app):
    agora = {"t": datetime(2026, 12, 2, 12, tzinfo=UTC)}
    app.state.agora = lambda: agora["t"]
    yield agora
    del app.state.agora


def test_marcar_comprado_vale_na_semana(relogio, com_cardapio):
    arroz = item(com_cardapio.get("/api/compras").json()["lista"], "Arroz, tipo 1, cru")
    r = com_cardapio.put(f"/api/compras/{arroz['alimento_id']}", json={"comprado": True})
    assert r.status_code == 200 and r.json()["comprado"] is True
    assert item(com_cardapio.get("/api/compras").json()["lista"], "Arroz, tipo 1, cru")["comprado"] is True
    # Semana seguinte: lista nova, nada marcado.
    relogio["t"] = datetime(2026, 12, 7, 12, tzinfo=UTC)
    lista = com_cardapio.get("/api/compras").json()["lista"]
    assert lista["semana"] == "2026-12-07"
    assert item(lista, "Arroz, tipo 1, cru")["comprado"] is False


def test_semana_vira_a_meia_noite_de_brasilia(relogio, com_cardapio):
    # Domingo 23h30 em Brasília já é segunda em UTC: a lista ainda é a da semana que termina.
    relogio["t"] = datetime(2026, 12, 7, 2, 30, tzinfo=UTC)
    assert com_cardapio.get("/api/compras").json()["lista"]["semana"] == "2026-11-30"


def test_cardapio_que_aumentou_volta_o_item_para_a_lista(settings, relogio, com_cardapio):
    arroz = item(com_cardapio.get("/api/compras").json()["lista"], "Arroz, tipo 1, cru")
    com_cardapio.put(f"/api/compras/{arroz['alimento_id']}", json={"comprado": True})
    # O coach dobrou o arroz no meio da semana: o que foi comprado não basta mais.
    dados = cardapio()
    for m in dados["modelos"]:
        m["refeicoes"][1]["itens"][0]["gramas"] = 500
    db = connect(settings.db_path)
    try:
        gravar(db, 1, CardapioIn.model_validate(dados), 1)
    finally:
        db.close()
    depois = item(com_cardapio.get("/api/compras").json()["lista"], "Arroz, tipo 1, cru")
    assert depois["comprado"] is False and depois["ja_comprado"] == "1,2 kg"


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
