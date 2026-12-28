"""Sugestão de carga: sobe no topo da faixa, alivia na semana leve e volta depois dela."""

from datetime import date, timedelta

import pytest

from hachibu.db import connect
from hachibu.treino.carga import sugerir

HOJE = date(2026, 12, 28)


def vez(*series, planejadas=3, local=None, dias=3, tipo="normal"):
    return {
        "data": (HOJE - timedelta(days=dias)).isoformat(),
        "local": local,
        "planejadas": planejadas,
        "series": [{"carga_kg": c, "reps": r, "tipo": tipo} for c, r in series],
    }


def sugestao(referencia, ultima=None, leve=False, halter=False):
    return sugerir(referencia, ultima or referencia, 12, leve, halter, HOJE)


@pytest.mark.parametrize(
    ("carga", "halter", "nova"), [(60, False, 62.5), (30, False, 32), (60, True, 62), (12, True, 13)]
)
def test_topo_da_faixa_em_todas_sobe_um_passo(carga, halter, nova):
    assert sugestao(vez((carga, 12), (carga, 13), (carga, 12)), halter=halter) == {
        "carga_kg": nova,
        "motivo": "subir",
    }


@pytest.mark.parametrize(
    "referencia",
    [
        vez((60, 12), (60, 12), (60, 11)),  # faltou uma
        vez((60, 12), (60, 12)),  # fez menos séries do que o combinado
        vez((50, 12), (60, 12), (70, 12)),  # pirâmide
        vez((None, 12), (None, 12), (None, 12)),  # peso do corpo
        vez((0, 12), (0, 12), (0, 12)),
        vez((60, 12), (60, 12), (60, 12), dias=40),  # pausa longa
        vez((60, 12), (60, 12), (60, 12), tipo="aquecimento"),
    ],
)
def test_nao_sugere(referencia):
    assert sugestao(referencia) is None


def test_semana_leve_alivia_a_partir_da_carga_de_antes():
    antes = vez((60, 10), (60, 10), (60, 9), dias=9)
    assert sugestao(antes, leve=True) == {"carga_kg": 54, "motivo": "leve"}
    # Já aliviou no treino anterior da mesma semana: a tela já vem com 54, e não alivia de novo.
    assert sugestao(antes, vez((54, 10), (54, 10)), leve=True) is None


def test_depois_da_leve_volta_ou_sobe():
    leve = vez((54, 10), (54, 10))
    assert sugestao(vez((60, 10), (60, 10), (60, 9), dias=9), leve) == {"carga_kg": 60, "motivo": "voltar"}
    assert sugestao(vez((60, 12), (60, 12), (60, 12), dias=9), leve)["carga_kg"] == 62.5


def test_nao_mistura_academias():
    assert sugestao(vez((60, 12), (60, 12), (60, 12), local="A"), vez((40, 10), local="B")) is None


def treinar(c, carga, reps, series=3):
    s = c.post("/api/sessoes", json={}).json()
    s = c.post(f"/api/sessoes/{s['id']}/exercicios", json={"exercicio_id": "supino_reto"}).json()
    for ordem in range(series):
        corpo = {"ordem_exercicio": 0, "ordem": ordem, "carga_kg": carga, "reps": reps}
        c.put(f"/api/sessoes/{s['id']}/series", json=corpo)
    return s


def test_na_sessao_a_leve_nao_vira_referencia(settings, aluno):
    db = connect(settings.db_path)
    s = treinar(aluno, 60, 12)
    assert s["exercicios"][0]["sugestao"] is None  # primeira vez
    aluno.post(f"/api/sessoes/{s['id']}/finalizar")
    leve = treinar(aluno, 54, 12, series=2)
    assert leve["exercicios"][0]["sugestao"] == {"carga_kg": 62.5, "motivo": "subir"}
    db.execute(
        "UPDATE sessao_exercicios SET rir = 3, series_planejadas = 2 WHERE sessao_id = ?", (leve["id"],)
    )
    (e,) = aluno.get(f"/api/sessoes/{leve['id']}").json()["exercicios"]
    assert e["sugestao"] == {"carga_kg": 54, "motivo": "leve"}
    aluno.post(f"/api/sessoes/{leve['id']}/finalizar")
    assert aluno.get(f"/api/sessoes/{leve['id']}").json()["exercicios"][0]["sugestao"] is None  # já feita
    depois = treinar(aluno, 60, 8)["exercicios"][0]
    assert depois["ultima"]["series"][0]["carga_kg"] == 54  # o que foi feito de fato
    assert depois["sugestao"] == {"carga_kg": 62.5, "motivo": "subir"}  # não 55, a partir da leve
    db.close()
