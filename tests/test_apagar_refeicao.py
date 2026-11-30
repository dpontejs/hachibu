"""Apagar refeição: o aluno pela tela e o coach pela conversa (ex.: almoço registrado duas vezes)."""

import json
import sqlite3
from datetime import UTC, datetime

from hachibu.coach import ferramentas as f
from hachibu.coach.tools import criar_tools
from hachibu.db import connect
from tests.test_metas import BASE

AGORA = datetime(2026, 11, 27, 15, 0, tzinfo=UTC)


def almoco(c) -> int:
    r = c.post("/api/refeicoes", json={"nome": "Almoço", "itens": [{"alimento_id": 1, "gramas": 150}]})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_apagar_refeicao_tira_do_dia_e_os_itens(settings, make_user):
    c = make_user()
    c.put("/api/perfil", json=BASE)
    primeiro, segundo = almoco(c), almoco(c)
    assert c.delete(f"/api/refeicoes/{segundo}").status_code == 204
    assert [r["id"] for r in c.get("/api/hoje").json()["refeicoes"]] == [primeiro]
    with sqlite3.connect(settings.db_path) as conn:
        assert (
            conn.execute("SELECT COUNT(*) FROM meal_items WHERE meal_id = ?", (segundo,)).fetchone()[0] == 0
        )


def test_refeicao_de_outro_usuario_nao_e_apagada(make_user):
    a = make_user()
    a.put("/api/perfil", json=BASE)
    id_ = almoco(a)
    b = make_user("b@x.com")
    assert b.delete(f"/api/refeicoes/{id_}").status_code == 404
    assert a.delete("/api/refeicoes/9999").status_code == 404
    assert len(a.get("/api/hoje").json()["refeicoes"]) == 1


def test_coach_apaga_a_refeicao_pedida_e_diz_qual(settings, make_user):
    make_user().put("/api/perfil", json=BASE)
    db = connect(settings.db_path)
    f.registrar_refeicao(db, 1, "Almoço", [{"alimento_id": 1, "gramas": 150}], AGORA)
    duplicado = f.registrar_refeicao(db, 1, "Almoço", [{"alimento_id": 1, "gramas": 150}], AGORA)
    db.close()
    tools = {t.name: t for t in criar_tools(settings.db_path, 1, lambda: AGORA)}
    assert not set(tools["apagar_refeicao"].args) & {"user_id", "db", "db_path"}
    r = json.loads(tools["apagar_refeicao"].invoke({"id": duplicado["id"]}))
    assert r["apagada"]["nome"] == "Almoço"
    assert len(json.loads(tools["saldo_do_dia"].invoke({}))["refeicoes"]) == 1
    assert tools["apagar_refeicao"].invoke({"id": duplicado["id"]}).startswith("erro")


def test_coach_nao_apaga_refeicao_de_outro(settings, make_user):
    a = make_user()
    a.put("/api/perfil", json=BASE)
    id_ = almoco(a)
    make_user("b@x.com").put("/api/perfil", json=BASE)
    outro = {t.name: t for t in criar_tools(settings.db_path, 2, lambda: AGORA)}
    assert outro["apagar_refeicao"].invoke({"id": id_}).startswith("erro")
