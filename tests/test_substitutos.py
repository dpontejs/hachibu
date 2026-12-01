"""Substitutos de um exercício na sessão (academia lotada): mesmo movimento primeiro, depois mesmo grupo."""

from hachibu.treino.exercicios import por_id, substitutos


def test_mesmo_movimento_antes_do_mesmo_grupo():
    lista = substitutos("supino_reto", "academia")
    tipos = [t for _, t in lista]
    assert tipos == sorted(tipos, key=lambda t: t != "movimento")  # todos os "movimento" antes
    movimento = {e.id for e, t in lista if t == "movimento"}
    grupo = {e.id for e, t in lista if t == "musculo"}
    assert {"supino_halteres", "supino_maquina", "flexao"} <= movimento
    assert {"crucifixo_halteres", "crossover"} <= grupo
    assert "supino_reto" not in movimento | grupo
    assert all(por_id(i).grupo == "peito" for i in movimento | grupo)


def test_respeita_o_equipamento_do_aluno():
    lista = substitutos("supino_reto", "peso_corporal")
    assert lista and all("peso_corporal" in e.equipamentos for e, _ in lista)


def test_isolado_sem_par_cai_no_mesmo_grupo():
    lista = substitutos("cadeira_extensora", "academia")
    assert lista and all(t == "musculo" and e.grupo == "quadriceps" for e, t in lista)


def test_exercicio_desconhecido_nao_tem_substitutos():
    assert substitutos("voo_do_dragao", "academia") == []


def test_rota_usa_o_equipamento_do_perfil(make_user):
    from tests.test_metas import BASE

    c = make_user()
    c.put("/api/perfil", json={**BASE, "equipamento": "peso_corporal"})
    r = c.get("/api/exercicios/supino_reto/substitutos")
    assert r.status_code == 200
    ids = [s["id"] for s in r.json()]
    assert "flexao" in ids and "supino_halteres" not in ids
    assert r.json()[0] == {
        "id": "flexao",
        "nome": por_id("flexao").nome,
        "grupo": "peito",
        "tipo": "movimento",
    }


def test_rota_sem_perfil_pede_o_perfil(make_user):
    assert make_user().get("/api/exercicios/supino_reto/substitutos").status_code == 409


def test_movimento_tem_o_mesmo_padrao_e_core_nao_substitui_puxada():
    base = por_id("barra_fixa")
    lista = substitutos("barra_fixa", "academia")
    assert all(e.padrao == base.padrao for e, t in lista if t == "movimento")
    # Superman (lombar, padrão core) está no grupo costas, mas não troca uma puxada.
    assert "superman" not in {e.id for e, _ in lista}
