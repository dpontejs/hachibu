"""Texto dos blocos de um treino de corrida, com o ritmo de cada zona quando há teste."""

from hachibu.treino.modelos import PassoCorrida


def _quanto(p: PassoCorrida) -> str:
    if p.distancia_m is not None:
        km = p.distancia_m / 1000
        return f"{km:g} km".replace(".", ",") if km >= 1 else f"{p.distancia_m} m"
    return f"{p.duracao_min:g} min".replace(".", ",")


def descrever_blocos(blocos: list[PassoCorrida], zonas: list[dict] | None = None) -> str:
    """ "5 min Z1 · 6 × (2 min Z4 + 1 min Z1)"; com `zonas` (as do teste), o ritmo de cada zona entre
    parênteses. A recuperação é sempre em Z1."""
    ritmo = {z["zona"]: z["pace"] for z in zonas or []}

    def zona(n: int) -> str:
        return f"Z{n} ({ritmo[n]})" if n in ritmo else f"Z{n}"

    partes = []
    for p in blocos:
        esforco = f"{_quanto(p)} {zona(p.zona)}"
        if p.repeticoes == 1 and not p.recuperacao_min:
            partes.append(esforco)
            continue
        rec = f" + {p.recuperacao_min:g} min Z1".replace(".", ",") if p.recuperacao_min else ""
        partes.append(f"{p.repeticoes} × ({esforco}{rec})")
    return " · ".join(partes)
