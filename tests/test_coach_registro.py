"""Tools do coach para o registro: corrida e cardio pela conversa, histórico de exercício e a semana feita."""

import json
from datetime import UTC, datetime

import pytest

from hachibu.coach.tools import criar_tools
from hachibu.db import connect
from hachibu.metas import PerfilIn
from hachibu.treino.base import gerar_plano_base
from hachibu.treino.repositorio import gravar_plano
from tests.test_metas import BASE

AGORA = datetime(2026, 11, 27, 15, 0, tzinfo=UTC)  # sexta-feira


@pytest.fixture
def tools(settings, aluno):
    aluno.put("/api/perfil", json=BASE)
    plano, _ = gerar_plano_base(PerfilIn(**BASE))
    db = connect(settings.db_path)
    gravar_plano(db, 1, plano, "coach")
    db.close()
    return {t.name: t for t in criar_tools(settings.db_path, 1, lambda: AGORA)}


def chamar(tools, nome, **args):
    texto = tools[nome].invoke(args)
    assert not texto.startswith("erro"), texto
    return json.loads(texto)


def test_tools_de_registro_sem_user_id(tools):
    for nome in ("registrar_corrida", "registrar_cardio", "historico_exercicio", "treinos_da_semana"):
        assert nome in tools
        assert not set(tools[nome].args) & {"user_id", "db", "db_path"}


def test_registrar_corrida_pela_conversa_conta_na_progressao(tools):
    chamar(tools, "registrar_corrida", duracao_min=26, esforco=5)
    chamar(tools, "registrar_corrida", duracao_min=26, esforco=6)
    r = chamar(tools, "registrar_corrida", duracao_min=26, esforco=7, distancia_km=3)
    assert r["sessao"]["data"] == "2026-11-27"
    assert r["progressao"] == {"semana": 2, "evento": "avancou", "faltam": 3}


def test_corrida_de_outro_dia_e_dia_do_plano(tools):
    # O plano BASE tem corrida na segunda, na terça e na sexta (depois da musculação).
    r = chamar(tools, "registrar_corrida", duracao_min=20, esforco=5, data="2026-11-24")
    assert r["sessao"]["data"] == "2026-11-24"
    assert r["sessao"]["plano_dia"] == 1  # terça
    # Quinta não tem corrida no plano: vale como registro livre, sem marcar o dia.
    r = chamar(tools, "registrar_corrida", duracao_min=20, esforco=5, data="2026-11-26")
    assert r["sessao"]["plano_dia"] is None


def test_valores_invalidos_voltam_como_erro_legivel(tools):
    assert (
        tools["registrar_corrida"]
        .invoke({"duracao_min": 20, "esforco": 5, "data": "2026-12-01"})
        .startswith("erro")
    )
    assert tools["registrar_corrida"].invoke({"duracao_min": 20, "esforco": 15}).startswith("erro")


def test_registrar_cardio(tools):
    r = chamar(tools, "registrar_cardio", modalidade="bicicleta", duracao_min=30)
    assert (r["sessao"]["tipo"], r["sessao"]["duracao_min"]) == ("cardio", 30)


def test_treinos_da_semana(tools):
    chamar(tools, "registrar_corrida", duracao_min=26, esforco=5, data="2026-11-24")
    chamar(tools, "registrar_cardio", modalidade="eliptico", duracao_min=20)
    chamar(tools, "registrar_corrida", duracao_min=26, esforco=5, data="2026-11-20")  # semana passada
    r = chamar(tools, "treinos_da_semana")
    assert (r["de"], r["ate"]) == ("2026-11-23", "2026-11-29")
    assert [t["tipo"] for t in r["feitos"]] == ["corrida", "cardio"]
    assert r["progressao"]["faltam"] == 1


def test_historico_de_exercicio_traz_as_ultimas_sessoes(settings, aluno, tools):
    for carga in (40, 45):
        s = aluno.post("/api/sessoes", json={"plano_dia": 0, "local": "Smart Fit"}).json()
        ordem = next(e["ordem"] for e in s["exercicios"] if e["exercicio_id"] == "supino_reto")
        for i, reps in enumerate((10, 8)):
            aluno.put(
                f"/api/sessoes/{s['id']}/series",
                json={"ordem_exercicio": ordem, "ordem": i, "carga_kg": carga, "reps": reps},
            )
        aluno.post(f"/api/sessoes/{s['id']}/finalizar")
    aberta = aluno.post("/api/sessoes", json={"plano_dia": 0}).json()  # em andamento: não conta
    aluno.put(
        f"/api/sessoes/{aberta['id']}/series",
        json={"ordem_exercicio": 0, "ordem": 0, "carga_kg": 99, "reps": 1},
    )
    r = chamar(tools, "historico_exercicio", exercicio_id="supino_reto")
    assert r["nome"].startswith("Supino")
    assert [s["series"][0]["carga_kg"] for s in r["sessoes"]] == [45, 40]  # mais recente primeiro
    assert r["sessoes"][0]["local"] == "Smart Fit"
    assert r["melhor"] == {"carga_kg": 45, "reps": 10, "data": r["sessoes"][0]["data"]}


def test_historico_de_exercicio_desconhecido(tools):
    assert tools["historico_exercicio"].invoke({"exercicio_id": "voo_livre"}).startswith("erro")


def test_erros_de_registro_em_portugues_para_o_modelo(tools):
    esforco = tools["registrar_corrida"].invoke({"duracao_min": 20, "esforco": 15})
    assert "esforço" in esforco and "1 a 10" in esforco and "pydantic" not in esforco
    data = tools["registrar_corrida"].invoke({"duracao_min": 20, "esforco": 5, "data": "ontem"})
    assert "AAAA-MM-DD" in data and "isoformat" not in data


def test_melhor_serie_respeita_o_local(aluno, tools):
    for local, carga in (("Casa", 60), ("Smart Fit", 40)):
        s = aluno.post("/api/sessoes", json={"plano_dia": 0, "local": local}).json()
        ordem = next(e["ordem"] for e in s["exercicios"] if e["exercicio_id"] == "supino_reto")
        aluno.put(
            f"/api/sessoes/{s['id']}/series",
            json={"ordem_exercicio": ordem, "ordem": 0, "carga_kg": carga, "reps": 8},
        )
        aluno.post(f"/api/sessoes/{s['id']}/finalizar")
    r = chamar(tools, "historico_exercicio", exercicio_id="supino_reto", local="smart fit")
    assert r["melhor"]["carga_kg"] == 40
