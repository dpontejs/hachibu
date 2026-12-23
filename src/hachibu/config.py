"""Configuração lida do ambiente."""

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    db_path: str
    session_secret: str
    invite_code: str
    app_tz: str = "America/Sao_Paulo"
    cookie_secure: bool = True
    # Pasta com o build do React (web/dist); None = só a API.
    static_dir: str | None = None
    gemini_api_key: str | None = None
    coach_modelo: str = "google_genai:gemini-3.6-flash"
    coach_limite_diario: int = 60
    # Web Push (aviso de fim do descanso): sem as três, o push fica desligado e o resto do app funciona.
    vapid_private_key: str | None = None
    vapid_public_key: str | None = None
    vapid_subject: str | None = None
    # Ingressos na Geral por treino: sem os três, a ligação fica desligada e o resto do app funciona.
    hachibu_secret: str | None = None
    geral_url: str | None = None  # a pública, para o navegador
    geral_api_url: str | None = None  # a da rede interna, para o webhook

    @classmethod
    def from_env(cls) -> "Settings":
        secret = os.environ.get("SESSION_SECRET", "")
        invite = os.environ.get("INVITE_CODE", "")
        if len(secret) < 32 or not invite:
            raise RuntimeError("Defina SESSION_SECRET (32+ caracteres) e INVITE_CODE.")
        return cls(
            db_path=os.environ.get("DB_PATH", "data/hachibu.db"),
            session_secret=secret,
            invite_code=invite,
            app_tz=os.environ.get("APP_TZ", "America/Sao_Paulo"),
            cookie_secure=os.environ.get("COOKIE_SECURE", "true").lower() != "false",
            static_dir=os.environ.get("STATIC_DIR") or None,
            gemini_api_key=os.environ.get("GEMINI_API_KEY") or None,
            coach_modelo=os.environ.get("COACH_MODELO", "google_genai:gemini-3.6-flash"),
            coach_limite_diario=int(os.environ.get("COACH_LIMITE_DIARIO", "60")),
            vapid_private_key=os.environ.get("VAPID_PRIVATE_KEY") or None,
            vapid_public_key=os.environ.get("VAPID_PUBLIC_KEY") or None,
            vapid_subject=os.environ.get("VAPID_SUBJECT") or None,
            hachibu_secret=os.environ.get("HACHIBU_SECRET", "").strip() or None,
            geral_url=os.environ.get("GERAL_URL") or None,
            geral_api_url=os.environ.get("GERAL_API_URL") or None,
        )
