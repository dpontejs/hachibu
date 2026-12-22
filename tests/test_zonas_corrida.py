"""Teste de corrida (Cooper 12 min, 2,4 km ou prova) e as zonas Z1–Z5 que saem dele."""

import json

import pytest

from hachibu.treino.zonas import ZONAS, pace, vdot, zonas
from tests.test_metas import BASE


def test_vdot_bate_com_a_tabela_do_daniels():
    assert 38 <= vdot(5000, 25 * 60) <= 39  # 5 km em 25:00 (tabela: VDOT ~38,3)
    assert 49 <= vdot(10000, 42 * 60) <= 50.5  # 10 km em 42:00 (tabela: ~49,8)


def test_cooper_e_2400_entram_na_mesma_formula():
    cooper = vdot(2400, 12 * 60)  # 2,4 km nos 12 minutos
    teste_2400 = vdot(2400, 13 * 60 + 24)  # o exemplo do card: 2,4 km a 5:35/km
    assert cooper > teste_2400 > 30


def test_zonas_ficam_mais_rapidas_de_z1_a_z5_sem_buracos():
    zs = zonas(vdot(2400, 13 * 60 + 24))
    assert [z["zona"] for z in zs] == [1, 2, 3, 4, 5]
    for lenta, rapida in zip(zs, zs[1:], strict=False):
        assert lenta["pace_rapido_s"] == rapida["pace_lento_s"]  # Z2 começa onde a Z1 termina
        assert lenta["pace_lento_s"] > rapida["pace_lento_s"]
    assert zs[1]["esforco"] == "3-4" and "conversar" in zs[1]["fala"]


def test_pace_formatado():
    assert pace(335) == "5:35"
    assert pace(419.6) == "7:00"


def test_fc_por_karvonen_so_com_a_fc_de_repouso():
    v = vdot(5000, 25 * 60)
    assert all(z["fc"] is None for z in zonas(v))
    zs = zonas(v, fc_max=190, fc_repouso=60)  # reserva 130
    assert zs[1]["fc"] == "138–151"  # Z2: 60–70% da reserva + repouso


def test_registrar_teste_e_ler_as_zonas(aluno):
    assert aluno.get("/api/corrida/zonas").status_code == 404
    r = aluno.post("/api/corrida/testes", json={"distancia_m": 2400, "tempo_s": 804, "data": "2026-12-20"})
    assert r.status_code == 201
    z = aluno.get("/api/corrida/zonas").json()
    assert z["teste"]["distancia_m"] == 2400 and z["teste"]["tempo_s"] == 804
    assert [x["zona"] for x in z["zonas"]] == [1, 2, 3, 4, 5]
    assert z["zonas"][0]["fc"] is None  # perfil sem FC
    assert z["reteste_em"] == "2027-01-31"  # 6 semanas depois do teste


def test_zonas_usam_o_teste_mais_recente_e_a_fc_do_perfil(aluno):
    aluno.put("/api/perfil", json=BASE | {"fc_max": 190, "fc_repouso": 60})
    aluno.post("/api/corrida/testes", json={"distancia_m": 2000, "tempo_s": 720, "data": "2026-11-01"})
    aluno.post("/api/corrida/testes", json={"distancia_m": 2400, "tempo_s": 720, "data": "2026-12-20"})
    z = aluno.get("/api/corrida/zonas").json()
    assert z["teste"]["distancia_m"] == 2400
    assert z["zonas"][1]["fc"] == "138–151"


@pytest.mark.parametrize(
    "corpo",
    [
        {"distancia_m": 100, "tempo_s": 720},  # curto demais para estimar
        {"distancia_m": 2400, "tempo_s": 300},  # 2,4 km em 5 min (8 m/s): rápido demais
        {"distancia_m": 800, "tempo_s": 6 * 3600},  # horas no lugar de minutos: VDOT negativo
        {"distancia_m": 2400, "tempo_s": 804, "fc_media": 300},
    ],
)
def test_teste_invalido_e_recusado(aluno, corpo):
    assert aluno.post("/api/corrida/testes", json=corpo).status_code == 422


def test_zonas_exigem_login(client):
    assert client.get("/api/corrida/zonas").status_code == 401


def test_nomes_das_zonas():
    assert [z[1] for z in ZONAS] == ["Recuperação", "Rodagem", "Moderado", "Limiar", "Intervalado"]


# ---------- coach ----------


@pytest.fixture
def tools(settings, aluno):
    from datetime import UTC, datetime

    from hachibu.coach.tools import criar_tools

    agora = datetime(2026, 12, 22, 15, 0, tzinfo=UTC)
    return {t.name: t for t in criar_tools(settings.db_path, 1, lambda: agora)}


def test_coach_sem_teste_e_orientado_a_propor_um(tools):
    assert "Cooper" in tools["ler_zonas"].invoke({})


def test_coach_registra_o_teste_e_recebe_as_zonas(tools):
    r = json.loads(tools["registrar_teste_corrida"].invoke({"distancia_m": 1900, "tempo_s": 720}))
    assert [z["zona"] for z in r["zonas"]] == [1, 2, 3, 4, 5]
    assert json.loads(tools["ler_zonas"].invoke({}))["teste"]["distancia_m"] == 1900


def test_coach_teste_invalido_vira_erro_legivel(tools):
    assert tools["registrar_teste_corrida"].invoke({"distancia_m": 2400, "tempo_s": 60}).startswith("erro")


def test_cooper_caminhando_devagar_e_aceito(aluno):
    # 700 m em 12 min (3,5 km/h): um sedentário caminhando ainda tem zonas
    assert aluno.post("/api/corrida/testes", json={"distancia_m": 700, "tempo_s": 720}).status_code == 201


def test_vdot_baixo_avisa_que_e_estimativa(aluno):
    aluno.post("/api/corrida/testes", json={"distancia_m": 1500, "tempo_s": 720})
    z = aluno.get("/api/corrida/zonas").json()
    assert z["estimativa"] is True and all(x["pace_lento_s"] > 0 for x in z["zonas"])
    aluno.post("/api/corrida/testes", json={"distancia_m": 2400, "tempo_s": 720})
    assert aluno.get("/api/corrida/zonas").json()["estimativa"] is False


def test_limiar_fica_no_limiar_do_daniels():
    # T do Daniels: 83–88% do VDOT. Z4 vai de 84 a 88%; acima disso já é intervalado.
    assert [(z[2], z[3]) for z in ZONAS][3:] == [(0.84, 0.88), (0.88, 1.05)]


def test_coach_recebe_o_motivo_da_recusa(tools):
    r = tools["registrar_teste_corrida"].invoke({"distancia_m": 2400, "tempo_s": 300})
    assert "tempo curto demais" in r
    r = tools["registrar_teste_corrida"].invoke({"distancia_m": 2_400_000, "tempo_s": 720})
    assert "metros" in r
