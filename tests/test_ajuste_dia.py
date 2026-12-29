"""Ajuste da dieta de hoje: a pizza entra, o resto do dia encolhe; pulou, o resto cresce. Só vale hoje."""

import json
from datetime import UTC, datetime

import pytest

from hachibu.ajuste_dia import aplicar, planejar
from hachibu.cardapio import CardapioIn, Evento, gravar
from hachibu.coach.tools import criar_tools
from hachibu.db import connect
from tests.coach_fake import chamada, roteiro
from tests.test_cardapio import cardapio

# Terça, 01/12/2026, 15h em Brasília: dia B. Meta 2692 kcal, cardápio ~2513
# (café 800, almoço 880, jantar 833).
AGORA = datetime(2026, 12, 1, 18, 0, tzinfo=UTC)
HOJE = "2026-12-01"
PIZZA = Evento(nome="Pizza, 2 fatias", kcal=600, proteina_g=24, carbo_g=66, gordura_g=26)
FRANGO, ARROZ = 410, 3


@pytest.fixture
def db(settings, app, aluno):
    app.state.agora = lambda: AGORA
    conexao = connect(settings.db_path)
    gravar(conexao, 1, CardapioIn.model_validate(cardapio()), None)
    yield conexao
    conexao.close()


def ajustar(db, evento=None, no_lugar_de=None):
    card = planejar(db, 1, HOJE, evento, no_lugar_de)[0]
    return aplicar(db, 1, HOJE, evento, no_lugar_de, card)


def hoje(aluno):
    return aluno.get("/api/cardapio/hoje").json()["hoje"]


def gramas(hoje, refeicao, alimento):
    r = next(r for r in hoje["refeicoes"] if r["nome"] == refeicao)
    return next(i["gramas"] for i in r["itens"] if i["alimento_id"] == alimento)


def comer(aluno, nome, kcal=800):
    corpo = {"nome": nome, "kcal": kcal, "proteina_g": 30, "carbo_g": 90, "gordura_g": 20}
    assert aluno.post("/api/refeicoes", json=corpo).status_code == 201


def pular(aluno, indice, nome, pulada=True):
    corpo = {"data": HOJE, "indice": indice, "nome": nome, "pulada": pulada}
    r = aluno.put("/api/cardapio/hoje/pulada", json=corpo)
    assert r.status_code == 200, r.text


def desfazer(aluno, data=HOJE):
    return aluno.delete(f"/api/cardapio/hoje/ajuste?data={data}")


def test_pizza_a_mais_encolhe_o_resto_e_fecha_na_meta(app, db, aluno):
    antes = hoje(aluno)
    comer(aluno, "Café")
    card = ajustar(db, PIZZA)
    assert card["passa"] == 0 and abs(card["total"] - card["meta"]) <= 25
    assert [m["nome"] for m in card["mudancas"]] == ["Almoço", "Jantar"]  # o café já foi
    depois = hoje(aluno)
    assert [r["nome"] for r in depois["refeicoes"]] == ["Café", "Almoço", "Jantar", "Pizza, 2 fatias"]
    assert depois["refeicoes"][3]["evento"]["kcal"] == 600
    assert gramas(depois, "Almoço", ARROZ) < gramas(antes, "Almoço", ARROZ)
    assert gramas(depois, "Almoço", FRANGO) == gramas(antes, "Almoço", FRANGO)
    # A meta e o consumido não mudam: a pizza só conta quando for registrada.
    assert aluno.get("/api/hoje").json()["consumido"]["kcal"] == 800
    app.state.agora = lambda: datetime(2026, 12, 2, 18, 0, tzinfo=UTC)
    assert hoje(aluno)["refeicoes"] == antes["refeicoes"] and hoje(aluno)["ajuste"] is None


def test_no_lugar_de_uma_refeicao_ela_sai_e_o_resto_so_muda_se_precisar(db, aluno):
    antes = hoje(aluno)
    card = ajustar(db, PIZZA, "jantar")
    assert card["mudancas"] == [] and card["eventos"][0]["no_lugar_de"] == "Jantar"
    depois = hoje(aluno)
    assert [r["nome"] for r in depois["refeicoes"]] == ["Café", "Almoço", "Pizza, 2 fatias"]
    assert depois["refeicoes"][:2] == antes["refeicoes"][:2]


def test_nao_coube_avisa_quanto_passa(db):
    card = planejar(db, 1, HOJE, PIZZA.model_copy(update={"kcal": 2500}), None)[0]
    assert card["passa"] == card["total"] - card["meta"] > 500
    for m in card["mudancas"]:
        for i in m["itens"]:
            assert i["depois"] >= i["antes"] * 0.4 - 2.5  # ninguém recebe um prato quase vazio


def test_pulou_e_redistribuiu_sobe_tudo_ate_metade_a_mais(db, aluno):
    antes = hoje(aluno)
    pular(aluno, 0, "Café")
    card = ajustar(db)
    depois = hoje(aluno)
    assert antes["kcal"] - 25 <= card["total"] <= antes["kcal"] + 25
    assert gramas(depois, "Almoço", FRANGO) > gramas(antes, "Almoço", FRANGO)

    # Só com o jantar pela frente, o que não couber em +50% fica de fora.
    assert desfazer(aluno).status_code == 200
    pular(aluno, 1, "Almoço")
    ajustar(db)
    assert gramas(hoje(aluno), "Jantar", ARROZ) == 300


def test_sem_nada_a_mudar_explica(db):
    with pytest.raises(ValueError, match="nada"):
        planejar(db, 1, HOJE, None, None)


def test_redistribuir_depois_nao_perde_a_pizza_ja_combinada(db, aluno):
    ajustar(db, PIZZA)
    pular(aluno, 0, "Café")
    card = ajustar(db)
    assert [e["nome"] for e in card["eventos"]] == ["Pizza, 2 fatias"]
    assert hoje(aluno)["refeicoes"][3]["evento"]["kcal"] == 600


def test_pizza_registrada_conta_como_feita(db, aluno):
    ajustar(db, PIZZA)
    comer(aluno, "Pizza, 2 fatias", 600)
    assert hoje(aluno)["refeicoes"][3]["feita"] is True


def test_desfazer_volta_as_porcoes_normais(db, aluno):
    antes = hoje(aluno)
    ajustar(db, PIZZA)
    assert desfazer(aluno, "2026-11-30").status_code == 409  # tela aberta desde ontem
    assert hoje(aluno)["ajuste"] == {"eventos": [{"nome": "Pizza, 2 fatias", "no_lugar_de": None}]}
    assert desfazer(aluno).json()["hoje"] == antes


def test_cardapio_mudou_no_meio_do_dia_o_ajuste_cai_e_avisa(db, aluno):
    ajustar(db, PIZZA)
    novo = cardapio()
    novo["modelos"][1]["refeicoes"][1]["itens"][0]["gramas"] = 240
    gravar(db, 1, CardapioIn.model_validate(novo), 1)
    agora = hoje(aluno)
    assert agora["ajuste"] is None and agora["ajuste_caiu"] is True
    assert gramas(agora, "Almoço", ARROZ) == 240 and len(agora["refeicoes"]) == 3
    assert desfazer(aluno).json()["hoje"]["ajuste_caiu"] is False


def test_pular_com_refeicao_substituida_antes_de_outra_de_mesmo_nome(db, aluno):
    lanche = {"nome": "Lanche", "itens": [{"alimento_id": 182, "gramas": 120}]}
    dados = cardapio()
    dados["modelos"][1]["refeicoes"] += [lanche, lanche]
    gravar(db, 1, CardapioIn.model_validate(dados), 1)
    pular(aluno, 4, "Lanche")
    ajustar(db, PIZZA, "Lanche")
    refeicoes = hoje(aluno)["refeicoes"]
    assert [(r["nome"], r["pulada"]) for r in refeicoes[3:]] == [("Pizza, 2 fatias", False), ("Lanche", True)]
    pular(aluno, 4, "Lanche", False)
    assert not hoje(aluno)["refeicoes"][4]["pulada"]


@pytest.mark.parametrize(
    ("evento", "no_lugar_de", "motivo"),
    [
        (PIZZA, "Ceia", "Café, Almoço, Jantar"),
        (PIZZA, "Café", "registrada"),
        (None, "Jantar", "evento"),
        (PIZZA.model_copy(update={"nome": "Jantar"}), None, "outro nome"),
        (PIZZA.model_copy(update={"nome": "café"}), None, "outro nome"),
    ],
)
def test_pedidos_recusados(db, aluno, evento, no_lugar_de, motivo):
    comer(aluno, "Café")
    with pytest.raises(ValueError, match=motivo):
        planejar(db, 1, HOJE, evento, no_lugar_de)


def test_evento_ja_registrado_nao_conta_duas_vezes(db, aluno):
    comer(aluno, "Pizza, 2 fatias", 600)
    with pytest.raises(ValueError, match="já há"):
        planejar(db, 1, HOJE, PIZZA, None)


def test_dia_alto_ou_sem_cardapio(settings, db, aluno, make_user):
    assert aluno.put("/api/semana", json={"extras": [{"dia": 1, "kcal": 500}]}).status_code == 200
    with pytest.raises(ValueError, match="cardápio"):
        planejar(db, 1, HOJE, PIZZA, None)
    make_user("b@x.com")
    with pytest.raises(ValueError, match="cardápio"):
        planejar(db, 2, HOJE, PIZZA, None)


def test_mudou_entre_a_proposta_e_a_aprovacao_nao_grava(db, aluno):
    card = planejar(db, 1, HOJE, PIZZA, None)[0]
    comer(aluno, "Café")
    with pytest.raises(ValueError, match="mudou"):
        aplicar(db, 1, HOJE, PIZZA, None, card)
    assert hoje(aluno)["ajuste"] is None


def test_coach_propoe_grava_com_a_aprovacao_e_ve_o_dia_ajustado(settings, app, aluno):
    # O coach usa o relógio de verdade: os dois dias-modelo são iguais, o resultado não depende do dia.
    conexao = connect(settings.db_path)
    gravar(conexao, 1, CardapioIn.model_validate(cardapio()), None)
    conexao.close()
    args = {"evento": PIZZA.model_dump(), "justificativa": "pizza à noite"}
    app.state.modelo_coach = roteiro(chamada("propor_ajuste_do_dia", args), "Bom apetite!")
    r = aluno.post("/api/coach", data={"mensagem": "vou comer 2 fatias de pizza hoje"}).json()
    assert r["pendente"]["ferramenta"] == "propor_ajuste_do_dia"
    assert r["pendente"]["args"]["eventos"][0]["kcal"] == 600
    assert hoje(aluno)["ajuste"] is None
    aluno.post(f"/api/coach/{r['thread_id']}/decisao", json={"aprovar": True})
    assert hoje(aluno)["ajuste"]["eventos"][0]["nome"] == "Pizza, 2 fatias"
    tools = {t.name: t for t in criar_tools(settings.db_path, 1, lambda: datetime.now(UTC))}
    visto = json.loads(tools["saldo_do_dia"].invoke({}))["ajuste_do_dia"]
    assert visto["eventos"][0]["nome"] == "Pizza, 2 fatias" and len(visto["refeicoes"]) == 4


SORVETE = Evento(nome="Sorvete", kcal=300, proteina_g=5, carbo_g=36, gordura_g=15)


def test_segundo_evento_soma_e_nao_apaga_o_primeiro(db, aluno):
    ajustar(db, PIZZA, "Jantar")
    comer(aluno, "Pizza, 2 fatias", 600)
    card = ajustar(db, SORVETE)
    assert [(e["nome"], e["no_lugar_de"]) for e in card["eventos"]] == [
        ("Pizza, 2 fatias", "Jantar"),
        ("Sorvete", None),
    ]
    # O jantar trocado pela pizza não volta, e o dia conta os dois.
    refeicoes = hoje(aluno)["refeicoes"]
    assert [r["nome"] for r in refeicoes] == ["Café", "Almoço", "Pizza, 2 fatias", "Sorvete"]
    assert card["total"] == 600 + sum(r["kcal"] for r in refeicoes if not r["feita"])


def test_corrigir_o_evento_mostra_a_mudanca_sobre_as_porcoes_de_agora(db, aluno):
    ajustar(db, PIZZA)
    agora = gramas(hoje(aluno), "Almoço", ARROZ)
    card = ajustar(db, PIZZA, "Jantar")  # mesmo nome: corrige, não soma
    assert len(card["eventos"]) == 1
    almoco = next(m for m in card["mudancas"] if m["nome"] == "Almoço")
    arroz = next(i for i in almoco["itens"] if i["nome"].startswith("Arroz"))
    assert (arroz["antes"], arroz["depois"]) == (agora, 250)
    assert "Jantar" not in [m["nome"] for m in card["mudancas"]]


@pytest.fixture
def acima_da_meta(db):
    dados = cardapio()
    dados["modelos"][1]["refeicoes"][1]["itens"][0]["gramas"] = 450
    dados["modelos"][1]["refeicoes"].append(
        {"nome": "Lanche", "itens": [{"alimento_id": 182, "gramas": 100}]}
    )
    gravar(db, 1, CardapioIn.model_validate(dados), 1)


def test_cardapio_acima_da_meta_redistribuir_nao_corta(db, aluno, acima_da_meta):
    antes = hoje(aluno)
    assert antes["kcal"] > 2692
    pular(aluno, 3, "Lanche")
    ajustar(db)
    assert gramas(hoje(aluno), "Almoço", ARROZ) > gramas(antes, "Almoço", ARROZ)


def test_cardapio_acima_da_meta_troca_de_mesmas_kcal_nao_mexe_no_resto(db, acima_da_meta):
    assert planejar(db, 1, HOJE, PIZZA.model_copy(update={"kcal": 830}), "Jantar")[0]["mudancas"] == []


def test_dia_baixo_da_semana_o_minimo_e_sobre_a_porcao_do_cardapio(db, aluno):
    assert aluno.put("/api/semana", json={"extras": [{"dia": 5, "kcal": 2000}]}).status_code == 200
    ajustar(db, PIZZA.model_copy(update={"kcal": 2000}))
    assert gramas(hoje(aluno), "Almoço", ARROZ) >= 250 * 0.4 - 2.5


def test_total_do_dia_nao_conta_a_pulada_e_bate_com_o_card(db, aluno):
    pular(aluno, 0, "Café")
    card = ajustar(db)
    assert abs(hoje(aluno)["kcal"] - card["total"]) <= 2


def test_dois_lanches_troca_o_que_nao_foi_pulado(db, aluno):
    lanche = {"nome": "Lanche", "itens": [{"alimento_id": 182, "gramas": 120}]}
    dados = cardapio()
    dados["modelos"][1]["refeicoes"] += [lanche, lanche]
    gravar(db, 1, CardapioIn.model_validate(dados), 1)
    pular(aluno, 3, "Lanche")
    ajustar(db, PIZZA, "Lanche")
    assert [r["nome"] for r in hoje(aluno)["refeicoes"]][3:] == ["Lanche", "Pizza, 2 fatias"]
