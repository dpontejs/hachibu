"""Ajuste da dieta de hoje: algo fora do cardápio entra (pizza) ou uma refeição pulada é redistribuída.

O coach entende o pedido e estima o evento; a conta é daqui. Só mudam as refeições que ainda faltam hoje, o
aluno aprova as porções e são elas que ficam guardadas: nada é recalculado depois sem ele ver.
"""

from hachibu.alimentos import normalizar
from hachibu.cardapio import (
    AjusteDoDia,
    DiaModelo,
    Evento,
    EventoDoDia,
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


def _posicao(nome: str, base: DiaModelo, livres: list[int], puladas: list[int]) -> int:
    """A refeição que sai: entre duas de mesmo nome, a que ele ainda ia comer."""
    iguais = [i for i, r in enumerate(base.refeicoes) if normalizar(r.nome) == normalizar(nome)]
    if not iguais:
        nomes = ", ".join(r.nome for r in base.refeicoes)
        raise AjusteInvalido(f"não há {nome} no cardápio de hoje. As refeições são: {nomes}")
    disponiveis = [i for i in iguais if i in livres]
    if not disponiveis:
        raise AjusteInvalido(f"{nome} já foi registrada ou trocada hoje. Chame sem no_lugar_de")
    return min(disponiveis, key=lambda i: i in puladas)


def _com_evento(
    db, user_id: int, dia: str, base: DiaModelo, eventos: list[EventoDoDia], novo: Evento, lugar: str | None
) -> list[EventoDoDia]:
    """Os eventos de hoje com `novo`: um de mesmo nome é corrigido, os outros ficam."""
    chave = normalizar(novo.nome)
    chaves = com_ordem([r.nome for r in base.refeicoes])
    if chave in {c for c, _ in chaves}:
        raise AjusteInvalido(f"dê ao evento outro nome: {novo.nome} já é uma refeição do cardápio")
    if estado_do_dia(db, user_id, dia, [(chave, 0)])[0]:
        raise AjusteInvalido(
            f"já há {novo.nome} registrada hoje e ela já conta no dia. Chame sem evento para ajustar o "
            "resto, ou use outro nome se for comer de novo"
        )
    outros = [e for e in eventos if normalizar(e.nome) != chave]
    posicao = None
    if lugar:
        trocadas = {e.no_lugar_de for e in outros}
        valem = [i for i in range(len(chaves)) if i not in trocadas]
        feitas, puladas = estado_do_dia(db, user_id, dia, [chaves[i] for i in valem])
        posicao = _posicao(
            lugar,
            base,
            [i for i in valem if chaves[i] not in feitas],
            [i for i in valem if chaves[i] in puladas],
        )
    return [*outros, EventoDoDia(**novo.model_dump(), no_lugar_de=posicao)]


def planejar(
    db, user_id: int, dia: str, evento: Evento | None, no_lugar_de: str | None
) -> tuple[dict, AjusteDoDia, DiaModelo]:
    """Calcula sem gravar: o card que o aluno vê, o ajuste e o dia-modelo de onde ele partiu."""
    base = modelo_do_dia(db, user_id, dia)
    resumo = resumo_do_dia(db, user_id, dia)
    if base is None or resumo is None:
        raise AjusteInvalido("hoje não há cardápio valendo (ele não tem um, ou é um dia alto da semana)")
    if evento is None and no_lugar_de:
        raise AjusteInvalido("no_lugar_de só vale junto com o evento que entra")
    atual = ler_ajuste(db, user_id, dia, base)[0] or AjusteDoDia(modelo=base)
    eventos = atual.eventos
    if evento:
        eventos = _com_evento(db, user_id, dia, base, eventos, evento, no_lugar_de)

    chaves = com_ordem([r.nome for r in base.refeicoes])
    trocadas = {e.no_lugar_de for e in eventos}
    valem = [i for i in range(len(chaves)) if i not in trocadas]
    dos_eventos = [(normalizar(e.nome), 0) for e in eventos]
    feitas, puladas = estado_do_dia(db, user_id, dia, [*(chaves[i] for i in valem), *dos_eventos])
    if evento:  # combinado de novo, volta ao dia mesmo que um igual tenha sido pulado
        puladas = puladas - {(normalizar(evento.nome), 0)}
    fora_do_dia = feitas | puladas
    faltam = [i for i in valem if chaves[i] not in fora_do_dia]
    a_comer = sum(e.kcal for e, c in zip(eventos, dos_eventos, strict=True) if c not in fora_do_dia)

    cardapio = ativo(db, user_id)[1]
    alimentos = _alimentos(db, cardapio, exigir=False)

    def kcal(refeicoes) -> float:
        return sum(
            valores(alimentos, [i for i in r.itens if i.alimento_id in alimentos], r.declarado)["kcal"]
            for r in refeicoes
        )

    def so_o_que_falta(modelo: DiaModelo) -> DiaModelo:
        return modelo.model_copy(update={"refeicoes": [modelo.refeicoes[i] for i in faltam]})

    # A conta parte sempre das porções normais do dia, nunca de um ajuste sobre outro.
    meta = resumo["metas"]["kcal"]
    normal = kcal(base.refeicoes)
    pendentes = so_o_que_falta(base)
    previsto = resumo["consumido"]["kcal"] + a_comer + kcal(pendentes.refeicoes)
    if previsto > max(meta, normal):  # um cardápio que já passa da meta não é cortado por isso
        original = next(m for m in cardapio.modelos if m.nome == base.nome)
        pendentes = reduzir(pendentes, alimentos, previsto - max(meta, normal), so_o_que_falta(original))
    elif previsto < normal and evento is None:  # subir, só a pedido e até o que o cardápio daria
        pendentes = aumentar(pendentes, alimentos, normal - previsto)

    refeicoes = list(atual.modelo.refeicoes)
    for i, r in zip(faltam, pendentes.refeicoes, strict=True):
        refeicoes[i] = r
    ajuste = AjusteDoDia(modelo=base.model_copy(update={"refeicoes": refeicoes}), eventos=eventos)
    if ajuste == atual:
        raise AjusteInvalido("nada muda: o que falta hoje já fecha o dia, ou já foi ajustado")

    total = round(resumo["consumido"]["kcal"] + a_comer + kcal(pendentes.refeicoes))
    mudancas = []
    for i in faltam:
        antes, depois = atual.modelo.refeicoes[i], refeicoes[i]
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
        "eventos": [
            e.model_dump()
            | {"no_lugar_de": None if e.no_lugar_de is None else base.refeicoes[e.no_lugar_de].nome}
            for e in eventos
        ],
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
        "INSERT OR REPLACE INTO dias_ajustados (user_id, data, base, ajuste) VALUES (?, ?, ?, ?)",
        (user_id, dia, base.model_dump_json(), ajuste.model_dump_json()),
    )
    return card
