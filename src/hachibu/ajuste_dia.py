"""Ajuste da dieta de hoje: algo fora do cardápio entra (pizza) ou uma refeição pulada é redistribuída.

O coach entende o pedido e estima o evento; a conta é daqui. Só mudam as refeições que ainda faltam hoje, o
aluno aprova as porções e são elas que ficam guardadas: nada é recalculado depois sem ele ver.
"""

from hachibu.alimentos import normalizar
from hachibu.cardapio import (
    AjusteDoDia,
    DiaModelo,
    Evento,
    _alimentos,
    ativo,
    aumentar,
    com_ordem,
    estado_do_dia,
    ler_ajuste,
    modelo_do_dia,
    reduzir,
    valores,
)
from hachibu.diario import resumo_do_dia

# As porções andam de 5 em 5 g: uma diferença deste tamanho é arredondamento, não "passou da meta".
FOLGA_KCAL = 25


class AjusteInvalido(ValueError):
    """Mensagem em português do que impede o ajuste."""


def _posicao(nome: str, base: DiaModelo, feitas: set, chaves: list) -> int:
    iguais = [i for i, r in enumerate(base.refeicoes) if normalizar(r.nome) == normalizar(nome)]
    if not iguais:
        nomes = ", ".join(r.nome for r in base.refeicoes)
        raise AjusteInvalido(f"não há {nome} no cardápio de hoje. As refeições são: {nomes}")
    livres = [i for i in iguais if chaves[i] not in feitas]
    if not livres:
        raise AjusteInvalido(f"{nome} já foi registrada hoje. Chame sem no_lugar_de")
    return livres[0]


def planejar(
    db, user_id: int, dia: str, evento: Evento | None, no_lugar_de: str | None
) -> tuple[dict, AjusteDoDia, DiaModelo]:
    """Calcula sem gravar: o card que o aluno vê, o ajuste e o dia-modelo de onde ele partiu."""
    base = modelo_do_dia(db, user_id, dia)
    resumo = resumo_do_dia(db, user_id, dia)
    if base is None or resumo is None:
        raise AjusteInvalido("hoje não há cardápio valendo (ele não tem um, ou é um dia alto da semana)")
    chaves = com_ordem([r.nome for r in base.refeicoes])
    anterior = ler_ajuste(db, user_id, dia, base)[0]
    novo = evento is not None
    if novo:
        chave = normalizar(evento.nome)
        if chave in {c for c, _ in chaves}:
            raise AjusteInvalido(f"dê ao evento outro nome: {evento.nome} já é uma refeição do cardápio")
        if estado_do_dia(db, user_id, dia, [(chave, 0)])[0]:
            raise AjusteInvalido(
                f"já há {evento.nome} registrada hoje e ela já conta no dia. Chame sem evento para ajustar o "
                "resto, ou use outro nome se for comer de novo"
            )
        feitas = estado_do_dia(db, user_id, dia, chaves)[0]
        fora = _posicao(no_lugar_de, base, feitas, chaves) if no_lugar_de else None
    elif no_lugar_de:
        raise AjusteInvalido("no_lugar_de só vale junto com o evento que entra")
    else:  # redistribuir não desfaz a pizza que já estava combinada
        evento, fora = (anterior.evento, anterior.no_lugar_de) if anterior else (None, None)

    do_evento = (normalizar(evento.nome), 0) if evento else None
    valem = [c for i, c in enumerate(chaves) if i != fora]
    feitas, puladas = estado_do_dia(db, user_id, dia, [*valem, *([do_evento] if evento else [])])
    # Um evento novo com o nome de um que foi pulado antes está de volta ao dia.
    a_comer = evento.kcal if evento and do_evento not in feitas and (novo or do_evento not in puladas) else 0
    faltam = [i for i, c in enumerate(chaves) if i != fora and c not in feitas and c not in puladas]

    alimentos = _alimentos(db, ativo(db, user_id)[1], exigir=False)

    def kcal(refeicoes) -> float:
        return sum(
            valores(alimentos, [i for i in r.itens if i.alimento_id in alimentos], r.declarado)["kcal"]
            for r in refeicoes
        )

    meta = resumo["metas"]["kcal"]
    comprometido = resumo["consumido"]["kcal"] + a_comer
    pendentes = base.model_copy(update={"refeicoes": [base.refeicoes[i] for i in faltam]})
    restante = kcal(pendentes.refeicoes)
    sobra = restante + comprometido - meta
    # Subir só até o que o cardápio já daria no dia, e só quando o pedido é redistribuir.
    espaco = min(meta, kcal(base.refeicoes)) - comprometido - restante
    if sobra > 0:
        pendentes = reduzir(pendentes, alimentos, sobra)
    elif espaco > 0 and not novo:
        pendentes = aumentar(pendentes, alimentos, espaco)

    refeicoes = list(base.refeicoes)
    for i, r in zip(faltam, pendentes.refeicoes, strict=True):
        refeicoes[i] = r
    ajuste = AjusteDoDia(
        modelo=base.model_copy(update={"refeicoes": refeicoes}), evento=evento, no_lugar_de=fora
    )
    if ajuste == (anterior or AjusteDoDia(modelo=base)):
        raise AjusteInvalido("nada muda: o que falta hoje já está dentro da meta, ou já foi ajustado")

    total = round(comprometido + kcal(pendentes.refeicoes))
    mudancas = []
    for antes, depois in zip(base.refeicoes, refeicoes, strict=True):
        itens = [
            {"nome": alimentos[a.alimento_id]["nome"], "antes": a.gramas, "depois": d.gramas}
            for a, d in zip(antes.itens, depois.itens, strict=True)
            if a.gramas != d.gramas and a.alimento_id in alimentos
        ]
        if itens:
            mudancas.append(
                {
                    "nome": antes.nome,
                    "kcal_antes": round(kcal([antes])),
                    "kcal_depois": round(kcal([depois])),
                    "itens": itens,
                }
            )
    card = {
        "data": dia,
        "evento": evento.model_dump() if evento else None,
        "no_lugar_de": None if fora is None else base.refeicoes[fora].nome,
        "mudancas": mudancas,
        "meta": meta,
        "total": total,
        "passa": total - meta if total - meta > FOLGA_KCAL else 0,
    }
    return card, ajuste, base


def aplicar(db, user_id: int, dia: str, evento: Evento | None, no_lugar_de: str | None, visto: dict) -> dict:
    """Grava só o que o aluno viu no card: um registro no meio ou a virada do dia mudam as porções."""
    card, ajuste, base = planejar(db, user_id, dia, evento, no_lugar_de)
    if any(visto.get(k) != v for k, v in card.items()):
        raise AjusteInvalido("o dia mudou desde a proposta. Proponha de novo")
    if evento:  # combinado de novo, volta ao dia mesmo que um igual tenha sido pulado
        db.execute(
            "DELETE FROM refeicoes_puladas WHERE user_id = ? AND data = ? AND nome = ?",
            (user_id, dia, normalizar(evento.nome)),
        )
    db.execute(
        "INSERT OR REPLACE INTO dias_ajustados (user_id, data, base, modelo, evento, no_lugar_de) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (
            user_id,
            dia,
            base.model_dump_json(),
            ajuste.modelo.model_dump_json(),
            ajuste.evento.model_dump_json() if ajuste.evento else None,
            ajuste.no_lugar_de,
        ),
    )
    return card
