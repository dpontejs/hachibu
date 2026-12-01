"""Gasto real: o que o aluno comeu × a tendência do peso (1 kg ≈ 7.700 kcal), com dados suficientes."""

from datetime import date, timedelta

import pytest

from hachibu.gasto_real import estimar

HOJE = date(2026, 12, 1)
META = 2200


def _dias(n: int):
    return [HOJE - timedelta(days=i) for i in range(1, n + 1)]  # ontem para trás


def _consumo(kcal: float, dias: int = 28, faltando: int = 0) -> dict:
    return {d.isoformat(): kcal for i, d in enumerate(_dias(dias)) if i >= faltando}


def _pesagens_semanais(inicio: float, por_semana: float, semanas: int = 4) -> list[dict]:
    return [
        {
            "data": (HOJE - timedelta(days=7 * s + 1)).isoformat(),
            "peso_kg": inicio + por_semana * (semanas - s),
        }
        for s in range(semanas + 1)
    ]


def test_comendo_2200_e_perdendo_meio_quilo_por_semana_gasta_uns_2750():
    r = estimar(_pesagens_semanais(78.0, -0.5), _consumo(2200), HOJE, META)
    assert r["disponivel"] is True
    assert r["ingestao_media"] == 2200
    assert r["gasto_kcal"] == pytest.approx(2200 + 0.5 / 7 * 7700, abs=15)


def test_peso_parado_gasto_igual_ao_que_come():
    r = estimar(_pesagens_semanais(78.0, 0.0), _consumo(2400), HOJE, META)
    assert r["gasto_kcal"] == pytest.approx(2400, abs=5)


def test_poucas_pesagens_explica_o_que_falta():
    r = estimar(_pesagens_semanais(78.0, -0.5, semanas=1), _consumo(2200), HOJE, META)
    assert r["disponivel"] is False and "pesagens" in r["motivo"]


def test_poucos_dias_com_refeicoes_completas_explica_o_que_falta():
    r = estimar(_pesagens_semanais(78.0, -0.5), _consumo(2200, faltando=10), HOJE, META)
    assert r["disponivel"] is False and "refeições" in r["motivo"]


def test_dia_com_menos_da_metade_da_meta_nao_conta_como_completo():
    consumo = _consumo(2200)
    for d in _dias(28)[:8]:
        consumo[d.isoformat()] = 600  # só o café registrado
    r = estimar(_pesagens_semanais(78.0, -0.5), consumo, HOJE, META)
    assert r["disponivel"] is False and "refeições" in r["motivo"]


def test_pesagens_amontoadas_no_fim_nao_bastam():
    # 4 pesagens, 26 dias de intervalo, mas 3 delas na última semana: a primeira dominaria a regressão.
    pesagens = [{"data": (HOJE - timedelta(days=d)).isoformat(), "peso_kg": 78.0} for d in (27, 4, 3, 2)]
    r = estimar(pesagens, _consumo(2200), HOJE, META)
    assert r["disponivel"] is False and "cada semana" in r["motivo"]


def test_pesagens_frequentes_mas_em_poucos_dias_explicam_o_intervalo():
    pesagens = [
        {"data": (HOJE - timedelta(days=d)).isoformat(), "peso_kg": 78.0} for d in (1, 2, 3, 4, 5, 6, 8, 10)
    ]
    r = estimar(pesagens, _consumo(2200), HOJE, META)
    assert r["disponivel"] is False and "cada semana" in r["motivo"] and "8 de" not in r["motivo"]


def test_regua_do_dia_completo_nao_afrouxa_com_meta_baixa():
    # Meta de nutricionista em 1.200: um dia de 900 kcal não pode contar como completo para quem gasta 2.692.
    r = estimar(_pesagens_semanais(78.0, 0.0), _consumo(900), HOJE, 1200, formula_kcal=2692)
    assert r["disponivel"] is False and "refeições" in r["motivo"]


def test_resultado_impossivel_nao_vira_numero():
    # Comendo 1200 e ganhando 1 kg por semana: os registros não fecham (refeições faltando).
    r = estimar(_pesagens_semanais(78.0, 1.0), _consumo(1200), HOJE, 1200)
    assert r["disponivel"] is False and "não fecham" in r["motivo"]


# ---------- rota e coach ----------


def _semear(settings, kcal_dia: float, inicio: float, por_semana: float):
    """28 dias de refeições e 5 pesagens semanais até ontem (pelo relógio do app)."""
    from hachibu.db import connect
    from hachibu.diario import hoje as hoje_em

    hoje = hoje_em("America/Sao_Paulo")
    db = connect(settings.db_path)
    for i in range(1, 29):
        d = (hoje - timedelta(days=i)).isoformat()
        db.execute(
            "INSERT INTO meals (user_id, data, criado_em, nome, kcal, proteina_g, carbo_g, gordura_g, fonte) "
            "VALUES (1, ?, 'x', 'Dia', ?, 100, 200, 60, 'manual')",
            (d, kcal_dia),
        )
    for s in range(5):
        d = (hoje - timedelta(days=7 * s + 1)).isoformat()
        db.execute(
            "INSERT INTO pesagens (user_id, data, peso_kg, criado_em) VALUES (1, ?, ?, 'x')",
            (d, inicio + por_semana * (4 - s)),
        )
    db.close()


def test_rota_mostra_o_gasto_real_ao_lado_da_formula(aluno, settings):
    from hachibu.metas import PerfilIn, gasto_diario
    from tests.test_metas import BASE

    _semear(settings, 2100, 78.0, -0.25)
    r = aluno.get("/api/gasto-real").json()
    assert r["disponivel"] is True
    assert r["gasto_kcal"] == pytest.approx(2100 + 0.25 / 7 * 7700, abs=20)
    assert r["formula_kcal"] == round(gasto_diario(PerfilIn(**BASE)))


def test_rota_sem_dados_diz_o_que_falta(aluno):
    r = aluno.get("/api/gasto-real").json()
    assert r["disponivel"] is False and "pesagens" in r["motivo"]


def test_registro_parcial_nao_afrouxa_o_limite_de_deficit(aluno, settings):
    # Registra ~65% do que come com o peso parado: o "gasto real" sai ~1.750, muito abaixo da fórmula.
    # O limite usa o gasto real preso a ±15% da fórmula: o mínimo fica perto de 75% de 85% da fórmula.
    from hachibu.coach import ferramentas as f
    from hachibu.db import connect

    _semear(settings, 1750, 78.0, 0.0)
    db = connect(settings.db_path)
    with pytest.raises(f.ErroFerramenta, match="diverge"):
        f.validar_ajuste_metas(db, 1, kcal=1600)
    db.close()


def test_ajuste_de_meta_usa_o_gasto_real_quando_existe(aluno, settings):
    from hachibu.coach import ferramentas as f
    from hachibu.db import connect

    # Gasto real ~2.375, bem abaixo da fórmula (2.692): perder com 20% de déficit = ~1.900.
    _semear(settings, 2100, 78.0, -0.25)
    db = connect(settings.db_path)
    assert f.validar_ajuste_metas(db, 1, kcal=1900).kcal == 1900  # pela fórmula, o mínimo seria 2.019
    with pytest.raises(f.ErroFerramenta, match="gasto real"):
        f.validar_ajuste_metas(db, 1, kcal=1700)  # mais de 25% abaixo do gasto real
    assert f.ler_gasto_real(db, 1)["disponivel"] is True
    db.close()


def test_gasto_real_traz_a_faixa_de_incerteza():
    # Pesagens com ruído: a faixa sai da dispersão em volta da reta.
    pesagens = _pesagens_semanais(78.0, -0.5)
    pesagens[1]["peso_kg"] += 0.6
    pesagens[3]["peso_kg"] -= 0.6
    r = estimar(pesagens, _consumo(2200), HOJE, META)
    assert r["disponivel"] is True and 50 < r["erro_kcal"] < 800
    # Sem ruído nenhum, a faixa é zero (a reta passa em todos os pontos).
    assert estimar(_pesagens_semanais(78.0, -0.5), _consumo(2200), HOJE, META)["erro_kcal"] == 0
