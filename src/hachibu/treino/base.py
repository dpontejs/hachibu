"""Plano base a partir do perfil, sem LLM: o ponto de partida que o coach ajusta depois.

É o **rascunho** que o coach usa na conversa (o aluno nunca recebe um plano gerado em silêncio):
divisão pelos dias, séries pelo nível, exercícios pelo equipamento, corrida pelas preferências.
A musculação cabe nos minutos de musculação e a corrida nos de corrida (um não desconta do outro).
O que não pôde seguir a preferência do aluno vira um ponto para o coach conversar.
"""

from hachibu.metas import PerfilIn, corridas_pedidas
from hachibu.treino.modelos import CardioPlano, CorridaPlano, DiaPlano, ExercicioPlano, PlanoIn
from hachibu.treino.progressao import DURACAO_MAXIMA, corrida_da_semana
from hachibu.treino.validador import DIAS as DIAS_NOMES
from hachibu.treino.validador import SEGUNDOS_POR_SERIE, TOLERANCIA_DURACAO, perna_pesada, piso_musculacao

# Um slot = o mesmo papel no treino em cada equipamento (academia, casa_halteres, peso_corporal).
Slot = tuple[str | None, str | None, str | None]
EQUIP = {"academia": 0, "casa_halteres": 1, "peso_corporal": 2}

QUAD_A: Slot = ("agachamento_livre", "agachamento_goblet", "agachamento_corporal")
QUAD_B: Slot = ("leg_press", "bulgaro_halteres", "bulgaro")
QUAD_ISO: Slot = ("cadeira_extensora", "afundo_halteres", "afundo")
AFUNDO: Slot = ("afundo_halteres", "afundo_halteres", "afundo")
PEITO_A: Slot = ("supino_reto", "supino_halteres", "flexao")
PEITO_B: Slot = ("supino_inclinado_halteres", "supino_inclinado_halteres", "flexao_declinada")
COSTAS_H: Slot = ("remada_curvada", "remada_unilateral", "remada_invertida")
COSTAS_H2: Slot = ("remada_baixa", "remada_unilateral", "remada_invertida")
COSTAS_V: Slot = ("puxada_frente", "pullover_halter", "barra_fixa")
POST_A: Slot = ("stiff_barra", "stiff_halteres", "stiff_unilateral")
POST_B: Slot = ("levantamento_terra", "stiff_halteres", "stiff_unilateral")
POST_ISO: Slot = ("mesa_flexora", "flexao_nordica", "flexao_nordica")
GLUTEO: Slot = ("elevacao_quadril_barra", "elevacao_quadril_halter", "ponte_gluteo")
OMBRO: Slot = ("desenvolvimento_barra", "desenvolvimento_halteres", "flexao_pike")
OMBRO_LAT: Slot = ("elevacao_lateral", "elevacao_lateral", "flexao_pike")
BICEPS: Slot = ("rosca_direta", "rosca_halteres", None)
BICEPS2: Slot = ("rosca_martelo", "rosca_martelo", None)
TRICEPS: Slot = ("triceps_corda", "triceps_testa", "mergulho_banco")
TRICEPS2: Slot = ("triceps_frances", "triceps_frances", "flexao_diamante")
PANTURRILHA: Slot = ("panturrilha_em_pe", "panturrilha_halter", "panturrilha_degrau")
CORE: Slot = ("prancha", "prancha", "prancha")
CORE2: Slot = ("abdominal_polia", "abdominal_infra", "dead_bug")

# Os 4 primeiros de cada treino são compostos; os 2 últimos, acessórios (saem primeiro se faltar tempo).
TREINOS: dict[str, list[Slot]] = {
    "Corpo inteiro A": [QUAD_A, PEITO_A, COSTAS_H, POST_A, OMBRO, CORE],
    "Corpo inteiro B": [QUAD_B, COSTAS_V, PEITO_B, GLUTEO, OMBRO_LAT, TRICEPS],
    "Superior A": [PEITO_A, COSTAS_H, OMBRO, COSTAS_V, BICEPS, TRICEPS],
    "Superior B": [PEITO_B, COSTAS_H2, OMBRO_LAT, COSTAS_V, BICEPS2, TRICEPS2],
    "Inferior A": [QUAD_A, POST_A, QUAD_ISO, POST_ISO, PANTURRILHA, CORE],
    "Inferior B": [QUAD_B, POST_B, AFUNDO, GLUTEO, PANTURRILHA, CORE2],
}
DIVISAO = {
    1: ["Corpo inteiro A"],
    2: ["Corpo inteiro A", "Corpo inteiro B"],
    3: ["Corpo inteiro A", "Corpo inteiro B", "Corpo inteiro A"],
    4: ["Superior A", "Inferior A", "Superior B", "Inferior B"],
    5: ["Superior A", "Inferior A", "Superior B", "Inferior B", "Superior A"],
    6: ["Superior A", "Inferior A", "Superior B", "Inferior B", "Superior A", "Inferior A"],
}
# Dias da semana usados (0 = segunda), espalhando o descanso. Sempre sobra ao menos o domingo.
POSICOES = {
    1: [0],
    2: [0, 3],
    3: [0, 2, 4],
    4: [0, 1, 3, 4],
    5: [0, 1, 2, 4, 5],
    6: [0, 1, 2, 3, 4, 5],
}
# (séries, reps mín, reps máx, descanso) dos compostos; acessórios: uma série a menos, 10–15, 60 s.
NIVEL = {"iniciante": (3, 10, 15, 75), "intermediario": (3, 8, 12, 90), "avancado": (4, 6, 10, 120)}
RECUPERACAO_MIN = 30
# Iniciante treinando em casa: barra fixa e flexão nórdica são difíceis demais para começar.
TROCA_INICIANTE = {"barra_fixa": "superman", "flexao_nordica": "ponte_gluteo"}
# Ao completar o tempo: primeiro mais descanso (até 120 s nos compostos, 90 s nos acessórios), que melhora a
# qualidade das séries sem subir o volume; só depois mais séries (compostos até 5, acessórios até 4).
MAX_DESCANSO_COMPOSTO = 120
MAX_DESCANSO_ACESSORIO = 90
PASSO_DESCANSO = 15
MAX_SERIES_COMPOSTO = 5
MAX_SERIES_ACESSORIO = 4
LEVE = {"intermediario": 30, "avancado": 40}
LONGAO = {"intermediario": 40, "avancado": 50}


def _exercicios(nome: str, perfil: PerfilIn, alvo_s: float, piso_min: float) -> list[ExercicioPlano]:
    series, rmin, rmax, descanso = NIVEL[perfil.nivel]
    lista: list[ExercicioPlano] = []
    compostos: set[str] = set()
    for i, slot in enumerate(TREINOS[nome]):
        ex_id = slot[EQUIP[perfil.equipamento]]
        if perfil.nivel == "iniciante" and ex_id in TROCA_INICIANTE:
            ex_id = TROCA_INICIANTE[ex_id]
        if ex_id is None or any(e.exercicio_id == ex_id for e in lista):
            continue
        if i < 4:
            compostos.add(ex_id)
            lista.append(
                ExercicioPlano(
                    exercicio_id=ex_id, series=series, reps_min=rmin, reps_max=rmax, descanso_s=descanso
                )
            )
        else:
            lista.append(
                ExercicioPlano(
                    exercicio_id=ex_id, series=max(series - 1, 2), reps_min=10, reps_max=15, descanso_s=60
                )
            )

    def segundos() -> float:
        return sum(e.series * (SEGUNDOS_POR_SERIE + e.descanso_s) for e in lista)

    while segundos() > alvo_s and len(lista) > 3:
        lista.pop()
    while segundos() > alvo_s:
        reduzivel = [e for e in lista if e.series > 2]
        if not reduzivel:
            break
        reduzivel[-1].series -= 1
    # Sobrou tempo: completa até o piso (sem passar do tempo), primeiro com descanso, depois com séries.
    piso_s = piso_min * 60

    def teto_descanso(e: ExercicioPlano) -> int:
        return MAX_DESCANSO_COMPOSTO if e.exercicio_id in compostos else MAX_DESCANSO_ACESSORIO

    mudou = True
    while segundos() < piso_s and mudou:
        mudou = False
        for e in lista:
            extra = e.series * PASSO_DESCANSO
            if segundos() < piso_s and e.descanso_s < teto_descanso(e) and segundos() + extra <= alvo_s:
                e.descanso_s += PASSO_DESCANSO
                mudou = True

    def teto(e: ExercicioPlano) -> int:
        return MAX_SERIES_COMPOSTO if e.exercicio_id in compostos else MAX_SERIES_ACESSORIO

    while segundos() < piso_s:
        cabem = [
            e
            for e in lista
            if e.series < teto(e) and segundos() + SEGUNDOS_POR_SERIE + e.descanso_s <= alvo_s
        ]
        if not cabem:
            break
        min(cabem, key=lambda e: (e.series, e.exercicio_id not in compostos, lista.index(e))).series += 1
    return lista


def _modo(perfil: PerfilIn, dias: int) -> str:
    quando = perfil.corrida_quando or "automatico"
    # "automatico": dias livres primeiro, o resto depois da musculação; nunca tira dias de academia.
    return quando


def _corrida(nivel_corrida: str, tipo: str, maximo_min: int) -> CorridaPlano:
    """Corrida do tipo pedido, com no máximo `maximo_min` (o tempo que cabe na sessão)."""
    if nivel_corrida == "iniciante":
        return corrida_da_semana(1)
    padrao = {"longao": LONGAO, "intervalado": LEVE, "leve": LEVE}[tipo][nivel_corrida]
    esforco = {"longao": "3-4", "intervalado": "8-9", "leve": "3-4"}[tipo]
    return CorridaPlano(tipo=tipo, duracao_min=max(15, min(padrao, maximo_min)), esforco_alvo=esforco)


def _tipos_de_corrida(nivel_corrida: str, quantas: int, mesmo_dia: bool) -> list[str]:
    """Leves, depois intervalado e longão por último (no mesmo dia da musculação, só leves)."""
    if nivel_corrida == "iniciante" or mesmo_dia or quantas < 3:
        return ["leve"] * quantas
    if nivel_corrida == "avancado":
        return ["leve"] * (quantas - 2) + ["intervalado", "longao"]
    return ["leve"] * (quantas - 1) + ["longao"]


def _duro(dia: DiaPlano | None) -> bool:
    return bool(dia and dia.corrida and dia.corrida.tipo in ("intervalado", "longao"))


def _proteger_treinos_duros(dias: list[DiaPlano], nivel_corrida: str, maximo_min: int) -> list[str]:
    """Intervalado e longão: nunca depois de perna pesada nem em dias seguidos. Sem lugar, viram leves.

    Devolve os tipos que viraram leves, para o rascunho perguntar (nada some calado).
    """
    perdidos: list[str] = []

    def ruim(i: int) -> bool:
        return perna_pesada(dias[(i - 1) % 7]) or _duro(dias[(i - 1) % 7]) or _duro(dias[(i + 1) % 7])

    for tipo in ("longao", "intervalado"):
        for dia in dias:
            if not (dia.corrida and dia.corrida.tipo == tipo and ruim(dia.dia)):
                continue
            original, dia.corrida = dia.corrida, _corrida(nivel_corrida, "leve", maximo_min)
            livre = next(
                (
                    d
                    for d in dias
                    if d is not dia
                    and d.corrida
                    and d.corrida.tipo == "leve"
                    and not d.exercicios
                    and not ruim(d.dia)
                ),
                None,
            )
            if livre is not None:
                livre.corrida, dia.corrida = original, livre.corrida
            else:
                perdidos.append(tipo)
    return perdidos


def gerar_plano_base(perfil: PerfilIn) -> tuple[PlanoIn, list[str]]:
    """Rascunho do plano e os pontos em que ele não seguiu a preferência do aluno (para o coach perguntar)."""
    plano, pontos, _, _ = _gerar(perfil)
    return plano, pontos


def referencia_de_volume(perfil: PerfilIn) -> PlanoIn:
    """O rascunho com os treinos duros que não couberam em dia livre (longão, intervalado) de volta.

    É a referência do limite de +10% de corrida no primeiro plano: sem ela, o coach não conseguiria devolver o
    longão que o rascunho deixou como corrida leve (e perguntou).
    """
    plano, _, cortados, criar = _gerar(perfil)
    leves = [d for d in plano.dias if d.corrida and d.corrida.tipo == "leve"]
    for dia, tipo in zip(reversed(leves), cortados, strict=False):
        dia.corrida = criar(tipo)
    return plano


def _gerar(perfil: PerfilIn):
    pontos: list[str] = []
    dias_treino = min(perfil.dias_semana, 6)
    nivel_corrida = perfil.nivel_corrida or "iniciante"
    pedidas = corridas_pedidas(perfil)  # 0 = não corre (ou cardio de apoio)
    modo = _modo(perfil, dias_treino)
    nao_corre = pedidas == 0  # não corre: nenhum ponto sobre corrida
    limite = perfil.minutos_corrida * TOLERANCIA_DURACAO if perfil.minutos_corrida else None
    minimo = DURACAO_MAXIMA if nivel_corrida == "iniciante" else 15
    if limite is not None and minimo > limite and not nao_corre:
        pedidas = 0
        pontos.append(
            f"A corrida ficou de fora: com {perfil.minutos_corrida} min de corrida não cabe a sessão "
            f"(a de iniciante chega a {DURACAO_MAXIMA} min). Vale aumentar o tempo de corrida?"
        )
    maximo_corrida = int(limite) if limite is not None else 240
    if nivel_corrida == "iniciante" and pedidas > 3:
        pontos.append(
            f"Você pediu {pedidas} corridas, mas a progressão de iniciante é de 3 corridas por semana. "
            "Nos outros dias, quer uma recuperação (caminhada leve) ou só a musculação?"
        )
        pedidas = 3

    # "Dias por semana" são os dias de musculação; a corrida não tira dias de academia. Sempre sobra 1 dia
    # sem treino pesado: os dias livres para correr são os que faltam para 6.
    n_musc = dias_treino
    livres = 6 - n_musc
    if n_musc >= 4:
        # A divisão é preferência (com o volume igual, dá resultado parecido): o rascunho não decide sozinho.
        pontos.append(
            f"Divisão: o rascunho usa superior/inferior nos {n_musc} dias. Também funciona ABC "
            "(empurrar, puxar e pernas). Qual o aluno prefere? Se for ABC repetido na semana, "
            "pergunte se quer variar os exercícios entre as duas passagens."
        )
    separadas = 0 if modo == "mesmo_dia" else min(pedidas, livres)
    juntas = pedidas - separadas
    if modo == "dias_separados" and juntas:
        pontos.append(
            f"Você pediu {pedidas} corridas em dias separados, mas com {n_musc} dias de musculação sobram "
            f"{livres} dias livres (1 fica de descanso): ficaram {separadas}. "
            "Quer correr depois da musculação nos outros?"
        )
        juntas = 0
    if juntas > n_musc:
        pontos.append(
            f"Você pediu {pedidas} corridas, mas só couberam {separadas + n_musc} "
            "(nos dias livres e depois da musculação). Quer ajustar?"
        )
        juntas = n_musc
    n_corrida = separadas + juntas
    posicoes = POSICOES[n_musc + separadas]
    # Alterna começando pela corrida: a de segunda vem depois do descanso de domingo.
    tipos_dia, c, mm = [], separadas, n_musc
    while c or mm:
        if c and (not tipos_dia or tipos_dia[-1] == "M" or not mm):
            tipos_dia.append("C")
            c -= 1
        else:
            tipos_dia.append("M")
            mm -= 1

    dias = [DiaPlano(dia=i, nome="Descanso") for i in range(7)]
    nomes = iter(DIVISAO[n_musc]) if n_musc else iter(())
    musc_dias = [p for p, t in zip(posicoes, tipos_dia, strict=True) if t == "M"]
    sep_dias = [p for p, t in zip(posicoes, tipos_dia, strict=True) if t == "C"]
    # As que não couberam nos dias livres vão depois da musculação, espalhadas.
    juntas_dias = {musc_dias[round(i * n_musc / juntas)] for i in range(juntas)} if juntas else set()
    com_corrida = set(sep_dias) | juntas_dias
    # Intervalado e longão só nos dias livres (no dia da musculação, só leves). Os que não couberem viram
    # pergunta, não corte calado ("depois da musculação" escolhido pelo aluno já diz que serão leves).
    desejados = (
        [t for t in _tipos_de_corrida(nivel_corrida, n_corrida, False) if t != "leve"]
        if modo != "mesmo_dia"
        else []
    )
    duros = desejados[len(desejados) - min(len(desejados), separadas) :]
    cortados = desejados[: len(desejados) - len(duros)]
    if cortados:
        nomes_duros = " e ".join({"longao": "o longão", "intervalado": "o intervalado"}[t] for t in cortados)
        pontos.append(
            f"Sem dia livre para isso, deixei {nomes_duros} como corrida leve depois da musculação. "
            "Quer um longão (ou intervalado) num dia sem musculação pesada de perna?"
        )
    tipo_do_dia = dict(zip(sep_dias, ["leve"] * (separadas - len(duros)) + duros, strict=True))
    for p in posicoes:
        dia = dias[p]
        tipo = tipo_do_dia.get(p, "leve")
        dia.corrida = _corrida(nivel_corrida, tipo, maximo_corrida) if p in com_corrida else None
        if p in musc_dias:
            dia.nome = next(nomes)
            dia.exercicios = _exercicios(
                dia.nome, perfil, perfil.minutos_sessao * 60, piso_musculacao(perfil, n_musc)
            )
        else:
            dia.nome = "Corrida"
    # Cardio leve (bicicleta na academia, caminhada fora dela), separado da corrida e da musculação.
    modalidade = "bicicleta" if perfil.equipamento == "academia" else "caminhada"
    if perfil.minutos_cardio:
        # Nos dias sem corrida: corrida e cardio no mesmo dia não fazem sentido (o validador recusa).
        for dia in dias:
            if dia.corrida is None:
                dia.cardio = CardioPlano(
                    modalidade=modalidade, duracao_min=perfil.minutos_cardio, intensidade="leve"
                )
        quando_cardio = "nos dias sem corrida" if any(d.corrida for d in dias) else "todos os dias"
        pontos.append(
            f"Coloquei {perfil.minutos_cardio} min de cardio leve ({modalidade}) {quando_cardio}. "
            "Prefere menos dias, outra modalidade ou algum dia moderado?"
        )
    elif perfil.objetivo == "perder":
        pontos.append(
            "Para perder peso, cardio leve quase todo dia ajuda (bicicleta, caminhada). Quer incluir? "
            "Se sim, quantos minutos por dia?"
        )
    # 7 dias marcados: o dia livre vira recuperação (cardio leve), e o coach pergunta se prefere descanso.
    if perfil.dias_semana == 7:
        livre = next(d for d in dias if not d.exercicios and not d.corrida)
        livre.nome = "Recuperação"
        if livre.cardio is None:
            livre.cardio = CardioPlano(
                modalidade="caminhada", duracao_min=RECUPERACAO_MIN, intensidade="leve"
            )
        pontos.append(
            f"Você marcou 7 dias: deixei {DIAS_NOMES[livre.dia]} como recuperação (cardio leve). "
            "Prefere descanso total nesse dia?"
        )
    perdidos = _proteger_treinos_duros(dias, nivel_corrida, maximo_corrida)
    if perdidos:
        nomes_perdidos = " e ".join(
            {"longao": "o longão", "intervalado": "o intervalado"}[t] for t in perdidos
        )
        pontos.append(
            f"Não achei lugar para {nomes_perdidos} longe da musculação pesada de perna e de outro treino "
            "duro: ficou como corrida leve. Quer reorganizar a semana para caber?"
        )
    cortados = cortados + perdidos
    if perfil.modalidade == "ciclismo":
        # O rascunho não inventa pedal: a semana de bicicleta nasce da conversa (zonas, dias, tempo).
        pontos.append(
            "Ciclismo é o cardio principal: combine os pedais da semana (base em Z2, ritmo ou intervalado, "
            "longo), longe da perna pesada, e proponha no campo pedal de cada dia."
        )
    return PlanoIn(dias=dias), pontos, cortados, lambda tipo: _corrida(nivel_corrida, tipo, maximo_corrida)


def plano_base(perfil: PerfilIn) -> PlanoIn:
    return gerar_plano_base(perfil)[0]
