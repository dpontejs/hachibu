"""Lembretes por push: no horário de cada dose de suplemento e, de hora em hora, da água atrasada.

Um laço dentro do próprio app acorda a cada minuto e lembra as doses cujo horário caiu nos últimos
JANELA_MIN minutos, ainda não tomadas nem lembradas (in-process scheduler: o app roda num processo só). A
janela tolera o laço atrasar; o lembrete é reservado no banco antes do envio (`suplementos_lembrados`), então
não se repete, nem depois de reiniciar. Se o app estiver fora do ar durante toda a janela, aquele lembrete
se perde (o check no Hoje continua lá).
"""

import json
import logging
import threading
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from hachibu.db import connect
from hachibu.push import Enviar, inscricoes

log = logging.getLogger("hachibu.lembretes")

JANELA_MIN = 5
TITULO = "Hora do suplemento"


def lembrar_suplementos(db_path: str, fuso: str, agora: datetime, enviar: Enviar) -> int:
    """Uma volta do laço: envia os lembretes devidos e devolve quantos foram enviados."""
    local = agora.astimezone(ZoneInfo(fuso))
    dia = local.date().isoformat()
    janela = {(local - timedelta(minutes=m)).strftime("%H:%M") for m in range(JANELA_MIN + 1)}
    db = connect(db_path)
    enviados = 0
    try:
        for s in db.execute("SELECT id, user_id, nome, dose, horarios FROM suplementos WHERE ativo = 1"):
            for horario in sorted(set(json.loads(s["horarios"])) & janela):
                destinos = inscricoes(db, s["user_id"])
                if (
                    not destinos
                    or db.execute(
                        "SELECT 1 FROM suplementos_tomados "
                        "WHERE suplemento_id = ? AND data = ? AND horario = ?",
                        (s["id"], dia, horario),
                    ).fetchone()
                ):
                    continue
                # Reserva antes de enviar: duas voltas (ou dois processos) nunca mandam o mesmo lembrete.
                if not db.execute(
                    "INSERT INTO suplementos_lembrados (suplemento_id, data, horario) VALUES (?, ?, ?) "
                    "ON CONFLICT DO NOTHING RETURNING 1",
                    (s["id"], dia, horario),
                ).fetchone():
                    continue
                dados = json.dumps(
                    {
                        "title": TITULO,
                        "body": f"{s['nome']} · {s['dose']}",
                        "url": "/",
                        "tag": f"sup-{s['id']}",
                    },
                    ensure_ascii=False,
                )
                for inscricao in destinos:
                    if enviar(inscricao, dados) == "gone":
                        db.execute("DELETE FROM push_inscricoes WHERE endpoint = ?", (inscricao.endpoint,))
                enviados += 1
    finally:
        db.close()
    return enviados


COPO_ML = 250  # folga: um copo atrás do ritmo ainda não é atraso


def lembrar_agua(db_path: str, fuso: str, agora: datetime, enviar: Enviar) -> int:
    """Uma volta do laço: na virada de cada hora da janela, lembra quem está atrás do ritmo da meta de água.

    O esperado cresce em linha reta do início ao fim da janela (às 15h de uma janela 8–22, metade da meta).
    """
    local = agora.astimezone(ZoneInfo(fuso))
    if local.minute > JANELA_MIN:
        return 0
    dia, hora = local.date().isoformat(), local.hour
    db = connect(db_path)
    enviados = 0
    try:
        for r in db.execute(
            "SELECT l.user_id, l.inicio, l.fim, g.agua_ml FROM lembrete_agua l "
            "JOIN goals g ON g.user_id = l.user_id WHERE l.ativo = 1 AND l.inicio < ? AND ? <= l.fim",
            (hora, hora),
        ):
            bebido = db.execute(
                "SELECT COALESCE(SUM(ml), 0) FROM water_logs WHERE user_id = ? AND data = ?",
                (r["user_id"], dia),
            ).fetchone()[0]
            esperado = r["agua_ml"] * (hora - r["inicio"]) / (r["fim"] - r["inicio"])
            destinos = inscricoes(db, r["user_id"])
            if bebido >= r["agua_ml"] or bebido >= esperado - COPO_ML or not destinos:
                continue
            # Reserva antes de enviar: duas voltas (ou dois processos) nunca mandam o mesmo lembrete.
            if not db.execute(
                "INSERT INTO agua_lembrada (user_id, data, hora) VALUES (?, ?, ?) "
                "ON CONFLICT DO NOTHING RETURNING 1",
                (r["user_id"], dia, hora),
            ).fetchone():
                continue
            falta = f"{r['agua_ml'] - bebido:,}".replace(",", ".")
            dados = json.dumps(
                {
                    "title": "Hora da água",
                    "body": f"Faltam {falta} ml para a meta de hoje. Um copo agora?",
                    "url": "/",
                    "tag": "agua",
                },
                ensure_ascii=False,
            )
            for inscricao in destinos:
                if enviar(inscricao, dados) == "gone":
                    db.execute("DELETE FROM push_inscricoes WHERE endpoint = ?", (inscricao.endpoint,))
            enviados += 1
    finally:
        db.close()
    return enviados


class LacoDeLembretes:
    """Acorda no começo de cada minuto e roda os lembretes (suplementos e água). `parar()` encerra."""

    def __init__(self, db_path: str, fuso: str, enviar: Enviar):
        self.db_path, self.fuso, self.enviar = db_path, fuso, enviar
        self._parar = threading.Event()
        self._thread = threading.Thread(target=self._rodar, name="lembretes", daemon=True)

    def iniciar(self) -> None:
        self._thread.start()

    def parar(self) -> None:
        self._parar.set()

    def _rodar(self) -> None:
        while not self._parar.is_set():
            agora = datetime.now().astimezone()
            for lembrar in (lembrar_suplementos, lembrar_agua):
                try:
                    lembrar(self.db_path, self.fuso, agora, self.enviar)
                except Exception:
                    log.exception("lembrete falhou: %s", lembrar.__name__)
            self._parar.wait(60 - agora.second + 1)  # acorda logo depois da virada do minuto
