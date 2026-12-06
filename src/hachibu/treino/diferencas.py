"""O que muda entre duas versões do plano, em frases curtas: é o que o aluno lê no card de aprovação."""

from hachibu.treino.exercicios import por_id
from hachibu.treino.modelos import (
    AtividadePlano,
    CardioPlano,
    CorridaPlano,
    DiaPlano,
    ExercicioPlano,
    PlanoIn,
)
from hachibu.treino.validador import DIAS


def _nome(exercicio_id: str) -> str:
    ex = por_id(exercicio_id)
    return ex.nome if ex else exercicio_id


def _prescricao(e: ExercicioPlano) -> str:
    return f"{e.series}×{e.reps_min}–{e.reps_max}"


def _corrida(c: CorridaPlano | None) -> str:
    if c is None:
        return "sem corrida"
    if c.progressao:
        return "corrida e caminhada (progressão de iniciante)"
    return f"{c.tipo.replace('longao', 'longão')} {c.duracao_min} min"


def _corrida_legivel(c: CorridaPlano) -> str:
    if c.progressao:
        return "Corrida e caminhada · progressão de iniciante"
    nomes = {
        "leve": "Corrida leve",
        "intervalado": "Intervalado",
        "longao": "Longão",
    }
    texto = f"{nomes.get(c.tipo, 'Corrida')} · {c.duracao_min} min"
    return texto


MODALIDADES = {
    "bicicleta": "Bicicleta",
    "eliptico": "Elíptico",
    "caminhada": "Caminhada",
    "escada": "Escada",
    "remo": "Remo",
}


def cardio_legivel(c: CardioPlano | None) -> str:
    if c is None:
        return "sem cardio"
    return f"{MODALIDADES[c.modalidade]} {c.intensidade} · {c.duracao_min} min"


def atividade_legivel(a: AtividadePlano | None) -> str:
    if a is None:
        return "sem atividade"
    return f"{a.nome} {a.intensidade} · {a.duracao_min} min"


def resumo_semana(plano: PlanoIn) -> list[dict]:
    """A semana em estrutura para o card: dia, nome do treino, um exercício por item e a corrida."""
    return [
        {
            "dia": DIAS[d.dia],
            "nome": d.nome,
            "itens": [
                f"{_nome(e.exercicio_id)} · {e.series} × {e.reps_min}–{e.reps_max}" for e in d.exercicios
            ],
            "corrida": _corrida_legivel(d.corrida) if d.corrida else None,
            "cardio": cardio_legivel(d.cardio) if d.cardio else None,
            "atividade": atividade_legivel(d.atividade) if d.atividade else None,
        }
        for d in plano.dias
    ]


def _mesma_corrida(a: CorridaPlano | None, b: CorridaPlano | None) -> bool:
    """Compara o que importa: na progressão só a marcação; fora dela tipo, duração, esforço e blocos."""
    if a is None or b is None:
        return a is b
    if a.progressao or b.progressao:
        return a.progressao == b.progressao
    campos = ("tipo", "duracao_min", "esforco_alvo", "corre_min", "anda_min", "repeticoes")
    return all(getattr(a, c) == getattr(b, c) for c in campos)


def _mesmo_dia(a: DiaPlano, b: DiaPlano) -> bool:
    return (
        a.nome == b.nome
        and a.exercicios == b.exercicios
        and _mesma_corrida(a.corrida, b.corrida)
        and a.cardio == b.cardio
        and a.atividade == b.atividade
    )


def _dia(antes: DiaPlano, depois: DiaPlano) -> list[str]:
    linhas: list[str] = []
    prefixo = f"{DIAS[depois.dia]}:"
    if antes.nome != depois.nome:
        linhas.append(f"{prefixo} {antes.nome} → {depois.nome}")
    # Casa pelo exercício (não pela posição): tirar um da lista não vira uma cascata de trocas falsas.
    ids_antes = [e.exercicio_id for e in antes.exercicios]
    ids_depois = [e.exercicio_id for e in depois.exercicios]
    for d in depois.exercicios:
        if d.exercicio_id in ids_antes:
            a = antes.exercicios[ids_antes.index(d.exercicio_id)]
            if (a.series, a.reps_min, a.reps_max, a.descanso_s) != (
                d.series,
                d.reps_min,
                d.reps_max,
                d.descanso_s,
            ):
                linhas.append(
                    f"{prefixo} {_nome(d.exercicio_id)}: séries {_prescricao(a)} → {_prescricao(d)}"
                    + (
                        f", descanso {a.descanso_s} → {d.descanso_s} s"
                        if a.descanso_s != d.descanso_s
                        else ""
                    )
                )
    saiu = [e for e in antes.exercicios if e.exercicio_id not in ids_depois]
    entrou = [e for e in depois.exercicios if e.exercicio_id not in ids_antes]
    if len(saiu) == len(entrou):
        for a, d in zip(saiu, entrou, strict=True):
            linhas.append(f"{prefixo} {_nome(a.exercicio_id)} → {_nome(d.exercicio_id)} ({_prescricao(d)})")
    else:
        linhas += [f"{prefixo} sai {_nome(a.exercicio_id)}" for a in saiu]
        linhas += [f"{prefixo} entra {_nome(d.exercicio_id)} ({_prescricao(d)})" for d in entrou]
    if not _mesma_corrida(antes.corrida, depois.corrida):
        linhas.append(f"{prefixo} {_corrida(antes.corrida)} → {_corrida(depois.corrida)}")
    if antes.cardio != depois.cardio:
        linhas.append(f"{prefixo} {cardio_legivel(antes.cardio)} → {cardio_legivel(depois.cardio)}")
    if antes.atividade != depois.atividade:
        linhas.append(
            f"{prefixo} {atividade_legivel(antes.atividade)} → {atividade_legivel(depois.atividade)}"
        )
    return linhas


def diferencas(anterior: PlanoIn | None, novo: PlanoIn) -> list[str]:
    """O que mudou em relação ao plano anterior (vazio = nada mudou). Sem anterior não há "antes": vazio, e o
    card mostra a semana (`resumo_semana`)."""
    if anterior is None:
        return []
    linhas: list[str] = []
    for a, d in zip(anterior.dias, novo.dias, strict=True):
        if _mesmo_dia(a, d):
            continue
        # Dia inteiro trazido de outro dia da semana: uma linha, não a lista de diferenças.
        origem = next((o for o in anterior.dias if o.dia != d.dia and _mesmo_dia(o, d)), None)
        if origem is not None:
            linhas.append(f"{DIAS[d.dia]}: agora é o treino de {DIAS[origem.dia]} ({d.nome})")
        else:
            linhas += _dia(a, d)
    return linhas


# ---------- card por divisão ----------

# Mais da metade dos exercícios trocados: o card mostra a divisão nova inteira, não uma lista de trocas.
TREINO_NOVO = 0.5


def _item(e: ExercicioPlano) -> str:
    return f"{_nome(e.exercicio_id)} · {_prescricao(e)}"


def _ajustes(antes: DiaPlano, depois: DiaPlano) -> list[str]:
    """Por exercício: quem entrou, quem saiu e o que mudou. Nunca pareia "saiu X, entrou Y" como troca."""
    ids_antes = {e.exercicio_id: e for e in antes.exercicios}
    ids_depois = {e.exercicio_id for e in depois.exercicios}
    linhas = []
    for d in depois.exercicios:
        a = ids_antes.get(d.exercicio_id)
        if a is None:
            linhas.append(f"+ {_item(d)}")
        elif (a.series, a.reps_min, a.reps_max) != (
            d.series,
            d.reps_min,
            d.reps_max,
        ) or a.descanso_s != d.descanso_s:
            linha = f"{_nome(d.exercicio_id)}: {_prescricao(a)} → {_prescricao(d)}"
            if a.descanso_s != d.descanso_s:
                linha += f", descanso {a.descanso_s} → {d.descanso_s} s"
            linhas.append(linha)
    linhas += [f"− {_nome(e.exercicio_id)}" for e in antes.exercicios if e.exercicio_id not in ids_depois]
    return linhas


def _troca(antes: str | None, depois: str | None) -> str | None:
    if antes == depois:
        return None
    if antes is None:
        return f"+ {depois}"
    if depois is None:
        return f"− {antes}"
    return f"{antes} → {depois}"


def mudancas_por_divisao(anterior: PlanoIn, novo: PlanoIn) -> dict:
    """O card do plano: a musculação por divisão (é um rodízio, o dia da semana só dá a ordem) e a corrida,
    o cardio e as atividades por dia da semana (essas são presas ao dia)."""
    divisoes: list[dict] = []
    aerobico: list[str] = []
    for a, d in zip(anterior.dias, novo.dias, strict=True):
        dia = DIAS[d.dia]
        if a.exercicios and not d.exercicios:
            divisoes.append(
                {"dia": dia, "tipo": "sai", "nome": a.nome, "antes": None, "itens": [], "mudancas": []}
            )
        elif d.exercicios and not a.exercicios:
            itens = [_item(e) for e in d.exercicios]
            divisoes.append(
                {"dia": dia, "tipo": "nova", "nome": d.nome, "antes": None, "itens": itens, "mudancas": []}
            )
        elif d.exercicios and (a.nome != d.nome or a.exercicios != d.exercicios):
            ids_antes = {e.exercicio_id for e in a.exercicios}
            novos = sum(e.exercicio_id not in ids_antes for e in d.exercicios)
            tipo = "treino_novo" if novos > len(d.exercicios) * TREINO_NOVO else "ajustes"
            divisoes.append(
                {
                    "dia": dia,
                    "tipo": tipo,
                    "nome": d.nome,
                    "antes": a.nome if a.nome != d.nome else None,
                    "itens": [_item(e) for e in d.exercicios],
                    "mudancas": [] if tipo == "treino_novo" else _ajustes(a, d),
                }
            )
        if not _mesma_corrida(a.corrida, d.corrida):
            aerobico.append(f"{dia}: {_corrida(a.corrida)} → {_corrida(d.corrida)}")
        for antes, depois in (
            (a.cardio and cardio_legivel(a.cardio), d.cardio and cardio_legivel(d.cardio)),
            (a.atividade and atividade_legivel(a.atividade), d.atividade and atividade_legivel(d.atividade)),
        ):
            if (linha := _troca(antes or None, depois or None)) is not None:
                aerobico.append(f"{dia}: {linha}")
    # A mesma divisão que só mudou de dia (sai de um, entra igual noutro): uma linha, não "sai" + "nova".
    for nova in [x for x in divisoes if x["tipo"] == "nova"]:
        dia_novo = DIAS.index(nova["dia"])
        par = next(
            (
                s
                for s in divisoes
                if s["tipo"] == "sai"
                and anterior.dias[DIAS.index(s["dia"])].exercicios == novo.dias[dia_novo].exercicios
            ),
            None,
        )
        if par is not None:
            divisoes.remove(par)
            nova.update(
                tipo="ajustes",
                antes=par["nome"] if par["nome"] != nova["nome"] else None,
                mudancas=["muda de lugar no rodízio"],
            )
    return {"divisoes": divisoes, "aerobico": aerobico}
