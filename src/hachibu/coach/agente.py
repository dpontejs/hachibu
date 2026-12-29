"""O coach: agente único (create_agent) com as tools do aluno, skills e aprovação humana.

A aprovação usa interrupt() dentro das tools que gravam planos e metas (ajustar_metas, propor_plano,
importar_plano, propor_exercicios, propor_ciclo, propor_semana, propor_ajuste_do_dia, propor_cardapio,
importar_cardapio, propor_treino_do_dia): a proposta é validada antes de pausar, e a conversa fica salva no
checkpointer até o aluno aprovar ou recusar, mesmo entre duas requisições.
"""

import logging
import sqlite3
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

from langchain.agents import create_agent
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.errors import GraphRecursionError
from langgraph.types import Command

from hachibu import geral
from hachibu.coach.prompts import bloco_do_aluno, sistema
from hachibu.coach.skills import catalogo_skills
from hachibu.coach.tools import criar_tools
from hachibu.config import Settings
from hachibu.db import connect
from hachibu.memorias import listar as listar_memorias
from hachibu.perfil import ler_perfil

MARCA_FOTO = (
    "\n\n[o aluno anexou um arquivo: foto de prato → analisar_foto_refeicao; tabela nutricional ou rótulo de "
    "produto → ler_rotulo_anexo; documento (dieta em PDF ou foto de um papel) → ler_documento_anexo]"
)
# Conversas antigas guardam o aviso de antes: some da tela do mesmo jeito.
MARCAS = (
    MARCA_FOTO,
    "\n\n[o aluno anexou um arquivo: foto de prato → analisar_foto_refeicao; documento (dieta em PDF ou "
    "foto de um papel) → ler_documento_anexo]",
    "\n\n[o aluno anexou uma foto: use analisar_foto_refeicao]",
)
# Teto de passos do grafo por mensagem (cada volta modelo → tools são 2 passos): limita o gasto da chave
# mesmo se o modelo entrar em laço. O padrão do create_agent é 9999.
LIMITE_PASSOS = 25
log = logging.getLogger("hachibu.coach")

DESISTENCIA = "Me enrolei com essa pergunta. Pode reformular de um jeito mais direto?"
# O modelo caiu depois da decisão: a frase diz o que de fato aconteceu, pelo resultado da ferramenta.
_CONTINUAR = " Não consegui responder agora: me mande uma mensagem para continuarmos."
SEM_RESPOSTA_RECUSA = "Registrei sua recusa, nada mudou." + _CONTINUAR
SEM_RESPOSTA_GRAVADO = "Gravei o que você aprovou." + _CONTINUAR
SEM_RESPOSTA_NAO_GRAVADO = (
    "Sua aprovação não foi gravada: a proposta não vale mais (o perfil ou o plano mudou)." + _CONTINUAR
)


def _sem_resposta(resultado: str) -> str:
    if resultado.startswith("recusado"):
        return SEM_RESPOSTA_RECUSA
    if resultado.startswith("aprovado e gravado"):
        return SEM_RESPOSTA_GRAVADO
    return SEM_RESPOSTA_NAO_GRAVADO  # "erro: ..." (revalidação) ou "aprovado, mas nada foi gravado"


class AprovacaoPendente(Exception):
    """Há uma proposta esperando aprovar/recusar: mensagem nova quebraria a conversa."""


@dataclass
class Mensagem:
    papel: str
    texto: str
    ferramentas: list[str] = field(default_factory=list)
    # A foto não é guardada (privacidade): o histórico só registra que havia uma.
    foto: bool = False


@dataclass
class Pendente:
    ferramenta: str
    args: dict
    descricao: str


@dataclass
class RespostaCoach:
    mensagens: list[Mensagem]
    pendente: Pendente | None


_savers: dict[str, SqliteSaver] = {}
_lock = threading.Lock()


def _checkpointer(settings: Settings) -> SqliteSaver:
    caminho = str(Path(settings.db_path).with_name("coach-checkpoints.db"))
    with _lock:
        if caminho not in _savers:
            _savers[caminho] = SqliteSaver(sqlite3.connect(caminho, check_same_thread=False))
        return _savers[caminho]


def _bloco_do_aluno(settings: Settings, user_id: int) -> str:
    """Lido a cada mensagem: o que o aluno contou em qualquer conversa vale em todas."""
    db = connect(settings.db_path)
    try:
        perfil = ler_perfil(db, user_id)
        return bloco_do_aluno(listar_memorias(db, user_id), perfil.condicoes_saude if perfil else None)
    finally:
        db.close()


def _anexo_lido(settings: Settings, thread_id: str) -> str | None:
    """O que o coach leu desde a última fala do aluno. Aprovar um card retoma a mesma mensagem com ferramentas
    novas: sem isto, o texto do anexo poderia virar registro sem o aluno conferir. Olha os pedidos do modelo,
    e não as respostas: a de uma ferramenta chamada junto com o card só entra no histórico depois da
    decisão."""
    estado = _checkpointer(settings).get({"configurable": {"thread_id": thread_id}})
    lido = None
    for m in (estado or {}).get("channel_values", {}).get("messages", []):
        if isinstance(m, HumanMessage):
            lido = None
        for c in getattr(m, "tool_calls", None) or []:
            lido = {"ler_documento_anexo": "documento", "ler_rotulo_anexo": "rotulo"}.get(c["name"], lido)
    return lido


def _agente(
    settings: Settings,
    modelo,
    user_id: int,
    agora: Callable[[], datetime],
    foto=None,
    lido: str | None = None,
):
    tools = criar_tools(
        settings.db_path,
        user_id,
        agora,
        foto=foto,
        visao=modelo,
        fuso=settings.app_tz,
        avisar_treino=geral.avisador(settings, user_id),
        lido=lido,
    )
    return create_agent(
        modelo,
        tools=tools,
        system_prompt=sistema(
            catalogo_skills(), agora(), _bloco_do_aluno(settings, user_id), fuso=settings.app_tz
        ),
        checkpointer=_checkpointer(settings),
    )


def _nome_ferramenta(chamada: dict) -> str:
    if chamada["name"] == "carregar_skill":
        return f"skill:{chamada['args'].get('nome', '?')}"
    return chamada["name"]


RECUSADO = "recusado pelo aluno, nada mudou. Motivo: "
SEM_MOTIVO = "sem motivo informado"


def _fala_da_decisao(resultado: str) -> str | None:
    """Resultado de uma ferramenta com card → a decisão do aluno, como fala dele (None se não é decisão)."""
    if resultado.startswith(RECUSADO):
        motivo = resultado.removeprefix(RECUSADO).strip()
        return "Recusei a proposta." if motivo in ("", SEM_MOTIVO) else f"Recusei: {motivo}"
    if resultado.startswith("aprovado"):  # "aprovado e gravado" ou "aprovado, mas nada foi gravado"
        return "Aprovei."
    return None


def montar_mensagens(historico: list) -> list[Mensagem]:
    """Conversa para a tela: falas do aluno e do coach, com as ferramentas usadas em cada resposta."""
    mensagens: list[Mensagem] = []
    usadas: list[str] = []
    for m in historico:
        if isinstance(m, HumanMessage):
            texto = m.text
            anexo = any(marca in texto for marca in MARCAS)
            for marca in MARCAS:
                texto = texto.replace(marca, "")
            mensagens.append(Mensagem("usuario", texto, foto=anexo))
            usadas = []
        elif isinstance(m, ToolMessage) and (fala := _fala_da_decisao(m.text)):
            # A decisão no card é uma fala do aluno: sem ela, o card some e o motivo não fica em lugar nenhum.
            mensagens.append(Mensagem("usuario", fala))
            usadas = []
        elif isinstance(m, AIMessage):
            usadas += [_nome_ferramenta(c) for c in m.tool_calls]
            if m.text.strip():
                mensagens.append(Mensagem("coach", m.text, usadas))
                usadas = []
    return mensagens


def _remendar_orfas(agente, config: dict, mensagens: list) -> None:
    """Responde tool calls que ficaram sem resposta (falha no meio de uma volta).

    O Gemini recusa uma conversa com function_call sem function_response: sem este remendo, a thread
    ficaria quebrada para sempre.
    """
    respondidas = {m.tool_call_id for m in mensagens if isinstance(m, ToolMessage)}
    orfas = [
        c for m in mensagens if isinstance(m, AIMessage) for c in m.tool_calls if c["id"] not in respondidas
    ]
    if orfas:
        remendos = [
            ToolMessage(
                content="erro: esta ferramenta não terminou por uma falha interna. Chame de novo se preciso.",
                tool_call_id=c["id"],
                name=c["name"],
            )
            for c in orfas
        ]
        agente.update_state(config, {"messages": remendos}, as_node="tools")


def responder(
    settings: Settings,
    modelo,
    user_id: int,
    thread_id: str,
    mensagem: str | None = None,
    foto: tuple[bytes, str] | None = None,
    decisao: dict | None = None,
    agora: Callable[[], datetime] | None = None,
    ao_passo: Callable[[str], None] | None = None,
) -> RespostaCoach:
    """`ao_passo` recebe o nome de cada ferramenta (ou `skill:x`) no momento em que o modelo a pede."""
    relogio = agora or (lambda: datetime.now(UTC))
    lido = _anexo_lido(settings, thread_id) if decisao is not None else None
    agente = _agente(settings, modelo, user_id, relogio, foto, lido)
    config = {"configurable": {"thread_id": thread_id}, "recursion_limit": LIMITE_PASSOS}
    estado = agente.get_state(config)
    if decisao is not None:
        if not estado.interrupts:
            raise AprovacaoPendente  # não deveria acontecer: a rota confere antes
        # Retoma pelo id da pausa: com duas propostas na mesma resposta, a outra vira o próximo card.
        # `visto` = o card que o aluno aprovou, para a ferramenta conferir se ainda é aquilo.
        pausa = estado.interrupts[0]
        entrada = Command(resume={pausa.id: decisao | {"visto": pausa.value["args"]}})
    else:
        if estado.interrupts:
            raise AprovacaoPendente
        _remendar_orfas(agente, config, estado.values.get("messages", []))
        entrada = {"messages": [HumanMessage((mensagem or "") + (MARCA_FOTO if foto else ""))]}
    try:
        # stream em vez de invoke: cada volta do nó "model" que pede ferramentas vira um passo visível.
        for atualizacao in agente.stream(entrada, config, stream_mode="updates"):
            for mensagem_ in (atualizacao.get("model") or {}).get("messages", []):
                for chamada in getattr(mensagem_, "tool_calls", None) or []:
                    if ao_passo:
                        ao_passo(_nome_ferramenta(chamada))
    except GraphRecursionError:
        historico_ = agente.get_state(config).values.get("messages", [])
        return RespostaCoach([*montar_mensagens(historico_), Mensagem("coach", DESISTENCIA)], None)
    except Exception:
        if decisao is None:
            raise
        depois = agente.get_state(config)
        if any(p.id == estado.interrupts[0].id for p in depois.interrupts):
            raise  # a decisão nem chegou a ser aplicada: o card continua e o aluno tenta de novo
        # A decisão foi aplicada e só a resposta do modelo falhou (ex.: 504 do Gemini). Sem isso, a rota
        # devolvia 503 e o card sumia na volta ("nada para decidir"), sem o aluno saber o que valeu.
        log.exception("coach falhou depois da decisão")
        pendente = Pendente(**depois.interrupts[0].value) if depois.interrupts else None
        historico_ = depois.values.get("messages", [])
        # O resultado da ferramenta retomada: o ToolMessage que não existia antes da decisão.
        antes = {m.id for m in estado.values.get("messages", [])}
        novos = [m for m in historico_ if isinstance(m, ToolMessage) and m.id not in antes]
        aviso = _sem_resposta(novos[-1].text if novos else "")
        return RespostaCoach([*montar_mensagens(historico_), Mensagem("coach", aviso)], pendente)
    # A proposta mostrada sai do estado salvo, a mesma fonte que a decisão usa para retomar: com duas pausas,
    # a ordem em resultado["__interrupt__"] pode diferir e o card não corresponderia à decisão.
    final = agente.get_state(config)
    pausas = final.interrupts
    pendente = Pendente(**pausas[0].value) if pausas else None
    return RespostaCoach(montar_mensagens(final.values.get("messages", [])), pendente)


def mensagens_da_thread(settings: Settings, thread_id: str) -> list[str]:
    """Textos das mensagens de ferramenta da thread (para auditoria e testes)."""
    estado = _checkpointer(settings).get({"configurable": {"thread_id": thread_id}})
    if estado is None:
        return []
    return [m.text for m in estado["channel_values"].get("messages", []) if isinstance(m, ToolMessage)]


def historico(settings: Settings, modelo, user_id: int, thread_id: str) -> RespostaCoach:
    """Conversa salva e proposta pendente, sem chamar o modelo."""
    agente = _agente(settings, modelo, user_id, lambda: datetime.now(UTC))
    estado = agente.get_state({"configurable": {"thread_id": thread_id}})
    pendente = Pendente(**estado.interrupts[0].value) if estado.interrupts else None
    return RespostaCoach(montar_mensagens(estado.values.get("messages", [])), pendente)


def primeira_fala(settings: Settings, thread_id: str) -> str | None:
    """Primeira fala do aluno na thread, lida direto do checkpointer (sem modelo). None se não há mensagem."""
    estado = _checkpointer(settings).get({"configurable": {"thread_id": thread_id}})
    falas = [
        m for m in (estado or {}).get("channel_values", {}).get("messages", []) if isinstance(m, HumanMessage)
    ]
    if not falas:
        return None
    texto = falas[0].text
    for marca in MARCAS:
        texto = texto.replace(marca, "")
    return texto
