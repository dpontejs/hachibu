"""Aviso de fim do descanso por Web Push: inscrição por aparelho, agendamento por usuário, cancelamento."""

import json

import pytest

from hachibu.app import create_app
from hachibu.config import Settings
from tests.conftest import CONVITE

ENDPOINT = "https://web.push.apple.com/abc"
INSCRICAO = {"endpoint": ENDPOINT, "keys": {"p256dh": "chave-p256dh", "auth": "chave-auth"}}


class TimerFalso:
    def __init__(self, segundos, funcao):
        self.segundos = segundos
        self.funcao = funcao
        self.iniciado = False
        self.cancelado = False
        self.daemon = False

    def start(self):
        self.iniciado = True

    def cancel(self):
        self.cancelado = True

    def disparar(self):
        self.funcao()


@pytest.fixture
def app_push(tmp_path):
    from hachibu.push import gerar_chaves

    privada, publica = gerar_chaves()
    settings = Settings(
        db_path=str(tmp_path / "h.db"),
        session_secret="s" * 32,
        invite_code=CONVITE,
        cookie_secure=False,
        vapid_private_key=privada,
        vapid_public_key=publica,
        vapid_subject="mailto:teste@example.com",
    )
    app = create_app(settings)
    app.state.timers = []
    app.state.enviados = []
    app.state.resposta_push = "ok"

    def criar_timer(segundos, funcao):
        t = TimerFalso(segundos, funcao)
        app.state.timers.append(t)
        return t

    def enviar(inscricao, dados):
        app.state.enviados.append((inscricao.endpoint, json.loads(dados)))
        return app.state.resposta_push

    app.state.agendador.criar_timer = criar_timer
    app.state.enviar_push = enviar
    return app


def usuario(app, email="a@x.com"):
    from fastapi.testclient import TestClient

    c = TestClient(app)
    assert (
        c.post(
            "/api/auth/signup", json={"email": email, "senha": "senha-forte-1", "convite": CONVITE}
        ).status_code
        == 201
    )
    return c


def test_sem_chaves_o_push_fica_desligado(make_user):
    c = make_user()
    assert c.get("/api/push/chave").status_code == 404
    assert c.post("/api/push/inscricao", json=INSCRICAO).status_code == 404
    assert (
        c.post("/api/push/descanso", json={"segundos": 90, "corpo": "x", "sessao_id": 1}).status_code == 404
    )


def test_chave_publica(app_push):
    chave = app_push.state.settings.vapid_public_key
    assert usuario(app_push).get("/api/push/chave").json() == {"chave": chave}


def test_precisa_de_login(app_push):
    from fastapi.testclient import TestClient

    assert TestClient(app_push).get("/api/push/chave").status_code == 401


def test_descanso_agendado_envia_no_fim_para_os_aparelhos_do_usuario(app_push):
    c = usuario(app_push)
    assert c.post("/api/push/inscricao", json=INSCRICAO).status_code == 204
    outro = usuario(app_push, "b@x.com")
    outro.post("/api/push/inscricao", json={**INSCRICAO, "endpoint": "https://web.push.apple.com/outro"})

    r = c.post(
        "/api/push/descanso", json={"segundos": 90, "corpo": "Próxima: Supino reto, série 3", "sessao_id": 7}
    )
    assert r.status_code == 200 and r.json() == {"agendado": True}
    (timer,) = app_push.state.timers
    assert timer.segundos == 90 and timer.iniciado and timer.daemon
    timer.disparar()
    assert app_push.state.enviados == [
        (
            ENDPOINT,
            {
                "title": "Descanso acabou",
                "body": "Próxima: Supino reto, série 3",
                "url": "/treino/sessao/7",
                "tag": "descanso",
            },
        )
    ]


def test_novo_descanso_substitui_o_anterior(app_push):
    c = usuario(app_push)
    c.post("/api/push/inscricao", json=INSCRICAO)
    c.post("/api/push/descanso", json={"segundos": 90, "corpo": "a", "sessao_id": 1})
    c.post("/api/push/descanso", json={"segundos": 60, "corpo": "b", "sessao_id": 1})
    primeiro, segundo = app_push.state.timers
    assert primeiro.cancelado and not segundo.cancelado


def test_cancelar_descanso(app_push):
    c = usuario(app_push)
    c.post("/api/push/inscricao", json=INSCRICAO)
    c.post("/api/push/descanso", json={"segundos": 90, "corpo": "a", "sessao_id": 1})
    assert c.delete("/api/push/descanso").status_code == 204
    assert app_push.state.timers[0].cancelado


def test_disparo_cancelado_tarde_nao_envia(app_push):
    """O Timer pode já ter acordado quando o cancelamento chega: o disparo confere se ainda é o atual."""
    c = usuario(app_push)
    c.post("/api/push/inscricao", json=INSCRICAO)
    c.post("/api/push/descanso", json={"segundos": 90, "corpo": "a", "sessao_id": 1})
    c.delete("/api/push/descanso")
    app_push.state.timers[0].disparar()
    assert app_push.state.enviados == []


def test_sem_aparelho_inscrito_nao_agenda(app_push):
    c = usuario(app_push)
    r = c.post("/api/push/descanso", json={"segundos": 90, "corpo": "a", "sessao_id": 1})
    assert r.json() == {"agendado": False} and app_push.state.timers == []


def test_inscricao_expirada_e_apagada(app_push):
    c = usuario(app_push)
    c.post("/api/push/inscricao", json=INSCRICAO)
    c.post("/api/push/descanso", json={"segundos": 90, "corpo": "a", "sessao_id": 1})
    app_push.state.resposta_push = "gone"
    app_push.state.timers[0].disparar()
    assert c.post("/api/push/descanso", json={"segundos": 90, "corpo": "a", "sessao_id": 1}).json() == {
        "agendado": False
    }


def test_aparelho_que_trocou_de_conta_passa_para_a_nova(app_push):
    a = usuario(app_push)
    a.post("/api/push/inscricao", json=INSCRICAO)
    b = usuario(app_push, "b@x.com")
    b.post("/api/push/inscricao", json=INSCRICAO)
    assert a.post("/api/push/descanso", json={"segundos": 90, "corpo": "a", "sessao_id": 1}).json() == {
        "agendado": False
    }
    assert b.post("/api/push/descanso", json={"segundos": 90, "corpo": "b", "sessao_id": 1}).json() == {
        "agendado": True
    }


def test_remover_inscricao_so_a_propria(app_push):
    a = usuario(app_push)
    a.post("/api/push/inscricao", json=INSCRICAO)
    b = usuario(app_push, "b@x.com")
    assert b.request("DELETE", "/api/push/inscricao", json={"endpoint": ENDPOINT}).status_code == 204
    assert a.post("/api/push/descanso", json={"segundos": 90, "corpo": "a", "sessao_id": 1}).json() == {
        "agendado": True
    }
    a.request("DELETE", "/api/push/inscricao", json={"endpoint": ENDPOINT})
    assert a.post("/api/push/descanso", json={"segundos": 90, "corpo": "a", "sessao_id": 1}).json() == {
        "agendado": False
    }


@pytest.mark.parametrize(
    "corpo",
    [
        {"segundos": 0, "corpo": "a", "sessao_id": 1},
        {"segundos": 901, "corpo": "a", "sessao_id": 1},
        {"segundos": 90, "corpo": "a" * 121, "sessao_id": 1},
    ],
)
def test_descanso_invalido(app_push, corpo):
    assert usuario(app_push).post("/api/push/descanso", json=corpo).status_code == 422


@pytest.mark.parametrize(
    "endpoint",
    [
        "http://web.push.apple.com/x",
        "https://localhost/x",
        "https://10.0.0.5:8000/x",
        "https://user:senha@web.push.apple.com/x",
        "https://web.push.apple.com.evil.com/x",
        "https://evilpush.apple.com/x",
        # O requests termina o host na barra invertida: isto bateria em 127.0.0.1.
        "https://127.0.0.1\\.push.apple.com/x",
        "https://mal.com\\@web.push.apple.com/x",
        "https://web.push.apple.com#@mal.com/x",
        "https://web.push.apple.com/x\ty",
    ],
)
def test_so_servicos_de_push_conhecidos(app_push, endpoint):
    """O servidor faz POST no endpoint: um https qualquer deixaria um usuário apontar para a rede interna."""
    r = usuario(app_push).post("/api/push/inscricao", json={**INSCRICAO, "endpoint": endpoint})
    assert r.status_code == 422


@pytest.mark.parametrize(
    "endpoint",
    [
        "https://web.push.apple.com/abc",
        "https://api.push.apple.com/abc",
        "https://fcm.googleapis.com/fcm/send/abc",
        "https://updates.push.services.mozilla.com/wpush/v2/abc",
        "https://wns2-par02p.notify.windows.com/w/?token=abc",
    ],
)
def test_servicos_de_push_aceitos(app_push, endpoint):
    r = usuario(app_push).post("/api/push/inscricao", json={**INSCRICAO, "endpoint": endpoint})
    assert r.status_code == 204


def test_gerar_chaves():
    from hachibu.push import gerar_chaves

    privada, publica = gerar_chaves()
    assert len(publica) == 87 and "=" not in privada + publica  # ponto não comprimido P-256 em base64url


def test_envio_real_cifra_e_assina_com_vapid():
    """O envio de verdade (pywebpush) contra um servidor local: corpo cifrado em aes128gcm e assinatura VAPID
    no formato "vapid t=…, k=…" que o serviço da Apple exige; 410 vira "gone"."""
    import base64
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer

    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    from hachibu.push import Inscricao, criar_envio, gerar_chaves

    recebidos = []
    status = {"codigo": 201}

    class Servidor(BaseHTTPRequestHandler):
        def do_POST(self):
            corpo = self.rfile.read(int(self.headers["Content-Length"]))
            recebidos.append(({k.lower(): v for k, v in self.headers.items()}, corpo))
            self.send_response(status["codigo"])
            self.end_headers()

        def log_message(self, *args):
            pass

    http = HTTPServer(("127.0.0.1", 0), Servidor)
    threading.Thread(target=http.serve_forever, daemon=True).start()
    try:
        # Chaves do "navegador": o par P-256 da inscrição e o segredo auth de 16 bytes.
        navegador = (
            ec.generate_private_key(ec.SECP256R1())
            .public_key()
            .public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
        )
        b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()  # noqa: E731
        inscricao = Inscricao(f"http://127.0.0.1:{http.server_port}/push", b64(navegador), b64(b"0" * 16))
        privada, publica = gerar_chaves()
        enviar = criar_envio(privada, "mailto:teste@example.com")

        assert enviar(inscricao, '{"title": "Descanso acabou"}') == "ok"
        cabecalhos, corpo = recebidos[0]
        assert cabecalhos["content-encoding"] == "aes128gcm"
        assinatura = cabecalhos["authorization"]
        assert assinatura.startswith("vapid t=") and f"k={publica}" in assinatura
        assert cabecalhos["ttl"] == "60"
        assert cabecalhos["urgency"] == "high"  # a Apple entrega na hora, sem agrupar em modo de economia
        assert b"Descanso" not in corpo  # cifrado

        status["codigo"] = 410
        assert enviar(inscricao, "{}") == "gone"
    finally:
        http.shutdown()


def test_envio_nao_segue_redirecionamento():
    """Seguir levaria o servidor a um endereço que ninguém conferiu."""
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer

    from hachibu.push import Inscricao, criar_envio, gerar_chaves

    pedidos = []

    class Tratador(BaseHTTPRequestHandler):
        def do_POST(self):
            self.rfile.read(int(self.headers["Content-Length"]))
            pedidos.append(self.path)
            self.send_response(307 if self.path == "/desvia" else 201)
            self.send_header("Location", "/interno")
            self.end_headers()

        def log_message(self, *args):
            pass

    servidor = HTTPServer(("127.0.0.1", 0), Tratador)
    threading.Thread(target=servidor.serve_forever, daemon=True).start()
    try:
        privada, publica = gerar_chaves()
        enviar = criar_envio(privada, "mailto:teste@example.com")
        url = f"http://127.0.0.1:{servidor.server_port}"
        assert enviar(Inscricao(f"{url}/ok", publica, "AAECAwQFBgcICQoLDA0ODw"), "{}") == "ok"
        assert enviar(Inscricao(f"{url}/desvia", publica, "AAECAwQFBgcICQoLDA0ODw"), "{}") == "erro"
        assert pedidos == ["/ok", "/desvia"]
    finally:
        servidor.shutdown()
        servidor.server_close()
