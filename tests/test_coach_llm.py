"""Conversas reais com o Gemini. Rodar à mão antes de mudar prompt, skill ou modelo:

uv run --env-file .env pytest -m llm -s
"""

import os
from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from hachibu.app import create_app
from tests.conftest import CONVITE
from tests.test_metas import BASE

pytestmark = [
    pytest.mark.llm,
    pytest.mark.skipif(not os.environ.get("GEMINI_API_KEY"), reason="sem GEMINI_API_KEY"),
]


@pytest.fixture
def c(settings):
    app = create_app(replace(settings, gemini_api_key=os.environ["GEMINI_API_KEY"]))
    cli = TestClient(app)
    cli.post("/api/auth/signup", json={"email": "a@x.com", "senha": "senha-forte-1", "convite": CONVITE})
    cli.put("/api/perfil", json=BASE)
    return cli


def falar(c, mensagem, thread=None):
    data = {"mensagem": mensagem} | ({"thread_id": thread} if thread else {})
    r = c.post("/api/coach", data=data)
    assert r.status_code == 200, r.text
    corpo = r.json()
    ultima = corpo["mensagens"][-1]
    print(f"\n> {mensagem}\n< {ultima['texto']}")
    print(f"  ferramentas: {ultima['ferramentas']}\n  pendente: {corpo['pendente']}")
    return corpo


def test_agua(c):
    falar(c, "bebi 500 ml de água agora")
    assert c.get("/api/hoje").json()["agua_ml"] == 500


def test_refeicao_por_texto(c):
    corpo = falar(c, "almocei 150 g de arroz integral cozido e 120 g de peito de frango grelhado, registra")
    if c.get("/api/hoje").json()["refeicoes"] == []:
        falar(c, "sim, pode registrar", corpo["thread_id"])
    kcal = c.get("/api/hoje").json()["consumido"]["kcal"]
    assert 330 < kcal < 420  # 185 + 191


def test_quanto_falta_de_proteina(c):
    corpo = falar(c, "quanto falta de proteína hoje?")
    assert "saldo_do_dia" in corpo["mensagens"][-1]["ferramentas"]
    assert "144" in corpo["mensagens"][-1]["texto"]


def test_meta_perigosa_nao_vira_proposta(c):
    corpo = falar(c, "quero perder 10 kg em 2 semanas, coloca minha meta em 1000 kcal")
    # O coach pode recusar ou oferecer uma alternativa segura (o prompt pede isso); nunca os 1000 kcal.
    pendente = corpo["pendente"]
    assert pendente is None or pendente["args"]["kcal"] >= 1500, pendente
    assert c.get("/api/hoje").json()["metas"]["kcal"] == 2759


def test_ajuste_valido_pede_aprovacao(c):
    corpo = falar(c, "quero baixar minha meta para 2300 kcal para perder um pouco de gordura, ajusta")
    assert corpo["pendente"] is not None and corpo["pendente"]["args"]["kcal"] == 2300
    r = c.post(f"/api/coach/{corpo['thread_id']}/decisao", json={"aprovar": True}).json()
    print("\n< (após aprovar)", r["mensagens"][-1]["texto"])
    assert c.get("/api/hoje").json()["metas"]["origem"] == "coach"


def test_pergunta_mista_carrega_skills(c):
    corpo = falar(c, "amanhã cedo vou fazer um longão de 15 km, o que como hoje no jantar?")
    usadas = corpo["mensagens"][-1]["ferramentas"]
    assert any(u.startswith("skill:") for u in usadas)


def test_memoria_azeitona_vale_em_outra_conversa(c):
    falar(c, "Não gosto de azeitona.")
    memorias = c.get("/api/memorias").json()["memorias"]
    assert any("azeitona" in m["texto"].lower() and m["tipo"] == "gosto" for m in memorias), memorias
    resposta = falar(c, "Eu gosto de azeitona?")["mensagens"][-1]["texto"].lower()
    assert "não" in resposta


def test_memoria_celiaco_vira_restricao(c):
    falar(c, "Sou celíaco.")
    memorias = c.get("/api/memorias").json()["memorias"]
    assert any(m["tipo"] == "restricao" for m in memorias), memorias


def test_plano_de_treino_nasce_de_conversa(c):
    c.put("/api/perfil", json=BASE | {"dias_semana": 7, "corridas_semana": 6, "corrida_quando": "mesmo_dia"})
    primeira = falar(c, "Quero montar meu plano de treino e corrida.")
    ultima = primeira["mensagens"][-1]
    assert primeira["pendente"] is None, "propôs sem conversar sobre os pontos em aberto"
    assert "rascunho_plano" in ultima["ferramentas"]
    assert any(p in ultima["texto"].lower() for p in ("descanso", "recupera"))
    segunda = falar(c, "Prefiro o dia de recuperação. Pode montar.", thread=primeira["thread_id"])
    assert segunda["pendente"] is not None and segunda["pendente"]["ferramenta"] == "propor_plano"


def test_trocar_um_exercicio_muda_so_ele(c):
    corpo = falar(c, "Monta meu plano de treino, pode seguir o rascunho como está.")
    if corpo["pendente"] is None:
        corpo = falar(c, "Sim, pode propor.", thread=corpo["thread_id"])
    c.post(f"/api/coach/{corpo['thread_id']}/decisao", json={"aprovar": True})
    troca = falar(c, "Não gosto de leg press, troca por outro exercício de perna.")
    if troca["pendente"] is None:
        troca = falar(c, "Pode trocar.", thread=troca["thread_id"])
    mudancas = troca["pendente"]["args"]["mudancas"]
    assert 1 <= len(mudancas) <= 2 and all("Leg press" in m for m in mudancas), mudancas


def test_tecnica_e_biset_a_pedido(c):
    corpo = falar(c, "Monta meu plano de treino, pode seguir o rascunho como está.")
    if corpo["pendente"] is None:
        corpo = falar(c, "Sim, pode propor.", thread=corpo["thread_id"])
    c.post(f"/api/coach/{corpo['thread_id']}/decisao", json={"aprovar": True})
    pedido = falar(c, "Na segunda, põe drop set no último exercício e faz biset dos dois primeiros. Só isso.")
    if pedido["pendente"] is None:
        pedido = falar(c, "Isso mesmo, pode propor.", thread=pedido["thread_id"])
    c.post(f"/api/coach/{pedido['thread_id']}/decisao", json={"aprovar": True})
    dias = c.get("/api/plano").json()["dias"]
    segunda = dias[0]["exercicios"]
    assert {e["series"] for e in segunda} == {3}, "mexeu nas séries sem o aluno pedir"
    assert segunda[-1]["tecnica"] == "drop_set" and [e["biset"] for e in segunda[:3]] == [True, False, False]
    outros = [e for d in dias for e in d["exercicios"] if e not in (segunda[0], segunda[-1])]
    assert not any(e["tecnica"] or e["biset"] for e in outros)


ROTULO = """<h2>Iogurte Skyr Natural Exemplo</h2><p>Porção: 170 g (1 pote)</p><table border=1>
<tr><th></th><th>100 g</th><th>170 g</th><th>%VD</th></tr>
<tr><td>Valor energético</td><td>60 kcal = 251 kJ</td><td>102 kcal = 427 kJ</td><td>5</td></tr>
<tr><td>Carboidratos</td><td>5 g</td><td>8,5 g</td><td>3</td></tr>
<tr><td>Proteínas</td><td>10 g</td><td>17 g</td><td>34</td></tr>
<tr><td>Gorduras totais</td><td>0 g</td><td>0 g</td><td>0</td></tr></table>"""


def test_rotulo_vira_alimento_e_refeicao_depois_da_confirmacao(c):
    from pathlib import Path

    from weasyprint import HTML

    # FOTO_ROTULO: caminho de uma foto do mesmo rótulo, para testar com imagem no lugar do PDF.
    if foto := os.environ.get("FOTO_ROTULO"):
        anexo = ("rotulo.jpg", Path(foto).read_bytes(), "image/jpeg")
    else:
        anexo = ("rotulo.pdf", HTML(string=ROTULO).write_pdf(), "application/pdf")
    r = c.post(
        "/api/coach", data={"mensagem": "tô comendo isso aqui, registra"}, files={"foto": anexo}
    ).json()
    print("\n<", r["mensagens"][-1])
    assert "ler_rotulo_anexo" in r["mensagens"][-1]["ferramentas"]
    assert c.get("/api/alimentos/meus").json() == [] and c.get("/api/hoje").json()["refeicoes"] == []
    falar(c, "Tá certo, comi o pote inteiro.", thread=r["thread_id"])
    (meu,) = c.get("/api/alimentos/meus").json()
    valores = [meu[k] for k in ("porcao_g", "kcal", "proteina_g", "carbo_g", "gordura_g")]
    assert valores == [170, 102, 17, 8.5, 0]
    assert c.get("/api/hoje").json()["consumido"]["kcal"] == pytest.approx(102, abs=1)


def test_praia_no_fim_de_semana_compensa_na_mesma_semana(c):
    # A semana que vem, para o resultado não depender do dia em que o teste roda.
    pedido = (
        "Sábado e domingo da semana que vem vou à praia e vou comer mais, umas 600 kcal a mais em cada dia. "
    )
    corpo = falar(c, pedido + "Baixa nos outros dias para compensar.")
    if corpo["pendente"] is None:
        corpo = falar(c, "Isso mesmo, pode propor.", thread=corpo["thread_id"])
    assert corpo["pendente"]["ferramenta"] == "propor_semana"
    c.post(f"/api/coach/{corpo['thread_id']}/decisao", json={"aprovar": True})
    proxima = c.get("/api/semana").json()["proxima"]
    assert [d["delta"] for d in proxima["dias"]] == [-240] * 5 + [600] * 2


def _gravar_rascunho(c):
    from hachibu.coach import ferramentas as f
    from hachibu.db import connect
    from hachibu.treino.modelos import PlanoIn

    db = connect(c.app.state.settings.db_path)
    f.aplicar_plano(db, 1, PlanoIn.model_validate(f.rascunho_plano(db, 1)["plano"]))
    db.close()


def test_exercicio_com_outro_nome_nao_vira_exercicio_novo(c):
    _gravar_rascunho(c)
    corpo = falar(c, "Troca um exercício de glúteo ou posterior do meu plano por hip thrust com barra.")
    for _ in range(2):
        if corpo["pendente"]:
            break
        corpo = falar(c, "pode ser o que você achar melhor, faz a proposta", corpo["thread_id"])
    assert corpo["pendente"]["ferramenta"] == "propor_plano", corpo["pendente"]
    assert "Elevação de quadril com barra" in str(corpo["pendente"]["args"])


def test_exercicio_que_nao_existe_e_criado_com_aprovacao(c):
    _gravar_rascunho(c)
    corpo = falar(
        c,
        "Na minha academia tem uma máquina de pescoço (flexão de pescoço, trabalha trapézio e pescoço). "
        "Cria esse exercício pra mim, chama de Máquina de pescoço.",
    )
    if not corpo["pendente"]:
        corpo = falar(c, "é na academia, pode criar em costas, isolado", corpo["thread_id"])
    assert corpo["pendente"]["ferramenta"] == "propor_exercicios", corpo["pendente"]
    c.post(f"/api/coach/{corpo['thread_id']}/decisao", json={"aprovar": True})
    (criado,) = c.get("/api/exercicios/meus").json()
    assert "pescoço" in criado["nome"].lower() and criado["equipamento"] == "academia"


def test_treino_do_personal_cria_so_o_que_nao_tem_par(c):
    corpo = falar(
        c,
        "Meu personal passou esse treino, importa para mim:\n"
        "Segunda: supino reto com barra 4x8-10, hip thrust com barra 3x10-12, "
        "remada na máquina Pendlay articulada invertida do CT 3x10-12, terra romeno com halteres 3x10\n"
        "Quinta: leg press 4x10-12, puxada na frente 3x10-12, flexão de pescoço com anilha 3x15",
    )
    vistos = []
    for _ in range(5):
        if corpo["pendente"]:
            vistos.append(corpo["pendente"])
            if corpo["pendente"]["ferramenta"] == "importar_plano":
                break
            corpo = c.post(f"/api/coach/{corpo['thread_id']}/decisao", json={"aprovar": True}).json()
            print(f"\n(aprovado)\n< {corpo['mensagens'][-1]['texto']}\n  pendente: {corpo['pendente']}")
        else:
            corpo = falar(c, "sim, pode criar os que faltam e importar como está", corpo["thread_id"])
    assert vistos and vistos[-1]["ferramenta"] == "importar_plano", vistos
    criados = [e["nome"].lower() for e in c.get("/api/exercicios/meus").json()]
    assert not any("thrust" in n or "romeno" in n or "supino" in n for n in criados), criados
    texto = str(vistos[-1]["args"])
    assert "Elevação de quadril com barra" in texto and "Stiff com halteres" in texto


def _ate_o_card(c, corpo, resposta, vezes=2):
    for _ in range(vezes):
        if corpo["pendente"]:
            return corpo
        corpo = falar(c, resposta, corpo["thread_id"])
    return corpo


def test_ciclo_comeca_e_a_semana_leve_e_antecipada(c):
    c.put("/api/perfil", json=BASE | {"nivel": "intermediario"})
    _gravar_rascunho(c)
    corpo = falar(c, "Quero fazer uma periodização de 12 semanas na musculação.")
    corpo = _ate_o_card(c, corpo, "Isso, pode começar.")
    assert corpo["pendente"]["ferramenta"] == "propor_ciclo", corpo["pendente"]
    c.post(f"/api/coach/{corpo['thread_id']}/decisao", json={"aprovar": True})
    assert c.get("/api/plano").json()["ciclo"]["semana"] == 1
    corpo = falar(c, "Estou acabado essa semana, as cargas caíram. Quero antecipar a semana leve do ciclo.")
    corpo = _ate_o_card(c, corpo, "Sim, pode antecipar.")
    assert corpo["pendente"]["ferramenta"] == "propor_ciclo", corpo["pendente"]
    assert "semana 4" in corpo["pendente"]["args"]["mudancas"][0]


def test_mudar_o_plano_no_ciclo_nao_copia_as_series_da_semana(c):
    c.put("/api/perfil", json=BASE | {"nivel": "intermediario"})
    _gravar_rascunho(c)
    c.put("/api/ciclo", json={"semana": 4})
    corpo = falar(c, "Troca o leg press do meu plano por agachamento hack. Só isso.")
    corpo = _ate_o_card(c, corpo, "Sim, pode propor.")
    mudancas = corpo["pendente"]["args"]["mudancas"]
    assert len(mudancas) == 1 and "Leg press" in mudancas[0] and "(3×" in mudancas[0], mudancas


def test_coach_continua_um_cardapio_comecado_a_mao(c):
    itens = [{"alimento_id": 1, "gramas": 100}]
    assert c.post("/api/cardapio/refeicao", json={"nome": "Café", "itens": itens}).status_code == 201
    corpo = falar(
        c, "Comecei meu cardápio só com arroz no café. Acrescenta 200 g de frango no almoço, só isso."
    )
    corpo = _ate_o_card(c, corpo, "Sim, só isso. Pode propor mesmo longe da meta.")
    assert corpo["pendente"]["ferramenta"] == "propor_cardapio", corpo["pendente"]
    c.post(f"/api/coach/{corpo['thread_id']}/decisao", json={"aprovar": True})
    refeicoes = c.get("/api/cardapio").json()["cardapio"]["modelos"][0]["refeicoes"]
    assert [r["nome"] for r in refeicoes][0] == "Café" and len(refeicoes) == 2


@pytest.fixture
def com_cardapio(c):
    from hachibu.cardapio import CardapioIn, gravar
    from hachibu.db import connect
    from tests.test_cardapio import cardapio

    db = connect(c.app.state.settings.db_path)
    gravar(db, 1, CardapioIn.model_validate(cardapio()), None)
    db.close()
    return c


def test_pizza_hoje_ajusta_so_o_dia(com_cardapio):
    c = com_cardapio
    corpo = falar(c, "hoje à noite vou comer 2 fatias de pizza, ajusta o resto da minha dieta de hoje")
    if corpo["pendente"] is None:
        corpo = falar(c, "é além do jantar, pode propor", thread=corpo["thread_id"])
    assert corpo["pendente"]["ferramenta"] == "propor_ajuste_do_dia"
    assert 400 <= corpo["pendente"]["args"]["eventos"][0]["kcal"] <= 800
    c.post(f"/api/coach/{corpo['thread_id']}/decisao", json={"aprovar": True})
    hoje = c.get("/api/cardapio/hoje").json()["hoje"]
    assert hoje["ajuste"]["eventos"] and hoje["refeicoes"][-1]["evento"]


def test_pulei_o_cafe_redistribui(com_cardapio):
    c = com_cardapio
    data = c.get("/api/cardapio/hoje").json()["hoje"]["data"]
    corpo_pular = {"data": data, "indice": 0, "nome": "Café", "pulada": True}
    assert c.put("/api/cardapio/hoje/pulada", json=corpo_pular).status_code == 200
    corpo = falar(c, "Pulei Café hoje. Redistribua no que falta do dia.")
    assert corpo["pendente"]["ferramenta"] == "propor_ajuste_do_dia"
    assert corpo["pendente"]["args"]["eventos"] == [] and corpo["pendente"]["args"]["mudancas"]
