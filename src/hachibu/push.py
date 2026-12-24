"""Web Push do aviso de fim do descanso.

No iPhone, o app instalado na tela inicial não pode agendar uma notificação local: com a tela bloqueada o
JavaScript fica parado. Quem avisa é o servidor. Ao marcar uma série, a tela pede um descanso de N segundos e
o agendador dispara um push na hora certa para os aparelhos inscritos daquele usuário. Um descanso novo, pular
ou finalizar cancelam o anterior.

O agendamento fica em memória (um `threading.Timer` por usuário): o app roda num processo só. Se o servidor
reiniciar no meio de um descanso, aquele aviso se perde, e a tela aberta ainda bipa.

Envio igual ao do projeto today: pywebpush com VAPID (RFC 8292). `enviar(inscricao, dados)` devolve "ok",
"gone" (a inscrição expirou: é apagada) ou "erro".
"""

import base64
import json
import logging
import re
import sys
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Annotated

import requests
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response
from pydantic import AfterValidator, BaseModel, Field

from hachibu.auth import UserId
from hachibu.db import Db, connect

log = logging.getLogger("hachibu.push")

TITULO = "Descanso acabou"


@dataclass(frozen=True)
class Inscricao:
    endpoint: str
    p256dh: str
    auth: str


Enviar = Callable[[Inscricao, str], str]


def _b64url(dados: bytes) -> str:
    return base64.urlsafe_b64encode(dados).rstrip(b"=").decode()


def gerar_chaves() -> tuple[str, str]:
    """(chave privada em base64url DER, applicationServerKey em base64url): python -m hachibu.push chaves."""
    chave = ec.generate_private_key(ec.SECP256R1())
    privada = chave.private_bytes(
        serialization.Encoding.DER, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    )
    publica = chave.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )
    return _b64url(privada), _b64url(publica)


class _SemRedirecionar(requests.Session):
    """Serviço de push não redireciona; seguir levaria o servidor a um endereço que ninguém conferiu."""

    def post(self, *args, **kwargs):
        return super().post(*args, **kwargs | {"allow_redirects": False})


def criar_envio(chave_privada: str, assunto: str) -> Enviar:
    from py_vapid import Vapid02  # "vapid t=…, k=…" (RFC 8292), o formato que o serviço da Apple espera
    from pywebpush import WebPushException, webpush

    vapid = Vapid02.from_string(private_key=chave_privada)

    def enviar(inscricao: Inscricao, dados: str) -> str:
        try:
            webpush(
                subscription_info={
                    "endpoint": inscricao.endpoint,
                    "keys": {"p256dh": inscricao.p256dh, "auth": inscricao.auth},
                },
                data=dados,
                vapid_private_key=vapid,
                vapid_claims={"sub": assunto},  # o pywebpush acrescenta aud/exp: um dict novo por envio
                ttl=60,  # aviso de descanso que chega um minuto depois já não serve
                headers={"Urgency": "high"},  # sem isso a Apple pode atrasar ou agrupar (modo de economia)
                timeout=10,
                requests_session=_SemRedirecionar(),
            )
        except WebPushException as e:
            codigo = e.response.status_code if e.response is not None else None
            log.warning("push para %s falhou: %s", inscricao.endpoint[:40], codigo or e)
            return "gone" if codigo in (404, 410) else "erro"
        except Exception:
            log.exception("push para %s falhou", inscricao.endpoint[:40])
            return "erro"
        return "ok"

    return enviar


def inscricoes(db, user_id: int) -> list[Inscricao]:
    linhas = db.execute(
        "SELECT endpoint, p256dh, auth FROM push_inscricoes WHERE user_id = ? ORDER BY id", (user_id,)
    ).fetchall()
    return [Inscricao(r["endpoint"], r["p256dh"], r["auth"]) for r in linhas]


class Agendador:
    """Um descanso pendente por usuário. `criar_timer` e o envio são trocáveis nos testes."""

    def __init__(self, db_path: str, enviar: Callable[[], Enviar | None]):
        self.db_path = db_path
        self.enviar = enviar
        self.criar_timer = threading.Timer
        self._lock = threading.Lock()
        self._pendentes: dict[int, object] = {}

    def agendar(self, user_id: int, segundos: int, dados: dict) -> None:
        with self._lock:
            anterior = self._pendentes.pop(user_id, None)
            if anterior is not None:
                anterior.cancel()
            timer = self.criar_timer(segundos, lambda: self._disparar(user_id, timer, dados))
            timer.daemon = True
            self._pendentes[user_id] = timer
            timer.start()

    def cancelar(self, user_id: int) -> None:
        with self._lock:
            timer = self._pendentes.pop(user_id, None)
        if timer is not None:
            timer.cancel()

    def _disparar(self, user_id: int, timer, dados: dict) -> None:
        # O Timer pode acordar no mesmo instante em que chega um cancelamento ou um descanso novo: só envia
        # se ainda for o descanso atual daquele usuário.
        with self._lock:
            if self._pendentes.get(user_id) is not timer:
                return
            del self._pendentes[user_id]
        enviar = self.enviar()
        if enviar is None:
            return
        db = connect(self.db_path)
        try:
            for inscricao in inscricoes(db, user_id):
                if enviar(inscricao, json.dumps(dados, ensure_ascii=False)) == "gone":
                    db.execute("DELETE FROM push_inscricoes WHERE endpoint = ?", (inscricao.endpoint,))
        except Exception:
            log.exception("aviso de descanso falhou")
        finally:
            db.close()


def _ligado(request: Request) -> None:
    if request.app.state.enviar_push is None:
        raise HTTPException(404, "aviso por push desligado neste servidor")


router = APIRouter(prefix="/api/push", dependencies=[Depends(_ligado)])


class Chaves(BaseModel):
    p256dh: str = Field(min_length=1, max_length=200)
    auth: str = Field(min_length=1, max_length=100)


# O servidor faz POST no endpoint da inscrição: só os serviços de push dos navegadores, nunca um endereço
# qualquer (seria um jeito de um usuário fazer o servidor bater na rede interna). A conferência é no texto
# inteiro, e não com urlsplit: ele e o requests discordam sobre onde o host termina quando há barra invertida.
ENDPOINT = re.compile(
    r"https://([a-z0-9-]+\.)*"
    r"(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)"
    r"(:443)?/[A-Za-z0-9._~:/?&=%+@!$'()*,;-]*"
)


def _endpoint_de_push(url: str) -> str:
    if not ENDPOINT.fullmatch(url):
        raise ValueError("endpoint fora dos serviços de push conhecidos")
    return url


class InscricaoIn(BaseModel):
    endpoint: Annotated[str, Field(max_length=1000), AfterValidator(_endpoint_de_push)]
    keys: Chaves


class DescansoIn(BaseModel):
    segundos: int = Field(ge=1, le=900)
    corpo: str = Field(max_length=120)
    sessao_id: int


@router.get("/chave")
def rota_chave(request: Request, user_id: UserId) -> dict:
    return {"chave": request.app.state.settings.vapid_public_key}


@router.post("/inscricao", status_code=204)
def rota_inscrever(dados: InscricaoIn, user_id: UserId, db: Db) -> Response:
    db.execute(
        "INSERT INTO push_inscricoes (user_id, endpoint, p256dh, auth, criado_em) VALUES (?, ?, ?, ?, ?) "
        "ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, "
        "auth = excluded.auth",
        (user_id, dados.endpoint, dados.keys.p256dh, dados.keys.auth, datetime.now(UTC).isoformat()),
    )
    return Response(status_code=204)


@router.delete("/inscricao", status_code=204)
def rota_desinscrever(
    endpoint: Annotated[str, Body(embed=True, max_length=1000)], user_id: UserId, db: Db
) -> Response:
    db.execute("DELETE FROM push_inscricoes WHERE user_id = ? AND endpoint = ?", (user_id, endpoint))
    return Response(status_code=204)


@router.post("/descanso")
def rota_descanso(dados: DescansoIn, request: Request, user_id: UserId, db: Db) -> dict:
    agendador: Agendador = request.app.state.agendador
    if not inscricoes(db, user_id):
        agendador.cancelar(user_id)
        return {"agendado": False}
    agendador.agendar(
        user_id,
        dados.segundos,
        {"title": TITULO, "body": dados.corpo, "url": f"/treino/sessao/{dados.sessao_id}", "tag": "descanso"},
    )
    return {"agendado": True}


@router.delete("/descanso", status_code=204)
def rota_cancelar(request: Request, user_id: UserId) -> Response:
    request.app.state.agendador.cancelar(user_id)
    return Response(status_code=204)


if __name__ == "__main__":
    if sys.argv[1:] == ["chaves"]:
        privada, publica = gerar_chaves()
        print(f"VAPID_PRIVATE_KEY={privada}\nVAPID_PUBLIC_KEY={publica}")
    else:
        print("uso: python -m hachibu.push chaves")
