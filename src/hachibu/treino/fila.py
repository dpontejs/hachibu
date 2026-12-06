"""Fila da musculação: o próximo treino é o dia de musculação depois do último feito, em rodízio.

Faltou um dia, o treino não se perde: continua de onde parou (A → B → C → A). A posição na fila não é
guardada: sai do histórico de sessões (a última musculação finalizada com pelo menos uma série). Corrida,
cardio e outras atividades seguem o dia da semana do plano.
"""

from datetime import date

from hachibu.treino.modelos import PlanoIn
from hachibu.treino.validador import corrida_efetiva, perna_pesada

NOMES_DIA = ("segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo")


def _seguinte(dias: list[int], depois_de: int) -> int:
    """O primeiro dia de musculação depois de `depois_de` na semana, voltando ao começo."""
    return next((d for d in dias if d > depois_de), dias[0])


def fila(plano: PlanoIn, ultima: tuple[int, date] | None, hoje: date, semana_corrida: int) -> dict | None:
    """`ultima` = (plano_dia, data) da última musculação feita, ou None. Sem musculação no plano, None."""
    dias = [d.dia for d in plano.dias if d.exercicios]
    if not dias:
        return None
    # Primeira vez: começa pelo dia de musculação de hoje ou o próximo da semana.
    proximo = _seguinte(dias, hoje.weekday() - 1 if ultima is None else ultima[0])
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
    return {
        "proximo": proximo,
        "depois": _seguinte(dias, proximo),
        "feito_hoje": feito_hoje,
        "alerta": alerta,
    }


def dados_da_fila(db, user_id: int, plano: PlanoIn, hoje: date, semana_corrida: int) -> dict | None:
    return fila(plano, ultima_musculacao(db, user_id, plano), hoje, semana_corrida)


def ultima_musculacao(db, user_id: int, plano: PlanoIn) -> tuple[int, date] | None:
    """A última musculação finalizada com séries (ou registrada depois "sem detalhes"), num dia que
    é de musculação no plano atual. Sessão vazia não anda a fila. Vale entre versões do plano: o coach
    cria uma versão nova até para trocar um exercício, e a fila não deve recomeçar por isso. Dia que
    deixou de ser musculação é ignorado."""
    dias = [d.dia for d in plano.dias if d.exercicios]
    if not dias:
        return None
    row = db.execute(
        "SELECT plano_dia, data FROM sessoes s WHERE user_id = ? AND tipo = 'musculacao' "
        f"AND plano_dia IN ({', '.join('?' for _ in dias)}) AND finalizada_em IS NOT NULL "
        "AND (sem_detalhes = 1 OR EXISTS (SELECT 1 FROM series WHERE sessao_id = s.id)) "
        "ORDER BY data DESC, finalizada_em DESC, id DESC LIMIT 1",
        (user_id, *dias),
    ).fetchone()
    return (row["plano_dia"], date.fromisoformat(row["data"])) if row else None
