"""O que muda entre duas versões do plano, em frases curtas: é o que o aluno lê no card de aprovação."""

from hachibu.treino.blocos import descrever_blocos
from hachibu.treino.exercicios import por_id
from hachibu.treino.modelos import (
    AtividadePlano,
    CardioPlano,
    CorridaPlano,
    DiaPlano,
    ExercicioPlano,
    PedalPlano,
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
    blocos = f" ({descrever_blocos(c.blocos)})" if c.blocos else ""
    if c.tipo == "corrida_caminhada" and c.corre_min:
        return (
            f"corrida e caminhada {c.duracao_min} min ({c.corre_min:g} correndo + "
            f"{c.anda_min or 0:g} andando × {c.repeticoes}){blocos} · esforço {c.esforco_alvo}"
        )
    return f"{c.tipo.replace('longao', 'longão')} {c.duracao_min} min{blocos} · esforço {c.esforco_alvo}"


def _corrida_legivel(c: CorridaPlano, zonas: list[dict] | None = None, da_semana: bool = False) -> str:
    """O nome do treino, a duração e os blocos (com o ritmo de cada zona, se vierem as `zonas`). A
    progressão de iniciante, no card, é só o nome (muda a cada semana); `da_semana` mostra a desta semana."""
    if c.progressao and not da_semana:
        return "Corrida e caminhada · progressão de iniciante"
    nomes = {
        "leve": "Corrida leve",
        "intervalado": "Intervalado",
        "longao": "Longão",
        "corrida_caminhada": "Corrida e caminhada",
    }
    texto = f"{nomes[c.tipo]} · {c.duracao_min} min"
    if c.tipo == "corrida_caminhada" and c.corre_min:
        # Corre/anda em palavras: a caminhada não tem ritmo de corrida; só o trecho correndo leva o da Z2.
        ritmo = next((f" ({z['pace']})" for z in zonas or [] if z["zona"] == 2), "")
        anda = f" + {c.anda_min:g} min andando".replace(".", ",") if c.anda_min else ""
        return texto + f" · {c.corre_min:g} min correndo{ritmo}{anda} × {c.repeticoes}".replace(".", ",")
    if c.blocos:
        texto += f" · {descrever_blocos(c.blocos, zonas)}"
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


def pedal_legivel(p: PedalPlano | None, zonas: list[dict] | None = None) -> str:
    """Ex.: "Pedal intervalado · 46 min · 10 min Z2 · 5 × (4 min Z5 + 3 min Z1)"; com `zonas`, o alvo de
    cada zona entre parênteses."""
    if p is None:
        return "sem pedal"
    texto = f"Pedal {p.tipo} · {p.duracao_min} min"
    return texto + (f" · {descrever_blocos(p.blocos, zonas)}" if p.blocos else "")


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
            "pedal": pedal_legivel(d.pedal) if d.pedal else None,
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
    campos = ("tipo", "duracao_min", "esforco_alvo", "corre_min", "anda_min", "repeticoes", "blocos")
    return all(getattr(a, c) == getattr(b, c) for c in campos)


def _mesmo_dia(a: DiaPlano, b: DiaPlano) -> bool:
    return (
        a.nome == b.nome
        and a.exercicios == b.exercicios
        and _mesma_corrida(a.corrida, b.corrida)
        and a.pedal == b.pedal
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
    if antes.pedal != depois.pedal:
        linhas.append(f"{prefixo} {pedal_legivel(antes.pedal)} → {pedal_legivel(depois.pedal)}")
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
            continue
        partes = []
        if (a.series, a.reps_min, a.reps_max) != (d.series, d.reps_min, d.reps_max):
            partes.append(f"{_prescricao(a)} → {_prescricao(d)}")
        if a.descanso_s != d.descanso_s:
            partes.append(f"descanso {a.descanso_s} → {d.descanso_s} s")
        if partes:
            linhas.append(f"{_nome(d.exercicio_id)}: {', '.join(partes)}")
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


def _parecidas(a: DiaPlano, b: DiaPlano) -> float:
    """Quanto dois treinos se parecem: exercícios em comum sobre todos os exercícios dos dois (Jaccard)."""
    x, y = {e.exercicio_id for e in a.exercicios}, {e.exercicio_id for e in b.exercicios}
    return len(x & y) / len(x | y) if x | y else 0.0


def _parear(antigas: list[DiaPlano], novas: list[DiaPlano]) -> list[tuple[DiaPlano | None, DiaPlano | None]]:
    """Cada divisão nova com a antiga que ela continua: pelo nome; senão, pela maioria dos exercícios em
    comum; senão, pela mesma posição. Assim trocar a ordem do rodízio não vira "treino novo" duas vezes."""
    livres = list(antigas)
    pares: dict[int, DiaPlano] = {}
    criterios = (
        lambda o, n: normalizar_nome(o.nome) == normalizar_nome(n.nome),
        lambda o, n: _parecidas(o, n) >= 0.5,
        lambda o, n: o.dia == n.dia,
    )
    for criterio in criterios:
        for n in novas:
            if n.dia in pares:
                continue
            candidatos = [o for o in livres if criterio(o, n)]
            if candidatos:
                escolhida = max(candidatos, key=lambda o: _parecidas(o, n))
                pares[n.dia] = escolhida
                livres.remove(escolhida)
    resultado: list[tuple[DiaPlano | None, DiaPlano | None]] = [(pares.get(n.dia), n) for n in novas]
    return resultado + [(o, None) for o in livres]


def normalizar_nome(nome: str) -> str:
    return " ".join(nome.casefold().split())


def mudancas_por_divisao(anterior: PlanoIn, novo: PlanoIn) -> dict:
    """O card do plano: a musculação por divisão (é um rodízio, o dia da semana só dá a ordem) e a corrida,
    o cardio e as atividades por dia da semana (essas são presas ao dia)."""
    divisoes: list[dict] = []
    antigas = [d for d in anterior.dias if d.exercicios]
    novas = [d for d in novo.dias if d.exercicios]
    for a, d in _parear(antigas, novas):
        if d is None:
            divisoes.append(
                {
                    "dia": DIAS[a.dia],
                    "tipo": "sai",
                    "nome": a.nome,
                    "antes": None,
                    "itens": [],
                    "mudancas": [],
                }
            )
            continue
        itens = [_item(e) for e in d.exercicios]
        if a is None:
            divisoes.append(
                {
                    "dia": DIAS[d.dia],
                    "tipo": "nova",
                    "nome": d.nome,
                    "antes": None,
                    "itens": itens,
                    "mudancas": [],
                }
            )
            continue
        ids_antes = {e.exercicio_id for e in a.exercicios}
        novos = sum(e.exercicio_id not in ids_antes for e in d.exercicios)
        antes_nome = a.nome if a.nome != d.nome else None
        if novos > len(d.exercicios) * TREINO_NOVO:
            tipo, mudancas = "treino_novo", []
        else:
            mudancas = _ajustes(a, d)
            # A ordem do rodízio vem da posição na semana: mudar de posição muda quando ela vem.
            if a.dia != d.dia:
                mudancas.append("muda de lugar no rodízio")
            if not mudancas and antes_nome is None:
                continue  # igual (só a ordem dos exercícios pode ter mudado)
            tipo = "ajustes" if mudancas else "renomeada"
        divisoes.append(
            {
                "dia": DIAS[d.dia],
                "tipo": tipo,
                "nome": d.nome,
                "antes": antes_nome,
                "itens": itens,
                "mudancas": mudancas,
            }
        )
    aerobico: list[str] = []
    for a, d in zip(anterior.dias, novo.dias, strict=True):
        dia = DIAS[d.dia]
        if not _mesma_corrida(a.corrida, d.corrida):
            aerobico.append(f"{dia}: {_corrida(a.corrida)} → {_corrida(d.corrida)}")
        for antes, depois in (
            (a.pedal and pedal_legivel(a.pedal), d.pedal and pedal_legivel(d.pedal)),
            (a.cardio and cardio_legivel(a.cardio), d.cardio and cardio_legivel(d.cardio)),
            (a.atividade and atividade_legivel(a.atividade), d.atividade and atividade_legivel(d.atividade)),
        ):
            if (linha := _troca(antes or None, depois or None)) is not None:
                aerobico.append(f"{dia}: {linha}")
    return {"divisoes": divisoes, "aerobico": aerobico}
