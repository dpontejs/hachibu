"""Treino sem banco: catálogo, progressão da corrida, plano base e validador (regras em código, sem LLM)."""

import itertools

import pytest

from hachibu.metas import PerfilIn
from hachibu.treino.base import gerar_plano_base, plano_base
from hachibu.treino.exercicios import CATALOGO, PERNAS, buscar, por_id
from hachibu.treino.modelos import (
    AtividadePlano,
    CardioPlano,
    CorridaPlano,
    DiaPlano,
    ExercicioPlano,
    PlanoIn,
)
from hachibu.treino.progressao import PROGRESSAO_INICIANTE, corrida_da_semana
from hachibu.treino.validador import validar_plano
from tests.test_metas import BASE


def perfil(**mudancas) -> PerfilIn:
    return PerfilIn(**{**BASE, **mudancas})


def dias_com(plano: PlanoIn, cond) -> list[DiaPlano]:
    return [d for d in plano.dias if cond(d)]


# ---------- catálogo ----------


def test_catalogo_tem_ids_unicos_e_cobre_cada_equipamento():
    ids = [e.id for e in CATALOGO]
    assert len(ids) == len(set(ids)) and len(ids) >= 50
    for equipamento in ("academia", "casa_halteres", "peso_corporal"):
        grupos = {e.grupo for e in CATALOGO if equipamento in e.equipamentos}
        assert {"peito", "costas", "ombros", "quadriceps", "posterior", "core"} <= grupos, equipamento


def test_cada_grupo_tem_variacao_com_barra_halteres_e_maquina():
    for grupo in ("peito", "costas", "ombros", "biceps", "triceps", "quadriceps", "posterior", "gluteos"):
        nomes = [e.nome.lower() for e in CATALOGO if e.grupo == grupo]
        assert any("barra" in n for n in nomes), grupo
        assert any("halter" in n for n in nomes), grupo
        assert any(m in n for n in nomes for m in ("máquina", "polia", "smith")), grupo


def test_busca_ignora_acento_e_caixa():
    assert "agachamento_livre" in [e.id for e in buscar("AGACHAMENTO")]
    assert por_id("supino_reto").nome.startswith("Supino")
    assert {"quadriceps", "posterior", "gluteos", "panturrilha", "adutores"} == PERNAS


# ---------- progressão da corrida ----------


def test_progressao_comeca_alternando_e_termina_continua():
    assert len(PROGRESSAO_INICIANTE) == 9
    s1, s9 = corrida_da_semana(1), corrida_da_semana(9)
    assert (s1.corre_min, s1.anda_min, s1.repeticoes) == (1, 2, 7)
    assert s1.duracao_min == 5 + 7 * 3  # aquecimento + blocos
    assert (s9.corre_min, s9.anda_min, s9.repeticoes) == (25, 0, 1)
    assert all(corrida_da_semana(n).tipo == "corrida_caminhada" for n in range(1, 10))


def test_progressao_fora_da_faixa_fica_nas_pontas():
    assert corrida_da_semana(0) == corrida_da_semana(1)
    assert corrida_da_semana(12) == corrida_da_semana(9)


# ---------- plano base ----------


def test_plano_base_iniciante_3_dias():
    p = perfil(dias_semana=3, minutos_sessao=60, nivel="iniciante", corrida_quando="automatico")
    plano = plano_base(p)
    musc = dias_com(plano, lambda d: d.exercicios)
    assert [d.nome for d in musc] == ["Corpo inteiro A", "Corpo inteiro B", "Corpo inteiro A"]
    corridas = dias_com(plano, lambda d: d.corrida)
    # Tanto faz com 3 dias de academia: as corridas vão para os dias livres.
    assert len(corridas) == 3 and not any(d.exercicios for d in corridas)
    assert all(d.corrida.progressao and d.corrida.tipo == "corrida_caminhada" for d in corridas)
    assert len(dias_com(plano, lambda d: not d.exercicios and not d.corrida)) == 1
    assert validar_plano(plano, p) == []


def test_plano_base_cardio_todo_treino():
    p = perfil(dias_semana=4, corrida_quando="mesmo_dia", corridas_semana=4, nivel_corrida="intermediario")
    plano = plano_base(p)
    assert all(d.corrida for d in plano.dias if d.exercicios)
    assert len(dias_com(plano, lambda d: d.corrida)) == 4


def test_plano_base_dias_separados():
    p = perfil(dias_semana=3, corrida_quando="dias_separados")
    plano = plano_base(p)
    assert not dias_com(plano, lambda d: d.exercicios and d.corrida)
    assert len(dias_com(plano, lambda d: d.corrida)) == 3
    assert validar_plano(plano, p) == []


def test_plano_base_dias_separados_sem_dia_livre_pergunta():
    # 6 dias de academia não deixam dia livre: a corrida não entra calada no dia da musculação.
    plano, pontos = gerar_plano_base(perfil(dias_semana=6, corrida_quando="dias_separados"))
    assert not dias_com(plano, lambda d: d.corrida)
    assert any("dias separados" in ponto for ponto in pontos)


@pytest.mark.parametrize(("dias", "musc", "so_corrida", "juntas"), [(3, 3, 3, 0), (4, 4, 2, 1), (7, 6, 0, 3)])
def test_plano_base_tanto_faz_usa_dias_livres_e_depois_a_musculacao(dias, musc, so_corrida, juntas):
    # Decisão do aluno: "Dias por semana" são os dias de academia; a corrida não tira dias de musculação.
    # No "tanto faz" ela vai aos dias livres (sempre sobra 1 de descanso) e o resto depois da musculação.
    p = perfil(dias_semana=dias, corridas_semana=3, corrida_quando="automatico")
    plano = plano_base(p)
    assert len(dias_com(plano, lambda d: d.exercicios)) == musc
    assert len(dias_com(plano, lambda d: d.corrida and not d.exercicios)) == so_corrida
    assert len(dias_com(plano, lambda d: d.corrida and d.exercicios)) == juntas
    assert validar_plano(plano, p) == []


def test_validador_conta_so_os_dias_de_musculacao():
    # 3 dias de academia + 3 corridas em dias livres: cabe para quem marcou 3 dias.
    plano = plano_de(perna(0), corrida(1), perna(2), corrida(3), perna(4), corrida(5))
    assert validar_plano(plano, corredor(dias_semana=3)) == []
    assert any("dias de musculação" in e for e in validar_plano(plano, corredor(dias_semana=2)))


def test_plano_base_respeita_equipamento():
    plano = plano_base(perfil(equipamento="peso_corporal"))
    for dia in plano.dias:
        for ex in dia.exercicios:
            assert "peso_corporal" in por_id(ex.exercicio_id).equipamentos


def test_plano_base_nivel_muda_series():
    ini = plano_base(perfil(nivel="iniciante", corridas_semana=1))
    ava = plano_base(perfil(nivel="avancado", corridas_semana=1))
    total = lambda pl: sum(e.series for d in pl.dias for e in d.exercicios)  # noqa: E731
    assert total(ava) > total(ini)


def test_corredor_intermediario_tem_leves_e_longao():
    plano = plano_base(perfil(nivel_corrida="intermediario", dias_semana=3, corrida_quando="dias_separados"))
    tipos = sorted(d.corrida.tipo for d in plano.dias if d.corrida)
    assert tipos == ["leve", "leve", "longao"]
    assert not any(d.corrida.progressao for d in plano.dias if d.corrida)


@pytest.mark.parametrize(
    "dias,equipamento,nivel,quando,minutos,nivel_corrida,minutos_corrida,minutos_cardio",
    list(
        itertools.product(
            range(1, 8),
            ["academia", "casa_halteres", "peso_corporal"],
            ["iniciante", "intermediario", "avancado"],
            ["automatico", "mesmo_dia", "dias_separados"],
            [15, 30, 60, 90],
            [None, "intermediario", "avancado"],
            [None, 20, 45],
            [None, 30],
        )
    ),
)
def test_todo_perfil_razoavel_gera_plano_valido(
    dias, equipamento, nivel, quando, minutos, nivel_corrida, minutos_corrida, minutos_cardio
):
    p = perfil(
        dias_semana=dias,
        equipamento=equipamento,
        nivel=nivel,
        corrida_quando=quando,
        minutos_sessao=minutos,
        nivel_corrida=nivel_corrida,
        minutos_corrida=minutos_corrida,
        minutos_cardio=minutos_cardio,
    )
    plano, _ = gerar_plano_base(p)
    for semana in (1, 9):
        assert validar_plano(plano, p, semana_corrida=semana) == []
    for dia in plano.dias:
        ids = [e.exercicio_id for e in dia.exercicios]
        assert len(ids) == len(set(ids)), dia.nome


def corredor(**mudancas) -> PerfilIn:
    """Perfil de quem já corre: as corridas fixas dos testes do validador não precisam da progressão.

    15 min de musculação: os dias de exemplo (perna com 2 exercícios, ~15 min) testam outras regras e não
    devem esbarrar no piso de tempo, que tem os testes próprios.
    """
    return perfil(**{"nivel_corrida": "intermediario", "minutos_sessao": 15, **mudancas})


# ---------- validador ----------


def plano_de(*dias: DiaPlano) -> PlanoIn:
    porDia = {d.dia: d for d in dias}
    return PlanoIn(dias=[porDia.get(i, DiaPlano(dia=i, nome="Descanso")) for i in range(7)])


def perna(dia: int) -> DiaPlano:
    return DiaPlano(
        dia=dia,
        nome="Inferior",
        exercicios=[
            ExercicioPlano(exercicio_id="agachamento_livre", series=4, reps_min=8, reps_max=10),
            ExercicioPlano(exercicio_id="stiff_barra", series=3, reps_min=8, reps_max=10),
        ],
    )


def corrida(dia: int, tipo="leve", minutos=30) -> DiaPlano:
    return DiaPlano(
        dia=dia, nome="Corrida", corrida=CorridaPlano(tipo=tipo, duracao_min=minutos, esforco_alvo="3-4")
    )


def test_validador_intervalado_depois_de_perna():
    erros = validar_plano(plano_de(perna(0), corrida(1, "intervalado")), corredor())
    assert any("perna" in e for e in erros)
    assert validar_plano(plano_de(perna(0), corrida(1, "leve")), corredor()) == []


def test_validador_volume_de_corrida_sobe_no_maximo_10_por_cento():
    anterior = plano_de(corrida(1, minutos=30), corrida(3, minutos=30), corrida(5, minutos=40))
    mais_15 = plano_de(corrida(1, minutos=35), corrida(3, minutos=35), corrida(5, minutos=45))
    assert any("10%" in e for e in validar_plano(mais_15, corredor(), anterior=anterior))
    mais_10 = plano_de(corrida(1, minutos=33), corrida(3, minutos=33), corrida(5, minutos=44))
    assert validar_plano(mais_10, corredor(), anterior=anterior) == []


def test_validador_exige_descanso():
    plano = PlanoIn(dias=[corrida(i) for i in range(7)])
    assert any("sem treino pesado" in e for e in validar_plano(plano, corredor(dias_semana=7)))


def test_validador_dias_acima_do_disponivel():
    # "Dias por semana" conta a musculação; corridas à parte não entram nessa conta.
    plano = plano_de(perna(0), perna(2), perna(4), perna(6))
    assert any("dias de musculação" in e for e in validar_plano(plano, corredor(dias_semana=3)))
    so_corrida = plano_de(corrida(0), corrida(2), corrida(4), corrida(6))
    assert not any("dias de musculação" in e for e in validar_plano(so_corrida, corredor(dias_semana=3)))


def test_validador_duracao_estourada():
    longo = DiaPlano(
        dia=0,
        nome="Longo",
        exercicios=[
            ExercicioPlano(exercicio_id="supino_reto", series=10, reps_min=8, reps_max=10, descanso_s=180)
        ]
        * 3,
    )
    assert any("acima" in e for e in validar_plano(plano_de(longo), corredor(minutos_sessao=45)))
    # A corrida do mesmo dia não entra na conta da musculação.
    com_corrida = longo.model_copy(
        update={"exercicios": longo.exercicios[:1], "corrida": corrida(0, minutos=60).corrida}
    )
    assert validar_plano(plano_de(com_corrida), corredor(minutos_sessao=45)) == []


def test_validador_exercicio_inexistente_ou_sem_equipamento():
    inventado = DiaPlano(
        dia=0,
        nome="X",
        exercicios=[ExercicioPlano(exercicio_id="voo_do_dragao", series=3, reps_min=8, reps_max=10)],
    )
    assert any("voo_do_dragao" in e for e in validar_plano(plano_de(inventado), corredor()))
    maquina = DiaPlano(
        dia=0,
        nome="X",
        exercicios=[ExercicioPlano(exercicio_id="leg_press", series=3, reps_min=8, reps_max=10)],
    )
    assert any(
        "equipamento" in e for e in validar_plano(plano_de(maquina), corredor(equipamento="peso_corporal"))
    )


def test_validador_longao_grande_demais():
    plano = plano_de(corrida(1, minutos=20), corrida(3, minutos=20), corrida(5, "longao", 60))
    assert any("longão" in e for e in validar_plano(plano, corredor()))


def test_plano_precisa_de_7_dias_distintos():
    with pytest.raises(ValueError):
        PlanoIn(dias=[DiaPlano(dia=0, nome="A")] * 7)


# ---------- achados da revisão ----------


def test_progressao_sem_saltos_grandes():
    corridos = [c * r for c, a, r in PROGRESSAO_INICIANTE]
    assert all(b <= a * 1.5 for a, b in zip(corridos, corridos[1:], strict=False)), corridos


def test_pouco_tempo_de_corrida_tira_a_corrida_e_vira_ponto_para_conversar():
    p = perfil(minutos_corrida=20)  # a de iniciante precisa de uns 33 min
    plano, pontos = gerar_plano_base(p)
    assert validar_plano(plano, p) == [] and validar_plano(plano, p, semana_corrida=9) == []
    assert not any(d.corrida for d in plano.dias)
    assert any("corrida" in a for a in pontos)


def test_dia_so_de_corrida_respeita_os_minutos_de_corrida():
    erros = validar_plano(plano_de(corrida(1, minutos=60)), corredor(minutos_corrida=30))
    assert any("min" in e for e in erros)
    assert validar_plano(plano_de(corrida(1, minutos=60)), corredor(minutos_sessao=30)) == []


def test_corrida_nao_desconta_o_tempo_da_musculacao():
    sem = plano_base(perfil(dias_semana=4, corridas_semana=0))
    com = plano_base(perfil(dias_semana=4, corrida_quando="mesmo_dia", corridas_semana=4))
    assert [len(d.exercicios) for d in sem.dias] == [len(d.exercicios) for d in com.dias]


def test_sete_dias_e_seis_corridas_depois_da_musculacao():
    p = perfil(dias_semana=7, corridas_semana=6, corrida_quando="mesmo_dia", nivel_corrida="intermediario")
    plano, pontos = gerar_plano_base(p)
    musc = [d for d in plano.dias if d.exercicios]
    assert len(musc) == 6 and all(d.corrida for d in musc)
    recuperacao = [d for d in plano.dias if not d.exercicios and not d.corrida]
    assert len(recuperacao) == 1 and recuperacao[0].cardio and recuperacao[0].cardio.intensidade == "leve"
    assert any("recuperação" in a for a in pontos)
    assert validar_plano(plano, p) == []


def test_validador_exige_um_dia_sem_treino_pesado():
    sete = PlanoIn(dias=[perna(i) for i in range(7)])
    assert any("sem treino pesado" in e for e in validar_plano(sete, corredor(dias_semana=7)))
    com_recuperacao = plano_de(
        *[corrida(i, minutos=30) for i in range(6)],
        DiaPlano(
            dia=6,
            nome="Recuperação",
            cardio=CardioPlano(modalidade="caminhada", duracao_min=30, intensidade="leve"),
        ),
    )
    # 6 corridas pedidas: o que se testa aqui é a recuperação valer como dia sem treino pesado.
    assert validar_plano(com_recuperacao, corredor(dias_semana=7, corridas_semana=6)) == []


def test_corridas_nao_comem_a_musculacao():
    for p in (
        perfil(dias_semana=4, corrida_quando="dias_separados", corridas_semana=3),
        perfil(dias_semana=7, corridas_semana=7),
    ):
        plano, avisos = gerar_plano_base(p)
        assert len([d for d in plano.dias if d.exercicios]) >= 2
        assert any("corridas" in a for a in avisos)


def test_mesmo_dia_com_pouco_tempo_continua_no_mesmo_dia():
    plano = plano_base(perfil(dias_semana=4, minutos_sessao=30, corrida_quando="mesmo_dia"))
    assert all(d.exercicios for d in plano.dias if d.corrida)


def test_treinos_duros_de_corrida_nao_ficam_em_dias_seguidos():
    plano = plano_de(corrida(3, "intervalado", 30), corrida(4, "longao", 30), corrida(0, minutos=30))
    assert any("seguidos" in e for e in validar_plano(plano, corredor()))


def test_iniciante_em_casa_sem_exercicios_dificeis_demais():
    plano = plano_base(perfil(nivel="iniciante", equipamento="peso_corporal", dias_semana=4))
    ids = {e.exercicio_id for d in plano.dias for e in d.exercicios}
    assert not ids & {"barra_fixa", "flexao_nordica"}


def test_cinco_dias_sem_perna_pesada_em_dias_seguidos():
    from hachibu.treino.validador import perna_pesada

    plano = plano_base(perfil(dias_semana=5, corridas_semana=1))
    pesados = [perna_pesada(d) for d in plano.dias]
    assert not any(a and b for a, b in zip(pesados, pesados[1:] + pesados[:1], strict=True))


def test_validador_exercicio_repetido_no_mesmo_dia():
    dia = DiaPlano(
        dia=0,
        nome="X",
        exercicios=[ExercicioPlano(exercicio_id="supino_reto", series=3, reps_min=8, reps_max=10)] * 2,
    )
    assert any("repetido" in e for e in validar_plano(plano_de(dia), corredor()))


def test_iniciante_com_6_corridas_fica_com_3_da_progressao_e_vira_pergunta():
    p = perfil(dias_semana=7, corridas_semana=6, corrida_quando="mesmo_dia")
    plano, pontos = gerar_plano_base(p)
    assert len([d for d in plano.dias if d.corrida and d.corrida.progressao]) == 3
    assert any("3 corridas" in a for a in pontos)


# ---------- cardio (separado da corrida) ----------


def cardio(dia: int, intensidade="leve", minutos=30, modalidade="bicicleta") -> DiaPlano:
    c = CardioPlano(modalidade=modalidade, duracao_min=minutos, intensidade=intensidade)
    return DiaPlano(dia=dia, nome="Cardio", cardio=c)


def test_com_minutos_de_cardio_o_rascunho_poe_cardio_leve_nos_dias_sem_corrida():
    p = perfil(minutos_cardio=20)
    plano, pontos = gerar_plano_base(p)
    sem_corrida = [d for d in plano.dias if d.corrida is None]
    assert all(d.cardio is None for d in plano.dias if d.corrida)
    assert all(
        d.cardio and d.cardio.intensidade == "leve" and d.cardio.duracao_min == 20 for d in sem_corrida
    )
    assert all(d.cardio.modalidade == "bicicleta" for d in sem_corrida)
    assert any("cardio" in a for a in pontos)
    assert validar_plano(plano, p) == []


def test_cardio_em_casa_vira_caminhada():
    plano = plano_base(perfil(minutos_cardio=20, equipamento="peso_corporal"))
    assert {d.cardio.modalidade for d in plano.dias if d.cardio} == {"caminhada"}


def test_sem_minutos_de_cardio_e_objetivo_perder_vira_pergunta():
    plano, pontos = gerar_plano_base(perfil(objetivo="perder"))
    assert not any(d.cardio for d in plano.dias)
    assert any("cardio" in a for a in pontos)


def test_cardio_leve_nao_conta_mas_moderado_conta_como_treino_pesado():
    leves = plano_de(*[cardio(i) for i in range(7)])
    assert validar_plano(leves, corredor(dias_semana=1)) == []
    # Moderado conta como treino pesado: a semana inteira assim fica sem descanso.
    moderados = plano_de(*[cardio(i, "moderada") for i in range(7)])
    assert any("sem treino pesado" in e for e in validar_plano(moderados, corredor(dias_semana=2)))


def test_cardio_respeita_os_minutos_de_cardio():
    assert any(
        "cardio" in e for e in validar_plano(plano_de(cardio(0, minutos=45)), corredor(minutos_cardio=30))
    )
    assert any("cardio" in e for e in validar_plano(plano_de(cardio(0, minutos=90)), corredor()))


def test_cardio_moderado_nao_vem_depois_de_perna_pesada():
    erros = validar_plano(plano_de(perna(0), cardio(1, "moderada")), corredor())
    assert any("perna" in e for e in erros)
    assert validar_plano(plano_de(perna(0), cardio(1, "leve")), corredor()) == []


def test_cardio_nao_entra_no_volume_de_corrida():
    from hachibu.treino.validador import volume_corrida

    plano = plano_de(corrida(1, minutos=30), cardio(2, minutos=60))
    assert volume_corrida(plano, 1) == 30


# ---------- quem não corre (0 corridas) ----------


@pytest.mark.parametrize("dias", range(1, 8))
@pytest.mark.parametrize("quando", ["automatico", "mesmo_dia", "dias_separados"])
def test_quem_nao_corre_fica_sem_corrida_e_com_musculacao(dias, quando):
    p = perfil(dias_semana=dias, corridas_semana=0, corrida_quando=quando)
    plano, _ = gerar_plano_base(p)
    assert not dias_com(plano, lambda d: d.corrida)
    assert dias_com(plano, lambda d: d.exercicios)
    assert validar_plano(plano, p) == []


def test_perfil_aceita_zero_corridas_e_recusa_negativo():
    assert perfil(corridas_semana=0).corridas_semana == 0
    with pytest.raises(ValueError):
        perfil(corridas_semana=-1)


# ---------- outras modalidades (jiu-jitsu, futebol, natação…) ----------


def jiu(dia: int, intensidade="intensa", minutos=60) -> DiaPlano:
    return DiaPlano(
        dia=dia,
        nome="Jiu-jitsu",
        atividade=AtividadePlano(nome="Jiu-jitsu", duracao_min=minutos, intensidade=intensidade),
    )


def test_atividade_intensa_conta_como_dia_de_treino():
    # 7 dias de jiu-jitsu: nenhum descanso de verdade
    plano = PlanoIn(dias=[jiu(i) for i in range(7)])
    erros = validar_plano(plano, corredor(dias_semana=7))
    assert any("sem treino pesado" in e for e in erros)
    # mas não conta nos dias de musculação ("Dias por semana" é a academia)
    plano = plano_de(jiu(0), jiu(2), perna(4))
    assert validar_plano(plano, corredor(dias_semana=1)) == []


def test_atividade_leve_nao_conta_como_treino():
    plano = PlanoIn(dias=[jiu(i, "leve") for i in range(7)])
    assert validar_plano(plano, corredor(dias_semana=1)) == []


def test_treino_duro_de_corrida_nao_vai_no_dia_seguinte_a_atividade_intensa():
    erros = validar_plano(plano_de(jiu(0), corrida(1, "intervalado")), corredor())
    assert any("intens" in e for e in erros)
    assert validar_plano(plano_de(jiu(0), corrida(1, "leve")), corredor()) == []
    assert validar_plano(plano_de(jiu(0, "moderada"), corrida(1, "intervalado")), corredor()) == []


def test_atividade_vazia_do_gemini_vira_nenhuma():
    """O schema do Gemini obriga a preencher o opcional: atividade sem nome ou sem minutos é enchimento."""
    d = DiaPlano.model_validate(
        {"dia": 0, "nome": "Descanso", "atividade": {"nome": " ", "duracao_min": 0, "intensidade": "leve"}}
    )
    assert d.atividade is None


def test_atividade_com_valores_fora_da_faixa_e_recusada():
    with pytest.raises(ValueError):
        AtividadePlano(nome="Jiu-jitsu", duracao_min=300, intensidade="intensa")


def test_plano_antigo_sem_atividade_continua_legivel():
    d = DiaPlano.model_validate({"dia": 0, "nome": "Descanso", "exercicios": [], "corrida": None})
    assert d.atividade is None


def test_card_mostra_a_atividade_e_a_mudanca():
    from hachibu.treino.diferencas import diferencas, resumo_semana

    antes = plano_de(DiaPlano(dia=0, nome="Jiu-jitsu"), perna(3))
    depois = plano_de(jiu(0), perna(3))
    assert resumo_semana(depois)[0]["atividade"] == "Jiu-jitsu intensa · 60 min"
    assert diferencas(antes, depois) == ["segunda: sem atividade → Jiu-jitsu intensa · 60 min"]


def test_quem_nao_corre_nao_recebe_corrida_do_coach():
    erros = validar_plano(plano_de(perna(0), corrida(2)), corredor(corridas_semana=0))
    assert any("não corre" in e for e in erros)


def test_rascunho_de_quem_nao_corre_nao_fala_de_corrida():
    for extra in ({"minutos_corrida": 10}, {"corrida_quando": "dias_separados", "dias_semana": 1}):
        _, pontos = gerar_plano_base(perfil(corridas_semana=0, **extra))
        assert not any("corrida" in p.lower() for p in pontos), pontos


@pytest.mark.parametrize(
    "atividade",
    [
        {"nome": "Descanso", "duracao_min": 10, "intensidade": "leve"},
        {"nome": "nenhuma", "duracao_min": 30, "intensidade": "leve"},
        {"nome": "Sem atividade", "duracao_min": 30, "intensidade": "leve"},
        {"nome": "Jiu-jitsu", "duracao_min": 5, "intensidade": "leve"},
        {"nome": "x", "duracao_min": 30, "intensidade": "leve"},
    ],
)
def test_enchimento_plausivel_do_gemini_vira_nenhuma(atividade):
    d = DiaPlano.model_validate({"dia": 0, "nome": "Descanso", "atividade": atividade})
    assert d.atividade is None


# ---------- cardio fora dos dias de corrida e piso da musculação ----------


@pytest.mark.parametrize("quando", ["mesmo_dia", "dias_separados"])
def test_rascunho_poe_cardio_so_nos_dias_sem_corrida(quando):
    # Ex.: 4 corridas e bicicleta nos outros 3 dias. Cardio e corrida no mesmo dia não fazem sentido.
    p = perfil(
        dias_semana=5,
        corridas_semana=4,
        corrida_quando=quando,
        minutos_cardio=30,
        nivel_corrida="intermediario",
    )
    plano, pontos = gerar_plano_base(p)
    corrida = [d.dia for d in plano.dias if d.corrida]
    cardio = [d.dia for d in plano.dias if d.cardio]
    assert corrida and not set(corrida) & set(cardio)
    assert sorted(corrida + cardio) == list(range(7))
    assert any("dias sem corrida" in ponto for ponto in pontos)


def test_validador_recusa_cardio_no_dia_da_corrida():
    dia = corrida(1)
    dia.cardio = CardioPlano(modalidade="bicicleta", duracao_min=30, intensidade="leve")
    assert any(
        "cardio" in e and "corrida" in e for e in validar_plano(plano_de(dia), corredor(minutos_cardio=30))
    )


def test_validador_recusa_musculacao_muito_abaixo_do_tempo():
    # 3 exercícios de 3 séries (~20 min) para quem tem 45 min: o coach cortou demais.
    curto = DiaPlano(
        dia=0,
        nome="Superior",
        exercicios=[
            ExercicioPlano(exercicio_id=e, series=3, reps_min=8, reps_max=12)
            for e in ("supino_reto", "remada_curvada", "desenvolvimento_barra")
        ],
    )
    erros = validar_plano(plano_de(curto), corredor(minutos_sessao=45))
    assert any("abaixo" in e and "45 min" in e for e in erros)
    # Para quem tem 20 min, o mesmo dia (~20 min) está certo: o piso é 80% do tempo do perfil.
    assert validar_plano(plano_de(curto), corredor(minutos_sessao=20)) == []


@pytest.mark.parametrize("minutos", [30, 45, 60, 90])
@pytest.mark.parametrize("nivel", ["iniciante", "intermediario", "avancado"])
def test_rascunho_preenche_o_tempo_da_musculacao(minutos, nivel):
    from hachibu.treino.validador import minutos_musculacao, piso_musculacao

    p = perfil(minutos_sessao=minutos, nivel=nivel, dias_semana=4, corridas_semana=0)
    plano, _ = gerar_plano_base(p)
    for dia in plano.dias:
        if dia.exercicios:
            assert minutos_musculacao(dia) >= piso_musculacao(p, 4), (dia.nome, minutos_musculacao(dia))


def test_longao_sem_dia_livre_vira_pergunta_e_nao_some_calado():
    # 7 dias de academia: sem dia livre, as corridas ficam leves depois da musculação, e o rascunho pergunta.
    p = perfil(dias_semana=7, corridas_semana=3, nivel_corrida="intermediario", corrida_quando="automatico")
    plano, pontos = gerar_plano_base(p)
    assert all(d.corrida.tipo == "leve" for d in plano.dias if d.corrida)
    assert any("longão" in ponto for ponto in pontos)


def test_referencia_do_primeiro_plano_conta_o_longao_cortado():
    from hachibu.treino.base import referencia_de_volume
    from hachibu.treino.validador import volume_corrida

    p = perfil(dias_semana=7, corridas_semana=3, nivel_corrida="intermediario", corrida_quando="automatico")
    plano, _ = gerar_plano_base(p)
    # O coach devolve o longão (40 min) no lugar de uma leve (30 min): cabe no limite de 10%.
    assert volume_corrida(referencia_de_volume(p), 1) == volume_corrida(plano, 1) + 10


def test_validador_limita_as_corridas_ao_que_o_aluno_pediu():
    # "Dias por semana" não conta a corrida: o limite dela é o número de corridas do perfil.
    plano = plano_de(perna(0), *[corrida(i, minutos=20) for i in (1, 2, 3, 4, 5)])
    erros = validar_plano(plano, corredor(dias_semana=1, corridas_semana=3))
    assert any("corridas" in e and "3" in e for e in erros)
    assert not any("corridas" in e for e in validar_plano(plano, corredor(dias_semana=1, corridas_semana=5)))


def test_intervalado_sem_lugar_vira_pergunta_e_nao_some_calado():
    # Avançado com 3 dias de corpo inteiro: o intervalado não cabe longe da perna pesada.
    p = perfil(dias_semana=3, corridas_semana=3, nivel_corrida="avancado", corrida_quando="automatico")
    plano, pontos = gerar_plano_base(p)
    tipos = [d.corrida.tipo for d in plano.dias if d.corrida]
    if "intervalado" not in tipos:
        assert any("intervalado" in ponto for ponto in pontos)
