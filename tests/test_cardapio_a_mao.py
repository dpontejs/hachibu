"""Criar e organizar o cardápio pela tela: o que só o coach fazia."""

import pytest

from hachibu.cardapio import CardapioIn, ativo
from hachibu.coach import ferramentas as f
from hachibu.db import connect
from tests.test_editar_comida import ARROZ, FRANGO, registrar
from tests.test_editar_comida import db as com_cardapio  # noqa: F401  (A em 3 dias, B em 4)
from tests.test_metas import BASE


@pytest.fixture
def db(settings, aluno):
    conn = connect(settings.db_path)
    yield conn
    conn.close()


def nova(c, *itens, **mudancas):
    corpo = {"nome": "Ceia", "itens": [{"alimento_id": i, "gramas": g} for i, g in itens]}
    return c.post("/api/cardapio/refeicao", json=corpo | mudancas)


def nomes(cardapio, modelo="A"):
    return [r.nome for m in cardapio.modelos if m.nome == modelo for r in m.refeicoes]


# ---------- criar ----------


def test_a_primeira_refeicao_cria_o_cardapio_da_semana_toda(aluno, db):
    r = nova(aluno, (ARROZ, 100), nome="Café")
    assert r.status_code == 201, r.text
    assert any(a.startswith("dia A:") for a in r.json()["avisos"])  # longe da meta: só avisa
    meta, c = ativo(db, 1)
    assert (meta["versao"], nomes(c), c.semana) == (1, ["Café"], ["A"] * 7)
    assert nova(aluno, (ARROZ, 100)).status_code == 409  # já há um: não apaga por engano
    assert nova(aluno, (FRANGO, 100), versao_base=1, modelo="A").status_code == 201
    assert nomes(ativo(db, 1)[1]) == ["Café", "Ceia"]


def test_a_partir_de_um_dia_registrado(aluno, db):
    registrar(aluno, (ARROZ, 50), nome="Café")
    registrar(aluno, (ARROZ, 150), (FRANGO, 120), nome="Almoço")
    manual = {"nome": "Bar", "kcal": 900, "proteina_g": 20, "carbo_g": 80, "gordura_g": 30}
    aluno.post("/api/refeicoes", json=manual)
    corpo = {"nome": "Whey", "dose": "30 g", "horarios": ["08:00"], "alimento_id": 10003, "gramas": 30}
    s = aluno.post("/api/suplementos", json=corpo).json()["id"]
    aluno.post(f"/api/suplementos/{s}/tomado", json={"horario": "08:00"})
    (dia,) = aluno.get("/api/cardapio/dias-registrados").json()
    assert dia["refeicoes"] == ["Café", "Almoço"]  # sem as só de calorias e sem o suplemento
    r = aluno.post("/api/cardapio/do-dia", json={"data": dia["data"]})
    assert r.status_code == 201, r.text
    c = ativo(db, 1)[1]
    assert nomes(c) == ["Café", "Almoço"] and c.semana == ["A"] * 7
    assert [(i.alimento_id, i.gramas) for i in c.modelos[0].refeicoes[1].itens] == [
        (ARROZ, 150),
        (FRANGO, 120),
    ]
    assert aluno.post("/api/cardapio/do-dia", json={"data": dia["data"]}).status_code == 409


def test_dia_registrado_que_nao_cabe_diz_o_que_ficou_de_fora(aluno, db):
    registrar(aluno, *[(ARROZ, 2000)] * 16, nome="Um almoço de nome bem comprido mesmo")
    for i in range(8):
        registrar(aluno, (ARROZ, 10), nome=f"Lanche {i}")
    data = aluno.get("/api/cardapio/dias-registrados").json()[0]["data"]
    avisos = aluno.post("/api/cardapio/do-dia", json={"data": data}).json()["avisos"]
    assert "ficaram de fora" in avisos[0] and "Confira" in avisos[1]
    refeicoes = ativo(db, 1)[1].modelos[0].refeicoes
    assert len(refeicoes) == 8 and len(refeicoes[0].itens) == 15 and refeicoes[0].itens[0].gramas == 1500


def test_dia_vazio_e_dia_de_outro(aluno, db, make_user):
    registrar(aluno, (ARROZ, 50))
    data = aluno.get("/api/cardapio/dias-registrados").json()[0]["data"]
    outro = make_user("outro@x.com")
    outro.put("/api/perfil", json=BASE)
    assert outro.get("/api/cardapio/dias-registrados").json() == []
    assert outro.post("/api/cardapio/do-dia", json={"data": data}).status_code == 404


# ---------- organizar ----------


def test_acrescentar_so_num_dia_separa_esse_dia(aluno, com_cardapio):  # noqa: F811
    r = nova(aluno, (FRANGO, 100), versao_base=1, modelo="A", so_no_dia=2)
    assert r.status_code == 201 and r.json()["modelo"] == "A qua"
    meta, c = ativo(com_cardapio, 1)
    assert (meta["versao"], meta["origem"]) == (2, "profissional")
    assert c.semana == ["A", "B", "A qua", "B", "A", "B", "B"]
    assert nomes(c) == ["Café", "Almoço"] and nomes(c, "A qua") == ["Café", "Almoço", "Ceia"]


def organizar(c, *refeicoes, **mudancas):
    corpo = {"versao_base": 1, "modelo": "A", "refeicoes": [{"de": d, "nome": n} for d, n in refeicoes]}
    return c.put("/api/cardapio/refeicoes", json=corpo | mudancas)


def test_reordenar_renomear_e_tirar_guardam_o_resto_da_refeicao(aluno, com_cardapio):  # noqa: F811
    assert organizar(aluno, (1, "Almoço cedo"), (0, "Café")).status_code == 200
    c = ativo(com_cardapio, 1)[1]
    assert nomes(c) == ["Almoço cedo", "Café"]
    almoco = c.modelos[0].refeicoes[0]
    assert almoco.obs == "salada à vontade" and almoco.declarado.kcal == 500 and almoco.alternativas
    assert organizar(aluno, (0, "Almoço cedo"), versao_base=2, so_no_dia=0).status_code == 200
    c = ativo(com_cardapio, 1)[1]
    assert nomes(c, "A seg") == ["Almoço cedo"] and len(nomes(c)) == 2


def test_organizar_sem_mudar_nada_nao_cria_versao(aluno, com_cardapio):  # noqa: F811
    assert organizar(aluno, (0, "Café"), (1, "Almoço"), so_no_dia=0).status_code == 200
    assert ativo(com_cardapio, 1)[0]["versao"] == 1


def test_dia_igual_a_outro_tira_o_modelo_que_ficou_sem_uso(aluno, com_cardapio):  # noqa: F811
    for versao, dia in ((1, 0), (2, 2), (3, 4)):
        corpo = {"versao_base": versao, "dia": dia, "modelo": "B"}
        assert aluno.put("/api/cardapio/dia", json=corpo).status_code == 200
    c = ativo(com_cardapio, 1)[1]
    assert c.semana == ["B"] * 7 and [m.nome for m in c.modelos] == ["B"]


def test_recusas(aluno, com_cardapio, make_user):  # noqa: F811
    assert organizar(aluno, (0, "Café"), versao_base=9).status_code == 409
    assert organizar(aluno, (0, "Café"), (0, "De novo")).status_code == 404
    assert organizar(aluno, (5, "Café")).status_code == 404
    assert organizar(aluno).status_code == 422  # o dia fica com pelo menos uma
    assert organizar(aluno, (0, " ")).status_code == 422
    assert organizar(aluno, (0, "Café"), so_no_dia=1).status_code == 422  # terça é B
    assert nova(aluno, (ARROZ, 1), versao_base=1, modelo="Z").status_code == 404
    assert nova(aluno, (99999, 1), versao_base=1, modelo="A").status_code == 422
    assert aluno.put("/api/cardapio/dia", json={"versao_base": 1, "dia": 0, "modelo": "Z"}).status_code == 404
    for v in range(1, 7):
        assert nova(aluno, (ARROZ, 1), versao_base=v, modelo="A").status_code == 201
    assert nova(aluno, (ARROZ, 1), versao_base=7, modelo="A").json()["detail"] == "refeicoes_demais"
    outro = make_user("outro@x.com")
    outro.put("/api/perfil", json=BASE)
    assert organizar(outro, (0, "Café")).status_code == 404
    # Com um cardápio dele, o mesmo pedido mexe só no dele.
    nova(outro, (ARROZ, 1), nome="Dele")
    assert organizar(outro, (0, "Mudado")).status_code == 200
    assert nomes(ativo(com_cardapio, 2)[1]) == ["Mudado"]
    assert ativo(com_cardapio, 1)[0]["versao"] == 7


def test_renomear_o_que_ja_foi_registrado_hoje_avisa(aluno, db):
    nova(aluno, (ARROZ, 100), nome="Almoço")
    registrar(aluno, (ARROZ, 100), nome="almoço")
    avisos = organizar(aluno, (0, "Almoço cedo")).json()["avisos"]
    assert avisos[0].startswith("Você já registrou Almoço hoje.")
    assert not any(
        "registrou" in a for a in organizar(aluno, (0, "Almoço cedo"), versao_base=2).json()["avisos"]
    )


def test_coach_melhora_aos_poucos_o_que_comecou_a_mao(aluno, db):
    nova(aluno, (ARROZ, 100), nome="Café")

    def proposta(gramas):
        itens = [{"alimento_id": ARROZ, "gramas": gramas}]
        modelos = [{"nome": "A", "refeicoes": [{"nome": "Café", "itens": itens}]}]
        return f.validar_cardapio(db, 1, CardapioIn(modelos=modelos, semana=["A"] * 7), 1)

    assert any("dia A" in a for a in proposta(200)["avisos"])  # ainda longe, mas mais perto
    with pytest.raises(f.ErroFerramenta, match="dia A"):
        proposta(50)
