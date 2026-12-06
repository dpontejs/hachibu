"""Card do plano: mudanças por divisão (musculação em rodízio) e por dia da semana (corrida e atividades)."""

from hachibu.metas import PerfilIn
from hachibu.treino.base import plano_base
from hachibu.treino.diferencas import mudancas_por_divisao
from hachibu.treino.modelos import CardioPlano, ExercicioPlano
from tests.test_metas import BASE

# Plano BASE: seg Superior A, ter Inferior A, qui Superior B, sex Inferior B; corrida seg, ter e sex.


def plano():
    return plano_base(PerfilIn(**BASE))


def ex(exercicio_id, series=3, reps=(8, 12)):
    return ExercicioPlano(exercicio_id=exercicio_id, series=series, reps_min=reps[0], reps_max=reps[1])


def test_divisao_que_mudou_quase_toda_vira_treino_novo_com_a_lista_inteira():
    antes, depois = plano(), plano()
    depois.dias[0].nome = "A - Empurrar"
    depois.dias[0].exercicios = [ex("supino_reto"), ex("supino_inclinado_halteres"), ex("elevacao_lateral")]
    (a,) = [d for d in mudancas_por_divisao(antes, depois)["divisoes"] if d["dia"] == "segunda"]
    assert a["tipo"] == "treino_novo" and a["nome"] == "A - Empurrar" and a["antes"] == "Superior A"
    assert len(a["itens"]) == 3 and a["itens"][0].endswith("3×8–12")


def test_poucas_mudancas_mostram_so_as_diferencas_sem_pareamento_falso():
    antes, depois = plano(), plano()
    dia = depois.dias[1]
    ids = [e.exercicio_id for e in dia.exercicios]
    dia.exercicios[ids.index("panturrilha_em_pe")] = ex("panturrilha_em_pe", series=4, reps=(10, 15))
    dia.exercicios = [e for e in dia.exercicios if e.exercicio_id != "prancha"] + [ex("leg_press")]
    (b,) = mudancas_por_divisao(antes, depois)["divisoes"]
    assert b["tipo"] == "ajustes" and b["nome"] == "Inferior A" and b["antes"] is None
    assert "+ Leg press · 3×8–12" in b["mudancas"]
    assert "− Prancha" in b["mudancas"]
    assert any(m.startswith("Panturrilha em pé na máquina: ") and "→ 4×10–15" in m for m in b["mudancas"])
    assert not any("→ Leg press" in m for m in b["mudancas"])


def test_divisao_que_sai_e_divisao_nova():
    antes, depois = plano(), plano()
    depois.dias[2].nome = "C - Puxar"
    depois.dias[2].exercicios = [ex("remada_curvada"), ex("puxada_frente")]
    depois.dias[3].nome = "Descanso"
    depois.dias[3].exercicios = []
    divisoes = {d["dia"]: d for d in mudancas_por_divisao(antes, depois)["divisoes"]}
    assert divisoes["quarta"]["tipo"] == "nova" and divisoes["quarta"]["nome"] == "C - Puxar"
    assert divisoes["quinta"]["tipo"] == "sai" and divisoes["quinta"]["nome"] == "Superior B"


def test_corrida_e_cardio_por_dia_da_semana_e_dias_iguais_somem():
    antes, depois = plano(), plano()
    depois.dias[4].corrida = None
    depois.dias[4].cardio = CardioPlano(modalidade="bicicleta", duracao_min=35, intensidade="leve")
    m = mudancas_por_divisao(antes, depois)
    assert m["divisoes"] == []
    assert m["aerobico"] == [
        "sexta: corrida e caminhada (progressão de iniciante) → sem corrida",
        "sexta: + Bicicleta leve · 35 min",
    ]


def test_nada_muda():
    assert mudancas_por_divisao(plano(), plano()) == {"divisoes": [], "aerobico": []}


def test_divisao_que_so_mudou_de_dia_aparece_uma_vez():
    antes, depois = plano(), plano()
    depois.dias[2], depois.dias[3] = (
        depois.dias[3].model_copy(update={"dia": 2}),
        depois.dias[2].model_copy(update={"dia": 3}),
    )
    (b,) = mudancas_por_divisao(antes, depois)["divisoes"]
    assert (
        b["tipo"] == "ajustes" and b["nome"] == "Superior B" and b["mudancas"] == ["muda de lugar no rodízio"]
    )


def test_card_da_proposta_traz_as_mudancas_por_divisao(settings, aluno):
    from hachibu.coach.ferramentas import validar_proposta
    from hachibu.db import connect
    from hachibu.treino.repositorio import gravar_plano

    db = connect(settings.db_path)
    try:
        versao = gravar_plano(db, 1, plano(), "coach")
        novo = plano()
        novo.dias[0].nome = "A - Empurrar"
        card = validar_proposta(db, 1, novo, versao)
    finally:
        db.close()
    assert card["divisoes"][0]["antes"] == "Superior A" and card["aerobico"] == []


def _por_nome(m):
    return {d["nome"]: d for d in m["divisoes"]}


def test_trocar_duas_divisoes_de_lugar_nao_vira_treino_novo():
    antes, depois = plano(), plano()
    seg, qui = depois.dias[0], depois.dias[3]
    depois.dias[0] = qui.model_copy(update={"dia": 0})
    depois.dias[3] = seg.model_copy(update={"dia": 3})
    divisoes = _por_nome(mudancas_por_divisao(antes, depois))
    assert set(divisoes) == {"Superior A", "Superior B"}
    assert all(
        d["tipo"] == "ajustes" and d["mudancas"] == ["muda de lugar no rodízio"] for d in divisoes.values()
    )


def test_so_renomear_mostra_renomeada():
    antes, depois = plano(), plano()
    depois.dias[1].nome = "B - Pernas"
    (b,) = mudancas_por_divisao(antes, depois)["divisoes"]
    assert b["tipo"] == "renomeada" and b["antes"] == "Inferior A" and b["mudancas"] == []


def test_reordenar_os_exercicios_nao_e_mudanca():
    antes, depois = plano(), plano()
    depois.dias[1].exercicios = list(reversed(depois.dias[1].exercicios))
    assert mudancas_por_divisao(antes, depois)["divisoes"] == []


def test_mudar_de_lugar_e_ajustar_vira_um_bloco_so():
    antes, depois = plano(), plano()
    b = depois.dias[3].model_copy(update={"dia": 2}, deep=True)
    b.exercicios[0] = b.exercicios[0].model_copy(update={"series": 5})
    depois.dias[2], depois.dias[3] = (
        b,
        depois.dias[3].model_copy(update={"exercicios": [], "nome": "Descanso"}),
    )
    (d,) = mudancas_por_divisao(antes, depois)["divisoes"]
    assert d["nome"] == "Superior B" and d["tipo"] == "ajustes"
    assert "muda de lugar no rodízio" in d["mudancas"] and any("→ 5×" in m for m in d["mudancas"])


def test_so_o_descanso_mudou():
    antes, depois = plano(), plano()
    e = depois.dias[1].exercicios[0]
    depois.dias[1].exercicios[0] = e.model_copy(update={"descanso_s": e.descanso_s + 30})
    (b,) = mudancas_por_divisao(antes, depois)["divisoes"]
    assert b["mudancas"] == [f"Agachamento livre com barra: descanso {e.descanso_s} → {e.descanso_s + 30} s"]


def test_corrida_que_so_mudou_o_esforco_aparece_diferente():
    from hachibu.treino.modelos import CorridaPlano

    antes, depois = plano(), plano()
    antes.dias[6].corrida = CorridaPlano(tipo="leve", duracao_min=30, esforco_alvo="3-4")
    depois.dias[6].corrida = CorridaPlano(tipo="leve", duracao_min=30, esforco_alvo="5-6")
    (linha,) = mudancas_por_divisao(antes, depois)["aerobico"]
    antes_txt, depois_txt = linha.split(": ", 1)[1].split(" → ")
    assert antes_txt != depois_txt and "corrida_caminhada" not in linha
