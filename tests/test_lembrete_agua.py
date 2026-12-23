"""Lembrete de água por atraso: de hora em hora, na janela do aluno, só se estiver atrás do esperado."""

from datetime import UTC, datetime

from hachibu.db import connect
from hachibu.diario import gravar_agua
from hachibu.lembretes import lembrar_agua

DIA = "2026-12-22"
# 14:02 em Brasília = 17:02 UTC. Janela 8–22: até as 14h o esperado é 6/14 da meta.
AS_14H02 = datetime(2026, 12, 22, 17, 2, tzinfo=UTC)


def _preparar(settings, aluno, ml=0, janela=(8, 22)):
    aluno.put("/api/agua/lembrete", json={"ativo": True, "inicio": janela[0], "fim": janela[1]})
    db = connect(settings.db_path)
    try:
        db.execute(
            "INSERT INTO push_inscricoes (user_id, endpoint, p256dh, auth, criado_em) "
            "VALUES (1, 'https://push.example/1', 'p', 'a', 'x')"
        )
        if ml:
            gravar_agua(db, 1, DIA, "x", ml)
    finally:
        db.close()
    return aluno.get("/api/hoje").json()["metas"]["agua_ml"]


def _rodar(settings, agora=AS_14H02):
    enviados = []
    lembrar_agua(settings.db_path, settings.app_tz, agora, lambda i, dados: enviados.append(dados) or "ok")
    return enviados


def test_atrasado_lembra_uma_vez_na_hora_com_o_que_falta(settings, aluno):
    meta = _preparar(settings, aluno, ml=300)
    enviados = _rodar(settings)
    assert len(enviados) == 1 and f"Faltam {meta - 300:,} ml".replace(",", ".") in enviados[0]
    assert _rodar(settings) == []  # a próxima volta do laço, na mesma hora, não repete


def test_em_dia_nao_lembra(settings, aluno):
    meta = _preparar(settings, aluno)
    db = connect(settings.db_path)
    try:
        gravar_agua(db, 1, DIA, "x", round(meta * 6 / 14))
    finally:
        db.close()
    assert _rodar(settings) == []


def test_fora_da_hora_cheia_ou_da_janela_nao_lembra(settings, aluno):
    _preparar(settings, aluno)
    assert _rodar(settings, AS_14H02.replace(minute=30)) == []
    assert _rodar(settings, AS_14H02.replace(hour=10)) == []  # 07:00, antes da janela
    assert _rodar(settings, AS_14H02.replace(hour=11)) == []  # 08:00, começo: ainda não deve nada


def test_desligado_ou_sem_configurar_nao_lembra(settings, aluno):
    _preparar(settings, aluno)
    aluno.put("/api/agua/lembrete", json={"ativo": False, "inicio": 8, "fim": 22})
    assert _rodar(settings) == []


def test_configuracao_padrao_e_validacao(aluno):
    assert aluno.get("/api/agua/lembrete").json() == {"ativo": False, "inicio": 8, "fim": 22}
    assert aluno.put("/api/agua/lembrete", json={"ativo": True, "inicio": 20, "fim": 22}).status_code == 422
    assert aluno.put("/api/agua/lembrete", json={"ativo": True, "inicio": 7, "fim": 21}).status_code == 200
    assert aluno.get("/api/agua/lembrete").json() == {"ativo": True, "inicio": 7, "fim": 21}


def test_configuracao_e_de_cada_aluno(aluno, make_user):
    aluno.put("/api/agua/lembrete", json={"ativo": True, "inicio": 7, "fim": 21})
    outro = make_user("b@x.com")
    assert outro.get("/api/agua/lembrete").json()["ativo"] is False
