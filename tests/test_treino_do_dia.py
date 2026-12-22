"""Ajuste do dia: o coach propõe uma sessão só para hoje (curta, outro grupamento), sem mexer no plano."""

from datetime import UTC, datetime

import pytest

from hachibu.coach.agente import responder
from hachibu.db import connect
from hachibu.metas import PerfilIn
from hachibu.treino.base import plano_base
from hachibu.treino.repositorio import gravar_plano, plano_ativo
from tests.coach_fake import chamada, roteiro
from tests.test_metas import BASE

AGORA = datetime(2026, 12, 2, 15, 0, tzinfo=UTC)  # quarta em Brasília
CURTO = [
    {"exercicio_id": "agachamento_livre", "series": 3, "reps_min": 8, "reps_max": 12, "descanso_s": 90},
    {"exercicio_id": "stiff_barra", "series": 2, "reps_min": 8, "reps_max": 12, "descanso_s": 90},
]


@pytest.fixture
def com_plano(settings, aluno):
    db = connect(settings.db_path)
    try:
        gravar_plano(db, 1, plano_base(PerfilIn(**BASE)), "coach")
    finally:
        db.close()
    return aluno


def falar(settings, modelo, mensagem=None, decisao=None):
    return responder(settings, modelo, 1, "t1", mensagem=mensagem, decisao=decisao, agora=lambda: AGORA)


def propor(**mudar):
    args = {
        "base_dia": 1,
        "nome": "Inferior A curto",
        "exercicios": CURTO,
        "justificativa": "Só 30 min hoje.",
    }
    args.update(mudar)
    return roteiro(chamada("propor_treino_do_dia", args), "Ok!")


def test_proposta_mostra_o_treino_e_nao_cria_nada_antes_de_aprovar(settings, com_plano):
    r = falar(settings, propor(), "hoje só tenho 30 min")
    assert r.pendente is not None and r.pendente.ferramenta == "propor_treino_do_dia"
    card = r.pendente.args
    assert card["base"] == "Inferior A" and card["nome"] == "Inferior A curto"
    assert card["itens"][0] == "Agachamento livre com barra · 3 × 8–12"
    assert 10 <= card["minutos"] <= 30
    assert com_plano.get("/api/sessoes/aberta").status_code == 404


def test_aprovar_abre_a_sessao_de_hoje_sem_mudar_o_plano(settings, com_plano):
    db = connect(settings.db_path)
    try:
        versao_antes = plano_ativo(db, 1)[0]["versao"]
    finally:
        db.close()
    modelo = propor()
    falar(settings, modelo, "hoje só tenho 30 min")
    falar(settings, modelo, decisao={"aprovar": True})
    sessao = com_plano.get("/api/sessoes/aberta").json()
    assert sessao["nome"] == "Inferior A curto" and sessao["plano_dia"] == 1
    assert sessao["data"] == "2026-12-02"
    assert [e["exercicio_id"] for e in sessao["exercicios"]] == ["agachamento_livre", "stiff_barra"]
    assert sessao["exercicios"][1]["series_planejadas"] == 2
    db = connect(settings.db_path)
    try:
        assert plano_ativo(db, 1)[0]["versao"] == versao_antes
    finally:
        db.close()


def test_recusar_nao_cria_sessao(settings, com_plano):
    modelo = propor()
    falar(settings, modelo, "pouco tempo")
    falar(settings, modelo, decisao={"aprovar": False, "motivo": "vou fazer o normal"})
    assert com_plano.get("/api/sessoes/aberta").status_code == 404


@pytest.mark.parametrize(
    "mudar",
    [
        {"exercicios": [{**CURTO[0], "exercicio_id": "voo_do_dragao"}]},
        {"base_dia": 2},  # quarta é descanso no plano BASE
        {"exercicios": []},
    ],
)
def test_proposta_invalida_nao_chega_ao_aluno(settings, com_plano, mudar):
    r = falar(settings, propor(**mudar), "pouco tempo")
    assert r.pendente is None


def test_com_sessao_aberta_nao_propoe(settings, com_plano):
    assert com_plano.post("/api/sessoes", json={"plano_dia": 0}).status_code == 201
    r = falar(settings, propor(), "pouco tempo")
    assert r.pendente is None


def test_sessao_ajustada_finalizada_anda_a_fila(settings, com_plano, app):
    modelo = propor()
    falar(settings, modelo, "pouco tempo")
    falar(settings, modelo, decisao={"aprovar": True})
    sessao = com_plano.get("/api/sessoes/aberta").json()
    r = com_plano.put(
        f"/api/sessoes/{sessao['id']}/series",
        json={"ordem_exercicio": 0, "ordem": 0, "carga_kg": 60, "reps": 10},
    )
    assert r.status_code == 200
    assert com_plano.post(f"/api/sessoes/{sessao['id']}/finalizar").status_code == 200
    app.state.agora = lambda: AGORA
    try:
        assert com_plano.get("/api/plano").json()["fila"]["feito_hoje"] == 1
    finally:
        del app.state.agora


def test_adiantar_a_divisao_de_amanha_deixa_a_de_hoje_como_proxima(settings, com_plano, app):
    # Ontem fez o Superior A (0): hoje é a vez do Inferior A (1), e ele faz o Superior B (3), o seguinte.
    app.state.agora = lambda: AGORA
    try:
        assert (
            com_plano.post("/api/sessoes/passada", json={"plano_dia": 0, "data": "2026-12-01"}).status_code
            == 201
        )
    finally:
        del app.state.agora
    modelo = propor(base_dia=3, nome="Superior B")
    falar(settings, modelo, "hoje quero fazer o superior B")
    falar(settings, modelo, decisao={"aprovar": True})
    sessao = com_plano.get("/api/sessoes/aberta").json()
    com_plano.put(
        f"/api/sessoes/{sessao['id']}/series",
        json={"ordem_exercicio": 0, "ordem": 0, "carga_kg": 60, "reps": 10},
    )
    com_plano.post(f"/api/sessoes/{sessao['id']}/finalizar")
    app.state.agora = lambda: AGORA
    try:
        fila = com_plano.get("/api/plano").json()["fila"]
    finally:
        del app.state.agora
    assert fila["feito_hoje"] == 3 and fila["proximo"] == 1 and fila["depois"] == 4


def test_comecar_a_sessao_do_coach_zera_o_relogio_so_sem_series(settings, com_plano):
    modelo = propor()
    falar(settings, modelo, "pouco tempo")
    falar(settings, modelo, decisao={"aprovar": True})
    sessao = com_plano.get("/api/sessoes/aberta").json()
    db = connect(settings.db_path)
    try:
        db.execute(
            "UPDATE sessoes SET iniciada_em = '2026-01-01T00:00:00+00:00' WHERE id = ?", (sessao["id"],)
        )
        db.commit()
    finally:
        db.close()
    r = com_plano.post(f"/api/sessoes/{sessao['id']}/comecar")
    assert r.status_code == 200 and not r.json()["iniciada_em"].startswith("2026-01-01")
    inicio = r.json()["iniciada_em"]
    com_plano.put(
        f"/api/sessoes/{sessao['id']}/series",
        json={"ordem_exercicio": 0, "ordem": 0, "carga_kg": 60, "reps": 10},
    )
    assert com_plano.post(f"/api/sessoes/{sessao['id']}/comecar").json()["iniciada_em"] == inicio


@pytest.mark.parametrize(
    ("mudar", "erro"),
    [
        ({"nome": "Inferior A versão curta para trinta minutos hoje"}, "40"),
        ({"exercicios": CURTO * 8}, "15"),
    ],
)
def test_nome_longo_ou_lista_grande_explicam_o_erro(settings, com_plano, mudar, erro):
    from hachibu.coach.tools import criar_tools

    tools = {t.name: t for t in criar_tools(settings.db_path, 1, lambda: AGORA)}
    args = {"base_dia": 1, "nome": "x", "exercicios": CURTO, "justificativa": "j", **mudar}
    resposta = tools["propor_treino_do_dia"].invoke(args)
    assert resposta.startswith("erro:") and erro in resposta and "Tente de novo" not in resposta


def test_nome_vazio_usa_o_da_divisao(settings, com_plano):
    r = falar(settings, propor(nome="  "), "pouco tempo")
    assert r.pendente.args["nome"] == "Inferior A"


def test_aprovar_depois_de_abrir_um_treino_na_tela_nao_cria_outro(settings, com_plano):
    modelo = propor()
    falar(settings, modelo, "pouco tempo")
    aberta = com_plano.post("/api/sessoes", json={"plano_dia": 0}).json()
    falar(settings, modelo, decisao={"aprovar": True})
    assert com_plano.get("/api/sessoes/aberta").json()["id"] == aberta["id"]


def test_aprovar_depois_de_o_dia_deixar_de_ser_musculacao_nao_cria(settings, com_plano):
    modelo = propor()
    falar(settings, modelo, "pouco tempo")
    novo = plano_base(PerfilIn(**BASE))
    novo.dias[1].exercicios = []
    db = connect(settings.db_path)
    try:
        gravar_plano(db, 1, novo, "coach")
    finally:
        db.close()
    falar(settings, modelo, decisao={"aprovar": True})
    assert com_plano.get("/api/sessoes/aberta").status_code == 404


def test_sessao_herda_o_local_do_ultimo_treino(settings, com_plano):
    s = com_plano.post("/api/sessoes", json={"plano_dia": 0, "local": "Smart Fit centro"}).json()
    serie = {"ordem_exercicio": 0, "ordem": 0, "carga_kg": 40, "reps": 10}
    com_plano.put(f"/api/sessoes/{s['id']}/series", json=serie)
    com_plano.post(f"/api/sessoes/{s['id']}/finalizar")
    modelo = propor()
    falar(settings, modelo, "pouco tempo")
    falar(settings, modelo, decisao={"aprovar": True})
    assert com_plano.get("/api/sessoes/aberta").json()["local"] == "Smart Fit centro"


def test_data_da_sessao_no_fuso_do_app(settings, com_plano):
    # 01h30 UTC de quinta ainda é quarta em Brasília.
    madrugada = datetime(2026, 12, 3, 1, 30, tzinfo=UTC)
    modelo = propor()
    responder(settings, modelo, 1, "t1", mensagem="pouco tempo", agora=lambda: madrugada)
    responder(settings, modelo, 1, "t1", decisao={"aprovar": True}, agora=lambda: madrugada)
    assert com_plano.get("/api/sessoes/aberta").json()["data"] == "2026-12-02"
