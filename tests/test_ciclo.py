"""Ciclo de 12 semanas: o ajuste por semana, a contagem por voltas do rodízio, as rotas e o coach."""

from datetime import UTC, datetime, timedelta

import pytest

from hachibu.coach import ferramentas as f
from hachibu.db import connect
from hachibu.metas import PerfilIn
from hachibu.treino.base import plano_base
from hachibu.treino.ciclo import ajustar, ler_ciclo
from hachibu.treino.exercicios import por_id
from hachibu.treino.modelos import ExercicioPlano, PlanoIn
from hachibu.treino.repositorio import gravar_plano, plano_ativo
from hachibu.treino.validador import validar_plano
from tests.coach_fake import chamada, roteiro
from tests.test_metas import BASE

# Tempo de sobra: as séries a mais cabem na sessão.
PERFIL = PerfilIn(**BASE | {"minutos_sessao": 90})


@pytest.fixture
def db(settings, aluno):
    conn = connect(settings.db_path)
    gravar_plano(conn, 1, plano_base(PERFIL), "coach")
    aluno.put("/api/perfil", json=BASE | {"minutos_sessao": 90})
    yield conn
    conn.close()


def series(dias):
    return sum(e.series for d in dias for e in d)


def treinar(db, aluno, vezes=1):
    """Finaliza `vezes` treinos do rodízio, um por dia da fila, com uma série cada."""
    for _ in range(vezes):
        dia = aluno.get("/api/plano").json()["fila"]["proximo"]
        s = aluno.post("/api/sessoes", json={"plano_dia": dia}).json()
        aluno.put(f"/api/sessoes/{s['id']}/series", json={"ordem_exercicio": 0, "ordem": 0, "reps": 8})
        assert aluno.post(f"/api/sessoes/{s['id']}/finalizar").status_code == 200


def divisoes(db):
    return sum(1 for d in plano_ativo(db, 1)[1].dias if d.exercicios)


# ---------- o ajuste ----------


def test_volume_sobe_por_bloco_e_cai_na_semana_leve():
    plano = plano_base(PERFIL)
    base = series([d.exercicios for d in plano.dias])
    porsemana = [series(ajustar(plano, PERFIL, s)) for s in range(1, 13)]
    assert porsemana[0] == porsemana[1] == porsemana[2] == base
    assert base < porsemana[4] < porsemana[8]
    for i in (3, 7, 11):
        assert 0.5 * base <= porsemana[i] <= 0.7 * base


def test_series_a_mais_so_nos_principais_e_o_plano_nao_muda():
    plano = plano_base(PERFIL)
    antes = plano.model_dump_json()
    for dia, ajustado in zip(plano.dias, ajustar(plano, PERFIL, 9), strict=True):
        assert [e.exercicio_id for e in ajustado] == [e.exercicio_id for e in dia.exercicios]
        for e, a in zip(dia.exercicios, ajustado, strict=True):
            assert a.series - e.series in (0, 1)
            if a.series > e.series:
                assert por_id(e.exercicio_id).padrao not in ("isolado", "core", "panturrilha")
    assert plano.model_dump_json() == antes


def test_series_a_mais_respeitam_o_tempo_e_o_limite_por_musculo():
    apertado = PERFIL.model_copy(update={"minutos_sessao": 45})
    plano = plano_base(apertado)
    antes = set(validar_plano(plano, apertado))
    dias = [
        d.model_copy(update={"exercicios": [ExercicioPlano(**e.model_dump(exclude={"rir"})) for e in a]})
        for d, a in zip(plano.dias, ajustar(plano, apertado, 9), strict=True)
    ]
    assert {e for e in validar_plano(PlanoIn(dias=dias), apertado) if "abaixo" not in e} <= antes


def test_biset_nao_ganha_serie_e_semana_leve_tira_a_tecnica():
    plano = plano_base(PERFIL)
    dia = next(d for d in plano.dias if d.exercicios)
    dia.exercicios[0].biset = True
    dia.exercicios[-1].tecnica = "drop_set"
    forte = ajustar(plano, PERFIL, 9)[dia.dia]
    assert [forte[0].series, forte[1].series] == [dia.exercicios[0].series, dia.exercicios[1].series]
    assert forte[-1].tecnica == "drop_set"
    leve = ajustar(plano, PERFIL, 4)[dia.dia]
    assert leve[0].biset and all(e.tecnica is None for e in leve)


def test_reserva_zero_so_em_isolado_e_core_sem_reserva():
    plano = plano_base(PERFIL)
    vistos = set()
    for s in range(1, 13):
        for e in (e for d in ajustar(plano, PERFIL, s) for e in d):
            padrao = por_id(e.exercicio_id).padrao
            vistos.add(padrao)
            assert (e.rir is None) == (padrao == "core")
            if e.rir == 0:
                assert padrao in ("isolado", "panturrilha")
            if s % 4 == 0 and padrao != "core":
                assert e.rir == 3
    assert "core" in vistos


# ---------- a semana ----------


def test_sem_ciclo_nada_muda(db, aluno):
    plano = aluno.get("/api/plano").json()
    assert plano["ciclo"] is None
    s = aluno.post("/api/sessoes", json={"plano_dia": plano["fila"]["proximo"]}).json()
    assert all(e["rir"] is None for e in s["exercicios"])


def test_a_semana_e_uma_volta_do_rodizio(db, aluno):
    treinar(db, aluno)  # antes do ciclo: não conta
    assert aluno.put("/api/ciclo", json={}).status_code == 204
    n = divisoes(db)
    ciclo = aluno.get("/api/plano").json()["ciclo"]
    assert (ciclo["semana"], ciclo["treinos_feitos"], ciclo["treinos"]) == (1, 0, n)
    treinar(db, aluno, n - 1)
    ciclo = aluno.get("/api/plano").json()["ciclo"]
    assert (ciclo["semana"], ciclo["treinos_feitos"]) == (1, n - 1)
    treinar(db, aluno)
    ciclo = aluno.get("/api/plano").json()["ciclo"]
    assert (ciclo["semana"], ciclo["treinos_feitos"], ciclo["bloco"], ciclo["leve"]) == (2, 0, 1, False)


def test_treino_vazio_ou_livre_nao_conta(db, aluno):
    aluno.put("/api/ciclo", json={})
    dia = aluno.get("/api/plano").json()["fila"]["proximo"]
    for corpo in ({"plano_dia": dia}, {}):
        s = aluno.post("/api/sessoes", json=corpo).json()
        aluno.post(f"/api/sessoes/{s['id']}/finalizar")
    assert aluno.get("/api/plano").json()["ciclo"]["treinos_feitos"] == 0


def test_mudar_o_numero_de_divisoes_nao_faz_a_semana_pular(db, aluno):
    aluno.put("/api/ciclo", json={})
    n = divisoes(db)
    treinar(db, aluno, n + n // 2)
    plano = plano_ativo(db, 1)[1]
    tirar = [d.dia for d in plano.dias if d.exercicios][-2:]
    for d in tirar:
        plano.dias[d].exercicios = []
    gravar_plano(db, 1, plano, "coach")
    ciclo = ler_ciclo(db, 1, plano)
    assert ciclo["semana"] == 2 and ciclo["treinos"] == n - 2


def test_a_sessao_abre_com_as_series_e_a_reserva_da_semana(db, aluno):
    aluno.put("/api/ciclo", json={"semana": 4})
    plano = aluno.get("/api/plano").json()
    dia = plano["fila"]["proximo"]
    assert plano["ciclo"]["leve"] is True
    s = aluno.post("/api/sessoes", json={"plano_dia": dia}).json()
    ajustados = plano["ciclo"]["dias"][dia]
    assert [(e["series_planejadas"], e["rir"]) for e in s["exercicios"]] == [
        (a["series"], a["rir"]) for a in ajustados
    ]
    assert ajustados[0]["series"] < plano["dias"][dia]["exercicios"][0]["series"]
    # Trocar o exercício mantém a reserva; com série feita, o que entra abaixo também.
    url = f"/api/sessoes/{s['id']}"
    aluno.put(f"{url}/exercicios/0", json={"exercicio_id": "supino_maquina"})
    aluno.put(f"{url}/series", json={"ordem_exercicio": 0, "ordem": 0, "reps": 8})
    s = aluno.put(f"{url}/exercicios/0", json={"exercicio_id": "supino_smith"}).json()
    assert [e["rir"] for e in s["exercicios"][:2]] == [3, 3]


def test_editar_o_dia_mexe_na_base_e_nao_no_ajuste(db, aluno):
    aluno.put("/api/ciclo", json={"semana": 4})
    plano = aluno.get("/api/plano").json()
    dia = next(d for d in plano["dias"] if d["exercicios"])
    exercicios = [{k: v for k, v in e.items() if k not in ("nome", "grupo")} for e in dia["exercicios"]]
    exercicios[0]["series"] = 5
    r = aluno.put(
        f"/api/plano/dias/{dia['dia']}/exercicios",
        json={"versao_base": plano["versao"], "exercicios": exercicios},
    ).json()
    assert r["dias"][dia["dia"]]["exercicios"][0]["series"] == 5
    assert r["ciclo"]["dias"][dia["dia"]][0]["series"] == 3 and r["ciclo"]["semana"] == 4


def test_termina_depois_da_semana_12(db, aluno):
    aluno.put("/api/ciclo", json={"semana": 12})
    treinar(db, aluno, divisoes(db))
    assert aluno.get("/api/plano").json()["ciclo"] == {"concluido": True}
    dia = aluno.get("/api/plano").json()["fila"]["proximo"]
    s = aluno.post("/api/sessoes", json={"plano_dia": dia}).json()
    assert all(e["rir"] is None for e in s["exercicios"])


def test_encerrar_recomecar_e_limites(db, aluno, make_user):
    assert aluno.delete("/api/ciclo").status_code == 404
    for semana in (0, 13):
        assert aluno.put("/api/ciclo", json={"semana": semana}).status_code == 422
    aluno.put("/api/ciclo", json={"semana": 7})
    outro = make_user("outro@x.com")
    outro.put("/api/perfil", json=BASE)
    assert outro.put("/api/ciclo", json={}).status_code == 409  # sem plano
    assert outro.delete("/api/ciclo").status_code == 404
    assert aluno.get("/api/plano").json()["ciclo"]["semana"] == 7
    assert aluno.delete("/api/ciclo").status_code == 204
    assert aluno.get("/api/plano").json()["ciclo"] is None
    # Recomeçar o plano encerra o ciclo.
    aluno.put("/api/ciclo", json={})
    aluno.delete("/api/plano")
    assert db.execute("SELECT COUNT(*) FROM ciclos").fetchone()[0] == 0


# ---------- coach ----------


def test_coach_comeca_so_depois_da_aprovacao(db, app, aluno):
    app.state.modelo_coach = roteiro(
        chamada("propor_ciclo", {"semana": 1, "justificativa": "quer evoluir"}), "Começou."
    )
    r = aluno.post("/api/coach", data={"mensagem": "quero um ciclo"}).json()
    assert r["pendente"]["ferramenta"] == "propor_ciclo"
    assert "12 semanas" in r["pendente"]["args"]["mudancas"][0]
    assert aluno.get("/api/plano").json()["ciclo"] is None
    aluno.post(f"/api/coach/{r['thread_id']}/decisao", json={"aprovar": True})
    assert aluno.get("/api/plano").json()["ciclo"]["semana"] == 1


def test_coach_ve_o_ciclo_e_muda_ou_encerra(db):
    with pytest.raises(f.ErroFerramenta, match="não há ciclo"):
        f.validar_ciclo(db, 1, 0)
    f.aplicar_ciclo(db, 1, 6)
    agora = datetime.now(UTC) + timedelta(minutes=1)
    lido = f.ler_plano(db, 1, agora)
    assert lido["ciclo"]["semana"] == 6 and lido["ciclo"]["proximo_treino"][0]["reserva"] == 1
    assert "semana 6 → semana 8" in f.validar_ciclo(db, 1, 8)["mudancas"][0]
    with pytest.raises(f.ErroFerramenta, match="já está"):
        f.validar_ciclo(db, 1, 6)
    with pytest.raises(f.ErroFerramenta, match="1 a 12"):
        f.validar_ciclo(db, 1, 13)
    assert f.aplicar_ciclo(db, 1, 0) == {"ciclo": None}


def test_treino_do_dia_do_coach_leva_a_reserva_e_mantem_as_series_aprovadas(db, aluno):
    aluno.put("/api/ciclo", json={"semana": 4})
    dia = aluno.get("/api/plano").json()["fila"]["proximo"]
    exercicios = [ExercicioPlano(exercicio_id="supino_reto", series=5, reps_min=8, reps_max=10)]
    f.aplicar_treino_do_dia(db, 1, dia, "Curto", exercicios, datetime.now(UTC), "America/Sao_Paulo")
    (e,) = aluno.get("/api/sessoes/aberta").json()["exercicios"]
    assert (e["series_planejadas"], e["rir"]) == (5, 3)


def test_card_velho_nao_volta_o_ciclo(db, app, aluno):
    app.state.modelo_coach = roteiro(
        chamada("propor_ciclo", {"semana": 1, "justificativa": "x"}), "Mudou, quer de novo?"
    )
    r = aluno.post("/api/coach", data={"mensagem": "quero um ciclo"}).json()
    aluno.put("/api/ciclo", json={"semana": 3})  # com o card aberto, pela tela
    aluno.post(f"/api/coach/{r['thread_id']}/decisao", json={"aprovar": True})
    assert aluno.get("/api/plano").json()["ciclo"]["semana"] == 3


def test_trocar_isolado_por_composto_nao_leva_a_reserva_zero(db, aluno):
    aluno.put("/api/ciclo", json={"semana": 7})
    dia = aluno.get("/api/plano").json()["fila"]["proximo"]
    s = aluno.post("/api/sessoes", json={"plano_dia": dia}).json()
    zerado = next(e["ordem"] for e in s["exercicios"] if e["rir"] == 0)
    url = f"/api/sessoes/{s['id']}/exercicios/{zerado}"

    def reserva(exercicio_id):
        return aluno.put(url, json={"exercicio_id": exercicio_id}).json()["exercicios"][zerado]["rir"]

    assert [reserva("triceps_coice"), reserva("supino_fechado"), reserva("prancha")] == [0, 1, None]


def test_sessao_aberta_antes_da_mudanca_nao_conta_na_semana_nova(db, aluno):
    aluno.put("/api/ciclo", json={"semana": 3})
    dia = aluno.get("/api/plano").json()["fila"]["proximo"]
    s = aluno.post("/api/sessoes", json={"plano_dia": dia}).json()
    aluno.put(f"/api/sessoes/{s['id']}/series", json={"ordem_exercicio": 0, "ordem": 0, "reps": 8})
    aluno.put("/api/ciclo", json={"semana": 4})
    aluno.post(f"/api/sessoes/{s['id']}/finalizar")
    ciclo = aluno.get("/api/plano").json()["ciclo"]
    assert (ciclo["semana"], ciclo["treinos_feitos"]) == (4, 0)


def test_treino_registrado_depois_conta_pela_data_dele(db, aluno):
    from hachibu.treino.sessoes import SessaoPassadaIn, registrar_passada

    ontem = datetime.now(UTC).date() - timedelta(days=1)
    db.execute("INSERT INTO ciclos VALUES (1, 1, ?)", (f"{ontem}T14:00:00+00:00",))
    dia = aluno.get("/api/plano").json()["fila"]["proximo"]
    for data, feitos in ((ontem - timedelta(days=1), 0), (ontem, 1)):
        registrar_passada(db, 1, SessaoPassadaIn(plano_dia=dia, data=data), ontem + timedelta(days=1))
        assert ler_ciclo(db, 1, plano_ativo(db, 1)[1])["treinos_feitos"] == feitos
