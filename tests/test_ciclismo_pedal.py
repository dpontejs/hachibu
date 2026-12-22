"""Pedal no plano: blocos por zona (tempo), as regras de espaçamento valem junto com a corrida."""

from datetime import date

import pytest
from pydantic import ValidationError

from hachibu.metas import PerfilIn
from hachibu.treino.base import plano_base
from hachibu.treino.diferencas import diferencas, resumo_semana
from hachibu.treino.modelos import CorridaPlano, PedalPlano
from hachibu.treino.validador import sem_treino_pesado, validar_plano
from tests.test_metas import BASE

TIRO = {
    "tipo": "intervalado",
    "duracao_min": 46,
    "esforco_alvo": "8",
    "blocos": [
        {"duracao_min": 10, "zona": 2},
        {"duracao_min": 4, "zona": 5, "repeticoes": 5, "recuperacao_min": 3},
        {"duracao_min": 1, "zona": 1},
    ],
}


def _perfil():
    return PerfilIn(**BASE | {"modalidade": "ciclismo", "corridas_semana": 0})


def _plano():
    p = plano_base(_perfil())
    for d in p.dias:
        d.corrida = None
    return p


def test_pedal_e_por_tempo_e_a_duracao_bate():
    assert PedalPlano(**TIRO).duracao_min == 46
    with pytest.raises(ValidationError):
        PedalPlano(tipo="base", duracao_min=60, esforco_alvo="3", blocos=[{"distancia_m": 20000, "zona": 2}])
    with pytest.raises(ValidationError, match="soma dos blocos"):
        PedalPlano(**TIRO | {"duracao_min": 90})


def test_pedal_conta_como_treino():
    p = _plano()
    p.dias[2].pedal = PedalPlano(
        tipo="base", duracao_min=60, esforco_alvo="3", blocos=[{"duracao_min": 60, "zona": 2}]
    )
    assert not sem_treino_pesado(p.dias[2])


def test_pedal_intervalado_nao_vai_depois_de_perna_pesada():
    p = _plano()  # terça (1) é Inferior A, perna pesada
    p.dias[2].pedal = PedalPlano(**TIRO)
    assert any("pedal intervalado" in e and "perna" in e for e in validar_plano(p, _perfil()))


def test_corrida_e_pedal_duros_em_dias_seguidos_sao_recusados():
    p = _plano()
    perfil = PerfilIn(**BASE | {"modalidade": "ciclismo"})
    p.dias[5].pedal = PedalPlano(**TIRO)
    p.dias[6].corrida = CorridaPlano(tipo="intervalado", duracao_min=28, esforco_alvo="8")
    assert any("dias seguidos" in e for e in validar_plano(p, perfil))


def test_pedal_base_com_zona_de_tiro_e_recusado():
    p = _plano()
    p.dias[5].pedal = PedalPlano(
        tipo="base", duracao_min=60, esforco_alvo="3", blocos=[{"duracao_min": 60, "zona": 4}]
    )
    assert any("base com bloco em Z4" in e for e in validar_plano(p, _perfil()))


def test_card_e_diferencas_mostram_o_pedal():
    antes = _plano()
    depois = antes.model_copy(deep=True)
    depois.dias[5].pedal = PedalPlano(**TIRO)
    assert "5 × (4 min Z5 + 3 min Z1)" in resumo_semana(depois)[5]["pedal"]
    assert any("pedal" in m.lower() for m in diferencas(antes, depois))


def test_plano_e_pdf_trazem_o_pedal_com_o_alvo(aluno, settings):
    from hachibu.db import connect
    from hachibu.exportar import montar_html
    from hachibu.treino.repositorio import gravar_plano

    p = _plano()
    p.dias[5].pedal = PedalPlano(**TIRO)
    db = connect(settings.db_path)
    try:
        gravar_plano(db, 1, p, "coach")
    finally:
        db.close()
    aluno.post("/api/ciclismo/testes", json={"ftp_w": 200})
    plano = aluno.get("/api/plano").json()
    assert plano["dias"][5]["pedal"]["tipo"] == "intervalado"
    assert plano["zonas_ciclismo"][4]["pace"] == "212–240 W"  # Z5 106–120% do FTP
    db = connect(settings.db_path)
    try:
        html = montar_html(db, 1, {"plano"}, date(2026, 12, 22))
    finally:
        db.close()
    assert "Pedal intervalado" in html and "4 min Z5 (212–240 W)" in html


def test_rascunho_de_quem_pedala_pede_a_conversa_sobre_os_pedais():
    from hachibu.treino.base import gerar_plano_base

    pontos = gerar_plano_base(_perfil())[1]
    assert any("pedal" in p for p in pontos)


@pytest.mark.parametrize(
    "pedal",
    [
        {"tipo": "base", "duracao_min": 0, "esforco_alvo": "", "blocos": []},
        {"tipo": "base", "duracao_min": None, "esforco_alvo": "", "blocos": []},
    ],
)
def test_pedal_de_enchimento_do_gemini_vira_nenhum(pedal):
    from hachibu.treino.modelos import DiaPlano

    assert DiaPlano.model_validate({"dia": 0, "nome": "Descanso", "pedal": pedal}).pedal is None


def test_pedal_com_cardio_ou_corrida_no_mesmo_dia_e_recusado():
    from hachibu.treino.modelos import CardioPlano

    p = _plano()
    p.dias[5].pedal = PedalPlano(**TIRO)
    p.dias[5].cardio = CardioPlano(modalidade="eliptico", duracao_min=20, intensidade="leve")
    assert any("pedal e cardio no mesmo dia" in e for e in validar_plano(p, _perfil()))


def test_coach_muda_o_aluno_para_ciclismo(settings, make_user):
    from datetime import UTC, datetime

    from hachibu.coach.agente import responder
    from tests.coach_fake import chamada, roteiro
    from tests.test_perfil_curto import CURTO

    c = make_user()
    c.put("/api/perfil", json=CURTO)
    modelo = roteiro(
        chamada("ajustar_perfil_treino", {"modalidade": "ciclismo", "justificativa": "x"}), "Ok."
    )
    r = responder(
        settings, modelo, 1, "t1", mensagem="quero pedalar", agora=lambda: datetime(2026, 12, 22, tzinfo=UTC)
    )
    assert "Cardio principal: corrida → ciclismo" in r.pendente.args["mudancas"]
