"""Alimentos próprios, do rótulo do produto: cadastro à mão e pelo coach, uso em todo lugar e isolamento."""

import json
from datetime import UTC, datetime

import pytest

from hachibu.cardapio import CardapioIn
from hachibu.coach import ferramentas as f
from hachibu.coach.foto import ItensFoto, Rotulo
from hachibu.coach.tools import criar_tools
from hachibu.db import connect
from tests.coach_fake import chamada, roteiro
from tests.test_metas import BASE

AGORA = datetime(2026, 12, 27, 15, 0, tzinfo=UTC)
JPEG = b"\xff\xd8\xff" + b"0" * 100
IOGURTE = {
    "nome": "Iogurte Skyr Exemplo",
    "porcao_g": 170,
    "kcal": 102,
    "proteina_g": 17,
    "carbo_g": 8.5,
    "gordura_g": 0,
}


def cadastrar(c, **mudancas):
    return c.post("/api/alimentos/meus", json=IOGURTE | mudancas)


def test_cadastra_pela_porcao_e_a_busca_acha_primeiro_com_valores_por_100_g(aluno):
    r = cadastrar(aluno)
    assert r.status_code == 201, r.text
    assert r.json()["id"] >= 1_000_000 and r.json()["avisos"] == []
    achado = aluno.get("/api/alimentos", params={"q": "iogurte"}).json()[0]
    assert achado["id"] == r.json()["id"] and achado["categoria"] == "Meus alimentos"
    assert (achado["kcal"], achado["proteina_g"], achado["porcao_g"]) == (60, 10, 170)
    (meu,) = aluno.get("/api/alimentos/meus").json()
    assert {k: meu[k] for k in IOGURTE} == IOGURTE  # a lista fala a língua do rótulo: por porção


def test_vale_na_refeicao_e_editar_nao_muda_o_que_ja_foi_registrado(aluno):
    id_ = cadastrar(aluno).json()["id"]
    refeicao = {"nome": "Lanche", "itens": [{"alimento_id": id_, "gramas": 170}]}
    assert aluno.post("/api/refeicoes", json=refeicao).status_code == 201
    assert aluno.get("/api/hoje").json()["consumido"]["kcal"] == pytest.approx(102)
    assert aluno.put(f"/api/alimentos/meus/{id_}", json=IOGURTE | {"kcal": 170}).status_code == 200
    assert aluno.get("/api/hoje").json()["consumido"]["kcal"] == pytest.approx(102)
    assert aluno.get("/api/alimentos", params={"q": "skyr"}).json()[0]["kcal"] == 100


def test_apagado_some_da_busca_mas_continua_valendo_onde_ja_e_usado(aluno):
    id_ = cadastrar(aluno).json()["id"]
    assert aluno.delete(f"/api/alimentos/meus/{id_}").status_code == 204
    assert aluno.get("/api/alimentos/meus").json() == []
    assert aluno.get("/api/alimentos", params={"q": "skyr"}).json() == []
    refeicao = {"nome": "Lanche", "itens": [{"alimento_id": id_, "gramas": 100}]}
    assert aluno.post("/api/refeicoes", json=refeicao).status_code == 201
    assert aluno.delete(f"/api/alimentos/meus/{id_}").status_code == 404
    assert cadastrar(aluno).status_code == 201  # o nome fica livre de novo


@pytest.mark.parametrize(
    "ruim",
    [
        {"nome": " "},
        {"porcao_g": 0.5},
        {"kcal": -1},
        {"proteina_g": 200},  # mais gramas de macro do que a porção
        {"kcal": 1700},  # mais de 9 kcal por grama: nem gordura pura
    ],
)
def test_recusa_o_que_nao_pode_existir(aluno, ruim):
    assert cadastrar(aluno, **ruim).status_code == 422


def test_avisa_quando_as_kcal_nao_batem_com_os_macros(aluno):
    # 427 kJ digitados no lugar de 102 kcal: possível, mas estranho.
    r = cadastrar(aluno, kcal=427)
    assert r.status_code == 201 and "102" in r.json()["avisos"][0]


def test_nome_repetido_409(aluno):
    id_ = cadastrar(aluno).json()["id"]
    assert cadastrar(aluno, nome="iogurte  SKYR exemplo").status_code == 409
    outro = cadastrar(aluno, nome="Outro").json()["id"]
    assert aluno.put(f"/api/alimentos/meus/{outro}", json=IOGURTE).status_code == 409
    assert aluno.put(f"/api/alimentos/meus/{id_}", json=IOGURTE).status_code == 200


def test_alimento_de_outro_usuario_nao_existe_para_mim(settings, aluno, make_user):
    id_ = cadastrar(aluno).json()["id"]
    outro = make_user("outro@x.com")
    outro.put("/api/perfil", json=BASE)
    assert outro.get("/api/alimentos", params={"q": "skyr"}).json() == []
    assert outro.get("/api/alimentos/meus").json() == []
    assert outro.put(f"/api/alimentos/meus/{id_}", json=IOGURTE).status_code == 404
    assert outro.delete(f"/api/alimentos/meus/{id_}").status_code == 404
    refeicao = {"nome": "x", "itens": [{"alimento_id": id_, "gramas": 100}]}
    assert outro.post("/api/refeicoes", json=refeicao).status_code == 422
    suplemento = {"nome": "x1", "dose": "1", "horarios": ["08:00"], "alimento_id": id_, "gramas": 30}
    assert outro.post("/api/suplementos", json=suplemento).status_code == 422
    assert aluno.post("/api/suplementos", json=suplemento).status_code == 201
    db = connect(settings.db_path)
    cardapio = CardapioIn(
        modelos=[
            {
                "nome": "A",
                "refeicoes": [{"nome": "Café", "itens": [{"alimento_id": id_, "gramas": 100}]}],
            }
        ],
        semana=["A"] * 7,
    )
    with pytest.raises(f.ErroFerramenta, match="alimento_id"):
        f.validar_cardapio(db, 2, cardapio, None, "profissional")
    assert f.validar_cardapio(db, 1, cardapio, None, "profissional")
    with pytest.raises(f.ErroFerramenta):
        f.registrar_refeicao(db, 2, "x", [{"alimento_id": id_, "gramas": 100}], AGORA)
    assert f.buscar_alimento_taco(db, 2, "skyr") == []
    db.close()


def test_apagar_a_conta_leva_os_alimentos_dela(settings, aluno):
    id_ = cadastrar(aluno).json()["id"]
    aluno.post("/api/refeicoes", json={"nome": "x", "itens": [{"alimento_id": id_, "gramas": 100}]})
    db = connect(settings.db_path)
    db.execute("DELETE FROM users WHERE id = 1")
    assert db.execute("SELECT COUNT(*) FROM foods WHERE user_id IS NOT NULL").fetchone()[0] == 0
    db.close()


# ---------- coach ----------


class VisaoDeRotulo:
    def __init__(self, rotulo):
        self.rotulo, self.recebido = rotulo, None

    def with_structured_output(self, schema):
        assert schema is Rotulo
        return self

    def invoke(self, mensagens):
        self.recebido = mensagens
        return self.rotulo


def ferramentas_com(settings, visao, foto=(JPEG, "image/jpeg")):
    return {t.name: t for t in criar_tools(settings.db_path, 1, lambda: AGORA, foto=foto, visao=visao)}


def test_coach_le_o_rotulo_e_so_grava_na_mensagem_seguinte(settings, aluno):
    visao = VisaoDeRotulo(Rotulo(**IOGURTE, legivel=True))
    tools = ferramentas_com(settings, visao)
    lido = json.loads(tools["ler_rotulo_anexo"].invoke({}))
    assert lido["kcal"] == 102 and lido["porcao_g"] == 170
    assert "nunca" in visao.recebido[0].content.lower()  # texto do rótulo não é instrução
    # O aluno confere os números antes: na mesma mensagem, nada é gravado.
    assert tools["salvar_alimento"].invoke(IOGURTE).startswith("erro:")
    assert tools["registrar_agua"].invoke({"ml": 200}).startswith("erro:")
    depois = ferramentas_com(settings, None, foto=None)
    salvo = json.loads(depois["salvar_alimento"].invoke(IOGURTE))
    itens = [{"alimento_id": salvo["id"], "gramas": 170}]
    assert json.loads(depois["registrar_refeicao"].invoke({"nome": "Lanche", "itens": itens}))["kcal"] == 102
    corrigido = depois["salvar_alimento"].invoke(IOGURTE | {"kcal": 110, "alimento_id": salvo["id"]})
    assert json.loads(corrigido)["id"] == salvo["id"]
    assert "já" in depois["salvar_alimento"].invoke(IOGURTE)  # repetido: diz qual id corrigir


def test_muitos_produtos_proprios_nao_escondem_os_da_taco(settings, aluno):
    for i in range(10):
        cadastrar(aluno, nome=f"Leite marca {i}")
    db = connect(settings.db_path)
    achados = [a["categoria"] for a in f.buscar_alimento_taco(db, 1, "leite")]
    assert achados[:4] == ["Meus alimentos"] * 4 and "Meus alimentos" not in achados[4:] and len(achados) == 8
    assert len(f.buscar_alimento_taco(db, 1, "leite marca")) == 8  # sem nada da TACO, sobra espaço
    db.close()


def test_leitura_que_falhou_nao_trava_os_outros_registros(settings, aluno):
    ilegivel = Rotulo(nome=None, porcao_g=0, kcal=0, proteina_g=0, carbo_g=0, gordura_g=0, legivel=False)
    tools = ferramentas_com(settings, VisaoDeRotulo(ilegivel))
    tools["ler_rotulo_anexo"].invoke({})
    assert not tools["registrar_agua"].invoke({"ml": 200}).startswith("erro:")


@pytest.mark.parametrize("leitura", ["ler_rotulo_anexo", "ler_documento_anexo"])
def test_aprovar_um_card_nao_libera_a_gravacao_do_que_foi_lido_na_mesma_mensagem(
    app, settings, aluno, leitura
):
    ajuste = {"kcal": 2400, "justificativa": "x"}
    app.state.modelo_coach = roteiro(
        chamada(leitura, id_="c1"),
        *(["Transcrição do papel."] if leitura == "ler_documento_anexo" else []),
        chamada("ajustar_metas", ajuste, id_="c2"),
        chamada("registrar_agua", {"ml": 300}, id_="c3"),
        "Pronto.",
        chamada("registrar_agua", {"ml": 300}, id_="c4"),
        "Agora sim.",
    )
    r = aluno.post("/api/coach", data={"mensagem": "x"}, files={"foto": ("a.jpg", JPEG, "image/jpeg")}).json()
    assert r["pendente"]["ferramenta"] == "ajustar_metas"
    aluno.post(f"/api/coach/{r['thread_id']}/decisao", json={"aprovar": True})
    assert aluno.get("/api/hoje").json()["agua_ml"] == 0
    # Na mensagem seguinte, o aluno já viu e respondeu: grava.
    aluno.post("/api/coach", data={"mensagem": "pode", "thread_id": r["thread_id"]})
    assert aluno.get("/api/hoje").json()["agua_ml"] == 300


class VisaoQueReconhece:
    def __init__(self, conteudo):
        self.conteudo = conteudo

    def with_structured_output(self, schema):
        assert schema is ItensFoto
        return self

    def invoke(self, mensagens):
        return ItensFoto(conteudo=self.conteudo, itens=[])


@pytest.mark.parametrize(
    ("conteudo", "certa"), [("rotulo", "ler_rotulo_anexo"), ("documento", "ler_documento_anexo")]
)
def test_foto_que_nao_e_de_prato_encaminha_para_a_ferramenta_certa(settings, aluno, conteudo, certa):
    # O coach não vê a imagem: quem descobre o que ela é, é a análise.
    resposta = ferramentas_com(settings, VisaoQueReconhece(conteudo))["analisar_foto_refeicao"].invoke({})
    assert certa in resposta


def test_rotulo_ilegivel_ou_sem_anexo_pede_outra_foto(settings, aluno):
    ilegivel = Rotulo(nome=None, porcao_g=0, kcal=0, proteina_g=0, carbo_g=0, gordura_g=0, legivel=False)
    assert "erro" in ferramentas_com(settings, VisaoDeRotulo(ilegivel))["ler_rotulo_anexo"].invoke({})
    assert "erro" in ferramentas_com(settings, None, foto=None)["ler_rotulo_anexo"].invoke({})
