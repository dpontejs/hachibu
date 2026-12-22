"""Rotina de suplementos: lista (nome, dose, horários), check do dia e o que tem alimento entra na dieta."""

import json
from datetime import UTC, datetime

import pytest

CREATINA = {"nome": "Creatina", "dose": "3 g", "horarios": ["08:00"]}
WHEY = {"nome": "Whey", "dose": "1 scoop", "horarios": ["16:00"], "alimento_id": 10003, "gramas": 30}


def test_lista_cadastra_edita_e_remove(aluno):
    r = aluno.post("/api/suplementos", json=CREATINA)
    assert r.status_code == 201
    sid = r.json()["id"]
    assert [s["nome"] for s in aluno.get("/api/suplementos").json()] == ["Creatina"]
    assert (
        aluno.put(f"/api/suplementos/{sid}", json=CREATINA | {"horarios": ["08:00", "20:00"]}).status_code
        == 200
    )
    assert aluno.get("/api/suplementos").json()[0]["horarios"] == ["08:00", "20:00"]
    assert aluno.delete(f"/api/suplementos/{sid}").status_code == 204
    assert aluno.get("/api/suplementos").json() == []


@pytest.mark.parametrize(
    "corpo",
    [
        CREATINA | {"horarios": ["25:00"]},
        CREATINA | {"horarios": []},
        CREATINA | {"nome": ""},
        WHEY | {"gramas": None},  # alimento sem a quantidade
        WHEY | {"alimento_id": 999999},  # alimento que não existe
    ],
)
def test_suplemento_invalido_e_recusado(aluno, corpo):
    assert aluno.post("/api/suplementos", json=corpo).status_code == 422


def test_dia_mostra_as_doses_e_o_check(aluno):
    sid = aluno.post("/api/suplementos", json=CREATINA | {"horarios": ["08:00", "20:00"]}).json()["id"]
    doses = aluno.get("/api/suplementos/hoje").json()
    assert [(d["horario"], d["tomado_id"]) for d in doses] == [("08:00", None), ("20:00", None)]
    r = aluno.post(f"/api/suplementos/{sid}/tomado", json={"horario": "08:00"})
    assert r.status_code == 201
    doses = aluno.get("/api/suplementos/hoje").json()
    assert doses[0]["tomado_id"] is not None and doses[1]["tomado_id"] is None
    # marcar de novo não duplica
    assert (
        aluno.post(f"/api/suplementos/{sid}/tomado", json={"horario": "08:00"}).json()["id"] == r.json()["id"]
    )
    assert aluno.delete(f"/api/suplementos/tomado/{r.json()['id']}").status_code == 204
    assert aluno.get("/api/suplementos/hoje").json()[0]["tomado_id"] is None


def test_suplemento_com_alimento_entra_no_diario_e_sai_ao_desmarcar(aluno):
    sid = aluno.post("/api/suplementos", json=WHEY).json()["id"]
    antes = aluno.get("/api/hoje").json()["consumido"]["proteina_g"]
    tomado = aluno.post(f"/api/suplementos/{sid}/tomado", json={"horario": "16:00"}).json()
    hoje = aluno.get("/api/hoje").json()
    assert hoje["consumido"]["proteina_g"] == pytest.approx(antes + 24, abs=0.1)  # 30 g × 80%
    assert any(r["nome"] == "Whey (suplemento)" for r in hoje["refeicoes"])
    aluno.delete(f"/api/suplementos/tomado/{tomado['id']}")
    assert aluno.get("/api/hoje").json()["consumido"]["proteina_g"] == pytest.approx(antes, abs=0.1)


def test_outro_usuario_nao_mexe_nos_suplementos(aluno, make_user):
    sid = aluno.post("/api/suplementos", json=CREATINA).json()["id"]
    outro = make_user("b@x.com")
    assert outro.put(f"/api/suplementos/{sid}", json=CREATINA).status_code == 404
    assert outro.post(f"/api/suplementos/{sid}/tomado", json={"horario": "08:00"}).status_code == 404
    assert outro.delete(f"/api/suplementos/{sid}").status_code == 404


def test_horario_fora_da_lista_e_recusado(aluno):
    sid = aluno.post("/api/suplementos", json=CREATINA).json()["id"]
    assert aluno.post(f"/api/suplementos/{sid}/tomado", json={"horario": "13:00"}).status_code == 422


# ---------- coach ----------


@pytest.fixture
def tools(settings, aluno):
    from hachibu.coach.tools import criar_tools

    agora = datetime(2026, 12, 22, 15, 0, tzinfo=UTC)
    return {t.name: t for t in criar_tools(settings.db_path, 1, lambda: agora)}


def test_coach_salva_le_e_marca(tools):
    r = json.loads(tools["salvar_suplemento"].invoke(WHEY))
    assert r["nome"] == "Whey"
    lista = json.loads(tools["ler_suplementos"].invoke({}))
    assert lista["suplementos"][0]["alimento"] == "Whey protein, concentrado (média)"
    marcado = json.loads(
        tools["marcar_suplemento_tomado"].invoke({"suplemento_id": r["id"], "horario": "16:00"})
    )
    assert marcado["id"]
    assert tools["salvar_suplemento"].invoke(CREATINA | {"horarios": ["99:00"]}).startswith("erro")


def test_dois_marcar_ao_mesmo_tempo_gravam_uma_refeicao_so(settings, aluno):
    import threading

    from hachibu import suplementos
    from hachibu.db import connect

    sid = aluno.post("/api/suplementos", json=WHEY).json()["id"]
    resultados, erros = [], []
    largada = threading.Barrier(2)

    def marcar():
        db = connect(settings.db_path)
        try:
            largada.wait()
            resultados.append(suplementos.marcar_tomado(db, 1, sid, "16:00", "2026-12-22", "x")["id"])
        except Exception as e:  # noqa: BLE001 — o teste quer ver qualquer erro
            erros.append(e)
        finally:
            db.close()

    threads = [threading.Thread(target=marcar) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    db = connect(settings.db_path)
    try:
        refeicoes = db.execute("SELECT COUNT(*) FROM meals WHERE nome = 'Whey (suplemento)'").fetchone()[0]
    finally:
        db.close()
    assert not erros and len(set(resultados)) == 1 and refeicoes == 1


def test_dose_tomada_que_saiu_da_rotina_continua_no_dia_e_desmarca(aluno):
    sid = aluno.post("/api/suplementos", json=WHEY).json()["id"]
    tomado = aluno.post(f"/api/suplementos/{sid}/tomado", json={"horario": "16:00"}).json()
    aluno.put(f"/api/suplementos/{sid}", json=WHEY | {"horarios": ["17:00"]})  # o coach mudou o horário
    doses = aluno.get("/api/suplementos/hoje").json()
    assert [(d["horario"], d["tomado_id"]) for d in doses] == [("16:00", tomado["id"]), ("17:00", None)]
    assert aluno.delete(f"/api/suplementos/tomado/{tomado['id']}").status_code == 204
    assert not any(r["nome"] == "Whey (suplemento)" for r in aluno.get("/api/hoje").json()["refeicoes"])


def test_outro_usuario_nao_desmarca_a_dose(aluno, make_user):
    sid = aluno.post("/api/suplementos", json=CREATINA).json()["id"]
    tomado = aluno.post(f"/api/suplementos/{sid}/tomado", json={"horario": "08:00"}).json()
    assert make_user("b@x.com").delete(f"/api/suplementos/tomado/{tomado['id']}").status_code == 404
