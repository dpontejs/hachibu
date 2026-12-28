"""Semana com dias mais altos (praia, festa): os outros dias baixam para o total de kcal ficar igual.

Guarda só a diferença de cada dia sobre a meta normal, que continua mandando: na semana seguinte não há linha,
e tudo volta ao normal sozinho. A proteína não muda; o que sobe e desce é carboidrato e gordura.
"""

import json
import math
from datetime import date, timedelta

from hachibu.metas import PISO_KCAL, Metas
from hachibu.perfil import ler_metas, ler_perfil

DIAS = ("segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo")
# Um dia baixo fica no máximo 20% abaixo da meta: compensar não pode virar restrição pesada.
CORTE_MAXIMO = 0.20


def segunda_da_semana(dia: date) -> date:
    return dia - timedelta(days=dia.weekday())


def ler_deltas(db, user_id: int, segunda: date) -> list[int]:
    row = db.execute(
        "SELECT deltas FROM semanas_ajustadas WHERE user_id = ? AND semana = ?",
        (user_id, segunda.isoformat()),
    ).fetchone()
    return json.loads(row["deltas"]) if row else [0] * 7


def _piso(db, user_id: int, normal: int) -> int:
    """O mínimo de segurança, ou a própria meta quando ela já é menor (a do nutricionista pode ser)."""
    return min(normal, PISO_KCAL[ler_perfil(db, user_id).sexo])


def _limite(normal: int, piso: int) -> int:
    """O máximo que um dia pode baixar."""
    return max(normal - max(piso, math.ceil(normal * (1 - CORTE_MAXIMO))), 0)


def ajuste(db, user_id: int, segunda: date) -> list[int]:
    """As diferenças que valem na semana, com os limites sobre a meta de agora: ela pode ter caído depois do
    ajuste (peso novo, plano novo), e o corte gravado ficaria grande demais."""
    deltas = ler_deltas(db, user_id, segunda)
    if not any(deltas):
        return deltas
    normal = ler_metas(db, user_id).kcal
    limite = _limite(normal, _piso(db, user_id, normal))
    return [max(d, -limite) for d in deltas]


def com_delta(metas: Metas, delta: int) -> Metas:
    if delta == 0:
        return metas
    # Carbo e gordura dividem a diferença na proporção que já têm.
    movel = 4 * metas.carbo_g + 9 * metas.gordura_g
    fator = max(movel + delta, 0) / movel if movel else 1
    return metas.model_copy(
        update={
            "kcal": metas.kcal + delta,
            "carbo_g": round(metas.carbo_g * fator),
            "gordura_g": round(metas.gordura_g * fator),
        }
    )


def distribuir(normal: int, piso: int, atuais: list[int], extras: dict[int, int], inicio: int) -> list[int]:
    """As diferenças da semana. `extras` são os dias altos; de `inicio` em diante, os outros compensam por
    igual. Antes disso, fica o que já valeu, e entra na conta. O que não couber no limite dos dias baixos
    sobra: a soma da lista é o que ficou sem compensar."""
    deltas = [extras.get(d, atuais[d] if d < inicio else 0) for d in range(7)]
    livres = [d for d in range(inicio, 7) if d not in extras]
    falta = max(sum(deltas), 0)
    limite = _limite(normal, piso)
    for i, d in enumerate(livres):
        # O resto da divisão vai de 1 em 1 kcal nos primeiros, para o total fechar exato.
        deltas[d] = -min(falta // len(livres) + (i < falta % len(livres)), limite)
    return deltas


class SemanaInvalida(Exception):
    """Mensagem em português do que impede o ajuste."""


def planejar(db, user_id: int, hoje: date, proxima: bool, extras: dict[int, int]) -> tuple[date, list[int]]:
    """Calcula a semana sem gravar. Sem `extras`, desfaz: os dias que faltam voltam ao normal."""
    metas = ler_metas(db, user_id)
    if metas is None:
        raise SemanaInvalida("complete o Perfil antes")
    segunda = segunda_da_semana(hoje) + timedelta(days=7 * proxima)
    if proxima:
        inicio = 0
    else:
        if passados := [DIAS[d] for d in sorted(extras) if d < hoje.weekday()]:
            raise SemanaInvalida(f"{', '.join(passados)} já passou nesta semana")
        # Hoje só compensa se ainda não há refeição registrada: depois disso, a meta do dia não muda mais.
        comeu = db.execute(
            "SELECT 1 FROM meals WHERE user_id = ? AND data = ? LIMIT 1", (user_id, hoje.isoformat())
        ).fetchone()
        inicio = hoje.weekday() + bool(comeu)
    atuais = ler_deltas(db, user_id, segunda)
    piso = _piso(db, user_id, metas.kcal)
    if not extras:
        return segunda, [atuais[d] if d < inicio else 0 for d in range(7)]
    return segunda, distribuir(metas.kcal, piso, atuais, extras, inicio)


def gravar(db, user_id: int, segunda: date, deltas: list[int]) -> None:
    if any(deltas):
        db.execute(
            "INSERT INTO semanas_ajustadas (user_id, semana, deltas) VALUES (?, ?, ?) "
            "ON CONFLICT (user_id, semana) DO UPDATE SET deltas = excluded.deltas",
            (user_id, segunda.isoformat(), json.dumps(deltas)),
        )
    else:
        db.execute(
            "DELETE FROM semanas_ajustadas WHERE user_id = ? AND semana = ?", (user_id, segunda.isoformat())
        )


def resumir(db, user_id: int, segunda: date, deltas: list[int]) -> dict:
    """Os sete dias com a meta de cada um, para a tela e para o card do coach."""
    metas = ler_metas(db, user_id)
    return {
        "semana": segunda.isoformat(),
        "normal": metas.kcal,
        "dias": [
            {
                "dia": DIAS[d],
                "data": (segunda + timedelta(days=d)).isoformat(),
                "kcal": com_delta(metas, delta).kcal,
                "delta": delta,
            }
            for d, delta in enumerate(deltas)
        ],
        # Acima de 0, o que ficou sem compensar; abaixo, dias que já baixaram por um ajuste que mudou depois.
        "saldo": sum(deltas),
    }
