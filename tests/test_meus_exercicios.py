"""Exercícios próprios: criar à mão e pelo coach, uso em todo lugar, isolamento, e a busca com apelidos."""

import json
from dataclasses import replace
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from hachibu.app import create_app
from hachibu.coach import ferramentas as f
from hachibu.db import connect
from hachibu.treino.exercicios import buscar, por_id, substitutos
from hachibu.treino.modelos import ExercicioPlano, PlanoIn
from tests.coach_fake import chamada, roteiro
from tests.test_metas import BASE

AGORA = datetime(2026, 12, 28, 15, 0, tzinfo=UTC)
REMADA = {
    "nome": "Remada na máquina do canto",
    "grupo": "costas",
    "padrao": "puxar_horizontal",
    "equipamento": "academia",
}


def criar(c, **mudancas):
    return c.post("/api/exercicios/meus", json=REMADA | mudancas)


def ids(c, q):
    return [e["id"] for e in c.get("/api/exercicios", params={"q": q}).json()]


def com_plano(settings, c, user_id=1):
    """Plano ativo do rascunho, como o coach gravaria."""
    db = connect(settings.db_path)
    f.aplicar_plano(db, user_id, PlanoIn.model_validate(f.rascunho_plano(db, user_id)["plano"]))
    db.close()
    return c.get("/api/plano").json()


# ---------- busca ----------


@pytest.mark.parametrize(
    ("q", "esperado"),
    [
        ("hip thrust", "elevacao_quadril_barra"),
        ("terra romeno", "stiff_barra"),
        ("Romeno halter", "stiff_halteres"),
        ("supino halteres inclinado", "supino_inclinado_halteres"),  # palavras em qualquer ordem
        ("supino_reto", "supino_reto"),
        ("adutora", "aducao_maquina"),
        ("remada alta polia", "remada_alta_polia"),
        ("remada unilateral polia", "remada_unilateral_polia"),
        ("abdominal com carga", "abdominal_carga"),
        ("obliquo com carga", "obliquo_carga"),
        ("rotação de tronco com carga", "rotacao_tronco_carga"),
        ("avião", "aviao"),
        ("bíceps", "rosca_direta"),
        ("posterior de coxa", "mesa_flexora"),
        ("trapézio", "encolhimento_barra"),
        ("mata borboleta", "crucifixo_maquina"),
        ("rosca direta com halteres", "rosca_halteres"),
        ("agachamento sumo halteres", "agachamento_sumo_halter"),
    ],
)
def test_busca_por_palavras_e_apelidos(q, esperado):
    assert esperado in [e.id for e in buscar(q)]


def test_quem_bate_pelo_nome_vem_antes_do_apelido():
    achados = [e.id for e in buscar("levantamento terra")]
    assert achados[0] == "levantamento_terra"
    assert buscar("posterior")[0].grupo == "posterior" and buscar("peito")[0].grupo == "peito"


def test_busca_casa_pelo_comeco_da_palavra():
    assert {e.id for e in buscar("pull up")} == {"barra_fixa"}


# ---------- à mão ----------


def test_cria_e_acha_na_busca_antes_dos_do_catalogo(aluno):
    r = criar(aluno)
    assert r.status_code == 201, r.text
    novo = r.json()
    assert novo == REMADA | {"id": novo["id"]}
    achados = aluno.get("/api/exercicios", params={"q": "remada máquina"}).json()
    assert achados[0]["id"] == novo["id"] and achados[0]["meu"] is True
    assert "remada_maquina" in [a["id"] for a in achados] and achados[1]["meu"] is False
    assert aluno.get("/api/exercicios/meus").json() == [novo]


def test_entra_na_sessao_no_plano_e_nos_substitutos(settings, aluno):
    id_ = criar(aluno).json()["id"]
    plano = com_plano(settings, aluno)
    dia = next(d for d in plano["dias"] if d["exercicios"])
    exercicios = [
        {"exercicio_id": id_, "series": 3, "reps_min": 8, "reps_max": 12, "descanso_s": 90},
        *[{k: v for k, v in e.items() if k not in ("nome", "grupo")} for e in dia["exercicios"][1:]],
    ]
    r = aluno.put(
        f"/api/plano/dias/{dia['dia']}/exercicios",
        json={"versao_base": plano["versao"], "exercicios": exercicios},
    )
    assert r.status_code == 200, r.text
    primeiro = r.json()["dias"][dia["dia"]]["exercicios"][0]
    assert (primeiro["nome"], primeiro["grupo"]) == (REMADA["nome"], "costas")
    sessao = aluno.post("/api/sessoes", json={"plano_dia": dia["dia"]}).json()
    assert sessao["exercicios"][0]["nome"] == REMADA["nome"]
    outro = criar(aluno, nome="Remada na corda").json()["id"]
    r = aluno.post(f"/api/sessoes/{sessao['id']}/exercicios", json={"exercicio_id": outro})
    assert r.json()["exercicios"][-1]["nome"] == "Remada na corda"
    trocas = aluno.get("/api/exercicios/remada_baixa/substitutos").json()
    assert {"id": id_, "nome": REMADA["nome"], "grupo": "costas", "tipo": "movimento"} in trocas
    assert "remada_baixa" in [t["id"] for t in aluno.get(f"/api/exercicios/{id_}/substitutos").json()]


def test_corrigir_muda_o_nome_em_todo_lugar(settings, aluno):
    id_ = criar(aluno).json()["id"]
    sessao = aluno.post("/api/sessoes", json={}).json()
    aluno.post(f"/api/sessoes/{sessao['id']}/exercicios", json={"exercicio_id": id_})
    r = aluno.put(f"/api/exercicios/meus/{id_}", json=REMADA | {"nome": "Remada articulada nova"})
    assert r.status_code == 200 and r.json()["id"] == id_
    (exercicio,) = aluno.get(f"/api/sessoes/{sessao['id']}").json()["exercicios"]
    assert exercicio["nome"] == "Remada articulada nova"
    assert ids(aluno, "remada articulada nova") == [id_]


def test_apagado_some_da_busca_e_dos_substitutos_mas_continua_onde_ja_esta(settings, aluno):
    id_ = criar(aluno).json()["id"]
    sessao = aluno.post("/api/sessoes", json={}).json()
    aluno.post(f"/api/sessoes/{sessao['id']}/exercicios", json={"exercicio_id": id_})
    assert aluno.delete(f"/api/exercicios/meus/{id_}").status_code == 204
    assert aluno.get("/api/exercicios/meus").json() == [] and id_ not in ids(aluno, "remada")
    assert id_ not in [t["id"] for t in aluno.get("/api/exercicios/remada_baixa/substitutos").json()]
    (exercicio,) = aluno.get(f"/api/sessoes/{sessao['id']}").json()["exercicios"]
    assert exercicio["nome"] == REMADA["nome"]
    assert aluno.delete(f"/api/exercicios/meus/{id_}").status_code == 404
    assert aluno.put(f"/api/exercicios/meus/{id_}", json=REMADA).status_code == 404


def test_criar_de_novo_o_apagado_traz_de_volta_o_mesmo_com_o_historico(aluno):
    id_ = criar(aluno).json()["id"]
    aluno.delete(f"/api/exercicios/meus/{id_}")
    r = criar(aluno, nome="remada na MAQUINA do canto", equipamento="casa_halteres")
    assert r.status_code == 201 and r.json()["id"] == id_
    assert r.json()["equipamento"] == "casa_halteres" and ids(aluno, "do canto") == [id_]


def test_nome_que_ja_existe_409(aluno):
    id_ = criar(aluno).json()["id"]
    assert criar(aluno, nome="remada  na maquina DO CANTO").status_code == 409
    # Também o do catálogo: dois "supino reto com barra" partiriam a última carga em duas.
    r = criar(aluno, nome="Supino reto com barra")
    assert (r.status_code, r.json()["detail"]) == (409, "exercicio_ja_existe")
    outro = criar(aluno, nome="Outro").json()["id"]
    assert aluno.put(f"/api/exercicios/meus/{outro}", json=REMADA).status_code == 409
    assert aluno.put(f"/api/exercicios/meus/{id_}", json=REMADA).status_code == 200


@pytest.mark.parametrize(
    "ruim", [{"nome": " "}, {"nome": "--"}, {"nome": "x" * 61}, {"grupo": "asa"}, {"padrao": "voar"}]
)
def test_recusa_o_que_nao_existe(aluno, ruim):
    assert criar(aluno, **ruim).status_code == 422


def test_core_e_panturrilha_tem_um_tipo_de_movimento_so(aluno):
    assert criar(aluno, grupo="core", padrao="isolado").json()["padrao"] == "core"
    r = criar(aluno, nome="Burrinho novo", grupo="panturrilha", padrao="isolado")
    assert r.json()["padrao"] == "panturrilha"
    # E os outros músculos não têm esses tipos: sem isto, ele nunca apareceria como troca.
    assert criar(aluno, padrao="core", nome="Outro").json()["padrao"] == "isolado"


def test_limite(aluno, monkeypatch):
    monkeypatch.setattr("hachibu.treino.meus_exercicios.LIMITE_PROPRIOS", 1)
    assert criar(aluno).status_code == 201
    assert criar(aluno, nome="Outro").json()["detail"] == "limite_de_exercicios"


def test_equipamento_filtra_o_que_o_coach_acha(settings, aluno):
    id_ = criar(aluno).json()["id"]
    db = connect(settings.db_path)
    assert id_ in [e["id"] for e in f.buscar_exercicio(db, 1, "do canto")]
    aluno.put("/api/perfil", json=BASE | {"equipamento": "peso_corporal"})
    assert f.buscar_exercicio(db, 1, "do canto") == []
    db.close()


# ---------- isolamento ----------


def test_exercicio_de_outro_usuario_nao_existe_para_mim(settings, aluno, make_user):
    id_ = criar(aluno).json()["id"]
    outro = make_user("outro@x.com")
    outro.put("/api/perfil", json=BASE)
    plano = com_plano(settings, outro, user_id=2)
    assert id_ not in ids(outro, "remada") and outro.get("/api/exercicios/meus").json() == []
    assert outro.put(f"/api/exercicios/meus/{id_}", json=REMADA).status_code == 404
    assert outro.delete(f"/api/exercicios/meus/{id_}").status_code == 404
    assert outro.get(f"/api/exercicios/{id_}/substitutos").json() == []
    assert id_ not in [t["id"] for t in outro.get("/api/exercicios/remada_baixa/substitutos").json()]
    dia = next(d for d in plano["dias"] if d["exercicios"])
    prescrito = {"exercicio_id": id_, "series": 3, "reps_min": 8, "reps_max": 12, "descanso_s": 90}
    r = outro.put(
        f"/api/plano/dias/{dia['dia']}/exercicios",
        json={"versao_base": plano["versao"], "exercicios": [prescrito]},
    )
    assert (r.status_code, r.json()["detail"]) == (422, "exercicio_inexistente")
    sessao = outro.post("/api/sessoes", json={"plano_dia": dia["dia"]}).json()
    url = f"/api/sessoes/{sessao['id']}/exercicios"
    assert outro.post(url, json={"exercicio_id": id_}).status_code == 422
    assert outro.put(f"{url}/0", json={"exercicio_id": id_}).status_code == 422
    db = connect(settings.db_path)
    db.execute("DELETE FROM sessoes")
    proposta = PlanoIn.model_validate(f.ler_plano(db, 2, AGORA)["plano"])
    proposta.dias[dia["dia"]].exercicios[0].exercicio_id = id_
    with pytest.raises(f.ErroFerramenta, match="fora do catálogo"):
        f.validar_proposta(db, 2, proposta, plano["versao"])
    with pytest.raises(f.ErroFerramenta, match="não existe"):
        f.validar_treino_do_dia(db, 2, dia["dia"], "x", [ExercicioPlano(**prescrito)])
    with pytest.raises(f.ErroFerramenta, match="não existe"):
        f.historico_exercicio(db, 2, id_)
    assert f.historico_exercicio(db, 1, id_)["nome"] == REMADA["nome"]
    assert f.buscar_exercicio(db, 2, "do canto") == []
    db.close()
    # O mesmo nome, em outra conta, é outro exercício.
    assert criar(outro).json()["id"] != id_


def test_volta_depois_de_reiniciar_e_nao_vaza_entre_bancos(settings, tmp_path, aluno):
    id_ = criar(aluno).json()["id"]
    create_app(replace(settings, db_path=str(tmp_path / "outro.db")))
    assert por_id(id_) is None
    c = TestClient(create_app(settings), cookies=aluno.cookies)
    assert por_id(id_).nome == REMADA["nome"] and ids(c, "do canto") == [id_]


def test_sem_dono_so_o_catalogo():
    assert all(e.dono is None for e in buscar(""))
    assert all(e.dono is None for e, _ in substitutos("supino_reto", "academia"))


# ---------- coach ----------


def test_coach_cria_so_depois_da_aprovacao(app, aluno):
    pedido = {"exercicios": [REMADA, REMADA | {"nome": "Cadeira solear", "grupo": "panturrilha"}]}
    app.state.modelo_coach = roteiro(chamada("propor_exercicios", pedido), "Criei os dois.")
    r = aluno.post("/api/coach", data={"mensagem": "cria"}).json()
    assert r["pendente"]["ferramenta"] == "propor_exercicios"
    assert r["pendente"]["args"]["exercicios"][0] == REMADA
    assert "Cadeira solear" in r["pendente"]["descricao"]
    assert aluno.get("/api/exercicios/meus").json() == []
    aluno.post(f"/api/coach/{r['thread_id']}/decisao", json={"aprovar": True})
    assert [e["nome"] for e in aluno.get("/api/exercicios/meus").json()] == [
        "Cadeira solear",
        "Remada na máquina do canto",
    ]


def test_coach_recusado_nao_cria(app, aluno):
    app.state.modelo_coach = roteiro(chamada("propor_exercicios", {"exercicios": [REMADA]}), "Certo.")
    r = aluno.post("/api/coach", data={"mensagem": "cria"}).json()
    aluno.post(f"/api/coach/{r['thread_id']}/decisao", json={"aprovar": False})
    assert aluno.get("/api/exercicios/meus").json() == []


def test_coach_recebe_o_id_do_que_ja_existe(settings, aluno):
    from hachibu.treino.meus_exercicios import ExercicioProprioIn

    id_ = criar(aluno).json()["id"]
    db = connect(settings.db_path)
    with pytest.raises(f.ErroFerramenta, match=id_):
        f.validar_exercicios(db, 1, [ExercicioProprioIn(**REMADA)])
    with pytest.raises(f.ErroFerramenta, match="supino_reto"):
        f.validar_exercicios(db, 1, [ExercicioProprioIn(**REMADA | {"nome": "Supino reto com barra"})])
    novo = ExercicioProprioIn(**REMADA | {"nome": "Novo"})
    with pytest.raises(f.ErroFerramenta, match="repetido"):
        f.validar_exercicios(db, 1, [novo, novo])
    with pytest.raises(f.ErroFerramenta):
        f.validar_exercicios(db, 1, [])
    criado = f.criar_exercicios(db, 1, [novo])
    assert json.loads(json.dumps(criado))["exercicios"][0]["id"].startswith("meu_")
    db.close()


def test_lote_que_falha_no_meio_nao_cria_nenhum(settings, aluno, monkeypatch):
    from hachibu.treino import meus_exercicios as m

    lista = [m.ExercicioProprioIn(**REMADA), m.ExercicioProprioIn(**REMADA | {"nome": "Outro"})]
    criar_um = m._criar

    def falha_no_segundo(db, user_id, dados):
        if dados.nome == "Outro":
            raise RuntimeError
        return criar_um(db, user_id, dados)

    monkeypatch.setattr(m, "_criar", falha_no_segundo)
    db = connect(settings.db_path)
    with pytest.raises(RuntimeError):
        f.criar_exercicios(db, 1, lista)
    db.close()
    assert aluno.get("/api/exercicios/meus").json() == [] and ids(aluno, "do canto") == []
