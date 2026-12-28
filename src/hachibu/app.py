"""Fábrica da aplicação FastAPI."""

import logging
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse

from hachibu import (
    alimentos,
    auth,
    cardapio,
    compras,
    diario,
    exportar,
    gasto_real,
    geral,
    lembretes,
    memorias,
    perfil,
    peso,
    progresso,
    push,
    suplementos,
)
from hachibu.coach import rotas as coach_rotas
from hachibu.config import Settings
from hachibu.db import connect, migrate
from hachibu.treino import aerobico as treino_aerobico
from hachibu.treino import ciclismo as treino_ciclismo
from hachibu.treino import ciclo as treino_ciclo
from hachibu.treino import meus_exercicios
from hachibu.treino import rotas as treino_rotas
from hachibu.treino import sessoes as treino_sessoes
from hachibu.treino import zonas as treino_zonas


def create_app(settings: Settings) -> FastAPI:
    app = FastAPI(title="Hachibu")
    app.state.settings = settings
    conn = connect(settings.db_path)
    migrate(conn)
    alimentos.carregar_taco(conn)
    alimentos.carregar_extras(conn)
    meus_exercicios.carregar(conn)
    conn.close()
    app.state.login_limiter = auth.LoginLimiter()
    app.state.signup_limiter = auth.LoginLimiter(max_global=20)
    app.include_router(auth.router)
    app.include_router(perfil.router)
    app.include_router(diario.router)
    app.include_router(alimentos.router)
    app.include_router(meus_exercicios.router)
    app.include_router(treino_ciclo.router)
    app.include_router(coach_rotas.router)
    app.include_router(memorias.router)
    app.include_router(treino_rotas.router)
    app.include_router(treino_sessoes.router)
    app.include_router(treino_aerobico.router)
    app.include_router(peso.router)
    app.include_router(gasto_real.router)
    app.include_router(progresso.router)
    app.include_router(cardapio.router)
    app.include_router(compras.router)
    app.include_router(push.router)
    app.include_router(exportar.router)
    app.include_router(treino_zonas.router)
    app.include_router(treino_ciclismo.router)
    app.include_router(suplementos.router)
    app.include_router(geral.router)
    s = settings
    ligado = s.vapid_private_key and s.vapid_public_key and s.vapid_subject
    app.state.enviar_push = push.criar_envio(s.vapid_private_key, s.vapid_subject) if ligado else None
    app.state.agendador = push.Agendador(settings.db_path, lambda: app.state.enviar_push)
    # Lembrete dos suplementos: só com o push configurado (em teste e em dev sem chaves, não sobe).
    if app.state.enviar_push is not None:
        laco = lembretes.LacoDeLembretes(settings.db_path, settings.app_tz, app.state.enviar_push)
        app.router.on_startup.append(laco.iniciar)
        app.router.on_shutdown.append(laco.parar)
    app.state.modelo_coach = _modelo_coach(settings)

    @app.get("/healthz")
    def healthz() -> dict:
        return {"ok": True}

    if settings.static_dir:
        _servir_spa(app, Path(settings.static_dir).resolve())
    return app


def _modelo_coach(settings: Settings):
    """Gemini do coach; sem chave, o coach responde 503 e o resto do app funciona."""
    if not settings.gemini_api_key:
        return None
    from langchain.chat_models import init_chat_model

    # O Gemini 3.x usa amostragem fixa e ignora temperature; por isso não passamos.
    # Sem timeout, o cliente espera para sempre e repete 6 vezes: segura threads e a tela fica "pensando".
    # O timeout também é o prazo do lado do Gemini: com 30 s, reescrever o plano inteiro dava 504. Uma
    # tentativa só (max_retries conta tentativas), para a decisão caber nos ~60 s sem resposta do iPhone;
    # se o modelo cair depois de uma decisão, o coach avisa em vez de travar o card.
    return init_chat_model(settings.coach_modelo, api_key=settings.gemini_api_key, timeout=55, max_retries=1)


def _servir_spa(app: FastAPI, dist: Path) -> None:
    """Serve o build do React; rotas desconhecidas fora de /api devolvem o index.html (React Router)."""
    index = dist / "index.html"

    @app.get("/{caminho:path}", include_in_schema=False)
    def spa(caminho: str) -> FileResponse:
        if caminho == "api" or caminho.startswith("api/"):
            raise HTTPException(404, "Not Found")
        arquivo = (dist / caminho).resolve()
        if caminho and arquivo.is_file() and arquivo.is_relative_to(dist):
            # Os assets têm hash no nome: podem ficar em cache para sempre.
            imutavel = caminho.startswith("assets/")
            cache = "public, max-age=31536000, immutable" if imutavel else "no-cache"
            return FileResponse(arquivo, headers={"Cache-Control": cache})
        if caminho.startswith("assets/"):
            # Asset de um build antigo: 404, nunca o index.html (o navegador recusaria o módulo e o app
            # ficaria em branco).
            raise HTTPException(404, "Not Found")
        # O index sempre revalida, para um deploy novo chegar a quem está com o app aberto.
        return FileResponse(index, headers={"Cache-Control": "no-cache"})


def from_env() -> FastAPI:
    """Entrada de produção: liga o log INFO do app (o do uvicorn não cobre os loggers `hachibu.*`)."""
    raiz = logging.getLogger("hachibu")
    if not raiz.handlers:
        manipulador = logging.StreamHandler()
        manipulador.setFormatter(logging.Formatter("%(levelname)s:     %(name)s %(message)s"))
        raiz.addHandler(manipulador)
    raiz.setLevel(logging.INFO)
    return create_app(Settings.from_env())
