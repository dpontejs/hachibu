"""Fila da musculação: o próximo treino segue o último feito, não o dia da semana."""

from datetime import UTC, date, datetime, timedelta

import pytest

from hachibu.metas import PerfilIn
from hachibu.treino.base import plano_base
from hachibu.treino.fila import fila
from hachibu.treino.modelos import CorridaPlano
from tests.test_metas import BASE

# Plano BASE: musculação seg (0) Superior A, ter (1) Inferior A, qui (3) Superior B, sex (4) Inferior B.
TER = date(2026, 12, 1)
QUA = date(2026, 12, 2)


def plano():
    return plano_base(PerfilIn(**BASE))


def test_sem_historico_comeca_pelo_proximo_dia_de_musculacao_da_semana():
    assert fila(plano(), [], TER, 1) == {
        "proximo": 1,
        "depois": 3,
        "feito_hoje": None,
        "feitas_na_volta": [],
        "alerta": None,
    }
    # Quarta é descanso no plano: o próximo da semana é quinta (Superior B).
    assert fila(plano(), [], QUA, 1)["proximo"] == 3


def test_faltou_continua_de_onde_parou():
    # Fez Superior A na segunda passada e não treinou mais: hoje (quarta) o próximo é o Inferior A.
    f = fila(plano(), [(0, date(2026, 11, 30))], QUA, 1)
    assert f["proximo"] == 1 and f["depois"] == 3 and f["feito_hoje"] is None


def test_volta_ao_comeco_depois_da_ultima_divisao():
    f = fila(plano(), [(4, date(2026, 11, 27))], TER, 1)
    assert f["proximo"] == 0 and f["depois"] == 1


def test_treinou_hoje_mostra_o_feito_e_o_proximo_vira_amanha():
    f = fila(plano(), [(1, TER)], TER, 1)
    assert f["feito_hoje"] == 1 and f["proximo"] == 3 and f["depois"] == 4


def test_ultimo_dia_feito_que_saiu_do_plano_segue_pelo_seguinte_na_semana():
    # Treinou na quarta (dia 2) num plano antigo; no atual quarta é descanso: o próximo é quinta.
    assert fila(plano(), [(2, date(2026, 11, 25))], TER, 1)["proximo"] == 3


def test_feitas_na_volta_marca_o_caminho_e_recomeca_na_volta_nova():
    # Divisões em 0, 1, 3 e 4. Cada linha: o que foi feito, em ordem, e o que a trilha marca.
    casos = [
        ([0], [0]),
        ([0, 1], [0, 1]),
        ([0, 1, 3, 4], []),  # fechou a volta: começa limpa
        ([0, 1, 3, 4, 0], [0]),
        ([0, 3], [0, 3]),  # adiantou a 3
        ([0, 3, 1], [0, 1, 3]),
        ([0, 3, 1, 4], []),
        ([0, 1, 3, 0], [0, 1, 3]),  # adiantou a primeira da volta seguinte: a 4 ainda falta
        ([0, 1, 3, 0, 4], [0]),  # e ela já conta na volta nova
        ([0, 3, 3], [3]),  # desistiu da 1: a volta recomeça dali
    ]
    for feitos, marcadas in casos:
        historico = [(d, SEG - timedelta(days=20 - i)) for i, d in enumerate(feitos)]
        assert fila(plano(), historico, TER, 1)["feitas_na_volta"] == marcadas, feitos


def test_sem_musculacao_no_plano_nao_ha_fila():
    p = plano()
    for d in p.dias:
        d.exercicios = []
    assert fila(p, [], TER, 1) is None


def test_perna_pesada_na_vespera_do_longao_avisa():
    p = plano()
    p.dias[2].corrida = CorridaPlano(tipo="longao", duracao_min=60, esforco_alvo="4-5")
    # Terça, próximo é o Inferior A (perna pesada) e quarta tem longão.
    f = fila(p, [(0, date(2026, 11, 30))], TER, 1)
    assert f["proximo"] == 1 and "longão" in f["alerta"]
    # Treino de superior hoje: sem aviso.
    assert fila(p, [(1, date(2026, 11, 30))], TER, 1)["alerta"] is None


# Plano BASE em rodízio: Superior A (0) → Inferior A (1) → Superior B (3) → Inferior B (4).
SEG, QUI = date(2026, 11, 30), date(2026, 12, 3)


def test_adiantou_a_divisao_seguinte_a_que_ficou_para_tras_vem_antes():
    # Fez Superior A, e no dia do Inferior A fez o Superior B (de amanhã): o Inferior A é o próximo.
    f = fila(plano(), [(0, SEG), (3, TER)], TER, 1)
    assert f["feito_hoje"] == 3 and f["proximo"] == 1 and f["depois"] == 4


def test_depois_de_fazer_a_que_ficou_para_tras_pula_a_ja_adiantada():
    f = fila(plano(), [(0, SEG), (3, TER), (1, QUA)], QUI, 1)
    assert f["proximo"] == 4 and f["depois"] == 0


def test_a_que_ficou_para_tras_uma_volta_inteira_sai_da_fila():
    # Adiantou Superior B, Inferior B e Superior A sem fazer o Inferior A: a volta passou, segue a fila.
    f = fila(plano(), [(0, SEG), (3, TER), (4, QUA), (0, QUI)], QUI, 1)
    assert f["proximo"] == 1


def test_repetir_a_adiantada_desiste_da_que_ficou_para_tras():
    f = fila(plano(), [(0, SEG), (3, TER), (3, QUA)], QUI, 1)
    assert f["proximo"] == 4


def test_com_a_divisao_de_amanha_aberta_hoje_amanha_e_a_que_ficou_para_tras():
    f = fila(plano(), [(0, SEG)], TER, 1, aberta=3)
    assert f["proximo"] == 1 and f["depois"] == 1
    # Sem histórico também: terça é a vez do Inferior A, que fica para amanhã.
    assert fila(plano(), [], TER, 1, aberta=3)["depois"] == 1


# ---------- rota ----------


@pytest.fixture
def com_plano(app, settings, aluno):
    from hachibu.db import connect
    from hachibu.treino.repositorio import gravar_plano

    db = connect(settings.db_path)
    try:
        gravar_plano(db, 1, plano(), "coach")
    finally:
        db.close()
    app.state.agora = lambda: datetime(2026, 12, 2, 15, 0, tzinfo=UTC)  # quarta em Brasília
    yield aluno
    del app.state.agora


def _sessao(settings, plano_dia, data, series=1, finalizada=True):
    from hachibu.db import connect

    db = connect(settings.db_path)
    try:
        cur = db.execute(
            "INSERT INTO sessoes (user_id, tipo, data, nome, plano_dia, iniciada_em, finalizada_em) "
            "VALUES (1, 'musculacao', ?, 'x', ?, ?, ?)",
            (data, plano_dia, f"{data}T10:00:00", f"{data}T11:00:00" if finalizada else None),
        )
        for i in range(series):
            db.execute(
                "INSERT INTO series (sessao_id, ordem_exercicio, ordem, exercicio_id, carga_kg, reps, "
                "feita_em) VALUES (?, 0, ?, 'supino_reto', 30, 10, ?)",
                (cur.lastrowid, i, f"{data}T10:30:00"),
            )
    finally:
        db.close()


def test_rota_do_plano_traz_a_fila(settings, com_plano):
    _sessao(settings, 0, "2026-11-30")
    assert com_plano.get("/api/plano").json()["fila"]["proximo"] == 1


def test_rota_do_plano_traz_a_modalidade_pelo_perfil(com_plano):
    assert com_plano.get("/api/plano").json()["modalidade"] == "corrida"  # perfil BASE: corridas padrão
    perfil = com_plano.get("/api/perfil").json()["perfil"]
    assert com_plano.put("/api/perfil", json={**perfil, "corridas_semana": 0}).status_code == 200
    assert com_plano.get("/api/plano").json()["modalidade"] == "cardio"


def test_sessao_sem_series_ou_aberta_nao_anda_a_fila(settings, com_plano):
    _sessao(settings, 0, "2026-11-30")
    _sessao(settings, 1, "2026-12-01", series=0)
    _sessao(settings, 3, "2026-12-02", finalizada=False)
    assert com_plano.get("/api/plano").json()["fila"]["proximo"] == 1


def test_fila_de_outro_usuario_nao_conta(settings, com_plano, make_user):
    from hachibu.db import connect

    make_user("b@x.com")
    db = connect(settings.db_path)
    try:
        db.execute(
            "INSERT INTO sessoes (user_id, tipo, data, nome, plano_dia, iniciada_em, finalizada_em) "
            "VALUES (2, 'musculacao', '2026-12-01', 'x', 1, 'a', 'b')"
        )
        db.execute(
            "INSERT INTO series (sessao_id, ordem_exercicio, ordem, exercicio_id, reps, feita_em) "
            "SELECT id, 0, 0, 'supino_reto', 10, 'c' FROM sessoes WHERE user_id = 2"
        )
    finally:
        db.close()
    # Sem histórico próprio, quarta: o próximo da semana é quinta (Superior B).
    assert com_plano.get("/api/plano").json()["fila"]["proximo"] == 3


def test_ultimo_treino_num_dia_que_nao_e_mais_de_musculacao_e_ignorado(settings, com_plano):
    """Plano novo no mesmo dia: o treino feito num dia que deixou de ser musculação não vira 'feito hoje'
    de uma divisão vazia; vale o último treino num dia que ainda é de musculação."""
    _sessao(settings, 0, "2026-11-30")
    _sessao(settings, 2, "2026-12-02")  # quarta: descanso no plano atual
    fila = com_plano.get("/api/plano").json()["fila"]
    assert fila["feito_hoje"] is None and fila["proximo"] == 1


def test_coach_le_a_fila_no_plano(settings, com_plano):
    from hachibu.coach.tools import criar_tools

    _sessao(settings, 0, "2026-11-30")
    tools = {
        t.name: t for t in criar_tools(settings.db_path, 1, lambda: datetime(2026, 12, 2, 15, tzinfo=UTC))
    }
    lido = tools["ler_plano"].invoke({})
    assert '"fila"' in lido and '"proximo": 1' in lido
