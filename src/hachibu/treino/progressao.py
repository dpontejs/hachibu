"""Progressão de corrida e caminhada para quem está começando (tabela própria, por tempo e esforço).

Cada sessão tem 5 min de caminhada de aquecimento e blocos de corrida e caminhada. O tempo correndo sobe no
máximo 50% de uma semana para a outra, até 25 min contínuos na semana 9 (depois vêm as corridas leves).
"""

from hachibu.treino.modelos import CorridaPlano, PassoCorrida

AQUECIMENTO_MIN = 5
# (corre_min, anda_min, repetições)
PROGRESSAO_INICIANTE: list[tuple[float, float, int]] = [
    (1, 2, 7),
    (1.5, 2, 7),
    (2, 2, 6),
    (3, 2, 5),
    (5, 2, 4),
    (7, 2, 3),
    (10, 1, 2),
    (20, 0, 1),
    (25, 0, 1),
]
DURACAO_MAXIMA = max(AQUECIMENTO_MIN + (c + a) * r for c, a, r in PROGRESSAO_INICIANTE)


def corrida_da_semana(semana: int) -> CorridaPlano:
    semana = min(max(semana, 1), len(PROGRESSAO_INICIANTE))
    corre, anda, repeticoes = PROGRESSAO_INICIANTE[semana - 1]
    return CorridaPlano(
        progressao=True,
        tipo="corrida_caminhada",
        duracao_min=round(AQUECIMENTO_MIN + (corre + anda) * repeticoes),
        corre_min=corre,
        anda_min=anda,
        repeticoes=repeticoes,
        esforco_alvo="3-5",
        # A mesma semana em blocos: caminhada de aquecimento em Z1, corrida em Z2, caminhada em Z1.
        blocos=[
            PassoCorrida(duracao_min=AQUECIMENTO_MIN, zona=1),
            PassoCorrida(duracao_min=corre, zona=2, repeticoes=repeticoes, recuperacao_min=anda or None),
        ],
    )
