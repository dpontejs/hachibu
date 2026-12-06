"""Cardápio da semana: 1 a 7 dias-modelo ("A", "B", "fim de semana") distribuídos pelos 7 dias.

O coach propõe e o aluno aprova (ver coach.ferramentas). Aqui ficam a forma, a conta de kcal e macros pela
TACO, as checagens contra a meta e as restrições, e as versões gravadas.
"""

import re
from collections import Counter
from datetime import UTC, date, datetime
from typing import Annotated

from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from hachibu.alimentos import normalizar
from hachibu.auth import UserId
from hachibu.db import Db
from hachibu.diario import _hoje

DIAS = ("segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo")
# Cada dia-modelo fica a até ±10% da meta de kcal e com pelo menos 90% da proteína.
TOLERANCIA_KCAL = 0.10
PISO_PROTEINA = 0.90

Nome = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=30)]


class ItemCardapio(BaseModel):
    model_config = ConfigDict(extra="forbid")
    alimento_id: int = Field(description="id da TACO (buscar_alimento_taco)")
    gramas: float = Field(gt=0, le=1500)


class RefeicaoCardapio(BaseModel):
    model_config = ConfigDict(extra="forbid")
    nome: Nome = Field(description="ex.: Café, Almoço, Lanche, Jantar")
    itens: list[ItemCardapio] = Field(min_length=1, max_length=15)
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
    refeicoes: list[RefeicaoCardapio] = Field(min_length=1, max_length=8)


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


def _alimentos(db, cardapio: CardapioIn) -> dict[int, dict]:
    ids = sorted({i.alimento_id for m in cardapio.modelos for r in m.refeicoes for i in r.itens})
    linhas = db.execute(
        f"SELECT id, nome, categoria, kcal, proteina_g, carbo_g, gordura_g FROM foods "
        f"WHERE id IN ({', '.join('?' for _ in ids)})",
        ids,
    ).fetchall()
    achados = {r["id"]: dict(r) for r in linhas}
    faltando = [i for i in ids if i not in achados]
    if faltando:
        raise AlimentosInexistentes(faltando)
    return achados


def _gramas(g: float) -> str:
    return f"{g:g}"


def resumir(db, cardapio: CardapioIn) -> list[dict]:
    """Um bloco por dia-modelo: dias em que vale, kcal e macros do dia, refeições em texto."""
    alimentos = _alimentos(db, cardapio)
    blocos = []
    for m in cardapio.modelos:
        total = {"kcal": 0.0, "proteina_g": 0.0, "carbo_g": 0.0, "gordura_g": 0.0}
        refeicoes = []
        for r in m.refeicoes:
            for i in r.itens:
                for k in total:
                    total[k] += alimentos[i.alimento_id][k] * i.gramas / 100
            refeicoes.append(
                {
                    "nome": r.nome,
                    "itens": [f"{alimentos[i.alimento_id]['nome']} · {_gramas(i.gramas)} g" for i in r.itens],
                    "obs": r.obs,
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


def problemas(db, cardapio: CardapioIn, meta_kcal: float, meta_proteina: float, restricoes: list[str]):
    """Devolve (resumo, problemas de meta, alimentos que contrariam restrições), em português."""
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
def rota_cardapio(user_id: UserId, db: Db) -> dict:
    atual = ativo(db, user_id)
    if atual is None:
        return {"cardapio": None}
    meta, cardapio = atual
    return {
        "cardapio": {
            **meta,
            "modelos": resumir(db, cardapio),
            "semana": [{"dia": DIAS[i], "modelo": nome} for i, nome in enumerate(cardapio.semana)],
        }
    }


def planejado(db, user_id: int, dia: str) -> dict | None:
    """O dia-modelo de `dia` (ISO) com ids e gramas, para registrar uma refeição planejada em um toque.

    Uma refeição conta como feita quando já há uma refeição registrada no dia com o mesmo nome.
    shortcut: casa pelo nome; se o aluno passar a renomear o que registra, guardar o vínculo na refeição.
    """
    atual = ativo(db, user_id)
    if atual is None:
        return None
    cardapio = atual[1]
    semana = date.fromisoformat(dia).weekday()
    modelo = next(m for m in cardapio.modelos if m.nome == cardapio.semana[semana])
    ids = sorted({i.alimento_id for r in modelo.refeicoes for i in r.itens})
    # Só os alimentos que ainda existem: um id fora da TACO some do item, não derruba o planejado.
    alimentos = {
        r["id"]: dict(r)
        for r in db.execute(
            f"SELECT id, nome, kcal, proteina_g FROM foods WHERE id IN ({', '.join('?' for _ in ids)})", ids
        )
    }
    # Contagem por nome: dois "Lanche" no dia-modelo precisam de dois "Lanche" registrados.
    registradas = Counter(
        normalizar(r["nome"])
        for r in db.execute("SELECT nome FROM meals WHERE user_id = ? AND data = ?", (user_id, dia))
    )
    refeicoes = []
    for r in modelo.refeicoes:
        validos = [i for i in r.itens if i.alimento_id in alimentos]
        itens = [
            {"alimento_id": i.alimento_id, "nome": alimentos[i.alimento_id]["nome"], "gramas": i.gramas}
            for i in validos
        ]
        chave = normalizar(r.nome)
        feita = registradas[chave] > 0
        registradas[chave] -= feita
        refeicoes.append(
            {
                "nome": r.nome,
                "itens": itens,
                **{
                    k: round(sum(alimentos[i.alimento_id][k] * i.gramas / 100 for i in validos))
                    for k in ("kcal", "proteina_g")
                },
                "feita": feita,
            }
        )
    return {
        "dia": DIAS[semana],
        "modelo": modelo.nome,
        "kcal": sum(r["kcal"] for r in refeicoes),
        "proteina_g": sum(r["proteina_g"] for r in refeicoes),
        "refeicoes": refeicoes,
    }


@router.get("/cardapio/hoje")
def rota_hoje(request: Request, user_id: UserId, db: Db) -> dict:
    return {"hoje": planejado(db, user_id, _hoje(request))}
