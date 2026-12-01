"""Cardápio da semana: dias-modelo, validação contra a meta e as restrições, aprovação pelo coach."""

import copy
from datetime import UTC, datetime

import pytest
from pydantic import ValidationError

from hachibu.cardapio import CardapioIn, termos_da_restricao, viola_restricao
from hachibu.coach.agente import responder
from hachibu.coach.ferramentas import ErroFerramenta, validar_cardapio
from hachibu.db import connect
from tests.coach_fake import chamada, roteiro
from tests.test_metas import BASE

AGORA = datetime(2026, 12, 1, 15, 0, tzinfo=UTC)

# TACO: 53 pão francês, 488 ovo cozido, 182 banana prata, 7 aveia, 3 arroz cozido, 561 feijão carioca
# cozido, 410 peito de frango grelhado, 377 patinho grelhado, 260 azeite, 284 camarão cozido.
CAFE = {
    "nome": "Café",
    "itens": [
        {"alimento_id": 53, "gramas": 100},
        {"alimento_id": 488, "gramas": 100},
        {"alimento_id": 182, "gramas": 120},
        {"alimento_id": 7, "gramas": 60},
    ],
}
ALMOCO = {
    "nome": "Almoço",
    "itens": [
        {"alimento_id": 3, "gramas": 250},
        {"alimento_id": 561, "gramas": 200},
        {"alimento_id": 410, "gramas": 200},
        {"alimento_id": 260, "gramas": 10},
    ],
}
JANTAR = {
    "nome": "Jantar",
    "itens": [
        {"alimento_id": 3, "gramas": 200},
        {"alimento_id": 561, "gramas": 150},
        {"alimento_id": 377, "gramas": 150},
        {"alimento_id": 260, "gramas": 15},
    ],
}


def cardapio(**mudar) -> dict:
    """Perfil BASE (meta 2692 kcal, 144 g de proteína): o dia A dá ~2.510 kcal e ~177 g."""
    dados = {
        "modelos": [
            {"nome": "A", "refeicoes": [CAFE, ALMOCO, JANTAR]},
            {"nome": "B", "refeicoes": [CAFE, ALMOCO, JANTAR]},
        ],
        "semana": ["A", "B", "A", "B", "A", "B", "B"],
    }
    dados.update(mudar)
    # Cópia profunda: um teste que troca um item não pode mudar as refeições dos outros.
    return copy.deepcopy(dados)


def validar(settings, dados):
    db = connect(settings.db_path)
    try:
        return validar_cardapio(db, 1, CardapioIn.model_validate(dados))
    finally:
        db.close()


def falar(settings, modelo, mensagem=None, decisao=None):
    return responder(settings, modelo, 1, "t1", mensagem=mensagem, decisao=decisao, agora=lambda: AGORA)


# ---------- forma ----------


def test_semana_precisa_de_7_dias_com_modelos_existentes():
    with pytest.raises(ValidationError, match="7"):
        CardapioIn.model_validate(cardapio(semana=["A"] * 6))
    with pytest.raises(ValidationError, match="C"):
        CardapioIn.model_validate(cardapio(semana=["A", "B", "C", "A", "B", "A", "B"]))


def test_modelo_sem_uso_e_nome_repetido_sao_recusados():
    with pytest.raises(ValidationError, match="B"):
        CardapioIn.model_validate(cardapio(semana=["A"] * 7))
    with pytest.raises(ValidationError, match="repetido"):
        CardapioIn.model_validate(
            cardapio(
                modelos=[{"nome": "A", "refeicoes": [CAFE]}, {"nome": "a ", "refeicoes": [CAFE]}],
                semana=["A"] * 7,
            )
        )


# ---------- validação contra a meta ----------


def test_cardapio_valido_resume_cada_dia_modelo(settings, aluno):
    card = validar(settings, cardapio())
    a = card["modelos"][0]
    assert a["nome"] == "A" and a["dias"] == ["segunda", "quarta", "sexta"]
    assert 2423 <= a["kcal"] <= 2961 and a["proteina_g"] >= 130
    assert a["refeicoes"][0]["nome"] == "Café"
    assert a["refeicoes"][0]["itens"][0] == "Pão, trigo, francês · 100 g"
    assert card["meta"] == {"kcal": 2692, "proteina_g": 144}


def test_dia_fora_da_meta_de_kcal_e_recusado(settings, aluno):
    leve = {"nome": "Leve", "refeicoes": [CAFE, ALMOCO]}
    with pytest.raises(ErroFerramenta, match=r"Leve.*kcal"):
        validar(
            settings,
            cardapio(modelos=[leve, cardapio()["modelos"][1]], semana=["Leve", "B", "B", "B", "B", "B", "B"]),
        )


def test_dia_com_pouca_proteina_e_recusado(settings, aluno):
    # Kcal na faixa só com carboidrato e gordura: a proteína não chega a 90% da meta.
    pobre = {
        "nome": "Pobre",
        "refeicoes": [
            {
                "nome": "Tudo",
                "itens": [
                    {"alimento_id": 3, "gramas": 1400},
                    {"alimento_id": 260, "gramas": 90},
                    {"alimento_id": 182, "gramas": 200},
                ],
            }
        ],
    }
    with pytest.raises(ErroFerramenta, match=r"Pobre.*proteína"):
        validar(settings, cardapio(modelos=[pobre], semana=["Pobre"] * 7))


def test_alimento_fora_da_taco_e_recusado(settings, aluno):
    dados = cardapio()
    dados["modelos"][0]["refeicoes"] = [{"nome": "X", "itens": [{"alimento_id": 99999, "gramas": 100}]}]
    with pytest.raises(ErroFerramenta, match="99999"):
        validar(settings, dados)


def test_sem_perfil_nao_valida(settings, make_user):
    make_user()
    with pytest.raises(ErroFerramenta, match="perfil"):
        validar(settings, cardapio())


# ---------- restrições ----------


def test_termos_da_restricao_ignoram_palavras_de_ligacao():
    assert termos_da_restricao("Não como camarões") == {"camarao"}
    assert termos_da_restricao("alergia a amendoim") == {"amendoim"}
    assert termos_da_restricao("dor no joelho") == {"dor", "joelho"}


def test_restricao_bloqueia_so_quando_todos_os_termos_estao_no_nome():
    assert viola_restricao("Camarão, Rio Grande, grande, cozido", "Não como camarão")
    # "carne de porco" não pode barrar a carne bovina: na dúvida, quem decide é o coach.
    assert not viola_restricao("Carne, bovina, patinho, sem gordura, grelhado", "não como carne de porco")
    assert not viola_restricao("Frango, peito, sem pele, grelhado", "dor no joelho")


@pytest.mark.parametrize(
    ("alimento", "restricao"),
    [
        ("Ovo, de galinha, inteiro, cozido/10minutos", "Não como ovo"),
        ("Ovo, de galinha, inteiro, cozido/10minutos", "não como ovos"),
        ("Amendoim, grão, cru", "Alergia a camarão e amendoim"),
        ("Camarão, Rio Grande, grande, cozido", "Alergia a camarão e amendoim"),
        ("Porco, bisteca, grelhada", "Não como carne de porco"),
        ("Leite, de vaca, integral", "não tomo leite"),
        ("Carne, bovina, patinho, sem gordura, grelhado", "evito carne bovina"),
    ],
)
def test_restricoes_escritas_do_jeito_comum_bloqueiam(alimento, restricao):
    assert viola_restricao(alimento, restricao)


def test_restricao_de_um_alimento_nao_barra_outro():
    assert not viola_restricao(
        "Carne, bovina, patinho, sem gordura, grelhado", "Alergia a camarão e amendoim"
    )
    assert not viola_restricao("Frango, peito, sem pele, grelhado", "não como carne de porco")
    assert not viola_restricao("Ovo, de galinha, inteiro, cozido/10minutos", "dor no joelho")


def test_alimento_que_contraria_restricao_e_recusado(settings, aluno):
    aluno.post("/api/memorias", json={"tipo": "restricao", "texto": "Não como camarão"})
    dados = cardapio()
    dados["modelos"][1]["refeicoes"][2]["itens"][2] = {"alimento_id": 284, "gramas": 300}
    with pytest.raises(ErroFerramenta, match=r"Camarão.*Não como camarão"):
        validar(settings, dados)


# ---------- aprovação pelo coach ----------


def test_proposta_pausa_e_so_grava_depois_de_aprovar(settings, aluno):
    modelo = roteiro(
        chamada("propor_cardapio", {"cardapio": cardapio(), "justificativa": "Dois dias para variar."}),
        "Pronto!",
    )
    r = falar(settings, modelo, "monta meu cardápio")
    assert r.pendente is not None and r.pendente.ferramenta == "propor_cardapio"
    assert [m["nome"] for m in r.pendente.args["modelos"]] == ["A", "B"]
    assert aluno.get("/api/cardapio").json() == {"cardapio": None}

    falar(settings, modelo, decisao={"aprovar": True})
    atual = aluno.get("/api/cardapio").json()["cardapio"]
    assert atual["versao"] == 1
    assert [d["modelo"] for d in atual["semana"]] == ["A", "B", "A", "B", "A", "B", "B"]
    assert atual["semana"][0]["dia"] == "segunda"
    assert atual["modelos"][0]["refeicoes"][1]["itens"][0] == "Arroz, tipo 1, cozido · 250 g"


def test_proposta_recusada_nao_grava(settings, aluno):
    modelo = roteiro(chamada("propor_cardapio", {"cardapio": cardapio(), "justificativa": "x"}), "Ok.")
    falar(settings, modelo, "monta")
    falar(settings, modelo, decisao={"aprovar": False, "motivo": "quero peixe"})
    assert aluno.get("/api/cardapio").json() == {"cardapio": None}


def test_proposta_invalida_nao_chega_ao_aluno(settings, aluno):
    modelo = roteiro(
        chamada("propor_cardapio", {"cardapio": cardapio(semana=["A"] * 7), "justificativa": "x"}),
        "Corrigi.",
    )
    r = falar(settings, modelo, "monta")
    assert r.pendente is None


def test_proposta_sobre_versao_velha_nao_grava(settings, aluno):
    aprovar = roteiro(chamada("propor_cardapio", {"cardapio": cardapio(), "justificativa": "x"}), "Ok.")
    falar(settings, aprovar, "monta")
    falar(settings, aprovar, decisao={"aprovar": True})
    # O coach partiu de "sem cardápio" (versao_base vazia), mas já existe a versão 1: nada muda.
    velha = roteiro(chamada("propor_cardapio", {"cardapio": cardapio(), "justificativa": "y"}), "Ok.")
    r = falar(settings, velha, "outro")
    assert r.pendente is None
    assert aluno.get("/api/cardapio").json()["cardapio"]["versao"] == 1


def test_ler_cardapio_pelo_coach(settings, aluno):
    from hachibu.coach.tools import criar_tools

    tools = {t.name: t for t in criar_tools(settings.db_path, 1, lambda: AGORA)}
    assert "ainda não tem cardápio" in tools["ler_cardapio"].invoke({})
    modelo = roteiro(chamada("propor_cardapio", {"cardapio": cardapio(), "justificativa": "x"}), "Ok.")
    falar(settings, modelo, "monta")
    falar(settings, modelo, decisao={"aprovar": True})
    lido = tools["ler_cardapio"].invoke({})
    assert '"versao": 1' in lido and "Pão, trigo, francês" in lido


def test_cardapio_de_outro_usuario_nao_aparece(settings, aluno, make_user):
    modelo = roteiro(chamada("propor_cardapio", {"cardapio": cardapio(), "justificativa": "x"}), "Ok.")
    falar(settings, modelo, "monta")
    falar(settings, modelo, decisao={"aprovar": True})
    outro = make_user("b@x.com")
    assert outro.get("/api/cardapio").json() == {"cardapio": None}


def test_meta_que_mudou_antes_da_aprovacao_nao_grava(settings, aluno):
    modelo = roteiro(chamada("propor_cardapio", {"cardapio": cardapio(), "justificativa": "x"}), "Ok.")
    falar(settings, modelo, "monta")
    # Enquanto o card esperava, a meta caiu (perfil novo): o cardápio proposto ficou acima de +10%.
    aluno.put("/api/perfil", json={**BASE, "objetivo": "perder", "peso_kg": 65})
    falar(settings, modelo, decisao={"aprovar": True})
    assert aluno.get("/api/cardapio").json() == {"cardapio": None}


def test_restricao_gravada_antes_da_aprovacao_nao_grava(settings, aluno):
    modelo = roteiro(chamada("propor_cardapio", {"cardapio": cardapio(), "justificativa": "x"}), "Ok.")
    falar(settings, modelo, "monta")
    aluno.post("/api/memorias", json={"tipo": "restricao", "texto": "não como ovo"})
    falar(settings, modelo, decisao={"aprovar": True})
    assert aluno.get("/api/cardapio").json() == {"cardapio": None}


def test_versao_conferida_dentro_da_gravacao(settings, aluno):
    """Duas propostas sobre "sem cardápio": a segunda a gravar não pode desfazer a primeira."""
    from hachibu.cardapio import VersaoMudou, gravar

    db = connect(settings.db_path)
    try:
        assert gravar(db, 1, CardapioIn.model_validate(cardapio()), None) == 1
        with pytest.raises(VersaoMudou):
            gravar(db, 1, CardapioIn.model_validate(cardapio()), None)
        assert gravar(db, 1, CardapioIn.model_validate(cardapio()), 1) == 2
    finally:
        db.close()
