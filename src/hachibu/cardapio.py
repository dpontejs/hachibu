"""Cardápio da semana: 1 a 7 dias-modelo ("A", "B", "fim de semana") distribuídos pelos 7 dias.

O coach propõe e o aluno aprova (ver coach.ferramentas). Aqui ficam a forma, a conta de kcal e macros pela
TACO, as checagens contra a meta e as restrições, e as versões gravadas.
"""

import copy
import re
from collections import Counter
from datetime import UTC, date, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, HTTPException, Request
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationError,
    field_validator,
    model_validator,
)

from hachibu import memorias
from hachibu import semana as _semana
from hachibu.alimentos import VISIVEL, alimentos_por_id, normalizar
from hachibu.auth import UserId
from hachibu.db import Db
from hachibu.diario import _hoje
from hachibu.perfil import ler_metas
from hachibu.semana import DIAS

# Cada dia-modelo fica a até ±10% da meta de kcal e com pelo menos 90% da proteína.
TOLERANCIA_KCAL = 0.10
PISO_PROTEINA = 0.90
MAX_REFEICOES = 8

Nome = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=30)]


class ItemCardapio(BaseModel):
    model_config = ConfigDict(extra="forbid")
    alimento_id: int = Field(description="id da TACO (buscar_alimento_taco)")
    gramas: float = Field(gt=0, le=1500)


MACROS = ("kcal", "proteina_g", "carbo_g", "gordura_g")
# A conta pela TACO pode errar o alimento ou a porção ao transcrever: acima disto, o card avisa.
DIVERGENCIA_DECLARADO = 0.15


class Macros(BaseModel):
    """Os valores escritos na dieta do profissional para uma opção de refeição: valem no lugar da conta."""

    model_config = ConfigDict(extra="forbid")
    kcal: float = Field(ge=0, le=5000)
    proteina_g: float = Field(ge=0, le=500)
    carbo_g: float = Field(ge=0, le=1000)
    gordura_g: float = Field(ge=0, le=500)


class Evento(Macros):
    """O que o aluno vai comer hoje fora do cardápio (ex.: pizza), com valores estimados."""

    nome: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)] = Field(
        description="ex.: Pizza, 2 fatias"
    )
    kcal: float = Field(ge=30, le=5000)


class OpcaoRefeicao(BaseModel):
    model_config = ConfigDict(extra="forbid")
    nome: Nome = Field(description="como a dieta chama, ex.: Opção 2 (Mingau)")
    itens: list[ItemCardapio] = Field(min_length=1, max_length=15)
    declarado: Macros | None = Field(default=None, description="kcal e macros desta opção escritos na dieta")


class RefeicaoCardapio(BaseModel):
    model_config = ConfigDict(extra="forbid")
    nome: Nome = Field(description="ex.: Café, Almoço, Lanche, Jantar")
    itens: list[ItemCardapio] = Field(
        min_length=1,
        max_length=15,
        description="a opção padrão (a primeira da dieta): é a que vai para as compras",
    )
    declarado: Macros | None = Field(
        default=None, description="kcal e macros da opção padrão escritos na dieta do profissional, se houver"
    )
    nome_padrao: Nome | None = Field(
        default=None,
        description="nome da opção padrão na dieta, quando há alternativas (ex.: Opção 2 (Mingau))",
    )
    alternativas: list[OpcaoRefeicao] = Field(
        default_factory=list, max_length=6, description="as outras opções da mesma refeição na dieta"
    )
    obs: str | None = Field(
        default=None,
        max_length=300,
        description="substituições ou orientações (ex.: ou 2 fatias de pão integral)",
    )

    @field_validator("obs")
    @classmethod
    def _obs_limpa(cls, v: str | None) -> str | None:
        return " ".join(v.split()) or None if v else None


class DiaModelo(BaseModel):
    model_config = ConfigDict(extra="forbid")
    nome: Nome = Field(description="ex.: A, B, Fim de semana")
    refeicoes: list[RefeicaoCardapio] = Field(min_length=1, max_length=MAX_REFEICOES)


class CardapioIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    modelos: list[DiaModelo] = Field(min_length=1, max_length=7)
    semana: list[str] = Field(
        description="7 nomes de dia-modelo, de segunda (posição 0) a domingo (posição 6)"
    )

    @model_validator(mode="after")
    def _coerente(self):
        chaves = [normalizar(m.nome) for m in self.modelos]
        repetidos = {m.nome for m, c in zip(self.modelos, chaves, strict=True) if chaves.count(c) > 1}
        if repetidos:
            raise ValueError(f"nome de dia-modelo repetido: {', '.join(sorted(repetidos))}")
        if len(self.semana) != 7:
            raise ValueError(f"a semana precisa de 7 dias (segunda a domingo), veio com {len(self.semana)}")
        por_chave = {c: m.nome for m, c in zip(self.modelos, chaves, strict=True)}
        desconhecidos = sorted({d for d in self.semana if normalizar(d) not in por_chave})
        if desconhecidos:
            raise ValueError(f"a semana usa dia-modelo que não existe: {', '.join(desconhecidos)}")
        # Grava o nome como está no modelo: "a " na semana vira "A".
        self.semana = [por_chave[normalizar(d)] for d in self.semana]
        sem_uso = [m.nome for m in self.modelos if m.nome not in self.semana]
        if sem_uso:
            raise ValueError(f"dia-modelo sem nenhum dia na semana: {', '.join(sem_uso)}")
        return self


class VersaoMudou(Exception):
    """Outro cardápio foi aprovado depois que a proposta foi montada."""

    def __init__(self, ativa: int | None):
        super().__init__(ativa)
        self.ativa = ativa


class AlimentosInexistentes(Exception):
    def __init__(self, ids: list[int]):
        super().__init__(ids)
        self.ids = ids


def _alimentos(db, cardapio: CardapioIn, exigir: bool = True) -> dict[int, dict]:
    ids = sorted(
        {
            i.alimento_id
            for m in cardapio.modelos
            for r in m.refeicoes
            for i in [*r.itens, *(x for a in r.alternativas for x in a.itens)]
        }
    )
    linhas = db.execute(
        f"SELECT id, nome, categoria, kcal, proteina_g, carbo_g, gordura_g FROM foods "
        f"WHERE id IN ({', '.join('?' for _ in ids)})",
        ids,
    ).fetchall()
    achados = {r["id"]: dict(r) for r in linhas}
    faltando = [i for i in ids if i not in achados]
    if faltando and exigir:
        raise AlimentosInexistentes(faltando)
    return achados


def _gramas(g: float) -> str:
    return f"{g:g}"


def opcoes(r: RefeicaoCardapio) -> list[tuple[str, list[ItemCardapio], Macros | None]]:
    """A opção padrão (os itens da refeição) e as alternativas, na ordem da dieta."""
    principal = (r.nome_padrao or "Opção 1") if r.alternativas else r.nome
    return [(principal, r.itens, r.declarado), *((a.nome, a.itens, a.declarado) for a in r.alternativas)]


def conta(alimentos: dict[int, dict], itens: list[ItemCardapio]) -> dict[str, float]:
    return {k: sum(alimentos[i.alimento_id][k] * i.gramas / 100 for i in itens) for k in MACROS}


def valores(
    alimentos: dict[int, dict], itens: list[ItemCardapio], declarado: Macros | None
) -> dict[str, float]:
    """O que vale para a opção: o número da dieta, se houver; senão, a conta pela TACO."""
    return declarado.model_dump() if declarado is not None else conta(alimentos, itens)


def resumir(db, cardapio: CardapioIn) -> list[dict]:
    """Um bloco por dia-modelo: dias em que vale, kcal e macros do dia (com as opções padrão), refeições."""
    alimentos = _alimentos(db, cardapio)
    blocos = []
    for m in cardapio.modelos:
        total = dict.fromkeys(MACROS, 0.0)
        refeicoes = []
        for r in m.refeicoes:
            padrao = valores(alimentos, r.itens, r.declarado)
            for k in total:
                total[k] += padrao[k]
            refeicoes.append(
                {
                    "nome": r.nome,
                    "itens": [f"{alimentos[i.alimento_id]['nome']} · {_gramas(i.gramas)} g" for i in r.itens],
                    "obs": r.obs,
                    "kcal": round(padrao["kcal"]),
                    "proteina_g": round(padrao["proteina_g"]),
                    "opcoes": [
                        {
                            "nome": nome,
                            "itens": [
                                f"{alimentos[i.alimento_id]['nome']} · {_gramas(i.gramas)} g" for i in itens
                            ],
                            **{
                                k: round(v)
                                for k, v in valores(alimentos, itens, decl).items()
                                if k in ("kcal", "proteina_g")
                            },
                        }
                        for nome, itens, decl in opcoes(r)
                    ],
                }
            )
        blocos.append(
            {
                "nome": m.nome,
                "dias": [DIAS[d] for d, nome in enumerate(cardapio.semana) if nome == m.nome],
                **{k: round(v) for k, v in total.items()},
                "refeicoes": refeicoes,
            }
        )
    return blocos


def divergencias(db, cardapio: CardapioIn) -> list[str]:
    """Opções em que a conta pela TACO foge do número escrito na dieta: sinal de alimento ou porção errados
    na transcrição (ex.: leite em pó no lugar do líquido)."""
    alimentos = _alimentos(db, cardapio)
    avisos = []
    for m in cardapio.modelos:
        for r in m.refeicoes:
            for nome, itens, decl in opcoes(r):
                if decl is None or decl.kcal <= 0:
                    continue
                calculado = conta(alimentos, itens)["kcal"]
                if abs(calculado - decl.kcal) > decl.kcal * DIVERGENCIA_DECLARADO:
                    rotulo = r.nome if nome == r.nome else f"{r.nome} ({nome})"
                    avisos.append(
                        f"{rotulo}: a conta pela TACO dá {round(calculado)} kcal, a dieta diz "
                        f"{round(decl.kcal)}. Confira os alimentos e as gramas."
                    )
    return avisos


def media_do_dia(cardapio_resumo: list[dict]) -> dict[str, int]:
    """Média dos 7 dias da semana (cada dia-modelo pesa pelos dias em que vale)."""
    return {k: round(sum(b[k] * len(b["dias"]) for b in cardapio_resumo) / 7) for k in MACROS}


# ---------- semana com dias altos ----------

# O que encolhe num dia baixo: fonte de carboidrato ou gordura (menos de 30% das kcal em proteína) com
# densidade que faça diferença. Carnes, ovos e whey ficam pela proteína; as verduras, pelo volume.
PROTEINA_MAXIMA = 0.30
KCAL_MINIMA_100G = 50
# Mesmo gordos (ovo frito, hambúrguer), contam como a proteína da refeição.
NAO_ENCOLHEM = {"Carnes e derivados", "Pescados e frutos do mar", "Ovos e derivados"}
# Ninguém recebe um prato com quase nada de arroz: daí para baixo, o corte fica incompleto.
PORCAO_MINIMA = 0.40


def _encolhe(i: ItemCardapio, alimentos: dict[int, dict]) -> bool:
    a = alimentos.get(i.alimento_id)  # um id que não existe mais fica como está
    if a is None or a["categoria"] in NAO_ENCOLHEM:
        return False
    return a["kcal"] >= KCAL_MINIMA_100G and 4 * a["proteina_g"] < PROTEINA_MAXIMA * a["kcal"]


def _movel(modelo: DiaModelo, alimentos: dict[int, dict]) -> float:
    """As kcal do que pode encolher, nas opções padrão."""
    return sum(
        conta(alimentos, [i for i in r.itens if _encolhe(i, alimentos)])["kcal"] for r in modelo.refeicoes
    )


def reduzir(
    modelo: DiaModelo, alimentos: dict[int, dict], corte: float, original: DiaModelo | None = None
) -> DiaModelo:
    """O dia-modelo com `corte` kcal a menos, na mesma proporção em todos os itens que encolhem. As
    alternativas encolhem igual. `original`: as porções do cardápio, se `modelo` já é um dia reduzido: o
    mínimo é sobre elas, para dois cortes seguidos não passarem dele."""
    movel = _movel(modelo, alimentos)
    minimo = PORCAO_MINIMA
    if original is not None and movel:
        minimo = min(PORCAO_MINIMA * _movel(original, alimentos) / movel, 1)
    fator = max(1 - corte / movel, minimo) if movel else 1

    def gramas(i: ItemCardapio) -> float:
        return min(_porcao(i.gramas * fator, i.gramas), i.gramas) if _encolhe(i, alimentos) else i.gramas

    return _com_porcoes(modelo, alimentos, gramas)


# Redistribuir uma refeição pulada não pode virar um prato que ninguém come.
AUMENTO_MAXIMO = 1.5


def aumentar(modelo: DiaModelo, alimentos: dict[int, dict], mais: float) -> DiaModelo:
    """O dia-modelo com `mais` kcal, na mesma proporção em todos os itens (a proteína sobe junto)."""
    total = sum(
        conta(alimentos, [i for i in r.itens if i.alimento_id in alimentos])["kcal"] for r in modelo.refeicoes
    )
    fator = min(1 + mais / total, AUMENTO_MAXIMO) if total else 1
    return _com_porcoes(modelo, alimentos, lambda i: min(_porcao(i.gramas * fator, i.gramas), 1500))


def _porcao(gramas: float, antes: float) -> float:
    """De 5 em 5 g, que é o que se mede na balança; o pouco (óleo, manteiga), de 1 em 1."""
    passo = 5 if antes >= 50 else 1
    return max(round(gramas / passo) * passo, 1)


def _com_porcoes(modelo: DiaModelo, alimentos: dict[int, dict], gramas) -> DiaModelo:
    """O dia-modelo com `gramas(item)` em cada item, também nas alternativas."""

    def opcao(o):
        itens = [i.model_copy(update={"gramas": gramas(i)}) for i in o.itens]
        declarado = o.declarado
        if declarado is not None:  # os números da dieta mudam o mesmo que a conta mudou
            antes, depois = (
                conta(alimentos, [i for i in lista if i.alimento_id in alimentos])
                for lista in (o.itens, itens)
            )
            declarado = Macros(**{k: max(getattr(declarado, k) - antes[k] + depois[k], 0) for k in MACROS})
        return o.model_copy(update={"itens": itens, "declarado": declarado})

    return modelo.model_copy(
        update={
            "refeicoes": [
                opcao(r).model_copy(update={"alternativas": [opcao(a) for a in r.alternativas]})
                for r in modelo.refeicoes
            ]
        }
    )


def modelos_da_semana(db, user_id: int, cardapio: CardapioIn, segunda: date) -> list[DiaModelo | None]:
    """O que se come em cada dia da semana de `segunda`: o dia-modelo, com porções menores nos dias baixos, ou
    None nos altos (praia, festa: o cardápio não vale)."""
    por_nome = {m.nome: m for m in cardapio.modelos}
    deltas = _semana.ajuste(db, user_id, segunda)
    alimentos = _alimentos(db, cardapio, exigir=False) if any(d < 0 for d in deltas) else {}
    return [
        None if delta > 0 else reduzir(por_nome[nome], alimentos, -delta) if delta < 0 else por_nome[nome]
        for nome, delta in zip(cardapio.semana, deltas, strict=True)
    ]


# ---------- restrições ----------

# Palavras que não nomeiam alimento: o que sobra de "Não como camarão" é "camarao".
LIGACAO = {
    "nao", "sem", "com", "como", "come", "comer", "tomo", "toma", "tomar", "bebo", "bebe", "beber",
    "evito", "evita", "evitar", "alergia", "alergico", "alergica", "intolerancia", "intolerante",
    "restricao", "tenho", "posso", "pode", "nada", "muito", "pouco", "pouca", "qualquer", "tipo",
    "alimento", "alimentos", "comida", "gosto", "gosta", "nenhum", "nenhuma", "mais", "menos", "para",
    "pois", "porque", "das", "dos", "nas", "nos", "uma", "uns",
}  # fmt: skip
# "Alergia a camarão e amendoim" são duas restrições: cada parte vale sozinha.
SEPARADORES = re.compile(r",|;|/|\be\b|\bou\b|\bnem\b")


def _raiz(palavra: str) -> str:
    """Plural simples: camarões → camarao, pães → pao, ovos → ovo."""
    for fim, troca in (("oes", "ao"), ("aes", "ao"), ("ns", "m")):
        if palavra.endswith(fim):
            return palavra[: -len(fim)] + troca
    return palavra[:-1] if palavra.endswith("s") and len(palavra) > 3 else palavra


def termos_da_restricao(texto: str) -> set[str]:
    return {_raiz(p) for p in normalizar(texto).split() if len(p) >= 3 and p not in LIGACAO}


def _partes(restricao: str) -> list[set[str]]:
    partes = []
    for trecho in SEPARADORES.split(normalizar(restricao)):
        termos = termos_da_restricao(trecho)
        # A TACO chama porco e frango pelo bicho ("Porco, bisteca"): em "carne de porco", vale o "porco".
        if "carne" in termos and len(termos) > 1:
            termos.discard("carne")
        if termos:
            partes.append(termos)
    return partes


def viola_restricao(nome_alimento: str, restricao: str) -> bool:
    """Cada parte da restrição ("camarão e amendoim" = duas) barra o alimento que tem TODOS os termos dela no
    nome. "Carne de porco" não barra a carne bovina: um bloqueio errado tornaria impossível propor um
    cardápio válido. O que o nome não diz (lactose, glúten) fica com o coach."""
    nome = {_raiz(p) for p in normalizar(nome_alimento).split()}
    return any(termos <= nome for termos in _partes(restricao))


def problemas(
    db,
    cardapio: CardapioIn,
    meta_kcal: float,
    meta_proteina: float,
    restricoes: list[str],
    user_id: int | None = None,
):
    """Devolve (resumo, problemas de meta, alimentos que contrariam restrições), em português. Alimento de
    outro usuário não existe para `user_id`."""
    ids = list(_alimentos(db, cardapio))
    visiveis = {
        r["id"]
        for r in db.execute(
            f"SELECT id FROM foods WHERE id IN ({', '.join('?' for _ in ids)}) AND {VISIVEL}", (*ids, user_id)
        )
    }
    if alheios := [i for i in ids if i not in visiveis]:
        raise AlimentosInexistentes(alheios)
    resumo = resumir(db, cardapio)
    erros = []
    for bloco in resumo:
        nome = bloco["nome"]
        if abs(bloco["kcal"] - meta_kcal) > meta_kcal * TOLERANCIA_KCAL:
            erros.append(f"dia {nome}: {bloco['kcal']} kcal, fora de ±10% da meta ({round(meta_kcal)} kcal)")
        if bloco["proteina_g"] < meta_proteina * PISO_PROTEINA:
            erros.append(
                f"dia {nome}: {bloco['proteina_g']} g de proteína, abaixo de 90% da meta "
                f"({round(meta_proteina)} g)"
            )
    nomes = {a["nome"] for a in _alimentos(db, cardapio).values()}
    contrarias = [
        f"{alimento} contraria a restrição do aluno: {r}"
        for alimento in sorted(nomes)
        for r in restricoes
        if viola_restricao(alimento, r)
    ]
    # As substituições também: "ou 100 g de camarão" para quem não come camarão.
    obs = sorted({r.obs for m in cardapio.modelos for r in m.refeicoes if r.obs})
    contrarias += [f'substituição "{o}" contraria a restrição do aluno: {r}' for o in obs for r in restricoes
                   if viola_restricao(o, r)]  # fmt: skip
    return resumo, erros, contrarias


# ---------- versões ----------


def ativo(db, user_id: int) -> tuple[dict, CardapioIn] | None:
    row = db.execute(
        "SELECT versao, dados, criado_em, origem FROM cardapios WHERE user_id = ? AND ativo = 1", (user_id,)
    ).fetchone()
    if row is None:
        return None
    meta = {"versao": row["versao"], "criado_em": row["criado_em"], "origem": row["origem"]}
    return meta, CardapioIn.model_validate_json(row["dados"])


def gravar(db, user_id: int, cardapio: CardapioIn, versao_base: int | None, origem: str = "coach") -> int:
    """Grava uma versão nova e a torna ativa. A versão de partida é conferida dentro da transação: duas
    aprovações ao mesmo tempo sobre a mesma base não gravam as duas (a segunda desfaria a primeira)."""
    db.execute("BEGIN IMMEDIATE")
    try:
        ativa = db.execute(
            "SELECT versao FROM cardapios WHERE user_id = ? AND ativo = 1", (user_id,)
        ).fetchone()
        if (ativa["versao"] if ativa else None) != versao_base:
            raise VersaoMudou(ativa["versao"] if ativa else None)
        ultima = db.execute(
            "SELECT MAX(versao) AS v FROM cardapios WHERE user_id = ?", (user_id,)
        ).fetchone()["v"]
        versao = (ultima or 0) + 1
        db.execute("UPDATE cardapios SET ativo = 0 WHERE user_id = ?", (user_id,))
        db.execute(
            "INSERT INTO cardapios (user_id, versao, dados, criado_em, ativo, origem) "
            "VALUES (?, ?, ?, ?, 1, ?)",
            (user_id, versao, cardapio.model_dump_json(), datetime.now(UTC).isoformat(), origem),
        )
        db.execute("COMMIT")
    except BaseException:
        db.execute("ROLLBACK")
        raise
    return versao


router = APIRouter(prefix="/api")


@router.get("/cardapio")
def rota_cardapio(request: Request, user_id: UserId, db: Db) -> dict:
    atual = ativo(db, user_id)
    if atual is None:
        return {"cardapio": None}
    meta, cardapio = atual
    return {
        "cardapio": {
            **meta,
            "modelos": resumir(db, cardapio),
            "semana": [{"dia": DIAS[i], "modelo": nome} for i, nome in enumerate(cardapio.semana)],
            "ajustes": _ajustes(db, user_id, cardapio, date.fromisoformat(_hoje(request))),
            "edicao": _edicao(db, user_id, cardapio),
        }
    }


def _ajustes(db, user_id: int, cardapio: CardapioIn, hoje: date) -> list[dict | None]:
    """Esta semana, dia a dia: None no dia normal; no baixo, as porções menores; no alto, sem cardápio."""
    segunda = _semana.segunda_da_semana(hoje)
    deltas = _semana.ajuste(db, user_id, segunda)
    if not any(deltas):
        return [None] * 7

    def resumo(m: DiaModelo) -> dict:
        return resumir(db, CardapioIn(modelos=[m], semana=[m.nome] * 7))[0]

    return [
        {"delta": delta, "modelo": resumo(m) if m else None} if delta else None
        for delta, m in zip(deltas, modelos_da_semana(db, user_id, cardapio, segunda), strict=True)
    ]


class DiaAlto(BaseModel):
    model_config = ConfigDict(extra="forbid")
    dia: int = Field(ge=0, le=6, description="0 = segunda ... 6 = domingo")
    kcal: int = Field(ge=50, le=2000, description="quantas kcal a mais que a meta normal nesse dia")


class SemanaIn(BaseModel):
    """Os dias mais altos da semana; os outros compensam. Lista vazia desfaz."""

    model_config = ConfigDict(extra="forbid")
    proxima: bool = False
    extras: list[DiaAlto] = Field(max_length=6)

    @model_validator(mode="after")
    def _um_por_dia(self):
        if len({e.dia for e in self.extras}) < len(self.extras):
            raise ValueError("cada dia aparece uma vez só")
        return self

    def por_dia(self) -> dict[int, int]:
        return {e.dia: e.kcal for e in self.extras}


def _planejar(db, user_id: int, dados: SemanaIn, request: Request) -> tuple[date, list[int]]:
    try:
        return _semana.planejar(
            db, user_id, date.fromisoformat(_hoje(request)), dados.proxima, dados.por_dia()
        )
    except _semana.SemanaInvalida as e:
        raise HTTPException(422, str(e)) from None


@router.get("/semana")
def rota_semana(request: Request, user_id: UserId, db: Db) -> dict:
    if ler_metas(db, user_id) is None:
        raise HTTPException(409, "perfil_incompleto")
    hoje = _hoje(request)
    atual = _semana.segunda_da_semana(date.fromisoformat(hoje))
    proxima = atual + timedelta(days=7)
    return {"hoje": hoje} | {
        nome: _semana.resumir(db, user_id, s, _semana.ajuste(db, user_id, s))
        for nome, s in (("atual", atual), ("proxima", proxima))
    }


@router.post("/semana/previa")
def rota_previa(dados: SemanaIn, request: Request, user_id: UserId, db: Db) -> dict:
    return _semana.resumir(db, user_id, *_planejar(db, user_id, dados, request))


@router.put("/semana")
def rota_ajustar(dados: SemanaIn, request: Request, user_id: UserId, db: Db) -> dict:
    segunda, deltas = _planejar(db, user_id, dados, request)
    _semana.gravar(db, user_id, segunda, deltas)
    return _semana.resumir(db, user_id, segunda, deltas)


def _edicao(db, user_id: int, cardapio: CardapioIn) -> dict:
    """O que a tela precisa para editar: os itens com id e gramas, os alimentos por 100 g e a meta do dia."""
    metas = ler_metas(db, user_id)
    return {
        "modelos": cardapio.model_dump()["modelos"],
        "alimentos": alimentos_por_id(db, list(_alimentos(db, cardapio))),
        "meta": {"kcal": round(metas.kcal), "proteina_g": round(metas.proteina_g)} if metas else None,
    }


class EdicaoRefeicaoIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    versao_base: int
    modelo: str
    refeicao: int = Field(ge=0)
    opcao: int = Field(default=0, ge=0)  # 0 = a padrão; as outras, na ordem da dieta
    so_no_dia: int | None = Field(default=None, ge=0, le=6)  # vazio = todos os dias que usam o modelo
    itens: list[ItemCardapio] = Field(min_length=1, max_length=15)


def _separar_dia(dados: dict, modelo: dict, dia: int) -> dict:
    """Cópia do dia-modelo só para `dia`, com um nome que ainda não existe."""
    usados = {normalizar(m["nome"]) for m in dados["modelos"]}
    base = f"{modelo['nome'][:20]} {DIAS[dia][:3]}"
    nome = next(n for i in range(1, 9) if normalizar(n := base if i == 1 else f"{base} {i}") not in usados)
    copia = copy.deepcopy(modelo) | {"nome": nome}
    dados["modelos"].append(copia)
    dados["semana"][dia] = nome
    return copia


def _para_mudar(db, user_id: int, versao_base: int, nome: str, so_no_dia: int | None) -> tuple:
    """(ativo, cópia solta do cardápio, o dia-modelo nela), conferidos contra o que a tela tinha."""
    atual = ativo(db, user_id)
    if atual is None:
        raise HTTPException(404, "cardapio_inexistente")
    if atual[0]["versao"] != versao_base:
        raise HTTPException(409, "cardapio_mudou")
    novo = atual[1].model_dump()
    modelo = next((m for m in novo["modelos"] if m["nome"] == nome), None)
    if modelo is None:
        raise HTTPException(404, "refeicao_inexistente")
    if so_no_dia is not None and novo["semana"][so_no_dia] != nome:
        raise HTTPException(422, "dia_de_outro_modelo")
    return atual, novo, modelo


def _so_o_dia(novo: dict, modelo: dict, so_no_dia: int | None) -> dict:
    """O dia-modelo a mudar: ele mesmo, ou uma cópia só para o dia, se outros dias também o usam."""
    if so_no_dia is not None and novo["semana"].count(modelo["nome"]) > 1:
        return _separar_dia(novo, modelo, so_no_dia)
    return modelo


def _gravar_do_aluno(
    request: Request, db, user_id: int, atual: tuple | None, novo: dict, modelo: str, ids: list[int]
) -> dict:
    """Grava o que o aluno mudou à mão no dia `modelo`, com os alimentos `ids`. A meta e as restrições só
    avisam: a trava é para o coach."""
    try:
        cardapio = CardapioIn.model_validate(novo)
    except ValidationError:
        raise HTTPException(422, "cardapio_invalido") from None
    metas = ler_metas(db, user_id)
    if metas is None:
        raise HTTPException(409, "perfil_incompleto")
    restricoes = [m.texto for m in memorias.listar(db, user_id) if m.tipo == "restricao"]
    try:
        _, erros, contrarias = problemas(db, cardapio, metas.kcal, metas.proteina_g, restricoes, user_id)
        if atual is None:
            gravar(db, user_id, cardapio, None)
        elif cardapio != atual[1]:
            gravar(db, user_id, cardapio, atual[0]["versao"], atual[0]["origem"])
    except AlimentosInexistentes:
        raise HTTPException(422, "alimento_inexistente") from None
    except VersaoMudou:
        raise HTTPException(409, "cardapio_mudou") from None
    nomes = tuple(f"{a['nome']} contraria" for a in alimentos_por_id(db, ids).values()) if ids else ()
    return rota_cardapio(request, user_id, db) | {
        "modelo": modelo,
        "avisos": [e for e in erros if e.startswith(f"dia {modelo}:")]
        + [c for c in contrarias if c.startswith(nomes)],
    }


@router.put("/cardapio/refeicao")
def rota_editar_refeicao(dados: EdicaoRefeicaoIn, request: Request, user_id: UserId, db: Db) -> dict:
    """O aluno muda à mão os itens de uma refeição."""
    atual, novo, modelo = _para_mudar(db, user_id, dados.versao_base, dados.modelo, dados.so_no_dia)
    if dados.refeicao >= len(modelo["refeicoes"]) or dados.opcao > len(
        modelo["refeicoes"][dados.refeicao]["alternativas"]
    ):
        raise HTTPException(404, "refeicao_inexistente")

    def opcao_de(m: dict) -> dict:
        r = m["refeicoes"][dados.refeicao]
        return r["alternativas"][dados.opcao - 1] if dados.opcao else r

    itens = [i.model_dump() for i in dados.itens]
    if itens != opcao_de(modelo)["itens"]:
        modelo = _so_o_dia(novo, modelo, dados.so_no_dia)
        # Os números escritos na dieta eram dos itens antigos: daqui em diante vale a conta.
        opcao_de(modelo).update(itens=itens, declarado=None)
    ids = [i.alimento_id for i in dados.itens]
    return _gravar_do_aluno(request, db, user_id, atual, novo, modelo["nome"], ids)


class NovaRefeicaoIn(BaseModel):
    """Sem `versao_base`, é a primeira refeição de um cardápio novo, que vale para a semana toda."""

    model_config = ConfigDict(extra="forbid")
    versao_base: int | None = None
    modelo: str | None = None
    so_no_dia: int | None = Field(default=None, ge=0, le=6)
    nome: Nome
    itens: list[ItemCardapio] = Field(min_length=1, max_length=15)


def _semana_toda(refeicoes: list[dict]) -> dict:
    return {"modelos": [{"nome": "A", "refeicoes": refeicoes}], "semana": ["A"] * 7}


@router.post("/cardapio/refeicao", status_code=201)
def rota_nova_refeicao(dados: NovaRefeicaoIn, request: Request, user_id: UserId, db: Db) -> dict:
    refeicao = dados.model_dump(include={"nome", "itens"})
    if dados.versao_base is None:
        atual, novo = None, _semana_toda([refeicao])
        nome = "A"
    else:
        atual, novo, modelo = _para_mudar(db, user_id, dados.versao_base, dados.modelo or "", dados.so_no_dia)
        if len(modelo["refeicoes"]) >= MAX_REFEICOES:
            raise HTTPException(422, "refeicoes_demais")
        modelo = _so_o_dia(novo, modelo, dados.so_no_dia)
        modelo["refeicoes"].append(refeicao)
        nome = modelo["nome"]
    ids = [i.alimento_id for i in dados.itens]
    return _gravar_do_aluno(request, db, user_id, atual, novo, nome, ids)


class RefeicaoNaOrdem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    de: int = Field(ge=0)  # posição que ela tinha
    nome: Nome


class RefeicoesIn(BaseModel):
    """Como o dia fica: na ordem nova, com os nomes; a que não vem, sai."""

    model_config = ConfigDict(extra="forbid")
    versao_base: int
    modelo: str
    so_no_dia: int | None = Field(default=None, ge=0, le=6)
    refeicoes: list[RefeicaoNaOrdem] = Field(min_length=1, max_length=MAX_REFEICOES)


@router.put("/cardapio/refeicoes")
def rota_organizar(dados: RefeicoesIn, request: Request, user_id: UserId, db: Db) -> dict:
    atual, novo, modelo = _para_mudar(db, user_id, dados.versao_base, dados.modelo, dados.so_no_dia)
    posicoes = [r.de for r in dados.refeicoes]
    if max(posicoes) >= len(modelo["refeicoes"]) or len(set(posicoes)) < len(posicoes):
        raise HTTPException(404, "refeicao_inexistente")
    antigas = [r["nome"] for r in modelo["refeicoes"]]
    ficam = [modelo["refeicoes"][r.de] | {"nome": r.nome} for r in dados.refeicoes]
    if ficam != modelo["refeicoes"]:
        modelo = _so_o_dia(novo, modelo, dados.so_no_dia)
        modelo["refeicoes"] = ficam
    salvo = _gravar_do_aluno(request, db, user_id, atual, novo, modelo["nome"], [])
    # O Hoje casa a refeição feita com a planejada pelo nome (ver `planejado`): renomear desfaz o par.
    feitas = {
        normalizar(r["nome"])
        for r in db.execute(
            "SELECT nome FROM meals WHERE user_id = ? AND data = ?", (user_id, _hoje(request))
        )
    }
    hoje_usa = novo["semana"][date.fromisoformat(_hoje(request)).weekday()] == modelo["nome"]
    avisos = [
        f"Você já registrou {antigo} hoje. Com o nome novo, {r.nome} aparece como não feita até amanhã."
        for r in dados.refeicoes
        if hoje_usa
        and normalizar(antigo := antigas[r.de]) != normalizar(r.nome)
        and normalizar(antigo) in feitas
    ]
    return salvo | {"avisos": avisos + salvo["avisos"]}


class DiaIgualIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    versao_base: int
    dia: int = Field(ge=0, le=6)
    modelo: str


@router.put("/cardapio/dia")
def rota_dia_igual(dados: DiaIgualIn, request: Request, user_id: UserId, db: Db) -> dict:
    """O dia passa a usar outro dia-modelo. O que ficar sem nenhum dia na semana sai do cardápio."""
    atual, novo, modelo = _para_mudar(db, user_id, dados.versao_base, dados.modelo, None)
    novo["semana"][dados.dia] = modelo["nome"]
    novo["modelos"] = [m for m in novo["modelos"] if m["nome"] in novo["semana"]]
    return _gravar_do_aluno(request, db, user_id, atual, novo, modelo["nome"], [])


# ---------- a partir de um dia registrado ----------

DIAS_REGISTRADOS = 14
# Refeição com os alimentos (só com as calorias não dá para repetir) e que não veio de uma dose de suplemento,
# que já tem a rotina dela.
_REPETIVEL = (
    "user_id = ? "
    "AND EXISTS (SELECT 1 FROM meal_items i WHERE i.meal_id = meals.id AND i.food_id IS NOT NULL) "
    "AND NOT EXISTS (SELECT 1 FROM suplementos_tomados t WHERE t.meal_id = meals.id)"
)


@router.get("/cardapio/dias-registrados")
def rota_dias_registrados(request: Request, user_id: UserId, db: Db) -> list[dict]:
    desde = date.fromisoformat(_hoje(request)) - timedelta(days=DIAS_REGISTRADOS)
    dias: dict[str, dict] = {}
    for r in db.execute(
        f"SELECT data, nome, kcal FROM meals WHERE {_REPETIVEL} AND data >= ? "
        "ORDER BY data DESC, criado_em, id",
        (user_id, desde.isoformat()),
    ):
        dia = dias.setdefault(r["data"], {"data": r["data"], "refeicoes": [], "kcal": 0})
        dia["refeicoes"].append(r["nome"])
        dia["kcal"] += r["kcal"]
    return [d | {"kcal": round(d["kcal"])} for d in dias.values()]


class DoDiaIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    data: date


@router.post("/cardapio/do-dia", status_code=201)
def rota_do_dia(dados: DoDiaIn, request: Request, user_id: UserId, db: Db) -> dict:
    """Cardápio novo com o que o aluno comeu num dia, igual para a semana toda: ponto de partida."""
    refeicoes, avisos = [], []
    for r in db.execute(
        f"SELECT id, nome FROM meals WHERE {_REPETIVEL} AND data = ? ORDER BY criado_em, id",
        (user_id, dados.data.isoformat()),
    ).fetchall():
        itens = db.execute(
            "SELECT food_id AS alimento_id, gramas FROM meal_items "
            "WHERE meal_id = ? AND food_id IS NOT NULL AND gramas > 0 ORDER BY id",
            (r["id"],),
        ).fetchall()
        if itens:
            refeicoes.append(
                {"nome": r["nome"].strip()[:30].strip() or "Refeição", "itens": [dict(i) for i in itens]}
            )
    if not refeicoes:
        raise HTTPException(404, "dia_sem_refeicoes")
    # O cardápio tem limites que o diário não tem: o que não coube é dito, não some em silêncio.
    if len(refeicoes) > MAX_REFEICOES:
        avisos.append(f"Só cabem {MAX_REFEICOES} refeições: as últimas do dia ficaram de fora.")
    for r in refeicoes[:MAX_REFEICOES]:
        if len(r["itens"]) > 15 or any(i["gramas"] > 1500 for i in r["itens"]):
            avisos.append(f"{r['nome']}: cabem 15 itens de até 1500 g cada. Confira o que ficou.")
            r["itens"] = [i | {"gramas": min(i["gramas"], 1500)} for i in r["itens"][:15]]
    novo = _semana_toda(refeicoes[:MAX_REFEICOES])
    ids = [i["alimento_id"] for r in novo["modelos"][0]["refeicoes"] for i in r["itens"]]
    salvo = _gravar_do_aluno(request, db, user_id, None, novo, "A", ids)
    return salvo | {"avisos": avisos + salvo["avisos"]}


def com_ordem(nomes: list[str]) -> list[tuple[str, int]]:
    """Cada refeição como (nome normalizado, qual delas): dois "Lanche" são ("lanche", 0) e ("lanche", 1)."""
    vistos = Counter()
    chaves = []
    for nome in map(normalizar, nomes):
        chaves.append((nome, vistos[nome]))
        vistos[nome] += 1
    return chaves


def modelo_do_dia(db, user_id: int, dia: str) -> DiaModelo | None:
    """O dia-modelo que vale em `dia` (ISO), antes do ajuste do dia. None sem cardápio ou em dia alto."""
    atual = ativo(db, user_id)
    if atual is None:
        return None
    quando = date.fromisoformat(dia)
    return modelos_da_semana(db, user_id, atual[1], _semana.segunda_da_semana(quando))[quando.weekday()]


class EventoDoDia(Evento):
    no_lugar_de: int | None = Field(default=None, description="posição da refeição que ele substitui")


class AjusteDoDia(BaseModel):
    """O que o aluno aprovou para hoje: `modelo` tem as mesmas refeições do dia-modelo, na mesma ordem."""

    modelo: DiaModelo
    eventos: list[EventoDoDia] = []


def ler_ajuste(db, user_id: int, dia: str, base: DiaModelo) -> tuple[AjusteDoDia | None, bool]:
    """O ajuste que vale em `dia` e se há um que caiu porque o cardápio mudou depois dele."""
    row = db.execute(
        "SELECT base, ajuste FROM dias_ajustados WHERE user_id = ? AND data = ?",
        (user_id, dia),
    ).fetchone()
    if row is None:
        return None, False
    if row["base"] != base.model_dump_json():
        return None, True
    return AjusteDoDia.model_validate_json(row["ajuste"]), False


def estado_do_dia(
    db, user_id: int, dia: str, chaves: list[tuple[str, int]]
) -> tuple[set[tuple[str, int]], set[tuple[str, int]]]:
    """Das refeições (`chaves` de `com_ordem`), quais já foram feitas e quais o aluno pulou."""
    # Contagem por nome: dois "Lanche" no dia precisam de dois "Lanche" registrados.
    registradas = Counter(
        normalizar(r["nome"])
        for r in db.execute("SELECT nome FROM meals WHERE user_id = ? AND data = ?", (user_id, dia))
    )
    puladas = {
        (r["nome"], r["ordem"])
        for r in db.execute(
            "SELECT nome, ordem FROM refeicoes_puladas WHERE user_id = ? AND data = ?", (user_id, dia)
        )
    }
    # As não puladas ficam com os registros primeiro; se sobrar, a pulada foi comida e vale o registro.
    feitas = set()
    for chave in sorted(chaves, key=lambda c: c in puladas):
        if registradas[chave[0]] > 0:
            registradas[chave[0]] -= 1
            feitas.add(chave)
    return feitas, puladas - feitas


def planejado(db, user_id: int, dia: str) -> dict | None:
    """O dia-modelo de `dia` (ISO) com ids e gramas, para registrar uma refeição planejada em um toque.

    Uma refeição conta como feita quando já há uma refeição registrada no dia com o mesmo nome.
    shortcut: casa pelo nome; se o aluno passar a renomear o que registra, guardar o vínculo na refeição.
    """
    base = modelo_do_dia(db, user_id, dia)
    if base is None:
        return None
    ajuste, caiu = ler_ajuste(db, user_id, dia, base)
    modelo = ajuste.modelo if ajuste else base
    eventos = ajuste.eventos if ajuste else []
    ids = sorted({i.alimento_id for r in modelo.refeicoes for _, itens, _ in opcoes(r) for i in itens})
    # Só os alimentos que ainda existem: um id fora da TACO some do item, não derruba o planejado.
    alimentos = {
        r["id"]: dict(r)
        for r in db.execute(
            f"SELECT id, nome, kcal, proteina_g FROM foods WHERE id IN ({', '.join('?' for _ in ids)})", ids
        )
    }

    def opcao(nome, itens, declarado) -> dict:
        validos = [i for i in itens if i.alimento_id in alimentos]
        numeros = (
            declarado.model_dump()
            if declarado is not None
            else {
                k: sum(alimentos[i.alimento_id][k] * i.gramas / 100 for i in validos)
                for k in ("kcal", "proteina_g")
            }
        )
        return {
            "nome": nome,
            "itens": [
                {"alimento_id": i.alimento_id, "nome": alimentos[i.alimento_id]["nome"], "gramas": i.gramas}
                for i in validos
            ],
            "kcal": round(numeros["kcal"]),
            "proteina_g": round(numeros["proteina_g"]),
        }

    # A ordem vem do cardápio inteiro: trocar um dos dois "Lanche" pelo evento não muda qual é o outro.
    linhas = list(zip(modelo.refeicoes, com_ordem([r.nome for r in modelo.refeicoes]), strict=True))
    for e in eventos:
        do_evento = (e, (normalizar(e.nome), 0))
        if e.no_lugar_de is None:
            linhas.append(do_evento)
        else:
            linhas[e.no_lugar_de] = do_evento
    feitas, puladas = estado_do_dia(db, user_id, dia, [chave for _, chave in linhas])

    refeicoes = []
    for r, chave in linhas:
        fora = isinstance(r, Evento)
        todas = [opcao(r.nome, [], r)] if fora else [opcao(*o) for o in opcoes(r)]
        # O topo (itens, kcal) é a opção padrão; `opcoes` traz todas, para o aluno escolher a que comeu.
        refeicoes.append(
            {
                **todas[0],
                "nome": r.nome,
                "ordem": chave[1],
                "opcoes": todas,
                "feita": chave in feitas,
                "pulada": chave in puladas,
                # Fora do cardápio, só com valores estimados: é com eles que se registra.
                "evento": r.model_dump(include=set(MACROS)) if fora else None,
            }
        )
    return {
        "data": dia,
        "dia": DIAS[date.fromisoformat(dia).weekday()],
        "modelo": modelo.nome,
        # O que ele vai comer hoje: a pulada não entra.
        "kcal": sum(r["kcal"] for r in refeicoes if not r["pulada"]),
        "proteina_g": sum(r["proteina_g"] for r in refeicoes if not r["pulada"]),
        "refeicoes": refeicoes,
        "ajuste": {
            "eventos": [
                {
                    "nome": e.nome,
                    "no_lugar_de": None if e.no_lugar_de is None else base.refeicoes[e.no_lugar_de].nome,
                }
                for e in eventos
            ]
        }
        if ajuste
        else None,
        "ajuste_caiu": caiu,
    }


@router.get("/cardapio/hoje")
def rota_hoje(request: Request, user_id: UserId, db: Db) -> dict:
    return {"hoje": planejado(db, user_id, _hoje(request))}


class PuladaIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    data: str = Field(description="o dia que a tela mostrava: aberta desde ontem, não pula a de hoje")
    indice: int = Field(ge=0, description="posição da refeição no dia, como a tela mostrou")
    nome: str
    pulada: bool


@router.put("/cardapio/hoje/pulada")
def rota_pular(request: Request, dados: PuladaIn, user_id: UserId, db: Db) -> dict:
    """Pula (ou desfaz) uma refeição planejada só hoje. As metas e o cardápio não mudam."""
    dia = _hoje(request)
    hoje = planejado(db, user_id, dia)
    refeicoes = hoje["refeicoes"] if hoje else []
    atual = refeicoes[dados.indice] if dados.indice < len(refeicoes) else None
    if dados.data != dia or atual is None or atual["nome"] != dados.nome or (dados.pulada and atual["feita"]):
        raise HTTPException(409, "O plano de hoje mudou. Confira a refeição e tente de novo.")
    chave = (normalizar(atual["nome"]), atual["ordem"])
    if dados.pulada:
        db.execute(
            "INSERT INTO refeicoes_puladas (user_id, data, nome, ordem) VALUES (?, ?, ?, ?) "
            "ON CONFLICT DO NOTHING",
            (user_id, dia, *chave),
        )
    else:
        # Junto sai a de mesmo nome pulada e depois comida: senão o registro dela passaria para esta.
        feitas = [
            (chave[0], r["ordem"]) for r in refeicoes if r["feita"] and normalizar(r["nome"]) == chave[0]
        ]
        db.executemany(
            "DELETE FROM refeicoes_puladas WHERE user_id = ? AND data = ? AND nome = ? AND ordem = ?",
            [(user_id, dia, *c) for c in [chave, *feitas]],
        )
    return {"hoje": planejado(db, user_id, dia)}


@router.delete("/cardapio/hoje/ajuste")
def rota_desfazer_ajuste(data: str, request: Request, user_id: UserId, db: Db) -> dict:
    """Volta às porções normais de hoje. `data`: o dia que a tela mostrava."""
    dia = _hoje(request)
    if data != dia:
        raise HTTPException(409, "O dia virou. Confira o plano de hoje.")
    db.execute("DELETE FROM dias_ajustados WHERE user_id = ? AND data = ?", (user_id, dia))
    return {"hoje": planejado(db, user_id, dia)}
