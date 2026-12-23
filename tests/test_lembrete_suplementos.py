"""Lembrete por push no horário de cada dose de suplemento (laço de minuto em minuto dentro do app)."""

from datetime import UTC, datetime
from zoneinfo import ZoneInfo

from hachibu.db import connect
from hachibu.lembretes import JANELA_MIN, lembrar_suplementos

CREATINA = {"nome": "Creatina", "dose": "3 g", "horarios": ["08:00"]}
# 08:02 de hoje em Brasília (o fuso do app) = 11:02 UTC. Hoje, porque marcar tomado usa a data real.
AS_8H02 = datetime.combine(
    datetime.now(ZoneInfo("America/Sao_Paulo")).date(), datetime.min.time(), UTC
).replace(hour=11, minute=2)


def _inscrever(settings):
    db = connect(settings.db_path)
    try:
        db.execute(
            "INSERT INTO push_inscricoes (user_id, endpoint, p256dh, auth, criado_em) "
            "VALUES (1, 'https://push.example/1', 'p', 'a', 'x')"
        )
    finally:
        db.close()


def _rodar(settings, agora):
    enviados = []
    lembrar_suplementos(
        settings.db_path, settings.app_tz, agora, lambda i, dados: enviados.append(dados) or "ok"
    )
    return enviados


def test_lembra_a_dose_do_horario_uma_vez_so(settings, aluno):
    _inscrever(settings)
    aluno.post("/api/suplementos", json=CREATINA)
    enviados = _rodar(settings, AS_8H02)
    assert len(enviados) == 1 and "Creatina · 3 g" in enviados[0]
    assert _rodar(settings, AS_8H02) == []  # a próxima volta do laço não repete


def test_dose_ja_tomada_nao_e_lembrada(settings, aluno):
    _inscrever(settings)
    sid = aluno.post("/api/suplementos", json=CREATINA).json()["id"]
    aluno.post(f"/api/suplementos/{sid}/tomado", json={"horario": "08:00"})
    assert _rodar(settings, AS_8H02) == []


def test_fora_da_janela_nao_lembra(settings, aluno):
    _inscrever(settings)
    aluno.post("/api/suplementos", json=CREATINA)
    cedo = AS_8H02.replace(minute=0, hour=10)  # 07:00 em Brasília
    tarde = AS_8H02.replace(minute=JANELA_MIN + 1)  # 08:06
    assert _rodar(settings, cedo) == [] and _rodar(settings, tarde) == []


def test_sem_aparelho_inscrito_nao_envia(settings, aluno):
    aluno.post("/api/suplementos", json=CREATINA)
    assert _rodar(settings, AS_8H02) == []


def test_inscricao_expirada_e_apagada(settings, aluno):
    _inscrever(settings)
    aluno.post("/api/suplementos", json=CREATINA)
    lembrar_suplementos(settings.db_path, settings.app_tz, AS_8H02, lambda i, dados: "gone")
    db = connect(settings.db_path)
    try:
        assert db.execute("SELECT COUNT(*) FROM push_inscricoes").fetchone()[0] == 0
    finally:
        db.close()
