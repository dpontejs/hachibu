"""Sugestão de carga: dupla progressão. Chegou ao topo da faixa em todas as séries, sobe um pouco e volta para
a base da faixa. É só sugestão: a tela mostra, e a carga só muda se o aluno tocar em "usar"."""

from datetime import date, timedelta

from hachibu.alimentos import normalizar
from hachibu.treino.exercicios import Exercicio

# Depois de uma pausa longa, subir a carga seria apostar numa força que pode não estar mais lá.
VALIDADE = timedelta(days=28)
PARTE_NA_LEVE = 0.9


def _passo(carga: float, halter: bool) -> float:
    """O menor aumento que costuma existir na academia."""
    if carga < 20:
        return 1
    return 2 if halter or carga < 50 else 2.5


def assistido(ex: Exercicio | None) -> bool:
    """Na máquina que ajuda (graviton), mais carga é mais fácil: a conta valeria ao contrário."""
    texto = normalizar(f"{ex.nome} {ex.apelidos}") if ex else ""
    return "graviton" in texto or "assistid" in texto


def _lugar(vez: dict) -> str:
    return (vez["local"] or "").strip().casefold()


def sugerir(
    referencia: dict | None,
    ultima: dict | None,
    reps_max: int,
    leve: bool,
    halter: bool,
    hoje: date,
    local: str | None = None,
    series_hoje: int = 3,
) -> dict | None:
    """`referencia` = a última vez fora da semana leve, com as séries planejadas; `ultima` = a que a tela já
    preenche. None quando não há o que sugerir além dela."""
    if referencia is None or ultima is None:
        return None
    # Máquinas mudam de academia para academia.
    lugar = _lugar({"local": local}) or _lugar(ultima)
    if _lugar(referencia) != lugar or _lugar(ultima) != lugar:
        return None
    if hoje - date.fromisoformat(referencia["data"]) > VALIDADE:
        return None
    series = [s for s in referencia["series"] if s["tipo"] in ("normal", "falha")]
    cargas = {s["carga_kg"] for s in series}
    # shortcut: só com a mesma carga em todas as séries; pirâmide pede uma sugestão por linha, se fizer falta.
    if len(cargas) != 1 or not (carga := cargas.pop()):
        return None
    if leve:
        passo = 1 if carga < 20 else 2
        nova, motivo = round(carga * PARTE_NA_LEVE / passo) * passo, "leve"
    elif len(series) >= max(referencia["planejadas"], min(2, series_hoje)) and all(
        s["reps"] >= reps_max for s in series
    ):
        nova, motivo = carga + _passo(carga, halter), "subir"
    else:
        nova, motivo = carga, "voltar"  # só aparece depois da semana leve
    ja_preenchida = {s["carga_kg"] for s in ultima["series"] if s["tipo"] in ("normal", "falha")}
    return {"carga_kg": nova, "motivo": motivo} if nova > 0 and ja_preenchida != {nova} else None
