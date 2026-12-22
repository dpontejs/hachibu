"""Registro da corrida e do cardio, e o avanço da progressão da corrida iniciante a cada 3 corridas."""

import sqlite3
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest

from hachibu.db import connect
from hachibu.diario import hoje as hoje_em
from hachibu.metas import PerfilIn
from hachibu.treino.base import gerar_plano_base
from hachibu.treino.repositorio import gravar_plano
from tests.test_metas import BASE


def _plano(settings, perfil: dict) -> None:
    plano, _ = gerar_plano_base(PerfilIn(**perfil))
    db = connect(settings.db_path)
    gravar_plano(db, 1, plano, "coach")
    db.close()


@pytest.fixture
def iniciante(settings, aluno):
    """Corrida iniciante: o plano tem dias da progressão."""
    aluno.put("/api/perfil", json=BASE)
    _plano(settings, BASE)
    return aluno


@pytest.fixture
def intermediario(settings, aluno):
    perfil = BASE | {"nivel_corrida": "intermediario"}
    aluno.put("/api/perfil", json=perfil)
    _plano(settings, perfil)
    return aluno


def correr(c, esforco=6, duracao_min=25, **extra):
    r = c.post("/api/corridas", json={"duracao_min": duracao_min, "esforco": esforco} | extra)
    assert r.status_code == 201, r.text
    return r.json()


def semana(settings) -> tuple[int, int]:
    with sqlite3.connect(settings.db_path) as conn:
        row = conn.execute(
            "SELECT semana, sessoes_desde FROM progressao_corrida WHERE user_id = 1"
        ).fetchone()
    return tuple(row)


def test_corrida_registrada_ja_nasce_finalizada(iniciante):
    r = correr(iniciante, esforco=5, duracao_min=26, distancia_km=3.2)
    s = r["sessao"]
    assert s["tipo"] == "corrida" and s["finalizada_em"] is not None
    assert (s["duracao_min"], s["esforco"], s["distancia_km"]) == (26, 5, 3.2)
    assert r["progressao"] == {"semana": 1, "evento": None, "faltam": 2}


def test_tres_corridas_tranquilas_avancam_a_semana(settings, iniciante):
    correr(iniciante, 5)
    correr(iniciante, 7)
    r = correr(iniciante, 8)
    assert r["progressao"] == {"semana": 2, "evento": "avancou", "faltam": 3}
    assert semana(settings) == (2, 0)
    assert iniciante.get("/api/plano").json()["semana_corrida"] == 2


def test_duas_corridas_no_limite_repetem_a_semana(settings, iniciante):
    correr(iniciante, 9)
    correr(iniciante, 4)
    r = correr(iniciante, 10)
    assert r["progressao"] == {"semana": 1, "evento": "repetiu", "faltam": 3}
    assert semana(settings) == (1, 0)


def test_so_conta_o_grupo_atual(settings, iniciante):
    """Esforço 9 do grupo anterior não pesa no próximo."""
    correr(iniciante, 9)
    correr(iniciante, 9)
    correr(iniciante, 9)  # repete
    correr(iniciante, 9)
    correr(iniciante, 5)
    assert correr(iniciante, 5)["progressao"]["evento"] == "avancou"


def test_ultima_semana_conclui_a_progressao(settings, iniciante):
    with sqlite3.connect(settings.db_path) as conn:
        conn.execute("UPDATE progressao_corrida SET semana = 9 WHERE user_id = 1")
    correr(iniciante)
    correr(iniciante)
    r = correr(iniciante)
    assert r["progressao"]["evento"] == "concluiu"
    plano = iniciante.get("/api/plano").json()
    assert plano["progressao"]["concluida"] is True
    assert plano["avisos"] == []
    assert correr(iniciante)["progressao"]["evento"] is None  # depois de concluir, não sai da semana 10


def test_plano_mostra_quantas_corridas_faltam(iniciante):
    correr(iniciante)
    assert iniciante.get("/api/plano").json()["progressao"] == {"semana": 1, "faltam": 2, "concluida": False}


def test_sem_progressao_no_plano_a_corrida_nao_mexe_na_semana(settings, intermediario):
    for _ in range(3):
        r = correr(intermediario, 5)
    assert r["progressao"] is None
    assert semana(settings) == (1, 0)


def test_sem_plano_a_corrida_registra_e_nao_conta(settings, aluno):
    aluno.put("/api/perfil", json=BASE)
    r = correr(aluno)
    assert r["progressao"] is None and r["sessao"]["tipo"] == "corrida"


def test_duas_corridas_ao_mesmo_tempo_contam_as_duas(settings, iniciante):
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(lambda _: correr(iniciante, 5), range(3)))
    assert semana(settings) == (2, 0)


def test_apagar_corrida_do_grupo_aberto_desconta(settings, iniciante):
    correr(iniciante)
    s = correr(iniciante)["sessao"]
    assert iniciante.delete(f"/api/sessoes/{s['id']}").status_code == 204
    assert semana(settings) == (1, 1)


def test_apagar_corrida_de_grupo_avaliado_nao_mexe_na_semana(settings, iniciante):
    primeira = correr(iniciante)["sessao"]
    correr(iniciante)
    correr(iniciante)
    assert iniciante.delete(f"/api/sessoes/{primeira['id']}").status_code == 204
    assert semana(settings) == (2, 0)


@pytest.mark.parametrize(
    "corpo",
    [
        {"duracao_min": 0, "esforco": 5},
        {"duracao_min": 301, "esforco": 5},
        {"duracao_min": 20, "esforco": 0},
        {"duracao_min": 20, "esforco": 11},
        {"duracao_min": 20, "esforco": 5, "distancia_km": -1},
        {"duracao_min": 20, "esforco": 5, "distancia_km": 101},
        {"duracao_min": 20, "esforco": 5, "plano_dia": 7},
    ],
)
def test_valores_absurdos_sao_recusados(iniciante, corpo):
    assert iniciante.post("/api/corridas", json=corpo).status_code == 422


def test_data_ate_sete_dias_antes(iniciante):
    hoje = hoje_em("America/Sao_Paulo")
    ontem = (hoje - timedelta(days=1)).isoformat()
    assert correr(iniciante, data=ontem)["sessao"]["data"] == ontem
    for ruim in [(hoje + timedelta(days=2)).isoformat(), (hoje - timedelta(days=9)).isoformat()]:
        r = iniciante.post("/api/corridas", json={"duracao_min": 20, "esforco": 5, "data": ruim})
        assert (r.status_code, r.json()["detail"]) == (422, "data_invalida")


def test_cardio_registrado(iniciante):
    r = iniciante.post("/api/cardios", json={"modalidade": "bicicleta", "duracao_min": 30, "plano_dia": 6})
    assert r.status_code == 201, r.text
    s = r.json()["sessao"]
    assert (s["tipo"], s["modalidade"], s["duracao_min"], s["plano_dia"]) == ("cardio", "bicicleta", 30, 6)
    assert iniciante.post("/api/cardios", json={"modalidade": "patins", "duracao_min": 30}).status_code == 422


def test_historico_da_semana_traz_corrida_e_cardio(iniciante):
    correr(iniciante, esforco=6, duracao_min=25, plano_dia=0)
    iniciante.post("/api/cardios", json={"modalidade": "eliptico", "duracao_min": 20})
    hoje = hoje_em("America/Sao_Paulo").isoformat()
    feitas = iniciante.get("/api/sessoes", params={"de": hoje, "ate": hoje}).json()
    corrida, cardio = feitas
    assert (corrida["tipo"], corrida["duracao_min"], corrida["esforco"], corrida["plano_dia"]) == (
        "corrida",
        25,
        6,
        0,
    )
    assert (cardio["tipo"], cardio["modalidade"]) == ("cardio", "eliptico")


def test_registro_de_outro_usuario_nao_e_apagado(iniciante, make_user):
    s = correr(iniciante)["sessao"]
    outro = make_user("b@x.com")
    assert outro.delete(f"/api/sessoes/{s['id']}").status_code == 404


def test_musculacao_finalizada_continua_sem_poder_apagar(settings, iniciante):
    s = iniciante.post("/api/sessoes", json={}).json()
    iniciante.post(f"/api/sessoes/{s['id']}/finalizar")
    assert iniciante.delete(f"/api/sessoes/{s['id']}").status_code == 409


def test_rotas_de_registro_exigem_login(client):
    assert client.post("/api/corridas", json={"duracao_min": 20, "esforco": 5}).status_code == 401


def test_trocar_para_plano_sem_progressao_zera_o_grupo_aberto(settings, iniciante, aluno):
    """Corridas antigas não decidem a semana meses depois de o aluno voltar à progressão."""
    correr(iniciante, 9)
    correr(iniciante, 9)
    sem = BASE | {"nivel_corrida": "intermediario"}
    aluno.put("/api/perfil", json=sem)
    _plano(settings, sem)
    assert semana(settings) == (1, 0)
    aluno.put("/api/perfil", json=BASE)
    _plano(settings, BASE)
    correr(iniciante, 3)
    correr(iniciante, 3)
    assert correr(iniciante, 3)["progressao"]["evento"] == "avancou"


def test_trocar_um_exercicio_nao_zera_o_grupo(settings, iniciante):
    correr(iniciante)
    _plano(settings, BASE | {"equipamento": "peso_corporal"})
    assert semana(settings) == (1, 1)


def test_apagar_plano_zera_o_grupo_aberto(settings, iniciante):
    correr(iniciante)
    assert iniciante.delete("/api/plano").status_code == 204
    assert semana(settings) == (1, 0)


def test_data_de_amanha_em_brasilia_vale_para_aparelho_em_outro_fuso(iniciante):
    """Aparelho em Manaus às 23h30 ainda está no dia anterior ao de Brasília: o servidor aceita o dia do
    aparelho (até 1 dia de diferença)."""
    amanha = (hoje_em("America/Sao_Paulo") + timedelta(days=1)).isoformat()
    assert correr(iniciante, data=amanha)["sessao"]["data"] == amanha


def test_apagar_com_o_banco_ocupado_responde_503(settings, iniciante):
    s = correr(iniciante)["sessao"]
    trava = sqlite3.connect(settings.db_path, isolation_level=None, timeout=0)
    trava.execute("BEGIN IMMEDIATE")
    try:
        r = iniciante.delete(f"/api/sessoes/{s['id']}")
        assert (r.status_code, r.json()["detail"]) == (503, "banco_ocupado")
    finally:
        trava.execute("ROLLBACK")
        trava.close()


def test_corrida_guarda_a_fc_media(iniciante):
    r = iniciante.post("/api/corridas", json={"duracao_min": 30, "esforco": 4, "fc_media": 148})
    assert r.status_code == 201 and r.json()["sessao"]["fc_media"] == 148
    assert (
        iniciante.post("/api/corridas", json={"duracao_min": 30, "esforco": 4, "fc_media": 300}).status_code
        == 422
    )


def test_coach_registra_a_fc_media_da_corrida(settings, iniciante):
    import json
    from datetime import UTC, datetime

    from hachibu.coach.tools import criar_tools

    tools = {
        t.name: t for t in criar_tools(settings.db_path, 1, lambda: datetime(2026, 12, 22, 15, tzinfo=UTC))
    }
    r = json.loads(tools["registrar_corrida"].invoke({"duracao_min": 30, "esforco": 4, "fc_media": 150}))
    assert r["sessao"]["fc_media"] == 150
