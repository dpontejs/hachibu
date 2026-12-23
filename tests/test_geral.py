"""Ligação com a Geral (site de joguinhos): ticket assinado, estado do vínculo e aviso de cada treino.

Contrato: docs/features/ingressos-hachibu.md no repositório geral.
"""

import threading
from datetime import UTC, datetime, timedelta

import httpx
import pytest

from hachibu import geral
from hachibu.app import create_app
from hachibu.coach.tools import criar_tools
from hachibu.config import Settings
from hachibu.db import connect
from hachibu.diario import hoje
from hachibu.metas import PerfilIn
from hachibu.treino.base import plano_base
from hachibu.treino.repositorio import gravar_plano
from tests.test_metas import BASE

# O mesmo vetor está nos testes da Geral: quem assina e quem lê precisam concordar.
VETOR = (
    "eyJhbHVubyI6NywiZW1haWwiOiJkXHUyMDIyXHUyMDIyXHUyMDIyQGdtYWlsLmNvbSIsInZlbmNlIjo0MTAyNDQ0ODAwfQ"
    ".f3e20e70ada1fbf1cca943b33c9cc9c8af9d9b6106caa4dd0e61c8a8319ec3f7"
)


@pytest.fixture
def settings(settings):
    from dataclasses import replace

    return replace(
        settings,
        hachibu_secret="s" * 32,
        geral_url="https://geral.test",
        geral_api_url="http://geral:8000",
    )


class GeralFalsa:
    """A Geral do outro lado da rede: guarda o que chegou e responde o que o teste mandar."""

    def __init__(self):
        self.pedidos: list[httpx.Request] = []
        self.responder = lambda pedido: httpx.Response(204)

    def __call__(self, pedido: httpx.Request) -> httpx.Response:
        self.pedidos.append(pedido)
        return self.responder(pedido)

    @property
    def treinos(self) -> list[dict]:
        import json

        return [json.loads(p.content) for p in self.pedidos if p.url.path == "/api/hachibu/treinos"]


@pytest.fixture
def site(monkeypatch):
    falsa = GeralFalsa()
    monkeypatch.setattr(geral, "TRANSPORTE", httpx.MockTransport(falsa))
    # Na mesma thread: o teste não espera nem corre contra o envio.
    monkeypatch.setattr(geral, "_em_segundo_plano", lambda funcao, *args: funcao(*args))
    return falsa


@pytest.fixture
def com_plano(settings, aluno):
    db = connect(settings.db_path)
    gravar_plano(db, 1, plano_base(PerfilIn(**BASE)), "coach")
    db.close()
    return aluno


def sessoes(settings) -> list[dict]:
    db = connect(settings.db_path)
    linhas = db.execute("SELECT id, data FROM sessoes ORDER BY id").fetchall()
    db.close()
    return [{"aluno": 1, "sessao": r["id"], "data": r["data"]} for r in linhas]


def treinar(c, com_serie=True) -> int:
    id_ = c.post("/api/sessoes", json={"plano_dia": 0}).json()["id"]
    if com_serie:
        r = c.put(f"/api/sessoes/{id_}/series", json={"ordem_exercicio": 0, "ordem": 0, "reps": 10})
        assert r.status_code < 300, r.text
    assert c.post(f"/api/sessoes/{id_}/finalizar").status_code == 200
    return id_


def test_todo_registro_pela_tela_avisa_a_geral(settings, com_plano, site):
    ontem = (hoje(settings.app_tz) - timedelta(days=1)).isoformat()
    serie = {"exercicio_id": "supino_reto", "carga_kg": 40, "reps": 10}
    treinar(com_plano)
    for rota, corpo in [
        ("sessoes/passada", {"plano_dia": 1, "data": ontem}),
        ("sessoes/passada", {"plano_dia": 0, "data": ontem, "series": [serie]}),
        ("corridas", {"duracao_min": 25, "esforco": 6}),
        ("cardios", {"modalidade": "bicicleta", "duracao_min": 40, "data": ontem}),
        ("atividades", {"nome": "Jiu-jitsu", "duracao_min": 60, "intensidade": "intensa"}),
    ]:
        r = com_plano.post(f"/api/{rota}", json=corpo)
        assert r.status_code == 201, r.text
    assert len(site.treinos) == 6
    assert site.treinos == sessoes(settings)
    pedido = site.pedidos[0]
    assert str(pedido.url) == "http://geral:8000/api/hachibu/treinos"
    assert pedido.headers["authorization"] == f"Bearer {'s' * 32}"


def test_todo_registro_pelo_coach_avisa_a_geral(settings, com_plano, site):
    avisar = geral.avisador(settings, 1)
    tools = {
        t.name: t for t in criar_tools(settings.db_path, 1, lambda: datetime.now(UTC), avisar_treino=avisar)
    }
    for nome, args in [
        ("registrar_musculacao_feita", {"plano_dia": 0}),
        ("registrar_corrida", {"duracao_min": 25, "esforco": 6}),
        ("registrar_cardio", {"modalidade": "bicicleta", "duracao_min": 40}),
        ("registrar_atividade", {"nome": "Futebol", "duracao_min": 60, "intensidade": "intensa"}),
    ]:
        texto = tools[nome].invoke(args)
        assert not texto.startswith("erro"), texto
    assert len(site.treinos) == 4
    assert site.treinos == sessoes(settings)
    assert tools["registrar_corrida"].invoke({"duracao_min": 25, "esforco": 99}).startswith("erro")
    assert len(site.treinos) == 4


def test_o_agente_do_coach_recebe_o_avisador(settings, com_plano, site, monkeypatch):
    from hachibu.coach import agente

    recebido = {}
    monkeypatch.setattr(agente, "criar_tools", lambda *a, **k: recebido.update(k) or [])
    monkeypatch.setattr(agente, "create_agent", lambda *a, **k: None)
    agente._agente(settings, None, 1, lambda: datetime.now(UTC))
    recebido["avisar_treino"](5, "2026-12-23")
    assert site.treinos == [{"aluno": 1, "sessao": 5, "data": "2026-12-23"}]


def test_musculacao_sem_serie_nao_avisa(com_plano, site):
    treinar(com_plano, com_serie=False)
    assert site.treinos == []


def test_registro_recusado_nao_avisa(com_plano, site):
    id_ = treinar(com_plano)
    assert com_plano.post(f"/api/sessoes/{id_}/finalizar").status_code == 409
    velha = {"duracao_min": 25, "esforco": 6, "data": "2020-01-01"}
    assert com_plano.post("/api/corridas", json=velha).status_code == 422
    assert len(site.treinos) == 1


@pytest.mark.parametrize("queda", ["rede", "500", "inesperada"])
def test_geral_fora_do_ar_nao_atrapalha_o_treino(com_plano, site, caplog, queda):
    def cair(pedido):
        if queda == "rede":
            raise httpx.ConnectError("fora do ar", request=pedido)
        if queda == "inesperada":
            raise UnicodeEncodeError("ascii", "segredo-ç", 8, 9, "x")
        return httpx.Response(500)

    site.responder = cair
    r = com_plano.post("/api/corridas", json={"duracao_min": 25, "esforco": 6})
    assert r.status_code == 201
    assert "treino 1 do aluno 1 não chegou à Geral" in caplog.text
    assert "segredo" not in caplog.text


def test_sem_thread_livre_o_treino_fica_gravado(settings, com_plano, site, monkeypatch, caplog):
    def sem_thread(*_):
        raise RuntimeError("can't start new thread")

    monkeypatch.setattr(geral, "_em_segundo_plano", sem_thread)
    assert com_plano.post("/api/corridas", json={"duracao_min": 25, "esforco": 6}).status_code == 201
    assert "treino 1 do aluno 1 não chegou à Geral" in caplog.text


def test_geral_lenta_nao_segura_a_resposta(com_plano, monkeypatch):
    soltar, chegou = threading.Event(), threading.Event()

    def lenta(pedido):
        assert soltar.wait(10)
        chegou.set()
        return httpx.Response(204)

    monkeypatch.setattr(geral, "TRANSPORTE", httpx.MockTransport(lenta))
    assert com_plano.post("/api/corridas", json={"duracao_min": 25, "esforco": 6}).status_code == 201
    assert not chegou.is_set()  # respondeu com a Geral ainda pensando
    soltar.set()
    assert chegou.wait(10)


def test_segredo_com_quebra_de_linha_e_limpo(monkeypatch):
    for nome, valor in {
        "SESSION_SECRET": "s" * 32,
        "INVITE_CODE": "c",
        "HACHIBU_SECRET": f" {'x' * 32}\n",
    }.items():
        monkeypatch.setenv(nome, valor)
    assert Settings.from_env().hachibu_secret == "x" * 32


def test_ticket_do_contrato(settings):
    vence = datetime.fromtimestamp(4102444800, UTC)
    assert geral.criar_ticket(settings, 7, "d@gmail.com", vence - timedelta(minutes=10)) == VETOR


def test_ligar_assina_o_aluno_da_sessao(settings, make_user, site, monkeypatch):
    make_user()
    bia = make_user("bia.souza@x.com")
    vistos = []
    monkeypatch.setattr(
        geral, "criar_ticket", lambda s, user_id, email, agora: vistos.append((user_id, email)) or "t.k"
    )
    r = bia.post("/api/geral/ligar", json={"aluno": 1})
    assert r.json() == {"url": "https://geral.test/conta/hachibu?t=t.k"}
    assert vistos == [(2, "bia.souza@x.com")]


def test_estado_do_vinculo(aluno, site):
    site.responder = lambda p: httpx.Response(200, json={"apelido": "DJPonte"})
    assert aluno.get("/api/geral").json() == {"apelido": "DJPonte"}
    assert site.pedidos[-1].url.path == "/api/hachibu/vinculo/1"
    site.responder = lambda p: httpx.Response(204)
    assert aluno.delete("/api/geral").status_code == 204
    assert (site.pedidos[-1].method, site.pedidos[-1].url.path) == ("DELETE", "/api/hachibu/vinculo/1")
    site.responder = lambda p: httpx.Response(200, json={"apelido": None})
    assert aluno.get("/api/geral").json() == {"apelido": None}
    for estranha in (httpx.Response(200, text="<html>"), httpx.Response(200, json={}), httpx.Response(500)):
        site.responder = lambda p, r=estranha: r
        assert aluno.get("/api/geral").status_code == 502
    assert aluno.delete("/api/geral").status_code == 502


def test_sem_sessao_401(client, site):
    assert [client.get("/api/geral").status_code, client.post("/api/geral/ligar").status_code] == [401, 401]
    assert client.delete("/api/geral").status_code == 401
    assert site.pedidos == []


@pytest.mark.parametrize("falta", ["hachibu_secret", "geral_url", "geral_api_url"])
def test_sem_configuracao_nao_existe(settings, site, falta):
    from dataclasses import replace

    from fastapi.testclient import TestClient

    s = replace(settings, **{falta: None})
    c = TestClient(create_app(s))
    c.post("/api/auth/signup", json={"email": "a@x.com", "senha": "senha-forte-1", "convite": s.invite_code})
    c.put("/api/perfil", json=BASE)
    assert c.get("/api/geral").status_code == 404
    assert c.post("/api/corridas", json={"duracao_min": 25, "esforco": 6}).status_code == 201
    assert site.pedidos == []
