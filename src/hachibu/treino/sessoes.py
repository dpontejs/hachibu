"""Registro da musculação: a sessão do dia, série a série, no estilo do Hevy.

Cada série é gravada quando o aluno a marca como feita: se o iPhone fechar o app no meio do treino, a sessão
continua de onde parou. A "última vez" de um exercício prefere o mesmo local (máquinas mudam de academia para
academia) e nunca conta a sessão em andamento.
"""

import sqlite3
from datetime import UTC, date, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from hachibu import geral
from hachibu.auth import UserId
from hachibu.db import Db
from hachibu.diario import _hoje
from hachibu.perfil import ler_perfil
from hachibu.treino.aerobico import apagar_registro, ocupado
from hachibu.treino.carga import assistido, sugerir
from hachibu.treino.ciclo import RIR_LEVE, ajustar, rir_na_troca, semana_do_ciclo
from hachibu.treino.exercicios import por_id, visivel
from hachibu.treino.modelos import DE_TRABALHO, ExercicioPlano, PlanoIn, TipoSerie
from hachibu.treino.repositorio import plano_ativo

router = APIRouter(prefix="/api")
Local = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]


class SessaoIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plano_dia: int | None = Field(default=None, ge=0, le=6)
    local: Local | None = None


class SerieIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ordem_exercicio: int = Field(ge=0, le=40)
    ordem: int = Field(ge=0, le=30)
    carga_kg: float | None = Field(default=None, ge=0, le=1000)  # vazio = peso do corpo
    reps: int = Field(ge=1, le=100)
    tipo: TipoSerie = "normal"


class LocalIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    local: Local | None = None


class ExercicioIn(ExercicioPlano):
    """Exercício acrescentado na sessão: a prescrição do plano, com padrões."""

    exercicio_id: str = Field(max_length=60)
    series: int = Field(default=3, ge=1, le=10)
    reps_min: int = Field(default=8, ge=1, le=30)
    reps_max: int = Field(default=12, ge=1, le=30)


class DescansoIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    descanso_s: int = Field(ge=15, le=600)


class TrocaIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    exercicio_id: str = Field(max_length=60)


class TirarSerieIn(BaseModel):
    """`planejadas` e `feitas` são o que o aluno via ao pedir: se já não é isso, o pedido é repetido."""

    model_config = ConfigDict(extra="forbid")
    ordem: int = Field(ge=0, le=30)
    planejadas: int
    feitas: list[int] = Field(max_length=40)


def _agora() -> str:
    return datetime.now(UTC).isoformat()


def _exercicio_valido(exercicio_id: str, user_id: int) -> None:
    if visivel(exercicio_id, user_id) is None:
        raise HTTPException(422, "exercicio_inexistente")


def _sessao(db, user_id: int, id_: int, escrita: bool = False):
    row = db.execute("SELECT * FROM sessoes WHERE id = ? AND user_id = ?", (id_, user_id)).fetchone()
    if row is None:
        raise HTTPException(404, "sessao_inexistente")
    if escrita and row["finalizada_em"] is not None:
        raise HTTPException(409, "sessao_finalizada")
    return row


def ultima_vez(
    db,
    user_id: int,
    exercicio_id: str,
    local: str | None,
    exceto: int | None = None,
    fora_da_leve: bool = False,
) -> dict | None:
    """Séries da última sessão com este exercício: do mesmo local, se houver; senão, de qualquer local.
    `fora_da_leve` pula as semanas leves do ciclo, em que a carga é menor de propósito."""
    sem_leve = (
        # Pela sessão, e não pelo exercício: o abdômen da semana leve não tem reserva marcada.
        f"AND NOT EXISTS (SELECT 1 FROM sessao_exercicios p WHERE p.sessao_id = s.id AND p.rir = {RIR_LEVE}) "
        if fora_da_leve
        else ""
    )

    def buscar(mesmo_local: bool):
        filtro = " AND lower(trim(s.local)) = lower(trim(?))" if mesmo_local else ""
        args: list = [user_id, exercicio_id, exceto or -1]
        if mesmo_local:
            args.append(local)
        return db.execute(
            "SELECT s.id, s.data, s.local FROM series x JOIN sessoes s ON s.id = x.sessao_id "
            "WHERE s.user_id = ? AND x.exercicio_id = ? AND s.id != ? AND s.finalizada_em IS NOT NULL "
            "AND x.tipo != 'aquecimento'"
            f"{filtro} {sem_leve}"
            "ORDER BY s.iniciada_em DESC LIMIT 1",
            args,
        ).fetchone()

    sessao = (buscar(True) if local else None) or buscar(False)
    if sessao is None:
        return None
    series = db.execute(
        "SELECT carga_kg, reps, tipo FROM series WHERE sessao_id = ? AND exercicio_id = ? "
        "ORDER BY ordem_exercicio, ordem",
        (sessao["id"], exercicio_id),
    ).fetchall()
    planejadas = db.execute(
        "SELECT SUM(series_planejadas) AS n FROM sessao_exercicios WHERE sessao_id = ? AND exercicio_id = ?",
        (sessao["id"], exercicio_id),
    ).fetchone()["n"]
    return {
        "data": sessao["data"],
        "local": sessao["local"],
        "planejadas": planejadas or 0,
        "series": [dict(r) for r in series],
    }


def _sugestao(db, user_id: int, sessao, e, ex, ultima: dict | None, leve: bool) -> dict | None:
    if ultima is None or assistido(ex) or sessao["finalizada_em"] is not None:
        return None
    referencia = ultima_vez(db, user_id, e["exercicio_id"], sessao["local"], sessao["id"], fora_da_leve=True)
    return sugerir(
        referencia,
        ultima,
        e["reps_max"],
        leve=leve,
        halter=bool(ex and "halter" in ex.nome.casefold()),
        hoje=date.fromisoformat(sessao["data"]),
        local=sessao["local"],
        series_hoje=e["series_planejadas"],
    )


def montar(db, user_id: int, sessao) -> dict:
    exercicios = []
    linhas = db.execute(
        "SELECT * FROM sessao_exercicios WHERE sessao_id = ? ORDER BY ordem", (sessao["id"],)
    ).fetchall()
    leve = any(e["rir"] == RIR_LEVE for e in linhas)
    for e in linhas:
        feitas = db.execute(
            "SELECT ordem, carga_kg, reps, tipo FROM series WHERE sessao_id = ? AND ordem_exercicio = ? "
            "ORDER BY ordem",
            (sessao["id"], e["ordem"]),
        ).fetchall()
        ex = por_id(e["exercicio_id"])
        ultima = ultima_vez(db, user_id, e["exercicio_id"], sessao["local"], exceto=sessao["id"])
        exercicios.append(
            {
                "ordem": e["ordem"],
                "exercicio_id": e["exercicio_id"],
                "nome": ex.nome if ex else e["exercicio_id"],
                "series_planejadas": e["series_planejadas"],
                "reps_min": e["reps_min"],
                "reps_max": e["reps_max"],
                "descanso_s": e["descanso_s"],
                "tecnica": e["tecnica"],
                "biset": bool(e["biset"]),
                "volta": e["volta"],
                "rir": e["rir"],
                "feitas": [dict(f) for f in feitas],
                "ultima": ultima,
                "sugestao": _sugestao(db, user_id, sessao, e, ex, ultima, leve),
            }
        )
    return {
        "id": sessao["id"],
        "data": sessao["data"],
        "nome": sessao["nome"],
        "plano_dia": sessao["plano_dia"],
        "local": sessao["local"],
        "iniciada_em": sessao["iniciada_em"],
        "finalizada_em": sessao["finalizada_em"],
        "exercicios": exercicios,
    }


def _inserir_exercicio(
    db, sessao_id: int, ordem: int, e: ExercicioPlano, volta: int = 0, rir: int | None = None
) -> None:
    db.execute(
        "INSERT INTO sessao_exercicios (sessao_id, ordem, exercicio_id, series_planejadas, reps_min, "
        "reps_max, descanso_s, tecnica, biset, volta, rir) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            sessao_id,
            ordem,
            e.exercicio_id,
            e.series,
            e.reps_min,
            e.reps_max,
            e.descanso_s,
            e.tecnica,
            e.biset,
            volta,
            rir,
        ),
    )


class SessaoJaAberta(Exception):
    """Já há uma musculação aberta: uma por vez."""


def abrir_sessao(db, user_id, data, nome, plano_id, plano_dia, local, exercicios) -> int:
    """Abre a sessão com uma cópia dos exercícios (do dia do plano ou de um ajuste do coach). Devolve o id."""
    db.execute("BEGIN IMMEDIATE")
    try:
        # Dentro da transação: dois "iniciar" ao mesmo tempo (rede instável na academia) não abrem duas.
        if db.execute(
            "SELECT 1 FROM sessoes WHERE user_id = ? AND tipo = 'musculacao' AND finalizada_em IS NULL",
            (user_id,),
        ).fetchone():
            raise SessaoJaAberta
        cur = db.execute(
            "INSERT INTO sessoes (user_id, tipo, data, nome, plano_id, plano_dia, local, iniciada_em) "
            "VALUES (?, 'musculacao', ?, ?, ?, ?, ?, ?)",
            (user_id, data, nome, plano_id, plano_dia, local, _agora()),
        )
        for ordem, e in enumerate(exercicios):
            _inserir_exercicio(
                db,
                cur.lastrowid,
                ordem,
                e,
                rir=getattr(e, "rir", None),  # só os do ciclo têm
            )
        db.execute("COMMIT")
    except sqlite3.IntegrityError:
        db.execute("ROLLBACK")
        raise SessaoJaAberta from None
    except BaseException:
        db.execute("ROLLBACK")
        raise
    return cur.lastrowid


def _da_semana(db, user_id: int, plano: PlanoIn, plano_dia: int) -> list[ExercicioPlano]:
    """Os exercícios do dia, com o ajuste do ciclo se houver um."""
    semana, perfil = semana_do_ciclo(db, user_id, plano), ler_perfil(db, user_id)
    if semana and perfil:
        return ajustar(plano, perfil, semana)[plano_dia]
    return plano.dias[plano_dia].exercicios


@router.post("/sessoes", status_code=201)
def iniciar(dados: SessaoIn, request: Request, user_id: UserId, db: Db) -> dict:
    """Começa a sessão do dia do plano (copia os exercícios) ou um treino livre (vazio)."""
    exercicios, nome, plano_id = [], "Treino livre", None
    if dados.plano_dia is not None:
        ativo = plano_ativo(db, user_id)
        if ativo is None:
            raise HTTPException(404, "plano_inexistente")
        meta, plano = ativo
        dia = plano.dias[dados.plano_dia]
        if not dia.exercicios:
            raise HTTPException(422, "dia_sem_musculacao")
        exercicios, nome, plano_id = _da_semana(db, user_id, plano, dados.plano_dia), dia.nome, meta["id"]
    data = _hoje(request)  # fuso do app (e o relógio de teste, quando há)
    try:
        sessao_id = abrir_sessao(db, user_id, data, nome, plano_id, dados.plano_dia, dados.local, exercicios)
    except SessaoJaAberta:
        raise HTTPException(409, "sessao_aberta") from None
    return montar(db, user_id, _sessao(db, user_id, sessao_id))


# ---------- treino feito e não registrado ----------

DIAS_PARA_TRAS = 7


class SerieFeitaIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    exercicio_id: str = Field(max_length=60)
    carga_kg: float | None = Field(default=None, ge=0, le=500)
    reps: int = Field(ge=1, le=100)


class SessaoPassadaIn(BaseModel):
    """'Ontem fiz o Superior A': a divisão do plano, a data e, se o aluno lembrar, as séries."""

    model_config = ConfigDict(extra="forbid")
    plano_dia: int = Field(ge=0, le=6)
    data: date
    series: list[SerieFeitaIn] = Field(default_factory=list, max_length=60)


class ErroRegistro(Exception):
    def __init__(self, status: int, mensagem: str):
        super().__init__(mensagem)
        self.status = status
        self.mensagem = mensagem


def registrar_passada(db, user_id: int, dados: SessaoPassadaIn, dia_de_hoje: date) -> dict:
    """Grava a sessão já finalizada. Sem séries fica "sem detalhes": anda a fila, fora da força."""
    if not dia_de_hoje - timedelta(days=DIAS_PARA_TRAS) <= dados.data <= dia_de_hoje:
        raise ErroRegistro(422, f"a data precisa ser de hoje até {DIAS_PARA_TRAS} dias atrás")
    ativo = plano_ativo(db, user_id)
    if ativo is None:
        raise ErroRegistro(404, "plano_inexistente")
    meta, plano = ativo
    dia = plano.dias[dados.plano_dia]
    if not dia.exercicios:
        raise ErroRegistro(422, f"{dia.nome} não é um dia de musculação no plano")
    ordem_de = {}
    for i, e in enumerate(dia.exercicios):
        ordem_de.setdefault(e.exercicio_id, i)
    fora = sorted({s.exercicio_id for s in dados.series if s.exercicio_id not in ordem_de})
    if fora:
        raise ErroRegistro(422, f"exercício fora do {dia.nome}: {', '.join(fora)}")
    # Hoje: a hora atual, para entrar na ordem certa da fila depois de um treino real de hoje. Outro dia:
    # meio-dia daquele dia (a ordem entre dias vem da data).
    if dados.data == dia_de_hoje:
        quando = _agora()
    else:
        quando = datetime(dados.data.year, dados.data.month, dados.data.day, 12, tzinfo=UTC).isoformat()
    try:
        db.execute("BEGIN IMMEDIATE")
    except sqlite3.OperationalError as e:
        raise ErroRegistro(503, "banco_ocupado") if "locked" in str(e) else e from None
    try:
        # A mesma regra da fila: sessão finalizada vazia não conta como feita, então não impede o registro.
        if db.execute(
            "SELECT 1 FROM sessoes s WHERE user_id = ? AND tipo = 'musculacao' AND data = ? "
            "AND plano_dia = ? AND finalizada_em IS NOT NULL "
            "AND (sem_detalhes = 1 OR EXISTS "
            f"(SELECT 1 FROM series WHERE sessao_id = s.id AND {DE_TRABALHO}))",
            (user_id, dados.data.isoformat(), dados.plano_dia),
        ).fetchone():
            raise ErroRegistro(409, f"{dia.nome} já está registrado em {dados.data.isoformat()}")
        if (
            dados.data == dia_de_hoje
            and db.execute(
                "SELECT 1 FROM sessoes WHERE user_id = ? AND tipo = 'musculacao' AND plano_dia = ? "
                "AND finalizada_em IS NULL",
                (user_id, dados.plano_dia),
            ).fetchone()
        ):
            raise ErroRegistro(409, f"{dia.nome} está aberto: finalize na tela de treino em vez de registrar")
        cur = db.execute(
            "INSERT INTO sessoes (user_id, tipo, data, nome, plano_id, plano_dia, iniciada_em, "
            "finalizada_em, sem_detalhes) VALUES (?, 'musculacao', ?, ?, ?, ?, ?, ?, ?)",
            (
                user_id,
                dados.data.isoformat(),
                dia.nome,
                meta["id"],
                dados.plano_dia,
                quando,
                quando,
                int(not dados.series),
            ),
        )
        # Com o ciclo, a semana leve também fica marcada aqui: a sugestão de carga não parte dela.
        for ordem, e in enumerate(_da_semana(db, user_id, plano, dados.plano_dia)):
            _inserir_exercicio(db, cur.lastrowid, ordem, e, rir=getattr(e, "rir", None))
        feitas: dict[int, int] = {}
        for serie in dados.series:
            ordem_ex = ordem_de[serie.exercicio_id]
            db.execute(
                "INSERT INTO series (sessao_id, ordem_exercicio, ordem, exercicio_id, carga_kg, reps, "
                "feita_em) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (
                    cur.lastrowid,
                    ordem_ex,
                    feitas.get(ordem_ex, 0),
                    serie.exercicio_id,
                    serie.carga_kg,
                    serie.reps,
                    quando,
                ),
            )
            feitas[ordem_ex] = feitas.get(ordem_ex, 0) + 1
        db.execute("COMMIT")
    except BaseException:
        db.execute("ROLLBACK")
        raise
    return {
        "sessao_id": cur.lastrowid,
        "nome": dia.nome,
        "data": dados.data.isoformat(),
        "sem_detalhes": not dados.series,
        "series": len(dados.series),
    }


@router.post("/sessoes/passada", status_code=201)
def rota_passada(dados: SessaoPassadaIn, request: Request, user_id: UserId, db: Db) -> dict:
    try:
        feito = registrar_passada(db, user_id, dados, date.fromisoformat(_hoje(request)))
    except ErroRegistro as e:
        raise HTTPException(e.status, e.mensagem) from None
    geral.avisar_treino(request.app.state.settings, user_id, feito["sessao_id"], feito["data"])
    return feito


@router.get("/sessoes/aberta")
def aberta(user_id: UserId, db: Db) -> dict:
    row = db.execute(
        "SELECT * FROM sessoes WHERE user_id = ? AND tipo = 'musculacao' AND finalizada_em IS NULL",
        (user_id,),
    ).fetchone()
    if row is None:
        raise HTTPException(404, "sem_sessao_aberta")
    return montar(db, user_id, row)


@router.get("/sessoes")
def historico(user_id: UserId, db: Db, de: str, ate: str) -> list[dict]:
    """Treinos feitos no período (musculação com o total de séries, corrida, cardio e atividade)."""
    rows = db.execute(
        "SELECT s.id, s.tipo, s.data, s.nome, s.plano_dia, s.local, s.duracao_min, s.distancia_km, "
        "s.esforco, s.modalidade, s.intensidade, s.sem_detalhes, COUNT(x.ordem) AS series FROM sessoes s "
        f"LEFT JOIN series x ON x.sessao_id = s.id AND x.{DE_TRABALHO} "
        "WHERE s.user_id = ? AND s.finalizada_em IS NOT NULL "
        "AND s.data BETWEEN ? AND ? GROUP BY s.id ORDER BY s.data, s.id",
        (user_id, de, ate),
    ).fetchall()
    return [dict(r) for r in rows]


@router.get("/sessoes/{id_}")
def obter(id_: int, user_id: UserId, db: Db) -> dict:
    return montar(db, user_id, _sessao(db, user_id, id_))


@router.post("/sessoes/{id_}/comecar")
def comecar(id_: int, user_id: UserId, db: Db) -> dict:
    """Sessão aberta pelo coach ao aprovar o treino do dia: o relógio conta de quando o aluno começa,
    não da aprovação. Com série marcada já começou, e nada muda."""
    _sessao(db, user_id, id_, escrita=True)
    db.execute(
        "UPDATE sessoes SET iniciada_em = ? WHERE id = ? "
        "AND NOT EXISTS (SELECT 1 FROM series WHERE sessao_id = ?)",
        (_agora(), id_, id_),
    )
    return montar(db, user_id, _sessao(db, user_id, id_))


@router.put("/sessoes/{id_}/series")
def marcar_serie(id_: int, dados: SerieIn, user_id: UserId, db: Db) -> dict:
    sessao = _sessao(db, user_id, id_, escrita=True)
    # Uma instrução só: o exercicio_id vem da mesma leitura da posição (uma troca no meio não o desalinha).
    cur = db.execute(
        "INSERT INTO series (sessao_id, ordem_exercicio, ordem, exercicio_id, carga_kg, reps, tipo, "
        "feita_em) SELECT sessao_id, ordem, ?, exercicio_id, ?, ?, ?, ? FROM sessao_exercicios "
        "WHERE sessao_id = ? AND ordem = ? "
        "ON CONFLICT(sessao_id, ordem_exercicio, ordem) DO UPDATE SET "
        "carga_kg = excluded.carga_kg, reps = excluded.reps, tipo = excluded.tipo, "
        "feita_em = excluded.feita_em",
        (dados.ordem, dados.carga_kg, dados.reps, dados.tipo, _agora(), id_, dados.ordem_exercicio),
    )
    if cur.rowcount == 0:
        raise HTTPException(404, "exercicio_inexistente_na_sessao")
    return montar(db, user_id, sessao)


@router.delete("/sessoes/{id_}/series/{ordem_exercicio}/{ordem}")
def desmarcar_serie(id_: int, ordem_exercicio: int, ordem: int, user_id: UserId, db: Db) -> dict:
    sessao = _sessao(db, user_id, id_, escrita=True)
    db.execute(
        "DELETE FROM series WHERE sessao_id = ? AND ordem_exercicio = ? AND ordem = ?",
        (id_, ordem_exercicio, ordem),
    )
    return montar(db, user_id, sessao)


@router.post("/sessoes/{id_}/exercicios/{ordem}/tirar-serie")
def tirar_serie(id_: int, ordem: int, dados: TirarSerieIn, user_id: UserId, db: Db) -> dict:
    """Tira uma linha do exercício só neste treino, com o ✓ dela se houver; as de baixo sobem. As linhas a
    mais ainda sem ✓ só existem na tela: nelas, aqui só sobem as de baixo."""
    db.execute("BEGIN IMMEDIATE")
    try:
        sessao = _sessao(db, user_id, id_, escrita=True)
        e = db.execute(
            "SELECT * FROM sessao_exercicios WHERE sessao_id = ? AND ordem = ?", (id_, ordem)
        ).fetchone()
        if e is None:
            raise HTTPException(404, "exercicio_inexistente_na_sessao")
        feitas = [
            r["ordem"]
            for r in db.execute(
                "SELECT ordem FROM series WHERE sessao_id = ? AND ordem_exercicio = ? ORDER BY ordem",
                (id_, ordem),
            )
        ]
        # A resposta de antes se perdeu e o aluno tocou de novo: tirar outra seria tirar duas.
        if (e["series_planejadas"], feitas) == (dados.planejadas, sorted(dados.feitas)):
            da_tecnica = e["tecnica"] in (
                "drop_set",
                "rest_pause",
            )  # tem uma linha própria, depois das outras
            if dados.ordem < e["series_planejadas"] > 1:
                db.execute(
                    "UPDATE sessao_exercicios SET series_planejadas = series_planejadas - 1 "
                    "WHERE sessao_id = ? AND ordem = ?",
                    (id_, ordem),
                )
            elif da_tecnica and dados.ordem <= e["series_planejadas"]:
                db.execute(
                    "UPDATE sessao_exercicios SET tecnica = NULL WHERE sessao_id = ? AND ordem = ?",
                    (id_, ordem),
                )
            alvo = (id_, ordem, dados.ordem)
            db.execute("DELETE FROM series WHERE sessao_id = ? AND ordem_exercicio = ? AND ordem = ?", alvo)
            # Em dois passos (negativo e de volta), como em _dividir: somar direto colidiria com a chave.
            db.execute(
                "UPDATE series SET ordem = -ordem WHERE sessao_id = ? AND ordem_exercicio = ? AND ordem > ?",
                alvo,
            )
            db.execute(
                "UPDATE series SET ordem = -ordem - 1 "
                "WHERE sessao_id = ? AND ordem_exercicio = ? AND ordem < 0",
                (id_, ordem),
            )
            # Subiu para o começo: a queda não tem mais o que continuar, e conta como a série que foi.
            db.execute(
                "UPDATE series SET tipo = 'normal' WHERE sessao_id = ? AND ordem_exercicio = ? AND ordem = 0 "
                "AND tipo IN ('drop', 'rest_pause')",
                (id_, ordem),
            )
        db.execute("COMMIT")
    except BaseException:
        db.execute("ROLLBACK")
        raise
    return montar(db, user_id, sessao)


@router.patch("/sessoes/{id_}")
def mudar_local(id_: int, dados: LocalIn, user_id: UserId, db: Db) -> dict:
    _sessao(db, user_id, id_, escrita=True)
    db.execute("UPDATE sessoes SET local = ? WHERE id = ?", (dados.local, id_))
    return montar(db, user_id, _sessao(db, user_id, id_))


@router.post("/sessoes/{id_}/exercicios")
def acrescentar_exercicio(id_: int, dados: ExercicioIn, user_id: UserId, db: Db) -> dict:
    sessao = _sessao(db, user_id, id_, escrita=True)
    _exercicio_valido(dados.exercicio_id, user_id)
    db.execute("BEGIN IMMEDIATE")
    try:
        proxima = db.execute(
            "SELECT COALESCE(MAX(ordem) + 1, 0) AS n FROM sessao_exercicios WHERE sessao_id = ?", (id_,)
        ).fetchone()["n"]
        if proxima > 40:
            raise HTTPException(422, "exercicios_demais")
        _inserir_exercicio(db, id_, proxima, dados)
        db.execute("COMMIT")
    except BaseException:
        db.execute("ROLLBACK")
        raise
    return montar(db, user_id, sessao)


@router.put("/sessoes/{id_}/exercicios/{ordem}")
def trocar_exercicio(id_: int, ordem: int, dados: TrocaIn, user_id: UserId, db: Db) -> dict:
    """Troca só neste dia: o plano não muda (para mudar o plano, é com o coach). Séries já feitas não se
    perdem: com elas, o novo exercício entra abaixo do antigo. Repetir a mesma troca não muda nada."""
    _exercicio_valido(dados.exercicio_id, user_id)
    # Tudo numa transação: entre ler e escrever, uma série marcada ou um "finalizar" não pode entrar.
    db.execute("BEGIN IMMEDIATE")
    try:
        sessao = _sessao(db, user_id, id_, escrita=True)
        atual = db.execute(
            "SELECT * FROM sessao_exercicios WHERE sessao_id = ? AND ordem = ?", (id_, ordem)
        ).fetchone()
        if atual is None:
            raise HTTPException(404, "exercicio_inexistente_na_sessao")
        feitas = db.execute(
            "SELECT COUNT(*) AS n, COALESCE(MAX(ordem) + 1, 0) AS ate FROM series "
            "WHERE sessao_id = ? AND ordem_exercicio = ?",
            (id_, ordem),
        ).fetchone()
        seguinte = db.execute(
            "SELECT exercicio_id FROM sessao_exercicios WHERE sessao_id = ? AND ordem = ?", (id_, ordem + 1)
        ).fetchone()
        ja_trocado = (
            feitas["n"]
            and seguinte is not None
            and seguinte["exercicio_id"] == dados.exercicio_id
            and atual["series_planejadas"] == feitas["ate"]
        )
        if atual["exercicio_id"] == dados.exercicio_id or ja_trocado:
            pass  # o mesmo exercício, ou a mesma troca repetida (clique duplo, retry): nada muda
        elif feitas["n"] == 0:
            db.execute(
                "UPDATE sessao_exercicios SET exercicio_id = ?, rir = ? WHERE sessao_id = ? AND ordem = ?",
                (dados.exercicio_id, rir_na_troca(dados.exercicio_id, atual["rir"]), id_, ordem),
            )
        else:
            _dividir(db, id_, ordem, atual, feitas["ate"], dados.exercicio_id)
        db.execute("COMMIT")
    except BaseException:
        db.execute("ROLLBACK")
        raise
    return montar(db, user_id, sessao)


@router.patch("/sessoes/{id_}/exercicios/{ordem}")
def mudar_descanso(id_: int, ordem: int, dados: DescansoIn, user_id: UserId, db: Db) -> dict:
    """Descanso deste exercício só nesta sessão: o plano não muda."""
    sessao = _sessao(db, user_id, id_, escrita=True)
    cur = db.execute(
        "UPDATE sessao_exercicios SET descanso_s = ? WHERE sessao_id = ? AND ordem = ?",
        (dados.descanso_s, id_, ordem),
    )
    if cur.rowcount == 0:
        raise HTTPException(404, "exercicio_inexistente_na_sessao")
    return montar(db, user_id, sessao)


def _dividir(db, id_: int, ordem: int, atual, ate: int, novo: str) -> None:
    """Já havia séries feitas: elas foram de verdade e ficam no exercício antigo (com o histórico de carga
    dele). O novo entra logo abaixo com as séries que faltam; os seguintes descem uma posição."""
    total = db.execute("SELECT COUNT(*) AS n FROM sessao_exercicios WHERE sessao_id = ?", (id_,)).fetchone()[
        "n"
    ]
    if total > 40:
        raise HTTPException(422, "exercicios_demais")
    # No biset, os dois ficam no grupo, e o novo entra na volta em que o antigo
    # parou (a queda não é uma volta).
    voltas = db.execute(
        "SELECT COUNT(*) AS n FROM series WHERE sessao_id = ? AND ordem_exercicio = ? "
        "AND tipo NOT IN ('drop', 'rest_pause')",
        (id_, ordem),
    ).fetchone()["n"]
    anterior = db.execute(
        "SELECT biset FROM sessao_exercicios WHERE sessao_id = ? AND ordem = ?", (id_, ordem - 1)
    ).fetchone()
    no_biset = bool(atual["biset"] or (anterior and anterior["biset"]))
    # Em dois passos (negativo e de volta): somar 1 direto colidiria com a chave (sessao_id, ordem).
    for tabela, coluna in (("sessao_exercicios", "ordem"), ("series", "ordem_exercicio")):
        db.execute(
            f"UPDATE {tabela} SET {coluna} = -({coluna} + 1) WHERE sessao_id = ? AND {coluna} > ?",
            (id_, ordem),
        )
        db.execute(f"UPDATE {tabela} SET {coluna} = -{coluna} WHERE sessao_id = ? AND {coluna} < 0", (id_,))
    # Até a última série feita (com lacuna, a posição dela continua valendo).
    db.execute(
        "UPDATE sessao_exercicios SET series_planejadas = ?, tecnica = NULL, biset = ? "
        "WHERE sessao_id = ? AND ordem = ?",
        (ate, no_biset, id_, ordem),
    )
    restantes = max(atual["series_planejadas"] - ate, 1)
    _inserir_exercicio(
        db,
        id_,
        ordem + 1,
        ExercicioIn(
            exercicio_id=novo,
            series=min(restantes, 10),
            reps_min=atual["reps_min"],
            reps_max=atual["reps_max"],
            descanso_s=atual["descanso_s"],
            tecnica=atual["tecnica"],
            biset=atual["biset"],
        ),
        volta=atual["volta"] + voltas if no_biset else 0,
        rir=rir_na_troca(novo, atual["rir"]),
    )


@router.post("/sessoes/{id_}/finalizar")
def finalizar(id_: int, request: Request, user_id: UserId, db: Db) -> dict:
    sessao = _sessao(db, user_id, id_, escrita=True)
    fim = datetime.now(UTC)
    db.execute("UPDATE sessoes SET finalizada_em = ? WHERE id = ?", (fim.isoformat(), id_))
    totais = db.execute(
        # Aquecimento não é volume; a queda do drop e o rest-pause são carga movida, mas não uma série a mais.
        f"SELECT COALESCE(SUM({DE_TRABALHO}), 0) AS series, "
        "COALESCE(SUM(COALESCE(carga_kg, 0) * reps), 0) AS volume FROM series "
        "WHERE sessao_id = ? AND tipo != 'aquecimento'",
        (id_,),
    ).fetchone()
    if totais["series"]:  # sessão vazia não é treino (o mesmo critério da fila)
        geral.avisar_treino(request.app.state.settings, user_id, id_, sessao["data"])
    duracao = (fim - datetime.fromisoformat(sessao["iniciada_em"])).total_seconds() / 60
    return {
        "duracao_min": round(duracao),
        "series": totais["series"],
        "volume_kg": round(totais["volume"], 1),
    }


@router.delete("/sessoes/{id_}", status_code=204)
def descartar(id_: int, user_id: UserId, db: Db) -> Response:
    """Musculação: a sessão aberta, ou a registrada depois "sem detalhes" (desfazer um registro errado).
    Corrida, cardio e atividade (registrados já feitos) também podem ser apagados."""
    row = _sessao(db, user_id, id_)
    if row["tipo"] == "musculacao" and row["finalizada_em"] is not None and row["sem_detalhes"]:
        db.execute("DELETE FROM sessoes WHERE id = ?", (id_,))
        return Response(status_code=204)
    if row["tipo"] in ("corrida", "cardio", "atividade"):
        try:
            apagar_registro(db, user_id, row)
        except sqlite3.OperationalError as e:
            raise ocupado(e) from None
        return Response(status_code=204)
    _sessao(db, user_id, id_, escrita=True)
    db.execute("DELETE FROM sessoes WHERE id = ?", (id_,))
    return Response(status_code=204)


@router.get("/exercicios/{exercicio_id}/ultima")
def ultima(exercicio_id: str, user_id: UserId, db: Db, local: str | None = None) -> dict | None:
    return ultima_vez(db, user_id, exercicio_id, local)


@router.get("/locais")
def locais(user_id: UserId, db: Db) -> list[str]:
    """Locais já usados, os mais recentes primeiro (sugestões no campo de local)."""
    rows = db.execute(
        "SELECT local, MAX(iniciada_em) AS ultimo FROM sessoes WHERE user_id = ? AND local IS NOT NULL "
        "GROUP BY local ORDER BY ultimo DESC",
        (user_id,),
    ).fetchall()
    return [r["local"] for r in rows]
