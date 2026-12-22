"""Formulário curto: o perfil pede o essencial; nível, dias, tempo, equipamento e preferências vêm da conversa
com o coach (ajustar_perfil_treino, com aprovação)."""

from datetime import UTC, datetime

from hachibu.coach.agente import responder
from tests.coach_fake import chamada, roteiro
from tests.test_metas import BASE

AGORA = datetime(2026, 12, 22, 15, 0, tzinfo=UTC)
CURTO = {
    "sexo": "M",
    "idade": 30,
    "altura_cm": 178,
    "peso_kg": 80,
    "objetivo": "perder",
    "atividade_diaria": "sentado",
    "modalidade": "corrida",
}
TREINO = ("nivel", "dias_semana", "minutos_sessao", "equipamento", "corridas_semana")


def test_formulario_curto_basta_para_as_metas(make_user):
    c = make_user()
    r = c.put("/api/perfil", json=CURTO)
    assert r.status_code == 200 and r.json()["metas"]["kcal"] > 0
    perfil = c.get("/api/perfil").json()["perfil"]
    assert perfil["modalidade"] == "corrida" and perfil["treino_conversado"] is False


def test_salvar_o_formulario_curto_nao_apaga_o_que_a_conversa_preencheu(make_user):
    c = make_user()
    c.put("/api/perfil", json=BASE | {"dias_semana": 5, "minutos_sessao": 45})  # (como o coach deixaria)
    c.put("/api/perfil", json=CURTO | {"peso_kg": 78})
    perfil = c.get("/api/perfil").json()["perfil"]
    assert perfil["peso_kg"] == 78 and perfil["dias_semana"] == 5 and perfil["minutos_sessao"] == 45


def test_quem_manda_os_campos_de_treino_ja_conversou(make_user):
    c = make_user()
    c.put("/api/perfil", json=BASE)
    assert c.get("/api/perfil").json()["perfil"]["treino_conversado"] is True


def test_modalidade_escolhida_vale_no_plano(aluno, settings):
    from hachibu.db import connect
    from hachibu.metas import PerfilIn
    from hachibu.treino.base import plano_base
    from hachibu.treino.repositorio import gravar_plano

    db = connect(settings.db_path)
    try:
        gravar_plano(db, 1, plano_base(PerfilIn(**BASE)), "coach")
    finally:
        db.close()
    aluno.put("/api/perfil", json={"modalidade": "cardio"} | {k: BASE[k] for k in CURTO if k != "modalidade"})
    assert aluno.get("/api/plano").json()["modalidade"] == "cardio"


# ---------- coach ----------


def falar(settings, modelo, mensagem=None, decisao=None):
    return responder(settings, modelo, 1, "t1", mensagem=mensagem, decisao=decisao, agora=lambda: AGORA)


def test_coach_preenche_o_perfil_de_treino_com_aprovacao(settings, make_user):
    c = make_user()
    c.put("/api/perfil", json=CURTO)
    kcal_antes = c.get("/api/perfil").json()["metas"]["kcal"]
    args = {
        "dias_semana": 5,
        "minutos_sessao": 45,
        "nivel": "intermediario",
        "justificativa": "Pelo que contou.",
    }
    modelo = roteiro(chamada("ajustar_perfil_treino", args), "Pronto!")
    r = falar(settings, modelo, "treino 5x por semana, 45 min, já treino há 2 anos")
    assert r.pendente is not None and r.pendente.ferramenta == "ajustar_perfil_treino"
    assert "Dias de musculação por semana: 3 → 5" in r.pendente.args["mudancas"]
    assert c.get("/api/perfil").json()["perfil"]["dias_semana"] == 3  # nada antes de aprovar
    falar(settings, modelo, decisao={"aprovar": True})
    perfil = c.get("/api/perfil").json()
    assert perfil["perfil"]["dias_semana"] == 5 and perfil["perfil"]["treino_conversado"] is True
    assert perfil["metas"]["kcal"] != kcal_antes  # o gasto do treino entrou na meta


def test_coach_proposta_invalida_ou_sem_mudanca_nao_chega_ao_aluno(settings, make_user):
    c = make_user()
    c.put("/api/perfil", json=CURTO)
    for args in ({"dias_semana": 9}, {"dias_semana": 3}):
        modelo = roteiro(chamada("ajustar_perfil_treino", args | {"justificativa": "x"}), "Ok.")
        assert falar(settings, modelo, "ajusta").pendente is None
