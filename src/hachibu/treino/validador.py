"""Regras do plano em código: o que o plano base gera e o que o coach propõe passa por aqui.

Devolve a lista de problemas em português (vazia = plano válido), para o modelo ler e corrigir.
"""

from collections import Counter

from hachibu.metas import PerfilIn, corridas_pedidas
from hachibu.treino.exercicios import PERNAS, por_id
from hachibu.treino.modelos import CardioPlano, CorridaPlano, DiaPlano, PlanoIn
from hachibu.treino.progressao import corrida_da_semana

SEGUNDOS_POR_SERIE = 40
TOLERANCIA_DURACAO = 1.15
# Piso da musculação: 80% do tempo do perfil, até 45 min por dia e 3 h na semana. Acima disso o limite é o
# volume (25 séries por grupo): com mais dias, cada sessão pode ser mais curta.
PISO_MUSCULACAO = 0.80
PISO_MUSCULACAO_MAX_MIN = 45
PISO_MUSCULACAO_SEMANA_MIN = 180
SERIES_PERNA_PESADA = 6
MAX_SERIES_GRUPO = 25
AUMENTO_MAXIMO_CORRIDA = 1.10
LONGAO_MAXIMO = 0.40
DIAS = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"]


def corrida_efetiva(corrida: CorridaPlano | None, semana_corrida: int) -> CorridaPlano | None:
    """A corrida de progressão vale como o treino da semana atual da tabela."""
    if corrida is not None and corrida.progressao:
        return corrida_da_semana(semana_corrida)
    return corrida


def corridas_permitidas(perfil: PerfilIn) -> int:
    """Corridas por semana do perfil (iniciante segue a progressão de 3 por semana)."""
    pedidas = corridas_pedidas(perfil)
    nivel = perfil.nivel_corrida or "iniciante"
    return min(pedidas, 3) if nivel == "iniciante" else pedidas


def piso_musculacao(perfil: PerfilIn, dias_musculacao: int) -> float:
    """Minutos mínimos de um dia de musculação: o coach não corta o treino de quem tem tempo."""
    return min(
        perfil.minutos_sessao * PISO_MUSCULACAO,
        PISO_MUSCULACAO_MAX_MIN,
        PISO_MUSCULACAO_SEMANA_MIN / max(dias_musculacao, 1),
    )


def minutos_musculacao(dia: DiaPlano) -> float:
    """No biset não há descanso até o próximo exercício; drop set e rest-pause somam uma série curta."""
    return (
        sum(
            e.series * (SEGUNDOS_POR_SERIE + (0 if e.biset else e.descanso_s))
            + (SEGUNDOS_POR_SERIE if e.tecnica in ("drop_set", "rest_pause") else 0)
            for e in dia.exercicios
        )
        / 60
    )


def series_de_perna(dia: DiaPlano) -> int:
    total = 0
    for e in dia.exercicios:
        ex = por_id(e.exercicio_id)
        if ex is not None and ex.grupo in PERNAS:
            total += e.series
    return total


def perna_pesada(dia: DiaPlano) -> bool:
    return series_de_perna(dia) >= SERIES_PERNA_PESADA


def volume_corrida(plano: PlanoIn, semana_corrida: int) -> int:
    """Minutos de corrida na semana (o cardio, que não é corrida, não entra)."""
    return sum(c.duracao_min for d in plano.dias if (c := corrida_efetiva(d.corrida, semana_corrida)))


def volume_pedal(plano: PlanoIn) -> int:
    """Minutos de pedal na semana."""
    return sum(d.pedal.duracao_min for d in plano.dias if d.pedal)


def cardio_leve(c: CardioPlano | None) -> bool:
    return c is not None and c.intensidade == "leve"


def atividade_puxada(dia: DiaPlano) -> bool:
    """Outra modalidade moderada ou intensa (jiu-jitsu, futebol…) é treino, não descanso."""
    return dia.atividade is not None and dia.atividade.intensidade != "leve"


def sem_treino_pesado(dia: DiaPlano) -> bool:
    """Descanso, ou só cardio leve ou atividade leve: não conta como dia de treino."""
    return (
        not dia.exercicios
        and dia.corrida is None
        and dia.pedal is None
        and (dia.cardio is None or cardio_leve(dia.cardio))
        and not atividade_puxada(dia)
    )


# Sem minutos_cardio no perfil, o teto de uma sessão de cardio.
TETO_CARDIO_MIN = 60
# Sem minutos_corrida no perfil, o teto de uma sessão de corrida vem do nível.
TETO_CORRIDA_NIVEL = {"intermediario": 60, "avancado": 120}


def validar_plano(
    plano: PlanoIn,
    perfil: PerfilIn,
    anterior: PlanoIn | None = None,
    semana_corrida: int = 1,
    anterior_pedal: PlanoIn | None = None,
) -> list[str]:
    """`anterior` é a referência da corrida (o plano ativo ou o rascunho); `anterior_pedal`, a do pedal (o
    plano ativo; sem ele, vale `anterior`)."""
    erros: list[str] = []
    # 1. exercícios do catálogo e do equipamento do aluno
    for dia in plano.dias:
        for e in dia.exercicios:
            ex = por_id(e.exercicio_id)
            if ex is None:
                erros.append(f"{DIAS[dia.dia]}: o exercício '{e.exercicio_id}' não existe no catálogo.")
            elif perfil.equipamento not in ex.equipamentos:
                erros.append(
                    f"{DIAS[dia.dia]}: {ex.nome} precisa de outro equipamento "
                    f"(o aluno tem {perfil.equipamento})."
                )
    # 2. um dia sem treino pesado (descanso ou recuperação) e os dias de musculação
    # A recuperação (caminhada leve) não conta como dia de treino.
    if not any(sem_treino_pesado(d) for d in plano.dias):
        erros.append("o plano precisa de pelo menos 1 dia sem treino pesado (descanso ou recuperação).")
    # "Dias por semana" são os dias de musculação: corrida, cardio e outras modalidades vêm à parte, e o
    # limite delas é o dia sem treino pesado acima.
    musculacao = sum(1 for d in plano.dias if d.exercicios)
    corridas = sum(1 for d in plano.dias if d.corrida)
    if corridas > corridas_permitidas(perfil) and perfil.corridas_semana != 0:
        erros.append(
            f"o plano tem {corridas} corridas, mas o aluno pediu {corridas_permitidas(perfil)} por semana."
        )
    if musculacao > perfil.dias_semana:
        erros.append(
            f"o plano tem {musculacao} dias de musculação, "
            f"mas o aluno marcou {perfil.dias_semana} por semana."
        )
    # 3. duração: musculação contra minutos_sessao; corrida contra minutos_corrida (quando informado)
    piso = piso_musculacao(perfil, sum(1 for d in plano.dias if d.exercicios))
    for dia in plano.dias:
        musc = minutos_musculacao(dia)
        if dia.exercicios and musc > perfil.minutos_sessao * TOLERANCIA_DURACAO:
            erros.append(
                f"{DIAS[dia.dia]}: cerca de {musc:.0f} min de musculação, "
                f"acima dos {perfil.minutos_sessao} min por sessão."
            )
        # O piso protege o volume: o descanso que o biset poupa não conta como treino a menos.
        poupado = sum(e.series * e.descanso_s for e in dia.exercicios if e.biset) / 60
        if dia.exercicios and musc + poupado < piso:
            # Lido pelo aluno (avisos na tela Treino) e pelo coach: curto; a orientação está na skill.
            erros.append(
                f"{DIAS[dia.dia]}: cerca de {musc:.0f} min de musculação, abaixo do mínimo de {piso:.0f} min "
                f"para sessões de {perfil.minutos_sessao} min."
            )
        corrida = corrida_efetiva(dia.corrida, semana_corrida)
        if dia.cardio and dia.corrida:
            erros.append(
                f"{DIAS[dia.dia]}: cardio e corrida no mesmo dia. O cardio fica nos dias sem corrida."
            )
        if dia.pedal and (dia.cardio or dia.corrida):
            outro = "cardio" if dia.cardio else "corrida"
            erros.append(
                f"{DIAS[dia.dia]}: pedal e {outro} no mesmo dia. Um aeróbico por dia (o giro de recuperação "
                "é cardio bicicleta leve, num dia sem pedal)."
            )
        if dia.cardio:
            teto = perfil.minutos_cardio * TOLERANCIA_DURACAO if perfil.minutos_cardio else TETO_CARDIO_MIN
            if dia.cardio.duracao_min > teto:
                erros.append(
                    f"{DIAS[dia.dia]}: cardio de {dia.cardio.duracao_min} min, acima de "
                    + (
                        f"{perfil.minutos_cardio} min de cardio por dia."
                        if perfil.minutos_cardio
                        else f"{teto} min."
                    )
                )
        if (
            corrida
            and perfil.minutos_corrida
            and corrida.duracao_min > perfil.minutos_corrida * TOLERANCIA_DURACAO
        ):
            erros.append(
                f"{DIAS[dia.dia]}: corrida de {corrida.duracao_min} min, "
                f"acima dos {perfil.minutos_corrida} min de corrida por sessão."
            )
    # 3a. quem não corre (0 corridas, ou cardio de apoio sem dizer quantas) não recebe corrida
    if corridas_pedidas(perfil) == 0:
        for dia in plano.dias:
            if dia.corrida:
                erros.append(
                    f"{DIAS[dia.dia]}: o aluno não corre (0 corridas por semana no perfil); tire a corrida. "
                    "Se ele quiser voltar a correr, ajuste antes com ajustar_perfil_treino."
                )
    # 3b. iniciante corre pela progressão; sem tempo de corrida no perfil, teto pelo nível
    nivel_corrida = perfil.nivel_corrida or "iniciante"
    for dia in plano.dias:
        c = dia.corrida
        if not c:
            continue
        if nivel_corrida == "iniciante" and not c.progressao:
            erros.append(
                f"{DIAS[dia.dia]}: o aluno é iniciante na corrida; use a progressão (progressao: true). "
                "Se ele já corre, ele muda o nível de corrida no Perfil."
            )
        elif not perfil.minutos_corrida and nivel_corrida in TETO_CORRIDA_NIVEL:
            teto = TETO_CORRIDA_NIVEL[nivel_corrida]
            if c.duracao_min > teto:
                erros.append(
                    f"{DIAS[dia.dia]}: corrida de {c.duracao_min} min, acima de {teto} min para o nível."
                )
    # 4. nada de intervalado ou longão no dia seguinte a perna pesada
    for dia in plano.dias:
        corrida = corrida_efetiva(dia.corrida, semana_corrida)
        anterior_dia = plano.dias[(dia.dia - 1) % 7]
        if corrida and corrida.tipo in ("intervalado", "longao") and perna_pesada(anterior_dia):
            erros.append(f"{DIAS[dia.dia]}: {corrida.tipo} no dia seguinte a um treino pesado de perna.")
        if (
            corrida
            and corrida.tipo in ("intervalado", "longao")
            and anterior_dia.atividade
            and anterior_dia.atividade.intensidade == "intensa"
        ):
            erros.append(
                f"{DIAS[dia.dia]}: {corrida.tipo} no dia seguinte a uma atividade intensa "
                f"({anterior_dia.atividade.nome})."
            )
        pedal = dia.pedal
        if pedal and pedal.tipo in ("intervalado", "longo") and perna_pesada(anterior_dia):
            erros.append(f"{DIAS[dia.dia]}: pedal {pedal.tipo} no dia seguinte a um treino pesado de perna.")
        if dia.cardio and dia.cardio.intensidade == "moderada" and perna_pesada(anterior_dia):
            erros.append(f"{DIAS[dia.dia]}: cardio moderado no dia seguinte a um treino pesado de perna.")
    # 8. intervalado e longão (os treinos duros de corrida) nunca em dias seguidos
    # (o pedal intervalado ou longo conta junto: o corpo é o mesmo)
    duros = [
        (
            (c := corrida_efetiva(d.corrida, semana_corrida)) is not None
            and c.tipo in ("intervalado", "longao")
        )
        or (d.pedal is not None and d.pedal.tipo in ("intervalado", "longo"))
        for d in plano.dias
    ]
    for i in range(7):
        if duros[i] and duros[(i + 1) % 7]:
            erros.append(f"{DIAS[i]} e {DIAS[(i + 1) % 7]}: dois treinos duros de cardio em dias seguidos.")
    # 10. corrida leve ou longão não leva bloco de tiro (Z4–Z5): seria um treino duro com rótulo de leve, e as
    # regras de espaçamento (depois de perna, dias seguidos) não o veriam
    for dia in plano.dias:
        c = dia.corrida
        if c and c.tipo in ("leve", "longao", "corrida_caminhada"):
            fortes = sorted({b.zona for b in c.blocos if b.zona >= 4})
            if fortes:
                zonas = ", ".join(f"Z{z}" for z in fortes)
                erros.append(
                    f"{DIAS[dia.dia]}: {c.tipo.replace('longao', 'longão')} com bloco em {zonas}: "
                    "use o tipo intervalado"
                )
    for dia in plano.dias:
        p = dia.pedal
        if p and p.tipo in ("base", "longo"):
            fortes = sorted({b.zona for b in p.blocos if b.zona >= 4})
            if fortes:
                zonas = ", ".join(f"Z{z}" for z in fortes)
                erros.append(
                    f"{DIAS[dia.dia]}: pedal {p.tipo} com bloco em {zonas}: use ritmo ou intervalado"
                )
    # 9. o mesmo exercício duas vezes no mesmo dia
    for dia in plano.dias:
        ids = [e.exercicio_id for e in dia.exercicios]
        for repetido in sorted({i for i in ids if ids.count(i) > 1}):
            erros.append(f"{DIAS[dia.dia]}: '{repetido}' repetido no mesmo dia.")
    # 5. volume de corrida sobe no máximo 10% sobre a versão anterior
    volume = volume_corrida(plano, semana_corrida)
    if anterior is not None:
        antes = volume_corrida(anterior, semana_corrida)
        if antes and volume > antes * AUMENTO_MAXIMO_CORRIDA:
            erros.append(f"o volume de corrida sobe de {antes} para {volume} min: mais que 10% numa semana.")
    # 5b. o pedal também sobe no máximo 10% (separado da corrida: o impacto é outro)
    ref_pedal = anterior_pedal or anterior
    if ref_pedal is not None:
        antes_p, volume_p = volume_pedal(ref_pedal), volume_pedal(plano)
        if antes_p and volume_p > antes_p * AUMENTO_MAXIMO_CORRIDA:
            erros.append(
                f"o volume de pedal sobe de {antes_p} para {volume_p} min: mais que 10% numa semana."
            )
    # 6. longão com no máximo 40% do volume semanal
    for dia in plano.dias:
        corrida = corrida_efetiva(dia.corrida, semana_corrida)
        if corrida and corrida.tipo == "longao" and volume and corrida.duracao_min > volume * LONGAO_MAXIMO:
            erros.append(f"{DIAS[dia.dia]}: o longão passa de 40% do volume semanal de corrida.")
    # 7. séries por grupo muscular na semana
    por_grupo: Counter[str] = Counter()
    for dia in plano.dias:
        for e in dia.exercicios:
            if ex := por_id(e.exercicio_id):
                por_grupo[ex.grupo] += e.series
    for grupo, series in por_grupo.items():
        if series > MAX_SERIES_GRUPO:
            erros.append(f"{grupo}: {series} séries na semana, acima de {MAX_SERIES_GRUPO}.")
    return erros
