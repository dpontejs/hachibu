"""Pendências menores: fuso do coach, registro fora do plano e o coach desfazendo água."""

from datetime import UTC, datetime

import pytest

from hachibu.coach import ferramentas as f
from hachibu.coach.prompts import sistema
from hachibu.db import connect
from hachibu.metas import PerfilIn
from hachibu.treino.base import gerar_plano_base
from hachibu.treino.repositorio import gravar_plano
from tests.test_metas import BASE

# 02:00 UTC de 30/11: ainda 29/11 em São Paulo, já 30/11 em Tóquio.
MADRUGADA = datetime(2026, 11, 30, 2, 0, tzinfo=UTC)


@pytest.fixture
def ctx(app, settings, make_user):
    c = make_user()
    c.put("/api/perfil", json=BASE)
    db = connect(settings.db_path)
    yield db, 1, c
    db.close()


# ---------- fuso: o coach usa o mesmo fuso do app ----------


def test_ferramentas_do_coach_usam_o_fuso_do_app(ctx):
    db, uid, _ = ctx
    f.registrar_agua(db, uid, 250, MADRUGADA, fuso="Asia/Tokyo")
    assert db.execute("SELECT data FROM water_logs").fetchone()["data"] == "2026-11-30"
    f.registrar_agua(db, uid, 250, MADRUGADA)  # padrão: o fuso de São Paulo
    assert db.execute("SELECT data FROM water_logs ORDER BY id DESC").fetchone()["data"] == "2026-11-29"


def test_prompt_do_coach_mostra_a_hora_no_fuso_do_app():
    assert "30/11/2026 11:00" in sistema("", MADRUGADA, fuso="Asia/Tokyo")
    assert "29/11/2026 23:00" in sistema("", MADRUGADA)


def test_criar_tools_recebe_o_fuso_do_app(app, settings):
    from dataclasses import replace

    from hachibu.coach.agente import _agente
    from tests.coach_fake import roteiro

    # O agente monta as ferramentas e o prompt com settings.app_tz (sem quebrar com outro fuso).
    _agente(replace(settings, app_tz="Asia/Tokyo"), roteiro("ok"), 1, lambda: MADRUGADA, None)


# ---------- registro fora do plano não marca o dia ----------


def _plano(settings):
    plano, _ = gerar_plano_base(PerfilIn(**{**BASE, "corridas_semana": 0}))  # nenhuma corrida no plano
    db = connect(settings.db_path)
    gravar_plano(db, 1, plano, "coach")
    db.close()
    return plano


def test_corrida_num_dia_sem_corrida_no_plano_vira_registro_livre(ctx, settings):
    _, _, aluno = ctx
    _plano(settings)
    r = aluno.post("/api/corridas", json={"duracao_min": 30, "esforco": 5, "plano_dia": 0})
    assert r.status_code == 201 and r.json()["sessao"]["plano_dia"] is None


def test_cardio_no_dia_planejado_continua_ligado_ao_plano(ctx, settings):
    _, _, aluno = ctx
    plano, _ = gerar_plano_base(PerfilIn(**{**BASE, "corridas_semana": 0, "minutos_cardio": 20}))
    db = connect(settings.db_path)
    gravar_plano(db, 1, plano, "coach")
    db.close()
    dia = next(d.dia for d in plano.dias if d.cardio)
    r = aluno.post("/api/cardios", json={"modalidade": "bicicleta", "duracao_min": 20, "plano_dia": dia})
    assert r.json()["sessao"]["plano_dia"] == dia


def test_coach_registrando_fora_do_plano_nao_marca_o_dia(ctx, settings):
    db, uid, _ = ctx
    _plano(settings)
    r = f.registrar_corrida(db, uid, MADRUGADA, 30, 5)
    assert r["sessao"]["plano_dia"] is None


# ---------- o coach desfaz água ----------


def test_coach_desfaz_agua_de_hoje(ctx):
    db, uid, _ = ctx
    agora = datetime.now(UTC)
    id_ = f.registrar_agua(db, uid, 1800, agora)["id"]
    assert f.apagar_agua(db, uid, id_, agora) == {"apagado": {"id": id_, "ml": 1800}}
    assert db.execute("SELECT COUNT(*) FROM water_logs").fetchone()[0] == 0
    with pytest.raises(f.ErroFerramenta):
        f.apagar_agua(db, uid, id_, agora)


def test_coach_nao_apaga_agua_de_outro_dia(ctx):
    db, uid, _ = ctx
    id_ = f.registrar_agua(db, uid, 300, MADRUGADA)["id"]
    with pytest.raises(f.ErroFerramenta, match="hoje"):
        f.apagar_agua(db, uid, id_, datetime(2026, 12, 5, 15, 0, tzinfo=UTC))


def test_saldo_do_dia_lista_os_registros_de_agua(ctx):
    db, uid, _ = ctx
    agora = datetime.now(UTC)
    id_ = f.registrar_agua(db, uid, 300, agora)["id"]
    assert {"id": id_, "ml": 300} in [
        {"id": a["id"], "ml": a["ml"]} for a in f.saldo_do_dia(db, uid, agora)["agua"]
    ]
