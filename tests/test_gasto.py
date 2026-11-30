"""Gasto diário: fator do dia a dia (FAO/OMS/ONU 2001) mais o gasto médio dos treinos (Compendium 2024)."""

from contextlib import closing

import pytest
from pydantic import ValidationError

from hachibu.db import connect
from hachibu.metas import PerfilIn, diagnostico, gasto_diario, gasto_treinos
from tests.test_metas import BASE

# BASE: homem, 30 anos, 180 cm, 80 kg → Mifflin-St Jeor = 1780 kcal.
SEM_CORRIDA = {**BASE, "corridas_semana": 0}
# Musculação 4 × 60 min a 3,5 MET: (3,5 − 1) × 80 kg × 4 h / 7 dias.
MUSCULACAO = 2.5 * 80 * 4 / 7


def test_sentado_soma_musculacao_ao_fator_1_4():
    assert gasto_diario(PerfilIn(**SEM_CORRIDA)) == pytest.approx(1780 * 1.4 + MUSCULACAO)


@pytest.mark.parametrize(("atividade", "fator"), [("sentado", 1.4), ("em_pe", 1.6), ("fisico", 1.8)])
def test_fator_do_dia_a_dia(atividade, fator):
    p = PerfilIn(**{**SEM_CORRIDA, "atividade_diaria": atividade})
    assert gasto_diario(p) == pytest.approx(1780 * fator + MUSCULACAO)


@pytest.mark.parametrize(("nivel", "met"), [("iniciante", 6.0), ("intermediario", 8.5), ("avancado", 9.3)])
def test_corrida_pelo_nivel(nivel, met):
    p = PerfilIn(**{**SEM_CORRIDA, "corridas_semana": 3, "minutos_corrida": 40, "nivel_corrida": nivel})
    assert gasto_treinos(p) == pytest.approx(MUSCULACAO + (met - 1) * 80 * 3 * 40 / 60 / 7)


def test_corrida_sem_preferencias_conta_3_de_30_min_de_iniciante():
    # Mesmo padrão do rascunho do plano: vazio = iniciante, 3 corridas por semana.
    p = PerfilIn(**{**BASE, "corridas_semana": None})
    assert gasto_treinos(p) == pytest.approx(MUSCULACAO + 5.0 * 80 * 3 * 0.5 / 7)


def test_cardio_leve_todos_os_dias():
    # O rascunho do plano põe o cardio leve todos os dias: 4,0 MET × 30 min × 7 dias / 7.
    p = PerfilIn(**{**SEM_CORRIDA, "minutos_cardio": 30})
    assert gasto_treinos(p) == pytest.approx(MUSCULACAO + 3.0 * 80 * 0.5)


def test_atividade_diaria_obrigatoria():
    sem = {k: v for k, v in BASE.items() if k != "atividade_diaria"}
    with pytest.raises(ValidationError):
        PerfilIn(**sem)
    with pytest.raises(ValidationError):
        PerfilIn(**{**BASE, "atividade_diaria": "deitado"})


def test_diagnostico_mostra_as_duas_parcelas():
    d = diagnostico(PerfilIn(**SEM_CORRIDA))
    assert (d.fator_atividade, d.gasto_treinos) == (1.4, round(MUSCULACAO))
    assert d.gasto_diario == round(1780 * 1.4 + MUSCULACAO)


def test_put_sem_atividade_diaria_recusa(make_user):
    sem = {k: v for k, v in BASE.items() if k != "atividade_diaria"}
    assert make_user().put("/api/perfil", json=sem).status_code == 422


def _apaga_atividade(settings):
    """Simula um perfil gravado antes da migração 011 (coluna nova vazia)."""
    with closing(connect(settings.db_path)) as db:
        db.execute("UPDATE profiles SET atividade_diaria = NULL")


def test_perfil_antigo_conta_como_nao_preenchido(make_user, settings):
    c = make_user()
    c.put("/api/perfil", json=BASE)
    _apaga_atividade(settings)
    assert c.get("/api/perfil").status_code == 404
    assert c.get("/api/me").json()["perfil_completo"] is False
    assert c.get("/api/diagnostico").status_code == 409


def test_perfil_antigo_mantem_metas_ate_salvar_de_novo(make_user, settings):
    c = make_user()
    antes = c.put("/api/perfil", json=BASE).json()["metas"]
    _apaga_atividade(settings)
    with closing(connect(settings.db_path)) as db:
        metas = db.execute("SELECT kcal FROM goals").fetchone()
    assert metas["kcal"] == antes["kcal"]
    assert c.put("/api/perfil", json=BASE).status_code == 200
    assert c.get("/api/me").json()["perfil_completo"] is True


def test_cardio_so_nos_dias_sem_corrida():
    # 4 corridas e bicicleta nos outros 3 dias: o cardio conta 3 dias, não 7.
    p = PerfilIn(**{**SEM_CORRIDA, "corridas_semana": 4, "minutos_corrida": 30, "minutos_cardio": 30})
    corrida = 5.0 * 80 * 4 * 0.5 / 7
    assert gasto_treinos(p) == pytest.approx(MUSCULACAO + corrida + 3.0 * 80 * 3 * 0.5 / 7)
