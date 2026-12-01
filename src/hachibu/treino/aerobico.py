"""Registro da corrida e do cardio, e o avanço da progressão da corrida iniciante.

Corrida e cardio são registrados de uma vez, já feitos: tempo, esforço e (opcional) distância. A progressão
conta corridas, não semanas do calendário: a cada 3 corridas, se 2 ou mais tiverem esforço 9 ou 10, a semana
se repete; senão, avança. O avanço não cria versão do plano (a tabela já foi desenhada para progredir com
segurança). Qualquer corrida registrada conta, pela tela ou pelo coach.
"""

import sqlite3
from datetime import UTC, date, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from hachibu.auth import UserId
from hachibu.db import Db
from hachibu.diario import _hoje as data_de_hoje  # o mesmo relógio do diário (fuso do app)
from hachibu.treino.modelos import Modalidade
from hachibu.treino.progressao import PROGRESSAO_INICIANTE
from hachibu.treino.repositorio import plano_ativo
from hachibu.treino.repositorio import tem_progressao as plano_tem_progressao

router = APIRouter(prefix="/api")

GRUPO = 3
ESFORCO_NO_LIMITE = 9
SEMANA_CONCLUIDA = len(PROGRESSAO_INICIANTE) + 1
DIAS_PARA_TRAS = 7
NOMES_CARDIO = {
    "bicicleta": "Bicicleta",
    "eliptico": "Elíptico",
    "caminhada": "Caminhada",
    "escada": "Escada",
    "remo": "Remo",
}


class DataInvalida(ValueError):
    pass


class CorridaIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    duracao_min: float = Field(ge=1, le=300)
    esforco: int = Field(ge=1, le=10)
    distancia_km: float | None = Field(default=None, gt=0, le=100)
    plano_dia: int | None = Field(default=None, ge=0, le=6)
    data: date | None = None


class CardioIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    modalidade: Modalidade
    duracao_min: float = Field(ge=1, le=300)
    plano_dia: int | None = Field(default=None, ge=0, le=6)
    data: date | None = None


class AtividadeIn(BaseModel):
    """Outra modalidade feita (jiu-jitsu, futebol, natação...): o mesmo texto livre do plano."""

    # Espaços saem antes de validar: "   " não vira um nome vazio.
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    nome: str = Field(min_length=2, max_length=30)
    duracao_min: float = Field(ge=1, le=300)  # o mesmo limite da corrida e do cardio (e da mensagem do coach)
    intensidade: Literal["leve", "moderada", "intensa"]
    plano_dia: int | None = Field(default=None, ge=0, le=6)
    data: date | None = None


def _data(valor: date | None, hoje: date) -> str:
    """Hoje ou até 7 dias antes (esqueci de registrar ontem). Até 1 dia à frente de Brasília: o aparelho
    manda a data dele, e um aparelho em outro fuso pode estar em outro dia."""
    if valor is None:
        return hoje.isoformat()
    if valor > hoje + timedelta(days=1) or valor < hoje - timedelta(days=DIAS_PARA_TRAS):
        raise DataInvalida(f"a data precisa ser de hoje ou de até {DIAS_PARA_TRAS} dias atrás")
    return valor.isoformat()


def _dia_do_plano(db, user_id: int, plano_dia: int | None, tipo: str) -> int | None:
    """O registro só marca o dia do plano se aquele dia tem esse treino (corrida, cardio ou atividade).
    Fora disso vale como registro livre: senão uma corrida num dia de academia marcaria o dia como feito."""
    if plano_dia is None:
        return None
    ativo = plano_ativo(db, user_id)
    if ativo is None:
        return None
    dia = ativo[1].dias[plano_dia]
    return plano_dia if getattr(dia, tipo) is not None else None


def tem_progressao(db, user_id: int) -> bool:
    ativo = plano_ativo(db, user_id)
    return plano_tem_progressao(ativo[1] if ativo else None)


def estado_progressao(db, user_id: int) -> dict:
    row = db.execute(
        "SELECT semana, sessoes_desde FROM progressao_corrida WHERE user_id = ?", (user_id,)
    ).fetchone()
    semana, desde = (row["semana"], row["sessoes_desde"]) if row else (1, 0)
    concluida = semana >= SEMANA_CONCLUIDA
    return {"semana": semana, "faltam": 0 if concluida else GRUPO - desde, "concluida": concluida}


def registro(row) -> dict:
    campos = (
        "id",
        "tipo",
        "data",
        "nome",
        "plano_dia",
        "duracao_min",
        "distancia_km",
        "esforco",
        "modalidade",
        "intensidade",
        "iniciada_em",
        "finalizada_em",
    )
    return {c: row[c] for c in campos}


def _inserir(db, user_id: int, tipo: str, nome: str, data: str, plano_dia, **colunas) -> int:
    agora = datetime.now(UTC).isoformat()
    nomes = ", ".join(colunas)
    marcas = ", ".join("?" for _ in colunas)
    cur = db.execute(
        f"INSERT INTO sessoes (user_id, tipo, data, nome, plano_dia, iniciada_em, finalizada_em, {nomes}) "
        f"VALUES (?, ?, ?, ?, ?, ?, ?, {marcas})",
        (user_id, tipo, data, nome, plano_dia, agora, agora, *colunas.values()),
    )
    return cur.lastrowid


def _avaliar(db, user_id: int, semana: int) -> tuple[int, str]:
    """Fecha o grupo de 3 corridas: repete a semana ou avança."""
    esforcos = [
        r["esforco"]
        for r in db.execute(
            "SELECT esforco FROM sessoes WHERE user_id = ? AND tipo = 'corrida' "
            "AND semana_progressao IS NOT NULL ORDER BY id DESC LIMIT ?",
            (user_id, GRUPO),
        )
    ]
    if sum(e >= ESFORCO_NO_LIMITE for e in esforcos) >= 2:
        return semana, "repetiu"
    semana += 1
    return semana, "concluiu" if semana == SEMANA_CONCLUIDA else "avancou"


def registrar_corrida(db, user_id: int, hoje: date, dados: CorridaIn) -> dict:
    data = _data(dados.data, hoje)
    conta = tem_progressao(db, user_id)
    db.execute("BEGIN IMMEDIATE")
    try:
        # Dentro da transação: duas corridas enviadas juntas (rede instável) contam as duas, uma por vez.
        progressao = None
        semana_progressao = None
        if conta:
            db.execute(
                "INSERT INTO progressao_corrida (user_id) VALUES (?) ON CONFLICT(user_id) DO NOTHING",
                (user_id,),
            )
            estado = estado_progressao(db, user_id)
            if not estado["concluida"]:
                semana_progressao = estado["semana"]
        id_ = _inserir(
            db,
            user_id,
            "corrida",
            "Corrida",
            data,
            _dia_do_plano(db, user_id, dados.plano_dia, "corrida"),
            duracao_min=dados.duracao_min,
            distancia_km=dados.distancia_km,
            esforco=dados.esforco,
            semana_progressao=semana_progressao,
        )
        if conta:
            progressao = {"semana": estado["semana"], "evento": None, "faltam": estado["faltam"]}
            if semana_progressao is not None:
                desde = GRUPO - estado["faltam"] + 1
                semana, evento = estado["semana"], None
                if desde == GRUPO:
                    semana, evento = _avaliar(db, user_id, semana)
                    desde = 0
                db.execute(
                    "UPDATE progressao_corrida SET semana = ?, sessoes_desde = ? WHERE user_id = ?",
                    (semana, desde, user_id),
                )
                faltam = 0 if semana >= SEMANA_CONCLUIDA else GRUPO - desde
                progressao = {"semana": semana, "evento": evento, "faltam": faltam}
        db.execute("COMMIT")
    except BaseException:
        db.execute("ROLLBACK")
        raise
    row = db.execute("SELECT * FROM sessoes WHERE id = ?", (id_,)).fetchone()
    return {"sessao": registro(row), "progressao": progressao}


def registrar_cardio(db, user_id: int, hoje: date, dados: CardioIn) -> dict:
    data = _data(dados.data, hoje)
    id_ = _inserir(
        db,
        user_id,
        "cardio",
        NOMES_CARDIO[dados.modalidade],
        data,
        _dia_do_plano(db, user_id, dados.plano_dia, "cardio"),
        duracao_min=dados.duracao_min,
        modalidade=dados.modalidade,
    )
    row = db.execute("SELECT * FROM sessoes WHERE id = ?", (id_,)).fetchone()
    return {"sessao": registro(row)}


def registrar_atividade(db, user_id: int, hoje: date, dados: AtividadeIn) -> dict:
    data = _data(dados.data, hoje)
    id_ = _inserir(
        db,
        user_id,
        "atividade",
        dados.nome,
        data,
        _dia_do_plano(db, user_id, dados.plano_dia, "atividade"),
        duracao_min=dados.duracao_min,
        intensidade=dados.intensidade,
    )
    row = db.execute("SELECT * FROM sessoes WHERE id = ?", (id_,)).fetchone()
    return {"sessao": registro(row)}


def apagar_registro(db, user_id: int, row) -> None:
    """Apaga uma corrida, um cardio ou uma atividade. Corrida do grupo ainda aberto sai da contagem; de um
    grupo já avaliado, sai só do histórico (a semana decidida não volta atrás)."""
    db.execute("BEGIN IMMEDIATE")
    try:
        if row["tipo"] == "corrida" and row["semana_progressao"] is not None:
            desde = db.execute(
                "SELECT sessoes_desde FROM progressao_corrida WHERE user_id = ?", (user_id,)
            ).fetchone()
            desde = desde["sessoes_desde"] if desde else 0
            abertas = {
                r["id"]
                for r in db.execute(
                    "SELECT id FROM sessoes WHERE user_id = ? AND tipo = 'corrida' "
                    "AND semana_progressao IS NOT NULL ORDER BY id DESC LIMIT ?",
                    (user_id, desde),
                )
            }
            if row["id"] in abertas:
                db.execute(
                    "UPDATE progressao_corrida SET sessoes_desde = sessoes_desde - 1 WHERE user_id = ?",
                    (user_id,),
                )
        db.execute("DELETE FROM sessoes WHERE id = ?", (row["id"],))
        db.execute("COMMIT")
    except BaseException:
        db.execute("ROLLBACK")
        raise


def _hoje(request: Request) -> date:
    return date.fromisoformat(data_de_hoje(request))


def _rota(funcao, db, user_id: int, request: Request, dados) -> dict:
    try:
        return funcao(db, user_id, _hoje(request), dados)
    except DataInvalida:
        raise HTTPException(422, "data_invalida") from None
    except sqlite3.OperationalError as e:
        raise ocupado(e) from None


def ocupado(e: sqlite3.OperationalError) -> Exception:
    """Banco travado por outra escrita vira 503 (tente de novo); outro erro de SQL é bug e sobe como é."""
    return HTTPException(503, "banco_ocupado") if "locked" in str(e) else e


@router.post("/corridas", status_code=201)
def post_corrida(dados: CorridaIn, request: Request, user_id: UserId, db: Db) -> dict:
    return _rota(registrar_corrida, db, user_id, request, dados)


@router.post("/cardios", status_code=201)
def post_cardio(dados: CardioIn, request: Request, user_id: UserId, db: Db) -> dict:
    return _rota(registrar_cardio, db, user_id, request, dados)


@router.post("/atividades", status_code=201)
def post_atividade(dados: AtividadeIn, request: Request, user_id: UserId, db: Db) -> dict:
    return _rota(registrar_atividade, db, user_id, request, dados)
