"""Ligação com a Geral (site de joguinhos): cada treino registrado aqui vale ingressos lá.

O vínculo entre as contas mora só na Geral; aqui se assina o link que o cria e se pergunta por ele. O aviso
de treino é um webhook simples: uma tentativa, em segundo plano, e o que falhar fica no log.
Contrato: docs/features/ingressos-hachibu.md no repositório geral.
"""

import base64
import hashlib
import hmac
import json
import logging
import threading
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Annotated

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request

from hachibu.auth import UserId
from hachibu.config import Settings
from hachibu.db import Db

log = logging.getLogger("hachibu.geral")

TICKET_VALE = timedelta(minutes=10)
TRANSPORTE: httpx.BaseTransport | None = None  # os testes trocam a rede por aqui

router = APIRouter(prefix="/api/geral")


def ligada(settings: Settings) -> bool:
    return bool(settings.hachibu_secret and settings.geral_url and settings.geral_api_url)


def _pedir(settings: Settings, metodo: str, caminho: str, corpo: dict | None = None) -> httpx.Response:
    with httpx.Client(transport=TRANSPORTE, timeout=3) as cliente:
        r = cliente.request(
            metodo,
            f"{settings.geral_api_url.rstrip('/')}/api/hachibu{caminho}",
            json=corpo,
            headers={"Authorization": f"Bearer {settings.hachibu_secret}"},
        )
    return r.raise_for_status()


def _em_segundo_plano(funcao: Callable, *args) -> None:
    threading.Thread(target=funcao, args=args, daemon=True).start()


def _motivo(e: Exception) -> str:
    """Para o log, sem o texto da exceção: o de um cabeçalho inválido traz o segredo."""
    return f"HTTP {e.response.status_code}" if isinstance(e, httpx.HTTPStatusError) else type(e).__name__


def _nao_chegou(user_id: int, sessao_id: int, e: Exception) -> None:
    log.warning("treino %s do aluno %s não chegou à Geral: %s", sessao_id, user_id, _motivo(e))


def _enviar_treino(settings: Settings, user_id: int, sessao_id: int, data: str) -> None:
    try:
        _pedir(settings, "POST", "/treinos", {"aluno": user_id, "sessao": sessao_id, "data": data})
    except Exception as e:
        _nao_chegou(user_id, sessao_id, e)


def avisar_treino(settings: Settings, user_id: int, sessao_id: int, data: str) -> None:
    """Conta à Geral um treino já gravado. Nada daqui segura nem muda a resposta ao aluno: um erro faria
    ele registrar o mesmo treino de novo."""
    if not ligada(settings):
        return
    try:
        _em_segundo_plano(_enviar_treino, settings, user_id, sessao_id, data)
    except RuntimeError as e:  # sem thread livre
        _nao_chegou(user_id, sessao_id, e)


def avisador(settings: Settings, user_id: int) -> Callable[[int, str], None]:
    """`avisar_treino` com o aluno fechado, para as tools do coach."""
    return lambda sessao_id, data: avisar_treino(settings, user_id, sessao_id, data)


def _mascarar(email: str) -> str:
    return f"{email[0]}•••@{email.partition('@')[2]}"


def criar_ticket(settings: Settings, user_id: int, email: str, agora: datetime) -> str:
    """O que a Geral confere antes de ligar: quem é o aluno, por 10 minutos."""
    dados = {
        "aluno": user_id,
        "email": _mascarar(email),
        "vence": int((agora + TICKET_VALE).timestamp()),
    }
    corpo = base64.urlsafe_b64encode(json.dumps(dados, separators=(",", ":")).encode()).rstrip(b"=")
    assinatura = hmac.new(settings.hachibu_secret.encode(), corpo, hashlib.sha256).hexdigest()
    return f"{corpo.decode()}.{assinatura}"


def _configuracao(request: Request, user_id: UserId) -> Settings:
    settings = request.app.state.settings
    if not ligada(settings):
        raise HTTPException(404, "geral_desligada")
    return settings


Config = Annotated[Settings, Depends(_configuracao)]


@router.post("/ligar")
def ligar(settings: Config, user_id: UserId, db: Db) -> dict:
    """O endereço da confirmação na Geral, assinado para o aluno desta sessão."""
    email = db.execute("SELECT email FROM users WHERE id = ?", (user_id,)).fetchone()["email"]
    ticket = criar_ticket(settings, user_id, email, datetime.now(UTC))
    return {"url": f"{settings.geral_url.rstrip('/')}/conta/hachibu?t={ticket}"}


@router.get("")
def estado(settings: Config, user_id: UserId) -> dict:
    try:
        return {"apelido": _pedir(settings, "GET", f"/vinculo/{user_id}").json()["apelido"]}
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as e:  # caiu ou respondeu outra coisa
        log.warning("não deu para ler o vínculo na Geral: %s", _motivo(e))
        raise HTTPException(502, "geral_fora_do_ar") from None


@router.delete("", status_code=204)
def desligar(settings: Config, user_id: UserId) -> None:
    try:
        _pedir(settings, "DELETE", f"/vinculo/{user_id}")
    except httpx.HTTPError as e:
        log.warning("não deu para desligar na Geral: %s", _motivo(e))
        raise HTTPException(502, "geral_fora_do_ar") from None
