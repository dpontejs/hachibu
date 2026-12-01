"""Pesagens: registro (uma por dia), tendência por regressão (funciona com pesagem semanal) e o aviso de
metas desatualizadas quando o peso se afasta do Perfil."""

from datetime import date, timedelta

import pytest

from hachibu.peso import resumo_peso
from tests.test_metas import BASE  # peso_kg = 80


def _pesar(c, peso, data=None):
    corpo = {"peso_kg": peso} | ({"data": data} if data else {})
    return c.post("/api/pesos", json=corpo)


def test_registra_e_lista_pesagens(aluno):
    r = _pesar(aluno, 79.4)
    assert r.status_code == 201 and r.json()["peso_kg"] == 79.4
    lista = aluno.get("/api/pesos").json()["pesagens"]
    assert [p["peso_kg"] for p in lista] == [79.4]


def test_pesar_de_novo_no_mesmo_dia_corrige(aluno):
    _pesar(aluno, 79.4)
    _pesar(aluno, 79.1)
    assert [p["peso_kg"] for p in aluno.get("/api/pesos").json()["pesagens"]] == [79.1]


def test_apagar_pesagem(aluno, make_user):
    id_ = _pesar(aluno, 79.4).json()["id"]
    outro = make_user("b@x.com")
    assert outro.delete(f"/api/pesos/{id_}").status_code == 404
    assert aluno.delete(f"/api/pesos/{id_}").status_code == 204
    assert aluno.get("/api/pesos").json()["pesagens"] == []


@pytest.mark.parametrize("peso", [29, 251, 0])
def test_peso_fora_da_faixa(aluno, peso):
    assert _pesar(aluno, peso).status_code == 422


def test_data_futura_ou_muito_antiga_recusada(aluno):
    hoje = date.today()
    assert _pesar(aluno, 79, (hoje + timedelta(days=3)).isoformat()).status_code == 422
    assert _pesar(aluno, 79, (hoje - timedelta(days=400)).isoformat()).status_code == 422
    assert _pesar(aluno, 79, (hoje - timedelta(days=20)).isoformat()).status_code == 201


def test_tendencia_semanal_por_regressao():
    hoje = date(2026, 12, 1)
    # Uma pesagem por semana, caindo 0,5 kg/semana com ruído.
    pesos = [
        (hoje - timedelta(days=7 * i), 80 - 0.5 * (4 - i) + r)
        for i, r in zip(range(5), [0.2, -0.1, 0.1, 0, -0.2], strict=True)
    ]
    r = resumo_peso([{"data": d.isoformat(), "peso_kg": p} for d, p in pesos], hoje, peso_perfil=80)
    assert r["variacao_semanal_kg"] == pytest.approx(-0.5, abs=0.1)
    assert r["atual_kg"] == pytest.approx(pesos[0][1] - 0.0, abs=0.3)


def test_sem_dados_suficientes_nao_inventa_tendencia():
    hoje = date(2026, 12, 1)
    assert resumo_peso([], hoje, peso_perfil=80)["variacao_semanal_kg"] is None
    uma = [{"data": hoje.isoformat(), "peso_kg": 79.0}]
    r = resumo_peso(uma, hoje, peso_perfil=80)
    assert r["atual_kg"] == 79.0 and r["variacao_semanal_kg"] is None
    # Duas pesagens em dias seguidos: pouco tempo para falar em tendência semanal.
    duas = uma + [{"data": (hoje - timedelta(days=1)).isoformat(), "peso_kg": 80.0}]
    assert resumo_peso(duas, hoje, peso_perfil=80)["variacao_semanal_kg"] is None


def test_avisa_quando_o_peso_se_afasta_do_perfil(aluno):
    _pesar(aluno, 79.0)
    assert aluno.get("/api/pesos").json()["atualizar_perfil"] is False
    _pesar(aluno, 77.5, (date.today() - timedelta(days=1)).isoformat())
    _pesar(aluno, 77.6)  # corrige a de hoje: atual ~77,6, 2,4 kg abaixo do Perfil (80)
    resumo = aluno.get("/api/pesos").json()
    assert resumo["atualizar_perfil"] is True and resumo["peso_perfil"] == BASE["peso_kg"]


def test_sem_perfil_pede_o_perfil(make_user):
    assert make_user().post("/api/pesos", json={"peso_kg": 80}).status_code == 409


def test_coach_registra_peso_e_le_a_tendencia(settings, aluno):
    from datetime import UTC, datetime

    from hachibu.coach import ferramentas as f
    from hachibu.db import connect

    db = connect(settings.db_path)
    agora = datetime.now(UTC)
    r = f.registrar_peso(db, 1, agora, 78.4)
    assert r["pesagem"]["peso_kg"] == 78.4 and r["resumo"]["atual_kg"] == 78.4
    from hachibu.coach.ferramentas import ErroFerramenta

    with pytest.raises(ErroFerramenta, match="30 a 250"):
        f.registrar_peso(db, 1, agora, 400)
    db.close()
