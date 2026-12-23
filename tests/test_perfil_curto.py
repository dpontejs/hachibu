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
    # Primeira conversa: o 3 era só o padrão do formulário, então o card mostra o valor sem seta.
    assert "Dias de musculação por semana: 5" in r.pendente.args["mudancas"]
    assert not any("→" in m for m in r.pendente.args["mudancas"] if not m.startswith("Meta"))
    assert c.get("/api/perfil").json()["perfil"]["dias_semana"] == 3  # nada antes de aprovar
    falar(settings, modelo, decisao={"aprovar": True})
    perfil = c.get("/api/perfil").json()
    assert perfil["perfil"]["dias_semana"] == 5 and perfil["perfil"]["treino_conversado"] is True
    assert perfil["metas"]["kcal"] != kcal_antes  # o gasto do treino entrou na meta


def test_coach_proposta_invalida_ou_sem_mudanca_nao_chega_ao_aluno(settings, make_user):
    c = make_user()
    c.put("/api/perfil", json=CURTO | {"dias_semana": 3})  # já conversou: 3 é o valor dele
    for args in ({"dias_semana": 9}, {"dias_semana": 3}):
        modelo = roteiro(chamada("ajustar_perfil_treino", args | {"justificativa": "x"}), "Ok.")
        assert falar(settings, modelo, "ajusta").pendente is None


def test_reenviar_o_perfil_inteiro_sem_mudar_o_treino_nao_conta_como_conversa(make_user):
    # A aba Progresso reenvia o perfil inteiro (com os padrões) só para trocar o peso.
    c = make_user()
    c.put("/api/perfil", json=CURTO)
    perfil = c.get("/api/perfil").json()["perfil"]
    c.put("/api/perfil", json=perfil | {"peso_kg": 79})
    assert c.get("/api/perfil").json()["perfil"]["treino_conversado"] is False


def test_cardio_de_apoio_nao_conta_corridas_na_meta_nem_no_rascunho(make_user):
    from hachibu.metas import PerfilIn, gasto_treinos
    from hachibu.treino.base import plano_base

    cardio = PerfilIn(**CURTO | {"modalidade": "cardio"})
    corrida = PerfilIn(**CURTO)
    assert gasto_treinos(cardio) < gasto_treinos(corrida)
    assert not any(d.corrida for d in plano_base(cardio).dias)


def test_coach_tira_o_cardio_leve_com_zero(settings, make_user):
    c = make_user()
    c.put("/api/perfil", json=CURTO | {"minutos_cardio": 20})
    modelo = roteiro(chamada("ajustar_perfil_treino", {"minutos_cardio": 0, "justificativa": "parou"}), "Ok.")
    r = falar(settings, modelo, "parei a bicicleta")
    assert r.pendente is not None and "Cardio leve por dia: 20 min → não faz" in r.pendente.args["mudancas"]
    falar(settings, modelo, decisao={"aprovar": True})
    assert c.get("/api/perfil").json()["perfil"]["minutos_cardio"] is None


def test_coach_corrida_com_zero_corridas_pede_confirmacao(settings, make_user):
    c = make_user()
    c.put("/api/perfil", json=CURTO)  # modalidade corrida
    modelo = roteiro(chamada("ajustar_perfil_treino", {"corridas_semana": 0, "justificativa": "x"}), "Ok.")
    assert falar(settings, modelo, "x").pendente is None


def test_card_diz_nao_corre_em_vez_de_zero(settings, make_user):
    c = make_user()
    c.put("/api/perfil", json=CURTO | {"modalidade": "cardio", "corridas_semana": 2})
    modelo = roteiro(chamada("ajustar_perfil_treino", {"corridas_semana": 0, "justificativa": "x"}), "Ok.")
    r = falar(settings, modelo, "não corro mais")
    assert "Corridas por semana: 2 → não corre" in r.pendente.args["mudancas"]


def test_primeira_conversa_mostra_o_valor_mesmo_igual_ao_padrao(settings, make_user):
    c = make_user()
    c.put("/api/perfil", json=CURTO)
    modelo = roteiro(chamada("ajustar_perfil_treino", {"dias_semana": 3, "justificativa": "x"}), "Ok.")
    r = falar(settings, modelo, "treino 3x")
    assert r.pendente is not None and "Dias de musculação por semana: 3" in r.pendente.args["mudancas"]


def test_card_mostra_a_meta_de_calorias_que_muda(settings, make_user):
    c = make_user()
    c.put("/api/perfil", json=CURTO)
    antes = c.get("/api/perfil").json()["metas"]["kcal"]
    modelo = roteiro(chamada("ajustar_perfil_treino", {"dias_semana": 6, "justificativa": "x"}), "Ok.")
    r = falar(settings, modelo, "6x")
    falar(settings, modelo, decisao={"aprovar": True})
    depois = c.get("/api/perfil").json()["metas"]["kcal"]
    linha = f"Meta de calorias do dia: {antes:,} → {depois:,} kcal".replace(",", ".")
    assert linha in r.pendente.args["mudancas"]


def test_meta_do_card_parte_da_meta_gravada_nao_da_formula(settings, make_user):
    # A meta ajustada pelo coach (só em goals) seria sobrescrita ao aprovar: o card tem de mostrar isso.
    from hachibu.db import connect

    c = make_user()
    c.put("/api/perfil", json=CURTO | {"dias_semana": 3})
    db = connect(settings.db_path)
    try:
        db.execute("UPDATE goals SET kcal = 1900, origem = 'coach' WHERE user_id = 1")
    finally:
        db.close()
    modelo = roteiro(
        chamada("ajustar_perfil_treino", {"corrida_quando": "mesmo_dia", "justificativa": "x"}), "Ok."
    )
    r = falar(settings, modelo, "corro depois da musculação")
    assert any(m.startswith("Meta de calorias do dia: 1.900 →") for m in r.pendente.args["mudancas"])
