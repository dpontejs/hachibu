"""Água: registro manual (1 a 2000 ml) e desfazer um registro do dia."""

from tests.test_metas import BASE


def _aluno(make_user, email="a@x.com"):
    c = make_user(email)
    c.put("/api/perfil", json=BASE)
    return c


def test_desfazer_registro_de_agua(make_user):
    c = _aluno(make_user)
    c.post("/api/agua", json={"ml": 250})
    errado = c.post("/api/agua", json={"ml": 1800}).json()["id"]
    assert c.get("/api/hoje").json()["agua_ml"] == 2050
    assert c.delete(f"/api/agua/{errado}").status_code == 204
    assert c.get("/api/hoje").json()["agua_ml"] == 250
    assert c.delete(f"/api/agua/{errado}").status_code == 404


def test_nao_desfaz_agua_de_outro_usuario(make_user):
    a = _aluno(make_user, "a@x.com")
    b = _aluno(make_user, "b@x.com")
    id_ = a.post("/api/agua", json={"ml": 300}).json()["id"]
    assert b.delete(f"/api/agua/{id_}").status_code == 404
    assert a.get("/api/hoje").json()["agua_ml"] == 300


def test_quantidade_manual_fora_da_faixa(make_user):
    c = _aluno(make_user)
    for ml in (0, 2001, -50):
        assert c.post("/api/agua", json={"ml": ml}).status_code == 422
    assert c.post("/api/agua", json={"ml": 330}).status_code == 201


def test_desfazer_exige_login_e_ml_inteiro(client, make_user):
    assert client.delete("/api/agua/1").status_code == 401
    assert _aluno(make_user).post("/api/agua", json={"ml": 330.5}).status_code == 422
