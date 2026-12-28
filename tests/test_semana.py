"""Semana com dias mais altos: conta, limites, cardápio reduzido, compras, coach e volta ao normal."""

import json
from datetime import UTC, datetime, timedelta

import pytest

from hachibu.cardapio import CardapioIn, gravar, reduzir
from hachibu.coach.tools import criar_tools
from hachibu.db import connect
from hachibu.metas import Metas
from hachibu.semana import com_delta, distribuir
from tests.coach_fake import chamada, roteiro
from tests.test_metas import BASE

ARROZ, FRANGO, OLEO = 1, 410, 261
# 2026-12-30 é quarta-feira.
QUARTA = datetime(2026, 12, 30, 12, 0, tzinfo=UTC)
ZERO = [0] * 7


@pytest.fixture
def quarta(app, aluno):
    app.state.agora = lambda: QUARTA
    return aluno


def ajustar(c, *extras, proxima=False, previa=False):
    corpo = {"proxima": proxima, "extras": [{"dia": d, "kcal": k} for d, k in extras]}
    return c.post("/api/semana/previa", json=corpo) if previa else c.put("/api/semana", json=corpo)


def kcal(r):
    return [d["kcal"] for d in r.json()["dias"]]


# ---------- conta ----------


def test_a_semana_inteira_fecha_no_mesmo_total():
    deltas = distribuir(2692, 1500, ZERO, {5: 600, 6: 601}, 0)
    assert deltas == [-241, -240, -240, -240, -240, 600, 601] and sum(deltas) == 0


def test_so_os_dias_que_faltam_compensam_e_o_limite_deixa_sobra():
    deltas = distribuir(2500, 1500, ZERO, {5: 700, 6: 700}, 3)
    assert deltas == [0, 0, 0, -500, -500, 700, 700] and sum(deltas) == 400  # 20% de 2500
    assert distribuir(1600, 1500, ZERO, {6: 900}, 0)[:6] == [-100] * 6  # o piso vem antes dos 20%
    assert distribuir(1400, 1400, ZERO, {6: 300}, 0) == [0] * 6 + [300]  # já no piso: nada a cortar


def test_o_que_ja_foi_compensado_entra_na_conta():
    antes = distribuir(2500, 1500, ZERO, {6: 700}, 0)
    # Na quinta, o aluno aumenta o domingo: segunda a quarta já baixaram.
    depois = distribuir(2500, 1500, antes, {6: 1000}, 3)
    assert depois[:3] == antes[:3] and sum(depois) == 0


def test_proteina_fica_e_carbo_e_gordura_dividem_a_diferenca():
    m = Metas(kcal=2500, proteina_g=150, carbo_g=300, gordura_g=77, agua_ml=2800)
    baixo, alto = com_delta(m, -400), com_delta(m, 600)
    assert baixo.proteina_g == alto.proteina_g == 150 and (baixo.kcal, alto.kcal) == (2100, 3100)
    for x in (baixo, alto):
        assert 4 * x.proteina_g + 4 * x.carbo_g + 9 * x.gordura_g == pytest.approx(x.kcal, abs=15)


# ---------- rotas ----------


def test_previa_nao_grava_e_salvar_muda_a_meta_de_hoje(quarta):
    normal = quarta.get("/api/hoje").json()["metas"]
    previa = ajustar(quarta, (5, 600), (6, 600), previa=True)
    assert sum(kcal(previa)) == 7 * normal["kcal"] and previa.json()["saldo"] == 0
    assert quarta.get("/api/hoje").json()["ajuste"] is None
    salvo = ajustar(quarta, (5, 600), (6, 600))
    assert kcal(salvo) == kcal(previa) and kcal(salvo)[:2] == [normal["kcal"]] * 2
    hoje = quarta.get("/api/hoje").json()
    assert (
        hoje["metas"]["kcal"] == normal["kcal"] - 400 and hoje["metas"]["proteina_g"] == normal["proteina_g"]
    )
    assert hoje["ajuste"] == {"delta": -400, "dias_altos": ["sábado", "domingo"], "metas_normais": normal}
    assert quarta.get("/api/perfil").json()["metas"] == normal  # a meta do perfil não muda


def test_com_refeicao_registrada_hoje_nao_compensa(quarta):
    quarta.post("/api/refeicoes", json={"nome": "x", "itens": [{"alimento_id": ARROZ, "gramas": 100}]})
    dias = ajustar(quarta, (6, 300)).json()["dias"]
    assert [d["delta"] for d in dias] == [0, 0, 0, -100, -100, -100, 300]


def test_na_semana_seguinte_volta_ao_normal(app, quarta):
    normal = quarta.get("/api/hoje").json()["metas"]
    ajustar(quarta, (6, 600))
    app.state.agora = lambda: QUARTA + timedelta(days=5)
    hoje = quarta.get("/api/hoje").json()
    assert hoje["metas"] == normal and hoje["ajuste"] is None


def test_planejar_a_proxima_semana_e_desfazer(quarta):
    assert ajustar(quarta, (0, 300), proxima=True).status_code == 200
    semanas = quarta.get("/api/semana").json()
    assert semanas["atual"]["semana"] == "2026-12-28" and not any(
        d["delta"] for d in semanas["atual"]["dias"]
    )
    assert [d["delta"] for d in semanas["proxima"]["dias"]] == [300] + [-50] * 6
    assert ajustar(quarta, proxima=True).status_code == 200
    assert not any(d["delta"] for d in quarta.get("/api/semana").json()["proxima"]["dias"])


def test_meta_que_cai_no_meio_da_semana_respeita_os_limites_em_todo_lugar(settings, com_cardapio):
    ajustar(com_cardapio, (6, 1500))
    db = connect(settings.db_path)
    db.execute("UPDATE goals SET kcal = 1600 WHERE user_id = 1")
    db.close()
    semana = com_cardapio.get("/api/semana").json()["atual"]
    assert [d["delta"] for d in semana["dias"]][2:] == [-100] * 4 + [1500]  # o piso é 1500
    assert semana["saldo"] == 1100
    hoje = com_cardapio.get("/api/hoje").json()
    assert (hoje["metas"]["kcal"], hoje["ajuste"]["delta"]) == (1500, -100)
    ajustes = com_cardapio.get("/api/cardapio").json()["cardapio"]
    assert ajustes["modelos"][0]["kcal"] - ajustes["ajustes"][2]["modelo"]["kcal"] == pytest.approx(
        100, abs=15
    )


def test_desfazer_depois_de_dias_baixos_diz_que_a_semana_fica_abaixo(app, quarta):
    ajustar(quarta, (6, 800))
    app.state.agora = lambda: QUARTA + timedelta(days=2)  # sexta
    r = ajustar(quarta).json()
    assert [d["delta"] for d in r["dias"]] == [0, 0, -200, -200, 0, 0, 0] and r["saldo"] == -400


def test_recusas(quarta, make_user):
    assert ajustar(quarta, (0, 300)).status_code == 422  # segunda já passou
    assert ajustar(quarta, (6, 0)).status_code == 422
    assert ajustar(quarta, (6, 3000)).status_code == 422
    assert ajustar(quarta, (6, 300), (6, 400)).status_code == 422
    assert ajustar(quarta, *((d, 100) for d in range(7)), proxima=True).status_code == 422
    ajustar(quarta, (6, 300))
    outro = make_user("outro@x.com")
    outro.put("/api/perfil", json=BASE)
    assert outro.get("/api/hoje").json()["ajuste"] is None


# ---------- cardápio e compras ----------


def refeicoes():
    itens = [(ARROZ, 300), (FRANGO, 200), (OLEO, 20)]
    return [{"nome": "Almoço", "itens": [{"alimento_id": i, "gramas": g} for i, g in itens]}]


@pytest.fixture
def com_cardapio(settings, quarta):
    db = connect(settings.db_path)
    gravar(db, 1, CardapioIn(modelos=[{"nome": "A", "refeicoes": refeicoes()}], semana=["A"] * 7), None)
    db.close()
    return quarta


def test_dia_baixo_reduz_so_carbo_e_gordura(com_cardapio):
    antes = com_cardapio.get("/api/cardapio/hoje").json()["hoje"]
    ajustar(com_cardapio, (5, 300), (6, 300))
    depois = com_cardapio.get("/api/cardapio/hoje").json()["hoje"]
    gramas = {i["alimento_id"]: i["gramas"] for i in depois["refeicoes"][0]["itens"]}
    assert gramas[FRANGO] == 200 and gramas[ARROZ] < 300 and gramas[OLEO] < 20
    assert antes["kcal"] - depois["kcal"] == pytest.approx(200, abs=15)
    semana = com_cardapio.get("/api/cardapio").json()["cardapio"]
    assert semana["modelos"][0]["kcal"] == antes["kcal"]  # o cardápio aprovado não muda
    assert semana["ajustes"][0] is None  # segunda já passou e ficou normal
    assert semana["ajustes"][2]["modelo"]["kcal"] == depois["kcal"]
    assert semana["ajustes"][6] == {"delta": 300, "modelo": None}


def test_dia_alto_sai_do_planejado_e_das_compras(app, com_cardapio):
    def arroz():
        grupos = com_cardapio.get("/api/compras").json()["lista"]["grupos"]
        return next(i["gramas"] for g in grupos for i in g["itens"] if "Arroz" in i["nome"])

    antes = arroz()
    ajustar(com_cardapio, (5, 300), (6, 300))
    assert arroz() < antes * 5 / 7 + 1  # sem sábado e domingo, e com três dias menores
    app.state.agora = lambda: QUARTA + timedelta(days=3)
    assert com_cardapio.get("/api/cardapio/hoje").json()["hoje"] is None


def test_reduzir_respeita_o_minimo_as_opcoes_e_os_numeros_da_dieta(settings, aluno):
    from hachibu.alimentos import alimentos_por_id

    r = refeicoes()[0] | {
        "declarado": {"kcal": 900, "proteina_g": 70, "carbo_g": 80, "gordura_g": 30},
        "alternativas": [{"nome": "2", "itens": [{"alimento_id": ARROZ, "gramas": 200}]}],
    }
    m = CardapioIn(modelos=[{"nome": "A", "refeicoes": [r]}], semana=["A"] * 7).modelos[0]
    db = connect(settings.db_path)
    alimentos = alimentos_por_id(db, [ARROZ, FRANGO, OLEO])
    db.close()
    menor = reduzir(m, alimentos, 200).refeicoes[0]
    assert menor.declarado.kcal == pytest.approx(700, abs=15) and menor.declarado.proteina_g < 70
    assert menor.alternativas[0].itens[0].gramas < 200
    extremo = reduzir(m, alimentos, 5000).refeicoes[0]
    assert extremo.itens[0].gramas == 120 and extremo.itens[1].gramas == 200  # nunca menos de 40%
    assert m.refeicoes[0].itens[0].gramas == 300
    # Um id que não existe mais fica como está, sem derrubar o dia.
    sem_arroz = {k: v for k, v in alimentos.items() if k != ARROZ}
    assert reduzir(m, sem_arroz, 100).refeicoes[0].itens[0].gramas == 300


def test_ovo_e_carne_gorda_nao_encolhem(settings, aluno):
    from hachibu.alimentos import alimentos_por_id

    ovo_frito, hamburguer = 490, 417
    itens = [{"alimento_id": i, "gramas": 100} for i in (ovo_frito, hamburguer, ARROZ)]
    m = CardapioIn(
        modelos=[{"nome": "A", "refeicoes": [{"nome": "x", "itens": itens}]}], semana=["A"] * 7
    ).modelos[0]
    db = connect(settings.db_path)
    alimentos = alimentos_por_id(db, [ovo_frito, hamburguer, ARROZ])
    db.close()
    assert [i.gramas for i in reduzir(m, alimentos, 50).refeicoes[0].itens] == [100, 100, 60]


# ---------- coach ----------


def test_coach_propoe_e_so_grava_com_a_aprovacao(app, aluno):
    # A semana que vem: o resultado não depende do dia em que o teste roda.
    args = {
        "proxima": True,
        "extras": [{"dia": 5, "kcal": 600}, {"dia": 6, "kcal": 600}],
        "justificativa": "praia",
    }
    app.state.modelo_coach = roteiro(chamada("propor_semana", args), "Boa praia!")
    r = aluno.post("/api/coach", data={"mensagem": "vou à praia no outro fim de semana"}).json()
    assert r["pendente"]["ferramenta"] == "propor_semana"
    assert [d["delta"] for d in r["pendente"]["args"]["dias"]] == [-240] * 5 + [600] * 2

    def deltas():
        return [d["delta"] for d in aluno.get("/api/semana").json()["proxima"]["dias"]]

    assert deltas() == ZERO
    aluno.post(f"/api/coach/{r['thread_id']}/decisao", json={"aprovar": True})
    assert deltas() == [-240] * 5 + [600] * 2


def test_aprovar_noutra_semana_nao_grava_o_que_o_aluno_nao_viu(settings, aluno, app, monkeypatch):
    from hachibu.coach import rotas

    domingo = datetime(2027, 1, 3, 15, 0, tzinfo=UTC)

    class Relogio(datetime):
        agora = domingo

        @classmethod
        def now(cls, tz=None):
            return cls.agora

    monkeypatch.setattr("hachibu.coach.agente.datetime", Relogio)
    args = {"proxima": True, "extras": [{"dia": 5, "kcal": 600}], "justificativa": "praia"}
    app.state.modelo_coach = roteiro(chamada("propor_semana", args), "Certo.")
    r = aluno.post("/api/coach", data={"mensagem": "praia no sábado"}).json()
    assert r["pendente"]["args"]["semana"] == "2027-01-04"
    Relogio.agora = domingo + timedelta(days=1)
    aluno.post(f"/api/coach/{r['thread_id']}/decisao", json={"aprovar": True})
    db = connect(settings.db_path)
    assert db.execute("SELECT COUNT(*) FROM semanas_ajustadas").fetchone()[0] == 0
    db.close()
    assert rotas  # a rota usa o relógio do agente


def test_coach_ve_o_ajuste_e_a_meta_proposta_parte_da_normal(settings, quarta):
    ajustar(quarta, (6, 400))
    tools = {t.name: t for t in criar_tools(settings.db_path, 1, lambda: QUARTA)}
    assert json.loads(tools["saldo_do_dia"].invoke({}))["ajuste"]["delta"] == -100
    erro = tools["propor_semana"].invoke({"extras": [{"dia": 0, "kcal": 300}], "justificativa": "x"})
    assert erro.startswith("erro:") and "segunda" in erro
