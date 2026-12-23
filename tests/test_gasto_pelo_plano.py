"""Gasto das metas pelo plano aprovado (pedal, atividades e durações reais), teto de 10% do pedal e o alerta
da fila para o pedal duro depois de perna pesada."""

from datetime import date

from hachibu.coach.ferramentas import aplicar_plano, validar_proposta
from hachibu.db import connect
from hachibu.metas import gasto_treinos
from hachibu.treino.fila import fila
from hachibu.treino.modelos import AtividadePlano, PedalPlano
from hachibu.treino.repositorio import gravar_plano
from hachibu.treino.validador import validar_plano
from tests.test_ciclismo_pedal import TIRO, _perfil, _plano


def _base(minutos):
    return PedalPlano(
        tipo="base", duracao_min=minutos, esforco_alvo="3", blocos=[{"duracao_min": minutos, "zona": 2}]
    )


def test_pedal_e_atividade_do_plano_entram_no_gasto():
    sem = _plano()
    com = _plano()
    com.dias[6].pedal = _base(90)
    com.dias[5].atividade = AtividadePlano(nome="Jiu-jitsu", duracao_min=60, intensidade="intensa")
    assert gasto_treinos(_perfil(), com) > gasto_treinos(_perfil(), sem) > 0


def test_sem_plano_o_gasto_segue_o_perfil():
    p = _perfil()
    assert gasto_treinos(p, None) == gasto_treinos(p)


def test_aprovar_o_plano_recalcula_a_meta_e_o_card_mostra(settings, aluno):
    aluno.put("/api/perfil", json=_perfil().model_dump())
    db = connect(settings.db_path)
    try:
        versao = gravar_plano(db, 1, _plano(), "coach")
        antes = aluno.get("/api/hoje").json()["metas"]["kcal"]
        novo = _plano()
        novo.dias[6].pedal = _base(90)
        card = validar_proposta(db, 1, novo, versao)
        aplicar_plano(db, 1, novo, versao)
    finally:
        db.close()
    depois = aluno.get("/api/hoje").json()["metas"]["kcal"]
    assert depois > antes
    assert card["meta_kcal"] == {"antes": antes, "depois": depois}


def test_meta_profissional_nao_muda_com_o_plano(settings, aluno):
    aluno.put("/api/perfil", json=_perfil().model_dump() | {"meta_profissional_kcal": 2000})
    db = connect(settings.db_path)
    try:
        versao = gravar_plano(db, 1, _plano(), "coach")
        novo = _plano()
        novo.dias[6].pedal = _base(90)
        card = validar_proposta(db, 1, novo, versao)
        aplicar_plano(db, 1, novo, versao)
    finally:
        db.close()
    assert "meta_kcal" not in card
    assert aluno.get("/api/hoje").json()["metas"]["kcal"] == 2000


def test_pedal_sobe_no_maximo_10_por_cento():
    antes = _plano()
    antes.dias[6].pedal = _base(60)
    depois = _plano()
    depois.dias[6].pedal = _base(90)
    assert any("pedal" in e and "10%" in e for e in validar_plano(depois, _perfil(), anterior=antes))
    depois.dias[6].pedal = _base(66)
    assert not any("pedal" in e and "10%" in e for e in validar_plano(depois, _perfil(), anterior=antes))


def test_fila_avisa_pedal_duro_amanha_depois_de_perna_pesada():
    p = _plano()  # terça (1) é Inferior A
    p.dias[2].pedal = PedalPlano(**TIRO)
    alerta = fila(p, [], date(2026, 12, 22), 1)["alerta"]  # terça
    assert alerta and "pedal intervalado" in alerta


def test_meta_ajustada_pelo_coach_nao_muda_com_o_plano(settings, aluno):
    aluno.put("/api/perfil", json=_perfil().model_dump())
    db = connect(settings.db_path)
    try:
        db.execute("UPDATE goals SET kcal = 1800, proteina_g = 180, origem = 'coach' WHERE user_id = 1")
        versao = gravar_plano(db, 1, _plano(), "coach")
        novo = _plano()
        novo.dias[6].pedal = _base(90)
        card = validar_proposta(db, 1, novo, versao)
        aplicar_plano(db, 1, novo, versao)
    finally:
        db.close()
    metas = aluno.get("/api/hoje").json()["metas"]
    assert "meta_kcal" not in card and metas["kcal"] == 1800 and metas["proteina_g"] == 180


def test_apagar_o_plano_volta_a_meta_para_o_perfil(settings, aluno):
    aluno.put("/api/perfil", json=_perfil().model_dump())
    pelo_perfil = aluno.get("/api/hoje").json()["metas"]["kcal"]
    db = connect(settings.db_path)
    try:
        versao = gravar_plano(db, 1, _plano(), "coach")
        novo = _plano()
        novo.dias[6].pedal = _base(90)
        aplicar_plano(db, 1, novo, versao)
    finally:
        db.close()
    assert aluno.get("/api/hoje").json()["metas"]["kcal"] != pelo_perfil
    assert aluno.delete("/api/plano").status_code in (200, 204)
    assert aluno.get("/api/hoje").json()["metas"]["kcal"] == pelo_perfil
