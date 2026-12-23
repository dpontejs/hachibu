"""Dieta do profissional com opções por refeição: os números dela valem, a TACO confere, a meta é a dela."""

from datetime import UTC, datetime

from hachibu.cardapio import CardapioIn
from hachibu.coach.agente import responder
from tests.coach_fake import chamada, roteiro

AGORA = datetime(2026, 12, 1, 18, tzinfo=UTC)  # terça

# Café opção 1 da dieta real: banana 80 g, aveia 20 g, leite desnatado líquido 200 g, whey 30 g = 353 kcal.
CAFE_1 = [
    {"alimento_id": 182, "gramas": 80},
    {"alimento_id": 7, "gramas": 20},
    {"alimento_id": 10001, "gramas": 200},
    {"alimento_id": 10003, "gramas": 30},
]
CAFE = {
    "nome": "Café da manhã",
    "itens": CAFE_1,
    "declarado": {"kcal": 353, "proteina_g": 30.6, "carbo_g": 47.4, "gordura_g": 5.2},
    "alternativas": [
        {
            "nome": "Opção 3",
            "itens": [
                {"alimento_id": 182, "gramas": 160},
                {"alimento_id": 10003, "gramas": 30},
                {"alimento_id": 7, "gramas": 20},
            ],
            "declarado": {"kcal": 373, "proteina_g": 25.1, "carbo_g": 61.5, "gordura_g": 4.1},
        }
    ],
}
ALMOCO = {
    "nome": "Almoço",
    "itens": [
        {"alimento_id": 3, "gramas": 100},
        {"alimento_id": 567, "gramas": 120},
        {"alimento_id": 410, "gramas": 150},
        {"alimento_id": 79, "gramas": 50},
        {"alimento_id": 121, "gramas": 15},
        {"alimento_id": 164, "gramas": 150},
    ],
    "declarado": {"kcal": 561, "proteina_g": 56.2, "carbo_g": 77.4, "gordura_g": 6.4},
}


def dieta(refeicoes=None):
    return {
        "modelos": [{"nome": "Padrão", "refeicoes": refeicoes or [CAFE, ALMOCO]}],
        "semana": ["Padrão"] * 7,
    }


def falar(settings, modelo, mensagem=None, decisao=None):
    return responder(settings, modelo, 1, "t1", mensagem=mensagem, decisao=decisao, agora=lambda: AGORA)


def importar(settings, dados):
    modelo = roteiro(
        chamada("importar_cardapio", {"cardapio": dados, "justificativa": "Dieta da Dra. Ana."}), "Ok."
    )
    return modelo, falar(settings, modelo, "segue minha dieta")


def test_cardapio_antigo_sem_opcoes_continua_valido():
    CardapioIn.model_validate(
        {"modelos": [{"nome": "A", "refeicoes": [{"nome": "X", "itens": CAFE_1}]}], "semana": ["A"] * 7}
    )


def test_valem_os_numeros_da_nutricionista_e_o_card_mostra_as_opcoes(settings, aluno):
    _, r = importar(settings, dieta())
    (modelo,) = r.pendente.args["modelos"]
    assert modelo["kcal"] == 353 + 561 and round(modelo["proteina_g"]) == round(30.6 + 56.2)
    cafe = modelo["refeicoes"][0]
    assert [o["nome"] for o in cafe["opcoes"]] == ["Opção 1", "Opção 3"]
    assert cafe["opcoes"][1]["kcal"] == 373
    # 914 kcal por dia fica abaixo da faixa da meta (1.000–5.000): a meta não muda, e o card diz por quê.
    assert r.pendente.args["meta_nova"] is None
    assert any("fora da faixa" in a for a in r.pendente.args["avisos"])


def test_conta_pela_taco_muito_diferente_vira_aviso(settings, aluno):
    # O erro real: leite em pó (456) no lugar do líquido, 200 g = ~720 kcal a mais.
    errado = {
        **CAFE,
        "itens": [*CAFE_1[:2], {"alimento_id": 456, "gramas": 200}, CAFE_1[3]],
        "alternativas": [],
    }
    _, r = importar(settings, dieta([errado, ALMOCO]))
    assert any("Café da manhã" in a and "353" in a for a in r.pendente.args["avisos"])


def test_conta_pela_taco_parecida_nao_avisa(settings, aluno):
    _, r = importar(settings, dieta())
    assert not any("TACO" in a for a in r.pendente.args["avisos"])


def test_aprovar_faz_da_dieta_a_meta_profissional(settings, aluno):
    dados = dieta([CAFE, ALMOCO, {**ALMOCO, "nome": "Jantar"}])
    modelo, r = importar(settings, dados)
    assert r.pendente.args["meta_nova"] == {"kcal": 1475, "proteina_g": 143, "carbo_g": 202, "gordura_g": 18}
    falar(settings, modelo, decisao={"aprovar": True})
    metas = aluno.get("/api/hoje").json()["metas"]
    assert metas["kcal"] == 353 + 561 + 561 and metas["origem"] == "profissional"
    perfil = aluno.get("/api/perfil").json()["perfil"]
    assert perfil["meta_profissional_kcal"] == 1475


def test_planejado_hoje_traz_as_opcoes(settings, aluno, app):
    modelo, _ = importar(settings, dieta())
    falar(settings, modelo, decisao={"aprovar": True})
    app.state.agora = lambda: AGORA
    try:
        cafe = aluno.get("/api/cardapio/hoje").json()["hoje"]["refeicoes"][0]
    finally:
        del app.state.agora
    assert [o["nome"] for o in cafe["opcoes"]] == ["Opção 1", "Opção 3"]
    assert cafe["opcoes"][1]["itens"][0]["alimento_id"] == 182 and cafe["kcal"] == 353


def test_lista_de_compras_usa_so_a_opcao_padrao(settings, aluno):
    modelo, _ = importar(settings, dieta())
    falar(settings, modelo, decisao={"aprovar": True})
    lista = aluno.get("/api/compras").json()["lista"]
    banana = next(i for g in lista["grupos"] for i in g["itens"] if i["nome"].startswith("Banana"))
    assert banana["gramas"] == 80 * 7  # a opção 3 (160 g) não entra


def test_cardapio_do_coach_nao_pode_trazer_numeros_declarados(settings, aluno):
    """Senão o coach driblaria a trava de ±10% declarando a meta num prato de 50 g de banana."""
    truque = {
        "nome": "X",
        "itens": [{"alimento_id": 182, "gramas": 50}],
        "declarado": {"kcal": 2692, "proteina_g": 144, "carbo_g": 0, "gordura_g": 0},
    }
    modelo = roteiro(chamada("propor_cardapio", {"cardapio": dieta([truque]), "justificativa": "x"}), "Ok.")
    assert falar(settings, modelo, "monta").pendente is None


def _dieta_aprovada(settings):
    dados = dieta([CAFE, ALMOCO, {**ALMOCO, "nome": "Jantar"}])
    modelo, _ = importar(settings, dados)
    falar(settings, modelo, decisao={"aprovar": True})
    return dados


def test_editar_a_dieta_nao_muda_a_meta(settings, aluno):
    dados = _dieta_aprovada(settings)
    aluno_meta = aluno.get("/api/hoje").json()["metas"]["kcal"]
    troca = {**dados}
    troca["modelos"][0]["refeicoes"][2] = {**ALMOCO, "nome": "Jantar", "declarado": None}
    modelo = roteiro(
        chamada("propor_cardapio", {"cardapio": troca, "justificativa": "troca", "versao_base": 1}), "Ok."
    )
    r = falar(settings, modelo, "troca o jantar")
    assert r.pendente.args["meta_nova"] is None
    falar(settings, modelo, decisao={"aprovar": True})
    assert aluno.get("/api/hoje").json()["metas"]["kcal"] == aluno_meta


def test_sem_os_numeros_das_refeicoes_a_meta_sai_dos_alimentos(settings, aluno):
    # Dieta sem kcal escritas: a meta vira a soma pela TACO, mostrada no card para o aluno conferir.
    sem = {**ALMOCO, "nome": "Jantar", "declarado": None}
    _, r = importar(settings, dieta([CAFE, ALMOCO, sem]))
    (modelo,) = r.pendente.args["modelos"]
    assert r.pendente.args["meta_nova"]["kcal"] == round(modelo["kcal"])
    assert any("calculada pelos alimentos" in a for a in r.pendente.args["avisos"])


def test_meta_que_falha_ao_gravar_avisa_que_o_cardapio_foi_salvo(settings, aluno, monkeypatch):
    import hachibu.coach.ferramentas as f

    def quebra(*a, **k):
        raise RuntimeError("database is locked")

    monkeypatch.setattr(f, "gravar_perfil", quebra)
    dados = dieta([CAFE, ALMOCO, {**ALMOCO, "nome": "Jantar"}])
    modelo = roteiro(chamada("importar_cardapio", {"cardapio": dados, "justificativa": "x"}), "Ok.")
    falar(settings, modelo, "segue")
    falar(settings, modelo, decisao={"aprovar": True})
    assert aluno.get("/api/cardapio").json()["cardapio"]["origem"] == "profissional"
    resultado = next(m for m in modelo.recebidas[-1] if getattr(m, "type", "") == "tool").content
    assert "cardápio" in resultado and "meta não" in resultado


def test_opcao_padrao_com_nome_proprio(settings, aluno):
    mingau = {**CAFE, "nome_padrao": "Opção 2 (Mingau)"}
    _, r = importar(settings, dieta([mingau, ALMOCO]))
    nomes = [o["nome"] for o in r.pendente.args["modelos"][0]["refeicoes"][0]["opcoes"]]
    assert nomes == ["Opção 2 (Mingau)", "Opção 3"]
