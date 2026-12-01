"""Lista de compras da semana: calculada do cardápio ativo, sem LLM.

Soma as gramas de cada alimento nos 7 dias. O cardápio fala do prato (arroz cozido, frango grelhado), mas no
mercado se compra cru: para os alimentos comuns que a TACO tem nas duas formas, a lista mostra o cru. A
conversão usa a energia da própria TACO (cozinhar muda a água, não as calorias): 1 kg de arroz cozido
(128 kcal/100 g) vem de ~358 g de arroz cru (358 kcal/100 g). A lista é da semana de segunda a domingo; o que
o aluno marcou como comprado vale até a semana virar.
"""

import math
from datetime import date, timedelta

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from hachibu.auth import UserId
from hachibu.cardapio import CardapioIn, ativo
from hachibu.db import Db
from hachibu.diario import hoje

# Cozido → cru (ids da TACO). Só pares em que a TACO descreve o mesmo corte ou o mesmo grão nas duas formas e
# a razão de energia dá um rendimento plausível (teste test_fatores_de_conversao_plausiveis). Ficam de fora:
# hambúrguer e lombo assado (a gordura que pinga leva calorias junto), camarão e peixe congelado (o cru da
# TACO é diluído em água), abóbora. Esses aparecem na lista como estão no cardápio.
CRU_DE: dict[int, int] = {
    1: 2, 3: 4, 5: 6,  # arroz integral, tipo 1, tipo 2
    561: 562, 563: 564, 565: 566, 567: 568, 569: 570, 571: 572, 573: 574,  # feijões
    577: 578,  # lentilha
    86: 87, 88: 89, 91: 92, 129: 130,  # batata baroa, doce, inglesa; mandioca
    100: 101, 109: 110, 70: 71, 97: 98, 112: 113, 118: 117,  # legumes cozidos
    408: 409, 410: 409, 398: 399,  # frango
    377: 376, 429: 427,  # patinho, bisteca
    317: 316, 301: 302,  # salmão, merluza
    488: 489, 490: 489,  # ovo cozido, frito → ovo cru (contado em unidades)
}  # fmt: skip
# Ovo se compra por unidade: ~50 g cada, sem conversão pela energia (a do frito inclui o óleo).
OVOS = {488, 489, 490}
GRAMAS_POR_OVO = 50
# Ordem de um mercado comum: açougue e peixaria, frios, padaria e grãos, hortifrúti, o resto.
ORDEM = [
    "Carnes e derivados",
    "Pescados e frutos do mar",
    "Ovos e derivados",
    "Leite e derivados",
    "Cereais e derivados",
    "Leguminosas e derivados",
    "Verduras, hortaliças e derivados",
    "Frutas e derivados",
    "Nozes e sementes",
    "Gorduras e óleos",
]


def segunda_da_semana(dia: date) -> date:
    return dia - timedelta(days=dia.weekday())


def quantidade(gramas: float, unidades: bool = False) -> str:
    """Para cima, sempre: faltar no meio da semana é pior que sobrar um pouco."""
    if unidades:
        return f"{math.ceil(gramas / GRAMAS_POR_OVO)} un"
    if gramas <= 1000:
        g = math.ceil(gramas / 10) * 10
        return "1 kg" if g == 1000 else f"{g} g"
    kg = math.ceil(gramas / 100) / 10
    return f"{kg:g}".replace(".", ",") + " kg"


def _somar(db, cardapio: CardapioIn) -> dict[int, dict]:
    """Gramas da semana por alimento de compra, com o nome do prato quando houve conversão."""
    por_modelo = {m.nome: m for m in cardapio.modelos}
    comido: dict[int, float] = {}
    for nome in cardapio.semana:
        for r in por_modelo[nome].refeicoes:
            for i in r.itens:
                comido[i.alimento_id] = comido.get(i.alimento_id, 0) + i.gramas
    ids = set(comido) | {CRU_DE[i] for i in comido if i in CRU_DE}
    if not ids:
        return {}
    foods = {
        r["id"]: dict(r)
        for r in db.execute(
            f"SELECT id, nome, categoria, kcal FROM foods WHERE id IN ({', '.join('?' for _ in ids)})",
            list(ids),
        )
    }
    itens: dict[int, dict] = {}
    for alimento, gramas in comido.items():
        if alimento not in foods:
            continue  # id fora da TACO (cardápio digitado): fica fora da lista em vez de derrubá-la
        compra = CRU_DE.get(alimento, alimento)
        if compra != alimento and alimento not in OVOS and foods[compra]["kcal"] > 0:
            gramas = gramas * foods[alimento]["kcal"] / foods[compra]["kcal"]
        item = itens.setdefault(compra, {"gramas": 0.0, "de": set()})
        item["gramas"] += gramas
        if compra != alimento:
            item["de"].add(foods[alimento]["nome"])
    return {k: {**v, **foods[k]} for k, v in itens.items()}


def montar(db, user_id: int, semana: date) -> dict | None:
    atual = ativo(db, user_id)
    if atual is None:
        return None
    marcados = {
        r["alimento_id"]: r["gramas"]
        for r in db.execute(
            "SELECT alimento_id, gramas FROM compras_marcadas WHERE user_id = ? AND semana = ?",
            (user_id, semana.isoformat()),
        )
    }
    grupos: dict[str, list[dict]] = {}
    for alimento_id, item in _somar(db, atual[1]).items():
        unidades = alimento_id in OVOS
        marcado = marcados.get(alimento_id)
        # Comprado é o que cobre a lista de agora: se o cardápio aumentou o item, o comprado não basta mais.
        comprado = marcado is not None and marcado >= round(item["gramas"])
        grupos.setdefault(item["categoria"], []).append(
            {
                "alimento_id": alimento_id,
                "nome": item["nome"],
                "gramas": round(item["gramas"]),
                "quantidade": quantidade(item["gramas"], unidades),
                "de": sorted(item["de"]),
                "comprado": comprado,
                "ja_comprado": quantidade(marcado, unidades)
                if marcado is not None and not comprado
                else None,
            }
        )
    ordem = {c: i for i, c in enumerate(ORDEM)}
    return {
        "semana": semana.isoformat(),
        "versao_cardapio": atual[0]["versao"],
        "grupos": [
            {"categoria": c, "itens": sorted(grupos[c], key=lambda i: i["nome"])}
            for c in sorted(grupos, key=lambda c: (ordem.get(c, len(ORDEM)), c))
        ],
    }


def marcar(db, user_id: int, semana: date, alimento_id: int, comprado: bool) -> bool:
    """Marca ou desmarca um item da lista desta semana. False se o item não está na lista."""
    lista = montar(db, user_id, semana)
    item = (
        next((i for g in lista["grupos"] for i in g["itens"] if i["alimento_id"] == alimento_id), None)
        if lista
        else None
    )
    if item is None:
        return False
    if comprado:
        db.execute(
            "INSERT INTO compras_marcadas (user_id, semana, alimento_id, gramas) VALUES (?, ?, ?, ?) "
            "ON CONFLICT (user_id, semana, alimento_id) DO UPDATE SET gramas = excluded.gramas",
            (user_id, semana.isoformat(), alimento_id, item["gramas"]),
        )
    else:
        db.execute(
            "DELETE FROM compras_marcadas WHERE user_id = ? AND semana = ? AND alimento_id = ?",
            (user_id, semana.isoformat(), alimento_id),
        )
    return True


router = APIRouter(prefix="/api")


def _semana(request: Request) -> date:
    relogio = getattr(request.app.state, "agora", None)
    return segunda_da_semana(hoje(request.app.state.settings.app_tz, relogio() if relogio else None))


class MarcaIn(BaseModel):
    comprado: bool


@router.get("/compras")
def rota_lista(request: Request, user_id: UserId, db: Db) -> dict:
    return {"lista": montar(db, user_id, _semana(request))}


@router.put("/compras/{alimento_id}")
def rota_marcar(alimento_id: int, dados: MarcaIn, request: Request, user_id: UserId, db: Db) -> dict:
    if not marcar(db, user_id, _semana(request), alimento_id, dados.comprado):
        raise HTTPException(404, "item fora da lista desta semana")
    return {"alimento_id": alimento_id, "comprado": dados.comprado}
