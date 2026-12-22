"""Treinos de corrida em blocos por zona: o plano guarda a zona, o ritmo sai das zonas atuais."""

import pytest
from pydantic import ValidationError

from hachibu.metas import PerfilIn
from hachibu.treino.base import plano_base
from hachibu.treino.blocos import descrever_blocos
from hachibu.treino.modelos import CorridaPlano, PassoCorrida
from hachibu.treino.progressao import corrida_da_semana
from hachibu.treino.validador import validar_plano
from tests.test_metas import BASE

TIRO = {
    "tipo": "intervalado",
    "duracao_min": 28,
    "esforco_alvo": "8",
    "blocos": [
        {"duracao_min": 5, "zona": 1},
        {"duracao_min": 2, "zona": 4, "repeticoes": 6, "recuperacao_min": 1},
        {"duracao_min": 5, "zona": 1},
    ],
}
ZONAS = [
    {"zona": 1, "pace": "9:24–8:12"},
    {"zona": 2, "pace": "8:12–6:54"},
    {"zona": 4, "pace": "6:19–6:02"},
]


def test_duracao_precisa_bater_com_os_blocos():
    assert CorridaPlano(**TIRO | {"duracao_min": 28}).duracao_min == 28  # 5 + 6 × (2 + 1) + 5
    with pytest.raises(ValidationError, match="soma dos blocos"):  # nada é trocado em silêncio
        CorridaPlano(**TIRO | {"duracao_min": 99})
    with pytest.raises(ValidationError):  # a soma não passa do teto
        CorridaPlano(
            tipo="longao",
            duracao_min=240,
            esforco_alvo="3",
            blocos=[{"duracao_min": 125, "zona": 2, "repeticoes": 2}],
        )


def test_bloco_precisa_de_tempo_ou_distancia_e_nao_dos_dois():
    with pytest.raises(ValidationError):
        PassoCorrida(zona=2)
    with pytest.raises(ValidationError):
        PassoCorrida(zona=2, duracao_min=10, distancia_m=2000)
    # O conversor do Gemini manda todos os campos: zero é "não usado".
    p = PassoCorrida(zona=2, duracao_min=10, distancia_m=0, recuperacao_min=0, repeticoes=0)
    assert p.distancia_m is None and p.recuperacao_min is None and p.repeticoes == 1


def test_descricao_com_e_sem_ritmo():
    c = CorridaPlano(**TIRO)
    assert descrever_blocos(c.blocos) == "5 min Z1 · 6 × (2 min Z4 + 1 min Z1) · 5 min Z1"
    assert descrever_blocos(c.blocos, ZONAS) == (
        "5 min Z1 (9:24–8:12) · 6 × (2 min Z4 (6:19–6:02) + 1 min Z1) · 5 min Z1 (9:24–8:12)"
    )
    longao = CorridaPlano(
        tipo="longao", duracao_min=60, esforco_alvo="3", blocos=[{"distancia_m": 8000, "zona": 2}]
    )
    assert descrever_blocos(longao.blocos) == "8 km Z2"
    assert longao.duracao_min == 60  # com distância, a duração é a estimada pelo coach


def test_card_de_corre_anda_mostra_a_mudanca_dos_blocos():
    from hachibu.treino.diferencas import _corrida

    a = CorridaPlano(
        tipo="corrida_caminhada", duracao_min=26, esforco_alvo="4", corre_min=1, anda_min=2, repeticoes=7
    )
    b = a.model_copy(update={"blocos": [PassoCorrida(duracao_min=26, zona=2)]})
    assert _corrida(a) != _corrida(b)


def test_progressao_do_iniciante_vira_blocos():
    c = corrida_da_semana(1)  # 1 min correndo + 2 andando × 7
    assert descrever_blocos(c.blocos) == "5 min Z1 · 7 × (1 min Z2 + 2 min Z1)"
    assert descrever_blocos(corrida_da_semana(9).blocos) == "5 min Z1 · 25 min Z2"


def test_corrida_leve_com_zona_de_tiro_e_recusada():
    plano = plano_base(PerfilIn(**BASE))
    plano.dias[2].corrida = CorridaPlano(
        tipo="leve", duracao_min=30, esforco_alvo="3", blocos=[{"duracao_min": 30, "zona": 4}]
    )
    erros = validar_plano(plano, PerfilIn(**BASE))
    assert any("Z4" in e and "intervalado" in e for e in erros)


def test_plano_traz_o_ritmo_das_zonas(aluno, settings):
    from hachibu.db import connect
    from hachibu.treino.repositorio import gravar_plano

    db = connect(settings.db_path)
    try:
        gravar_plano(db, 1, plano_base(PerfilIn(**BASE)), "coach")
    finally:
        db.close()
    assert aluno.get("/api/plano").json()["zonas_corrida"] is None
    aluno.post("/api/corrida/testes", json={"distancia_m": 2400, "tempo_s": 804})
    zonas = aluno.get("/api/plano").json()["zonas_corrida"]
    assert [z["zona"] for z in zonas] == [1, 2, 3, 4, 5] and zonas[1]["pace"]


def test_card_e_diferencas_mostram_os_blocos():
    from hachibu.treino.diferencas import diferencas, resumo_semana

    antes = plano_base(PerfilIn(**BASE))
    depois = antes.model_copy(deep=True)
    depois.dias[2].corrida = CorridaPlano(**TIRO)
    assert "6 × (2 min Z4 + 1 min Z1)" in resumo_semana(depois)[2]["corrida"]
    mudancas = diferencas(antes, depois)
    assert any("6 × (2 min Z4 + 1 min Z1)" in m for m in mudancas)
    # mudar só um bloco também é mudança
    outro = depois.model_copy(deep=True)
    outro.dias[2].corrida.blocos[1].repeticoes = 8
    assert diferencas(depois, outro)


def test_pdf_mostra_os_blocos_com_o_ritmo(settings, aluno):
    from datetime import date

    from hachibu.db import connect
    from hachibu.exportar import montar_html
    from hachibu.treino.repositorio import gravar_plano

    plano = plano_base(PerfilIn(**BASE))
    plano.dias[2].corrida = CorridaPlano(**TIRO)
    db = connect(settings.db_path)
    try:
        gravar_plano(db, 1, plano, "coach")
    finally:
        db.close()
    aluno.post("/api/corrida/testes", json={"distancia_m": 2400, "tempo_s": 804, "data": "2026-12-20"})
    db = connect(settings.db_path)
    try:
        html = montar_html(db, 1, {"plano"}, date(2026, 12, 22))
    finally:
        db.close()
    assert "6 × (2 min Z4 (6:19–" in html
