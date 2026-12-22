"""Ciclismo: zonas Z1–Z5 por potência (FTP, Coggan), por FC (Karvonen) ou só por esforço."""

import json
from datetime import UTC, datetime

import pytest

from hachibu.metas import PerfilIn, corridas_pedidas
from hachibu.treino.ciclismo import zonas_ciclismo
from tests.test_metas import BASE


def test_zonas_por_potencia_seguem_coggan():
    zs = zonas_ciclismo(ftp_w=200)
    assert [z["zona"] for z in zs] == [1, 2, 3, 4, 5]
    assert zs[1]["potencia"] == "112–150 W"  # Z2 56–75% do FTP
    assert zs[3]["potencia"] == "182–210 W"  # Z4 91–105%
    assert zs[1]["esforco"] == "3-4" and zs[1]["fc"] is None


def test_sem_medidor_zonas_por_fc_ou_so_esforco():
    so_esforco = zonas_ciclismo()
    assert all(z["potencia"] is None and z["fc"] is None for z in so_esforco)
    com_fc = zonas_ciclismo(fc_max=190, fc_repouso=60)
    assert com_fc[1]["fc"] == "138–151"  # a mesma conta de Karvonen da corrida


def test_modalidade_ciclismo_nao_conta_corridas():
    assert corridas_pedidas(PerfilIn(**BASE | {"corridas_semana": None, "modalidade": "ciclismo"})) == 0


def test_ftp_pelo_teste_de_20_minutos_e_as_zonas(aluno):
    z = aluno.get("/api/ciclismo/zonas").json()
    assert z["ftp_w"] is None and z["zonas"][0]["potencia"] is None  # sem teste, só esforço (sem 404)
    r = aluno.post("/api/ciclismo/testes", json={"potencia_20min_w": 210, "data": "2026-12-20"})
    assert r.status_code == 201
    z = aluno.get("/api/ciclismo/zonas").json()
    assert z["ftp_w"] == 200  # 210 × 0,95
    assert z["zonas"][1]["potencia"] == "112–150 W"
    assert z["reteste_em"] == "2027-01-31"


def test_ftp_direto_e_invalidos(aluno):
    assert aluno.post("/api/ciclismo/testes", json={"ftp_w": 250}).status_code == 201
    assert aluno.get("/api/ciclismo/zonas").json()["ftp_w"] == 250
    for corpo in ({}, {"ftp_w": 20}, {"ftp_w": 250, "potencia_20min_w": 260}):
        assert aluno.post("/api/ciclismo/testes", json=corpo).status_code == 422


def test_zonas_ciclismo_exigem_login(client):
    assert client.get("/api/ciclismo/zonas").status_code == 401


@pytest.fixture
def tools(settings, aluno):
    from hachibu.coach.tools import criar_tools

    agora = datetime(2026, 12, 22, 15, 0, tzinfo=UTC)
    return {t.name: t for t in criar_tools(settings.db_path, 1, lambda: agora)}


def test_coach_registra_o_ftp_e_le_as_zonas(tools):
    r = json.loads(tools["registrar_teste_ciclismo"].invoke({"potencia_20min_w": 210}))
    assert r["ftp_w"] == 200
    assert json.loads(tools["ler_zonas_ciclismo"].invoke({}))["zonas"][3]["potencia"] == "182–210 W"
