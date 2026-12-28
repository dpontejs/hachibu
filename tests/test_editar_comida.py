"""Corrigir uma refeição e editar o cardápio pela tela: o que só o coach fazia."""

import pytest

from hachibu.cardapio import CardapioIn, ativo, gravar
from hachibu.coach import ferramentas as f
from hachibu.db import connect
from tests.test_metas import BASE

ARROZ, FRANGO = 1, 410


def registrar(c, *itens, nome="Almoço"):
    corpo = {"nome": nome, "itens": [{"alimento_id": i, "gramas": g} for i, g in itens]}
    return c.post("/api/refeicoes", json=corpo).json()["id"]


# ---------- refeição ----------


def test_corrigir_mantem_id_e_hora_e_troca_os_itens(aluno):
    id_ = registrar(aluno, (ARROZ, 150), (FRANGO, 120))
    antes = aluno.get("/api/hoje").json()["refeicoes"][0]
    lida = aluno.get(f"/api/refeicoes/{id_}").json()
    assert lida["nome"] == "Almoço" and [i["gramas"] for i in lida["itens"]] == [150, 120]
    assert lida["itens"][0]["alimento"]["kcal"] == 123.53  # por 100 g, para a prévia da tela
    corpo = {"nome": "Jantar", "itens": [{"alimento_id": ARROZ, "gramas": 100}]}
    assert aluno.put(f"/api/refeicoes/{id_}", json=corpo).status_code == 200
    dia = aluno.get("/api/hoje").json()
    (r,) = dia["refeicoes"]
    assert (r["id"], r["criado_em"], r["nome"]) == (id_, antes["criado_em"], "Jantar")
    assert [i["gramas"] for i in r["itens"]] == [100]
    assert dia["consumido"]["kcal"] == pytest.approx(123.5, abs=0.1)


def test_corrigir_a_que_tem_so_as_calorias(aluno):
    manual = {"nome": "Bar", "kcal": 900, "proteina_g": 20, "carbo_g": 80, "gordura_g": 30}
    id_ = aluno.post("/api/refeicoes", json=manual).json()["id"]
    assert aluno.put(f"/api/refeicoes/{id_}", json=manual | {"kcal": 700}).status_code == 200
    (r,) = aluno.get("/api/hoje").json()["refeicoes"]
    assert (r["kcal"], r["proteina_g"], r["itens"]) == (700, 20, [])


def test_corrigir_a_do_suplemento_mantem_o_vinculo_com_a_dose(aluno):
    corpo = {"nome": "Whey", "dose": "30 g", "horarios": ["08:00"], "alimento_id": 10003, "gramas": 30}
    s = aluno.post("/api/suplementos", json=corpo).json()["id"]
    tomado = aluno.post(f"/api/suplementos/{s}/tomado", json={"horario": "08:00"}).json()
    (r,) = aluno.get("/api/hoje").json()["refeicoes"]
    novo = {"nome": r["nome"], "itens": [{"alimento_id": 10003, "gramas": 40}]}
    assert aluno.put(f"/api/refeicoes/{r['id']}", json=novo).status_code == 200
    aluno.delete(f"/api/suplementos/tomado/{tomado['id']}")
    assert aluno.get("/api/hoje").json()["refeicoes"] == []


def test_corrigir_recusa_de_outro_inexistente_e_alimento_errado(aluno, make_user):
    id_ = registrar(aluno, (ARROZ, 150))
    outro = make_user("outro@x.com")
    outro.put("/api/perfil", json=BASE)
    corpo = {"nome": "x", "itens": [{"alimento_id": ARROZ, "gramas": 1}]}
    assert outro.get(f"/api/refeicoes/{id_}").status_code == 404
    assert outro.put(f"/api/refeicoes/{id_}", json=corpo).status_code == 404
    assert aluno.put("/api/refeicoes/999", json=corpo).status_code == 404
    ruim = {"nome": "x", "itens": [{"alimento_id": 99999, "gramas": 1}]}
    assert aluno.put(f"/api/refeicoes/{id_}", json=ruim).status_code == 422
    assert aluno.get("/api/hoje").json()["refeicoes"][0]["itens"][0]["gramas"] == 150


# ---------- cardápio ----------


@pytest.fixture
def db(settings, aluno):
    conn = connect(settings.db_path)
    almoco = {
        "nome": "Almoço",
        "itens": [{"alimento_id": ARROZ, "gramas": 200}],
        "declarado": {"kcal": 500, "proteina_g": 30, "carbo_g": 50, "gordura_g": 10},
        "nome_padrao": "Opção 1",
        "alternativas": [{"nome": "Opção 2", "itens": [{"alimento_id": FRANGO, "gramas": 100}]}],
        "obs": "salada à vontade",
    }
    cafe = {"nome": "Café", "itens": [{"alimento_id": ARROZ, "gramas": 50}]}
    modelos = [{"nome": "A", "refeicoes": [cafe, almoco]}, {"nome": "B", "refeicoes": [cafe]}]
    cardapio = CardapioIn(modelos=modelos, semana=["A", "B", "A", "B", "A", "B", "B"])
    gravar(conn, 1, cardapio, None, "profissional")
    yield conn
    conn.close()


def editar(c, itens, **mudancas):
    corpo = {"versao_base": 1, "modelo": "A", "refeicao": 1, "opcao": 0, "so_no_dia": None} | mudancas
    return c.put(
        "/api/cardapio/refeicao",
        json=corpo | {"itens": [{"alimento_id": i, "gramas": g} for i, g in itens]},
    )


def test_a_tela_recebe_o_que_precisa_para_editar(aluno, db):
    edicao = aluno.get("/api/cardapio").json()["cardapio"]["edicao"]
    assert edicao["modelos"][0]["refeicoes"][1]["alternativas"][0]["itens"][0]["alimento_id"] == FRANGO
    assert edicao["alimentos"][str(ARROZ)]["kcal"] == 123.53
    assert edicao["meta"]["kcal"] > 0


def test_editar_vale_para_o_dia_modelo_e_deixa_o_resto_igual(aluno, db):
    r = editar(aluno, [(ARROZ, 100), (FRANGO, 150)])
    assert r.status_code == 200, r.text
    assert any(a.startswith("dia A:") for a in r.json()["avisos"])  # longe da meta: só avisa
    meta, c = ativo(db, 1)
    assert (meta["versao"], meta["origem"]) == (2, "profissional")
    almoco = c.modelos[0].refeicoes[1]
    assert [(i.alimento_id, i.gramas) for i in almoco.itens] == [(ARROZ, 100), (FRANGO, 150)]
    assert almoco.declarado is None  # os números da dieta eram da refeição antiga
    assert almoco.obs == "salada à vontade" and almoco.alternativas[0].itens[0].gramas == 100
    assert c.semana == ["A", "B", "A", "B", "A", "B", "B"] and len(c.modelos) == 2


def test_editar_so_num_dia_separa_esse_dia(aluno, db):
    assert editar(aluno, [(FRANGO, 300)], so_no_dia=2, opcao=1).status_code == 200
    _, c = ativo(db, 1)
    assert c.semana[0] == "A" and c.semana[2] not in ("A", "B") and len(c.modelos) == 3
    novo = next(m for m in c.modelos if m.nome == c.semana[2])
    assert novo.refeicoes[1].alternativas[0].itens[0].gramas == 300
    assert novo.refeicoes[1].declarado is not None  # a opção padrão não mudou
    assert c.modelos[0].refeicoes[1].alternativas[0].itens[0].gramas == 100
    # O dia que já é só dele não se separa de novo.
    r = editar(aluno, [(FRANGO, 200)], versao_base=2, modelo=novo.nome, so_no_dia=2)
    assert r.status_code == 200 and len(ativo(db, 1)[1].modelos) == 3


def test_editar_sem_mudar_nada_nao_cria_versao_nem_perde_os_numeros_da_dieta(aluno, db):
    assert editar(aluno, [(ARROZ, 200)], so_no_dia=0).status_code == 200
    meta, c = ativo(db, 1)
    assert meta["versao"] == 1 and c.modelos[0].refeicoes[1].declarado.kcal == 500


def test_editar_avisa_da_restricao(aluno, db):
    aluno.post("/api/memorias", json={"tipo": "restricao", "texto": "Não como frango"})
    avisos = editar(aluno, [(FRANGO, 150)]).json()["avisos"]
    assert any("contraria a restrição" in a for a in avisos)


def test_aviso_de_restricao_e_so_dos_alimentos_da_refeicao_editada(aluno, db):
    # O nome de um começa com o do outro: só o da refeição editada avisa.
    rotulo = {"porcao_g": 100, "kcal": 60, "proteina_g": 3, "carbo_g": 5, "gordura_g": 3}
    leite, coco = (
        aluno.post("/api/alimentos/meus", json=rotulo | {"nome": n}).json()["id"]
        for n in ("Leite", "Leite de coco")
    )
    editar(aluno, [(coco, 50)], refeicao=0)
    aluno.post("/api/memorias", json={"tipo": "restricao", "texto": "Não tomo leite"})
    avisos = [a for a in editar(aluno, [(leite, 80)], versao_base=2).json()["avisos"] if "contraria" in a]
    assert len(avisos) == 1 and avisos[0].startswith("Leite contraria")


def test_o_que_o_aluno_mudou_a_mao_nao_barra_outra_mudanca_do_coach(aluno, db):
    metas = aluno.get("/api/hoje").json()["metas"]
    db.execute("UPDATE cardapios SET ativo = 0")

    def dia(nome, gramas):
        # Arroz e frango numa proporção que fecha a meta com `gramas` = 1.
        itens = [(ARROZ, 1000 * gramas), (FRANGO, round((metas["kcal"] - 1235.3) / 1.59) * gramas)]
        itens = [{"alimento_id": i, "gramas": g} for i, g in itens]
        return {"nome": nome, "refeicoes": [{"nome": "Almoço", "itens": itens}]}

    semana = ["A", "B", "A", "B", "A", "B", "B"]
    v = gravar(db, 1, CardapioIn(modelos=[dia("A", 0.5), dia("B", 1)], semana=semana), None)
    # Só o B muda, e continua dentro da meta: passa, com o A como aviso.
    card = f.validar_cardapio(db, 1, CardapioIn(modelos=[dia("A", 0.5), dia("B", 1.02)], semana=semana), v)
    assert len(card["avisos"]) >= 1 and all("dia A" in a for a in card["avisos"])
    # O que o coach piora continua barrado.
    with pytest.raises(f.ErroFerramenta, match="dia B"):
        f.validar_cardapio(db, 1, CardapioIn(modelos=[dia("A", 0.5), dia("B", 0.6)], semana=semana), v)


def test_editar_recusas(aluno, db, make_user):
    ok = [(ARROZ, 100)]
    assert editar(aluno, ok, versao_base=7).status_code == 409
    assert editar(aluno, []).status_code == 422
    assert editar(aluno, [(ARROZ, 1501)]).status_code == 422
    assert editar(aluno, [(99999, 100)]).status_code == 422
    assert editar(aluno, ok, modelo="Z").status_code == 404
    assert editar(aluno, ok, refeicao=9).status_code == 404
    assert editar(aluno, ok, opcao=5).status_code == 404
    assert editar(aluno, ok, so_no_dia=1).status_code == 422  # terça é dia B
    outro = make_user("outro@x.com")
    outro.put("/api/perfil", json=BASE)
    assert editar(outro, ok).status_code == 404
    assert ativo(db, 1)[0]["versao"] == 1
