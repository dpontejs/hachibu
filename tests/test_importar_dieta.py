"""Dieta trazida pelo aluno (nutricionista): o coach lê e propõe, origem profissional, sem a trava de meta."""

from datetime import UTC, datetime

from hachibu.coach.agente import responder
from tests.coach_fake import chamada, roteiro
from tests.test_cardapio import cardapio

AGORA = datetime(2026, 12, 2, 15, 0, tzinfo=UTC)
LEVE = {"nome": "Leve", "refeicoes": [{"nome": "Café", "itens": [{"alimento_id": 53, "gramas": 50}],
        "obs": "ou 2 fatias de pão integral"}]}  # fmt: skip


def falar(settings, modelo, mensagem=None, decisao=None):
    return responder(settings, modelo, 1, "t1", mensagem=mensagem, decisao=decisao, agora=lambda: AGORA)


def importar(dados, justificativa="Dieta da Dra. Ana, de novembro."):
    return roteiro(chamada("importar_cardapio", {"cardapio": dados, "justificativa": justificativa}), "Ok.")


def test_dieta_fora_da_meta_chega_ao_aluno_como_profissional(settings, aluno):
    # ~150 kcal por dia: o coach nunca proporia isso, mas a prescrição manda.
    r = falar(settings, importar(cardapio(modelos=[LEVE], semana=["Leve"] * 7)), "segue minha dieta")
    assert r.pendente is not None and r.pendente.ferramenta == "importar_cardapio"
    assert r.pendente.args["origem"] == "profissional"
    assert r.pendente.args["modelos"][0]["refeicoes"][0]["obs"] == "ou 2 fatias de pão integral"


def test_aprovar_grava_com_a_origem_e_a_observacao(settings, aluno):
    modelo = importar(cardapio(modelos=[LEVE], semana=["Leve"] * 7))
    falar(settings, modelo, "segue minha dieta")
    falar(settings, modelo, decisao={"aprovar": True})
    atual = aluno.get("/api/cardapio").json()["cardapio"]
    assert atual["origem"] == "profissional"
    assert atual["modelos"][0]["refeicoes"][0]["obs"] == "ou 2 fatias de pão integral"
    # A lista de compras sai da dieta importada do mesmo jeito.
    assert aluno.get("/api/compras").json()["lista"] is not None


def test_restricao_vira_aviso_e_nao_recusa(settings, aluno):
    aluno.post("/api/memorias", json={"tipo": "restricao", "texto": "Não como camarão"})
    dados = cardapio()
    dados["modelos"][1]["refeicoes"][2]["itens"][2] = {"alimento_id": 284, "gramas": 150}
    r = falar(settings, importar(dados), "segue minha dieta")
    assert r.pendente is not None
    assert any("Camarão" in a for a in r.pendente.args["avisos"])


def test_alimento_fora_da_taco_ainda_e_recusado(settings, aluno):
    dados = cardapio()
    dados["modelos"][0]["refeicoes"][0]["itens"][0] = {"alimento_id": 99999, "gramas": 100}
    assert falar(settings, importar(dados), "segue").pendente is None


def test_cardapio_do_coach_continua_com_a_trava(settings, aluno):
    modelo = roteiro(
        chamada("propor_cardapio", {"cardapio": cardapio(modelos=[LEVE], semana=["Leve"] * 7),
                                    "justificativa": "x"}),
        "Ok.",
    )  # fmt: skip
    assert falar(settings, modelo, "monta").pendente is None


def test_cardapio_do_coach_tem_origem_coach(settings, aluno):
    modelo = roteiro(chamada("propor_cardapio", {"cardapio": cardapio(), "justificativa": "x"}), "Ok.")
    falar(settings, modelo, "monta")
    falar(settings, modelo, decisao={"aprovar": True})
    assert aluno.get("/api/cardapio").json()["cardapio"]["origem"] == "coach"


def _importada(settings, aluno):
    modelo = importar(cardapio(modelos=[LEVE], semana=["Leve"] * 7))
    falar(settings, modelo, "segue minha dieta")
    falar(settings, modelo, decisao={"aprovar": True})


def test_coach_le_a_origem(settings, aluno):
    from hachibu.coach.tools import criar_tools

    _importada(settings, aluno)
    tools = {t.name: t for t in criar_tools(settings.db_path, 1, lambda: AGORA)}
    assert '"origem": "profissional"' in tools["ler_cardapio"].invoke({})


def test_alterar_a_dieta_do_profissional_mantem_a_origem_e_nao_trava(settings, aluno):
    _importada(settings, aluno)
    cafe = [{"nome": "Café", "itens": [{"alimento_id": 182, "gramas": 120}]}]
    troca = cardapio(modelos=[{**LEVE, "refeicoes": cafe}], semana=["Leve"] * 7)
    modelo = roteiro(
        chamada("propor_cardapio", {"cardapio": troca, "justificativa": "troca", "versao_base": 1}), "Ok."
    )
    r = falar(settings, modelo, "troca o pão por banana")
    assert r.pendente is not None and r.pendente.args["origem"] == "profissional"
    falar(settings, modelo, decisao={"aprovar": True})
    assert aluno.get("/api/cardapio").json()["cardapio"]["origem"] == "profissional"


def test_cardapio_do_coach_nao_tem_avisos(settings, aluno):
    modelo = roteiro(chamada("propor_cardapio", {"cardapio": cardapio(), "justificativa": "x"}), "Ok.")
    r = falar(settings, modelo, "monta")
    assert r.pendente.args["avisos"] == [] and r.pendente.args["origem"] == "coach"


def test_observacao_em_branco_vira_vazia(settings, aluno):
    leve = {**LEVE, "refeicoes": [{**LEVE["refeicoes"][0], "obs": "   "}]}
    r = falar(settings, importar(cardapio(modelos=[leve], semana=["Leve"] * 7)), "segue")
    assert r.pendente.args["modelos"][0]["refeicoes"][0]["obs"] is None


def test_substituicao_que_contraria_restricao_tambem_avisa(settings, aluno):
    aluno.post("/api/memorias", json={"tipo": "restricao", "texto": "Não como camarão"})
    leve = {**LEVE, "refeicoes": [{**LEVE["refeicoes"][0], "obs": "ou 100 g de camarão"}]}
    r = falar(settings, importar(cardapio(modelos=[leve], semana=["Leve"] * 7)), "segue")
    assert any("camarão" in a.lower() for a in r.pendente.args["avisos"])
