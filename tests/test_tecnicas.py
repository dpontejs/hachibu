"""Técnicas nas séries (drop set, rest-pause, falha, biset): plano, sessão, contas e edição à mão."""

import pytest
from pydantic import ValidationError

from hachibu.coach import ferramentas as f
from hachibu.db import connect
from hachibu.metas import PerfilIn
from hachibu.treino.base import gerar_plano_base
from hachibu.treino.diferencas import diferencas, mudancas_por_divisao, resumo_semana
from hachibu.treino.modelos import DiaPlano, ExercicioPlano, PlanoIn
from hachibu.treino.repositorio import gravar_plano, plano_ativo
from hachibu.treino.validador import minutos_musculacao, piso_musculacao, validar_plano
from tests.test_metas import BASE
from tests.test_sessoes import iniciar


def ex(id_="supino_reto", **campos):
    return ExercicioPlano(exercicio_id=id_, series=3, reps_min=8, reps_max=12, descanso_s=90, **campos)


@pytest.fixture
def db(settings, aluno):
    conn = connect(settings.db_path)
    gravar_plano(conn, 1, gerar_plano_base(PerfilIn(**BASE))[0], "coach")
    yield conn
    conn.close()


def marcar(c, sessao, ordem, carga, reps, **extra):
    corpo = {"ordem_exercicio": 0, "ordem": ordem, "carga_kg": carga, "reps": reps} | extra
    return c.put(f"/api/sessoes/{sessao}/series", json=corpo)


def test_plano_antigo_sem_os_campos_continua_valendo_e_enchimento_do_gemini_vira_vazio():
    e = ExercicioPlano.model_validate(
        {"exercicio_id": "supino_reto", "series": 3, "reps_min": 8, "reps_max": 12}
    )
    assert e.tecnica is None and e.biset is False
    assert ExercicioPlano.model_validate(e.model_dump() | {"tecnica": ""}).tecnica is None
    with pytest.raises(ValidationError):
        ExercicioPlano.model_validate(e.model_dump() | {"tecnica": "piramide"})


def test_biset_no_ultimo_exercicio_do_dia_nao_tem_com_quem_emendar():
    dia = DiaPlano(dia=0, nome="A", exercicios=[ex(biset=True), ex("rosca_direta", biset=True)])
    assert [e.biset for e in dia.exercicios] == [True, False]


def test_duracao_conta_o_biset_sem_descanso_e_a_queda_do_drop():
    normal = DiaPlano(dia=0, nome="A", exercicios=[ex(), ex("rosca_direta")])
    biset = DiaPlano(dia=0, nome="A", exercicios=[ex(biset=True), ex("rosca_direta")])
    drop = DiaPlano(dia=0, nome="A", exercicios=[ex(tecnica="drop_set"), ex("rosca_direta")])
    assert minutos_musculacao(normal) - minutos_musculacao(biset) == pytest.approx(3 * 90 / 60)
    assert minutos_musculacao(drop) - minutos_musculacao(normal) == pytest.approx(40 / 60)


def test_biset_economiza_tempo_sem_cair_no_minimo_da_sessao():
    # O mínimo protege o volume: emendar exercícios com as mesmas séries não pode exigir séries a mais.
    perfil = PerfilIn(**BASE)
    plano, _ = gerar_plano_base(perfil)
    plano.dias[0].exercicios = [e.model_copy(update={"biset": True}) for e in plano.dias[0].exercicios]
    plano = PlanoIn.model_validate(plano.model_dump())
    assert minutos_musculacao(plano.dias[0]) < piso_musculacao(perfil, perfil.dias_semana)
    assert not [e for e in validar_plano(plano, perfil) if "abaixo do mínimo" in e]


def test_card_mostra_a_tecnica_e_o_que_mudou():
    def plano(e):
        dias = [{"dia": i, "nome": "Descanso"} for i in range(1, 7)]
        outro = ex("rosca_direta")
        return PlanoIn(dias=[DiaPlano(dia=0, nome="A", exercicios=[e, outro]), *dias])

    antes, depois = plano(ex()), plano(ex(tecnica="drop_set", biset=True))
    assert "drop set na última" in resumo_semana(depois)[0]["itens"][0]
    assert "biset com o próximo" in resumo_semana(depois)[0]["itens"][0]
    assert len(diferencas(antes, depois)) == 1 and "drop set" in diferencas(antes, depois)[0]
    assert "drop set" in mudancas_por_divisao(antes, depois)["divisoes"][0]["mudancas"][0]


def editar(c, exercicios, dia=0, versao=1):
    return c.put(f"/api/plano/dias/{dia}/exercicios", json={"versao_base": versao, "exercicios": exercicios})


def do_dia(db):
    return [e.model_dump() for e in plano_ativo(db, 1)[1].dias[0].exercicios]


def test_editar_o_dia_a_mao_vira_versao_nova_e_a_sessao_copia_a_tecnica(aluno, db):
    exs = do_dia(db)
    exs[0] |= {"tecnica": "drop_set", "biset": True, "descanso_s": 125}
    r = editar(aluno, exs)
    assert r.status_code == 200, r.text
    assert r.json()["versao"] == 2
    primeiro = r.json()["dias"][0]["exercicios"][0]
    assert (primeiro["tecnica"], primeiro["biset"], primeiro["descanso_s"]) == ("drop_set", True, 125)
    s = iniciar(aluno, plano_dia=0)["exercicios"]
    assert (s[0]["tecnica"], s[0]["biset"], s[0]["descanso_s"]) == ("drop_set", True, 125)
    assert (s[1]["tecnica"], s[1]["biset"]) == (None, False)


def test_editar_sem_mudar_nada_nao_cria_versao(aluno, db):
    assert editar(aluno, do_dia(db)).json()["versao"] == 1


def test_editar_recusa_versao_velha_estrutura_errada_e_dia_sem_musculacao(aluno, db):
    exs = do_dia(db)
    assert editar(aluno, exs, versao=7).status_code == 409
    assert editar(aluno, []).status_code == 422
    assert editar(aluno, [exs[0], exs[0]]).status_code == 422
    assert editar(aluno, [exs[0] | {"exercicio_id": "nao_existe"}]).status_code == 422
    assert editar(aluno, [exs[0] | {"series": 11}]).status_code == 422
    assert editar(aluno, exs, dia=7).status_code == 422
    descanso = next(d.dia for d in plano_ativo(db, 1)[1].dias if not d.exercicios)
    assert editar(aluno, exs, dia=descanso).status_code == 422
    assert plano_ativo(db, 1)[0]["versao"] == 1


def test_editar_fora_do_perfil_salva_e_avisa(aluno, db):
    exs = [e | {"series": 10, "descanso_s": 300} for e in do_dia(db)]
    r = editar(aluno, exs)
    assert r.status_code == 200 and any("acima dos" in a for a in r.json()["avisos"])


def test_editar_plano_de_outro_nao_alcanca(db, make_user):
    outro = make_user("outro@x.com")
    outro.put("/api/perfil", json=BASE)
    assert editar(outro, do_dia(db)).status_code == 404


def test_tipo_da_serie_fica_gravado_e_o_padrao_e_normal(aluno, db):
    s = iniciar(aluno, plano_dia=0)["id"]
    marcar(aluno, s, 0, 60, 8)
    r = marcar(aluno, s, 1, 45, 8, tipo="drop")
    assert [x["tipo"] for x in r.json()["exercicios"][0]["feitas"]] == ["normal", "drop"]
    r = marcar(aluno, s, 1, 45, 8, tipo="falha")
    assert [x["tipo"] for x in r.json()["exercicios"][0]["feitas"]] == ["normal", "falha"]
    assert marcar(aluno, s, 2, 45, 8, tipo="xyz").status_code == 422


def test_aquecimento_fora_do_volume_da_forca_e_do_recorde_e_queda_nao_conta_como_serie(aluno, db, settings):
    s = iniciar(aluno, plano_dia=0)["id"]
    marcar(aluno, s, 0, 200, 10, tipo="aquecimento")
    marcar(aluno, s, 1, 60, 10)
    marcar(aluno, s, 2, 40, 10, tipo="drop")
    fim = aluno.post(f"/api/sessoes/{s}/finalizar").json()
    assert (fim["series"], fim["volume_kg"]) == (1, 1000)
    historico = f.historico_exercicio(db, 1, "supino_reto")
    assert historico["melhor"]["carga_kg"] == 60
    assert [x["tipo"] for x in historico["sessoes"][0]["series"]] == ["aquecimento", "normal", "drop"]
    ultima = aluno.get("/api/exercicios/supino_reto/ultima").json()
    assert ultima["series"][0]["tipo"] == "aquecimento"
    from datetime import date

    from hachibu.exportar import montar_html
    from hachibu.progresso import forca

    # Uma semana antes, 50 kg: a evolução compara com os 60 kg, não com os 200 do aquecimento.
    db.execute(
        "INSERT INTO sessoes (id, user_id, tipo, data, nome, iniciada_em, finalizada_em) SELECT 99, 1, tipo, "
        "date(data, '-7 days'), nome, iniciada_em, finalizada_em FROM sessoes WHERE id = ?",
        (s,),
    )
    db.execute("INSERT INTO series VALUES (99, 0, 0, 'supino_reto', 50, 10, 'x', 'normal')")
    hoje = date.fromisoformat(aluno.get("/api/hoje").json()["data"])
    (linha,) = forca(db, 1, hoje)
    assert linha["atual"] == pytest.approx(80, abs=0.1)
    html = montar_html(db, 1, {"plano", "historico"}, hoje)
    assert "200 kg × 10 (aquecimento)" in html and "40 kg × 10 (drop)" in html
    assert '<td class="num">60 kg × 10</td>' in html  # "Última vez" do plano: a melhor série de trabalho


def test_trocar_no_meio_passa_a_tecnica_e_o_biset_para_o_exercicio_novo(aluno, db):
    exs = do_dia(db)
    exs[0] |= {"tecnica": "rest_pause", "biset": True}
    editar(aluno, exs)
    s = iniciar(aluno, plano_dia=0)["id"]
    marcar(aluno, s, 0, 60, 8)
    r = aluno.put(f"/api/sessoes/{s}/exercicios/0", json={"exercicio_id": "supino_maquina"}).json()[
        "exercicios"
    ]
    assert [(e["tecnica"], e["biset"], e["volta"]) for e in r[:2]] == [
        (None, True, 0),
        ("rest_pause", True, 1),
    ]


def test_trocar_o_ultimo_do_biset_mantem_o_grupo_e_a_volta(aluno, db):
    exs = do_dia(db)
    exs[0] |= {"biset": True}
    editar(aluno, exs)
    s = iniciar(aluno, plano_dia=0)["id"]
    marcar(aluno, s, 0, 60, 8)
    corpo = {"ordem_exercicio": 1, "carga_kg": 50, "reps": 8}
    aluno.put(f"/api/sessoes/{s}/series", json=corpo | {"ordem": 0})
    aluno.put(f"/api/sessoes/{s}/series", json=corpo | {"ordem": 1, "tipo": "drop"})
    r = aluno.put(f"/api/sessoes/{s}/exercicios/1", json={"exercicio_id": "remada_maquina"}).json()[
        "exercicios"
    ]
    # O par que sobrou segue emendado com o novo, que entra na segunda volta (a queda não é uma volta).
    assert [(e["biset"], e["volta"]) for e in r[:4]] == [(True, 0), (True, 0), (False, 1), (False, 0)]


def test_treino_do_dia_do_coach_nao_deixa_biset_sobrando_no_ultimo(aluno, db):
    from datetime import UTC, datetime

    exs = [ex(biset=True), ex("rosca_direta", biset=True)]
    card = f.validar_treino_do_dia(db, 1, 0, "Curto", exs)
    assert ["biset" in i for i in card["itens"]] == [True, False]
    f.aplicar_treino_do_dia(db, 1, 0, "Curto", exs, datetime.now(UTC), "America/Sao_Paulo")
    aberta = aluno.get("/api/sessoes/aberta").json()
    assert [e["biset"] for e in aberta["exercicios"]] == [True, False]


def test_sessao_so_de_aquecimento_nao_conta_como_treino_nem_vira_a_ultima_vez(aluno, db):
    s = iniciar(aluno, plano_dia=0)["id"]
    marcar(aluno, s, 0, 60, 8)
    aluno.post(f"/api/sessoes/{s}/finalizar")
    fila = aluno.get("/api/plano").json()["fila"]
    outra = iniciar(aluno, plano_dia=fila["proximo"])["id"]
    marcar(aluno, outra, 0, 20, 12, tipo="aquecimento")
    aluno.post(f"/api/sessoes/{outra}/finalizar")
    assert aluno.get("/api/plano").json()["fila"]["proximo"] == fila["proximo"]
    hoje = aluno.get("/api/hoje").json()["data"]
    feitas = aluno.get(f"/api/sessoes?de={hoje}&ate={hoje}").json()
    assert [x["series"] for x in feitas] == [1, 0]
    terceira = iniciar(aluno, plano_dia=0)["id"]
    marcar(aluno, terceira, 0, 20, 12, tipo="aquecimento")
    aluno.post(f"/api/sessoes/{terceira}/finalizar")
    assert aluno.get("/api/exercicios/supino_reto/ultima").json()["series"][0]["carga_kg"] == 60
