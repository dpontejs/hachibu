"""Fila da musculação: o próximo treino é o dia de musculação depois do último feito, em rodízio.

Faltou um dia, o treino não se perde: continua de onde parou (A → B → C → A). Adiantou uma divisão (fez
C no dia do B), a que ficou para trás vem antes, e a adiantada é pulada depois (B → A → ...). A posição na
fila não é guardada: sai do histórico de sessões (musculações finalizadas com pelo menos uma série).
Corrida, cardio e outras atividades seguem o dia da semana do plano.
"""

from datetime import date

from hachibu.treino.modelos import DE_TRABALHO, PlanoIn
from hachibu.treino.validador import corrida_efetiva, perna_pesada

NOMES_DIA = ("segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo")


def _seguinte(dias: list[int], depois_de: int) -> int:
    """O primeiro dia de musculação depois de `depois_de` na semana, voltando ao começo."""
    return next((d for d in dias if d > depois_de), dias[0])


def _rodar(dias: list[int], feitos: list[int], esperado: int | None = None) -> tuple[int | None, list[int]]:
    """A próxima divisão e as já feitas nesta volta (com as adiantadas).

    Roda o histórico (mais antigo primeiro) pela fila, a partir de `esperado` (None: o primeiro feito). A divisão
    que ficou para trás espera até que a volta inteira passe sem ela ou que uma adiantada se repita; aí sai da
    fila."""
    adiantados: set[int] = set()
    volta: set[int] = set()

    def passar(d: int) -> int:
        """Anda uma divisão; depois da última do plano, começa uma volta nova."""
        volta.add(d)
        seguinte = _seguinte(dias, d)
        if seguinte <= d:
            volta.clear()
        return seguinte

    for d in feitos:
        if esperado is None or d == esperado:
            esperado = passar(d)
            while esperado in adiantados:
                adiantados.discard(esperado)
                esperado = passar(esperado)
        elif d in adiantados or adiantados | {d} >= set(dias) - {esperado}:
            adiantados = set()
            volta.clear()
            esperado = passar(d)
        else:
            adiantados.add(d)
    return esperado, sorted(volta | adiantados)


def fila(
    plano: PlanoIn,
    historico: list[tuple[int, date]],
    hoje: date,
    semana_corrida: int,
    aberta: int | None = None,
) -> dict | None:
    """`historico` = (plano_dia, data) das musculações feitas, a mais antiga primeiro. `aberta` = a divisão
    da sessão aberta hoje (ex.: a de amanhã, adiantada pelo coach): o "depois" conta com ela feita. Sem
    musculação no plano, None."""
    dias = [d.dia for d in plano.dias if d.exercicios]
    if not dias:
        return None
    ultima = historico[-1] if historico else None
    # Primeira vez: começa pelo dia de musculação de hoje ou o próximo da semana.
    proximo, feitas = _rodar(dias, [d for d, _ in historico])
    if proximo is None:
        proximo = _seguinte(dias, hoje.weekday() - 1)
    feito_hoje = ultima[0] if ultima is not None and ultima[1] == hoje else None
    amanha = plano.dias[(hoje.weekday() + 1) % 7]
    corrida = corrida_efetiva(amanha.corrida, semana_corrida)
    alerta = None
    if (
        feito_hoje is None
        and corrida
        and corrida.tipo in ("intervalado", "longao")
        and perna_pesada(plano.dias[proximo])
    ):
        treino = "longão" if corrida.tipo == "longao" else "intervalado"
        alerta = (
            f"{plano.dias[proximo].nome} hoje é perna pesada, e amanhã ({NOMES_DIA[amanha.dia]}) "
            f"tem {treino}. "
            f"Se puder, faça outro treino hoje ou deixe o {treino} mais leve."
        )
    elif (
        feito_hoje is None
        and amanha.pedal
        and amanha.pedal.tipo in ("intervalado", "longo")
        and perna_pesada(plano.dias[proximo])
    ):
        treino = f"pedal {amanha.pedal.tipo}"
        alerta = (
            f"{plano.dias[proximo].nome} hoje é perna pesada, e amanhã ({NOMES_DIA[amanha.dia]}) "
            f"tem {treino}. Se puder, faça outro treino hoje ou deixe o pedal mais leve."
        )
    return {
        "proximo": proximo,
        "depois": _depois(dias, [d for d, _ in historico], proximo, proximo if aberta is None else aberta),
        "feito_hoje": feito_hoje,
        "feitas_na_volta": feitas,
        "alerta": alerta,
    }


def _depois(dias: list[int], feitos: list[int], proximo: int, feito: int) -> int:
    """O que vem depois de fazer `feito` (o próximo, ou a divisão aberta hoje)."""
    return (_rodar(dias, [*feitos, feito]) if feitos else _rodar(dias, [feito], esperado=proximo))[0]


def dados_da_fila(db, user_id: int, plano: PlanoIn, hoje: date, semana_corrida: int) -> dict | None:
    aberta = db.execute(
        "SELECT plano_dia FROM sessoes WHERE user_id = ? AND tipo = 'musculacao' AND finalizada_em IS NULL "
        "AND data = ?",
        (user_id, hoje.isoformat()),
    ).fetchone()
    dia_aberto = aberta["plano_dia"] if aberta else None
    if dia_aberto is not None and not plano.dias[dia_aberto].exercicios:
        dia_aberto = None  # dia que deixou de ser musculação no plano atual
    return fila(plano, musculacoes_feitas(db, user_id, plano), hoje, semana_corrida, dia_aberto)


# Basta para rodar a fila: uma divisão para trás só espera uma volta, e um plano tem até 7 divisões.
HISTORICO = 20


def musculacoes_feitas(db, user_id: int, plano: PlanoIn) -> list[tuple[int, date]]:
    """As últimas musculações finalizadas com séries (ou registradas depois "sem detalhes"), em dias que
    são de musculação no plano atual, a mais antiga primeiro. Sessão vazia não anda a fila. Vale entre
    versões do plano: o coach cria uma versão nova até para trocar um exercício, e a fila não deve
    recomeçar por isso. Dia que deixou de ser musculação é ignorado."""
    dias = [d.dia for d in plano.dias if d.exercicios]
    if not dias:
        return []
    rows = db.execute(
        "SELECT plano_dia, data FROM sessoes s WHERE user_id = ? AND tipo = 'musculacao' "
        f"AND plano_dia IN ({', '.join('?' for _ in dias)}) AND finalizada_em IS NOT NULL "
        f"AND (sem_detalhes = 1 OR EXISTS (SELECT 1 FROM series WHERE sessao_id = s.id AND {DE_TRABALHO})) "
        f"ORDER BY data DESC, finalizada_em DESC, id DESC LIMIT {HISTORICO}",
        (user_id, *dias),
    ).fetchall()
    return [(r["plano_dia"], date.fromisoformat(r["data"])) for r in reversed(rows)]
