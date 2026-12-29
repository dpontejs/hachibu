"""O que o coach pode fazer no estado do aluno: funções puras (db, user_id, ...).

Não sabem nada de LLM. Quem chama (tools do agente, um futuro MCP externo) decide de onde vêm db e user_id;
o modelo nunca escolhe o usuário. Erro de uso vira ErroFerramenta com mensagem em português para o modelo ler.
"""

import logging
from datetime import UTC, date, datetime, timedelta

from fastapi import HTTPException
from pydantic import ValidationError

from hachibu import ajuste_dia, alimentos, compras, gasto_real, memorias, peso, semana
from hachibu import cardapio as _cardapio
from hachibu import suplementos as suplementos_mod
from hachibu.alimentos import AlimentoIn, buscar_alimentos, normalizar
from hachibu.cardapio import Evento, SemanaIn
from hachibu.diario import (
    MACROS,
    AlimentoInexistente,
    RefeicaoInexistente,
    gravar_agua,
    gravar_refeicao,
    hoje,
    itens_da_taco,
    resumo_do_dia,
)
from hachibu.diario import (
    apagar_agua as _apagar_agua,
)
from hachibu.diario import (
    apagar_refeicao as _apagar_refeicao,
)
from hachibu.metas import PISO_KCAL, Metas, PerfilIn, calcular_metas, diagnostico, gasto_diario
from hachibu.perfil import gravar_perfil, ler_metas, plano_das_metas, recalcular_pela_formula
from hachibu.perfil import ler_perfil as _ler_perfil
from hachibu.treino import aerobico, meus_exercicios
from hachibu.treino import ciclismo as ciclismo_mod
from hachibu.treino import ciclo as ciclo_mod
from hachibu.treino import zonas as zonas_mod
from hachibu.treino.base import gerar_plano_base, referencia_de_volume
from hachibu.treino.diferencas import diferencas, mudancas_por_divisao, resumo_semana
from hachibu.treino.exercicios import buscar as buscar_no_catalogo
from hachibu.treino.exercicios import por_id, visivel
from hachibu.treino.fila import dados_da_fila
from hachibu.treino.meus_exercicios import ExercicioProprioIn
from hachibu.treino.modelos import DE_TRABALHO, DiaPlano, ExercicioPlano, PlanoIn
from hachibu.treino.repositorio import gravar_plano, plano_ativo, semana_corrida
from hachibu.treino.sessoes import (
    ErroRegistro,
    SessaoJaAberta,
    SessaoPassadaIn,
    abrir_sessao,
    registrar_passada,
)
from hachibu.treino.validador import DIAS, minutos_musculacao, validar_plano, volume_corrida

# Fuso do app (settings.app_tz): o coach e as telas precisam concordar sobre que dia é hoje.
FUSO_PADRAO = "America/Sao_Paulo"
DEFICIT_MAXIMO = 0.25
# Faixa aceita para a meta do nutricionista no perfil (PerfilIn.meta_profissional_kcal).
META_PROFISSIONAL_KCAL = (1000, 5000)
# Quanto o gasto medido pode se afastar da fórmula nos limites de segurança da meta.
DIVERGENCIA_MAXIMA = 0.15


log = logging.getLogger("hachibu.coach")


class ErroFerramenta(Exception):
    """Erro que o modelo deve ler e corrigir (argumento inválido, dado faltando)."""


def _perfil(db, user_id: int):
    perfil = _ler_perfil(db, user_id)
    if perfil is None:
        raise ErroFerramenta("O aluno ainda não preencheu o perfil. Peça para preencher a tela Perfil.")
    return perfil


def ler_perfil(db, user_id: int) -> dict:
    return _perfil(db, user_id).model_dump()


def ler_diagnostico(db, user_id: int) -> dict:
    return diagnostico(_perfil(db, user_id), *plano_das_metas(db, user_id)).model_dump()


def saldo_do_dia(db, user_id: int, agora: datetime, fuso: str = FUSO_PADRAO) -> dict:
    resumo = resumo_do_dia(db, user_id, hoje(fuso, agora).isoformat())
    if resumo is None:
        raise ErroFerramenta("O aluno ainda não preencheu o perfil. Peça para preencher a tela Perfil.")
    resumo["faltam"] = {m: round(max(resumo["metas"][m] - resumo["consumido"][m], 0), 1) for m in MACROS}
    # Os registros de água de hoje, com id: o coach só desfaz o que consegue apontar.
    resumo["agua"] = [
        dict(r)
        for r in db.execute(
            "SELECT id, ml, criado_em FROM water_logs WHERE user_id = ? AND data = ? ORDER BY id",
            (user_id, hoje(fuso, agora).isoformat()),
        )
    ]
    planejado = _cardapio.planejado(db, user_id, hoje(fuso, agora).isoformat())
    resumo["puladas"] = [r["nome"] for r in planejado["refeicoes"] if r["pulada"]] if planejado else []
    # As porções que valem hoje no lugar das do cardápio, se o aluno aprovou um ajuste.
    resumo["ajuste_do_dia"] = (
        planejado["ajuste"]
        | {
            "refeicoes": [
                {
                    "nome": r["nome"],
                    "kcal": r["kcal"],
                    "itens": [f"{i['nome']} · {i['gramas']:g} g" for i in r["itens"]],
                }
                for r in planejado["refeicoes"]
            ]
        }
        if planejado and planejado["ajuste"]
        else None
    )
    return resumo


def buscar_alimento_taco(db, user_id: int, termo: str) -> list[dict]:
    if len(termo.strip()) < 2:
        raise ErroFerramenta("Use pelo menos 2 letras na busca.")
    return buscar_alimentos(db, termo, limite=8, user_id=user_id)


def salvar_alimento(db, user_id: int, alimento_id: int | None = None, **campos) -> dict:
    try:
        salvo = alimentos.salvar_alimento(db, user_id, AlimentoIn(**campos), alimento_id)
    except ValidationError as e:
        campo = ".".join(str(x) for x in e.errors()[0]["loc"])
        motivo = e.errors()[0]["msg"].removeprefix("Value error, ")
        raise ErroFerramenta(f"alimento recusado: {campo + ': ' if campo else ''}{motivo}") from None
    except alimentos.NomeRepetido as e:
        raise ErroFerramenta(
            f"o aluno já tem um alimento com esse nome (id {e.alimento_id}). Use esse, ou chame de novo com "
            f"alimento_id={e.alimento_id} para corrigir os valores."
        ) from None
    except alimentos.LimiteDeAlimentos:
        raise ErroFerramenta("a lista de alimentos do aluno está cheia: ele precisa apagar algum.") from None
    if salvo is None:
        raise ErroFerramenta(f"o alimento {alimento_id} não é do aluno (os da TACO não mudam).")
    return salvo


def registrar_refeicao(
    db,
    user_id: int,
    nome: str,
    itens: list[dict],
    agora: datetime,
    substitui: int | None = None,
    fuso: str = FUSO_PADRAO,
) -> dict:
    if not nome.strip() or not itens or len(itens) > 30:
        raise ErroFerramenta("Informe um nome e de 1 a 30 itens (alimento_id da TACO e gramas).")
    pares = []
    for item in itens:
        gramas = float(item.get("gramas", 0))
        if not 0 < gramas <= 2000:
            raise ErroFerramenta(f"Gramas inválidas no item {item}: use de 1 a 2000.")
        pares.append((int(item["alimento_id"]), gramas))
    try:
        calculados = itens_da_taco(db, user_id, pares)
    except AlimentoInexistente as e:
        raise ErroFerramenta(
            f"O alimento_id {e.alimento_id} não existe. Use buscar_alimento_taco para achar o id certo."
        ) from None
    totais = {m: sum(i[m] for i in calculados) for m in MACROS}
    try:
        meal_id = gravar_refeicao(
            db,
            user_id,
            hoje(fuso, agora).isoformat(),
            agora.isoformat(),
            nome.strip(),
            calculados,
            totais,
            "taco",
            substitui=substitui,
        )
    except RefeicaoInexistente:
        raise ErroFerramenta(_SEM_REFEICAO.format(id=substitui)) from None
    return {"id": meal_id, **{m: round(v, 1) for m, v in totais.items()}}


_SEM_REFEICAO = (
    "não há refeição #{id} de hoje deste aluno (o coach só mexe nas refeições de hoje; as de outros dias o "
    "aluno apaga na tela). Use saldo_do_dia para ver os ids."
)


def corrigir_refeicao(
    db, user_id: int, meal_id: int, nome: str, itens: list[dict], agora: datetime, fuso: str = FUSO_PADRAO
) -> dict:
    """Troca a refeição de hoje pela versão corrigida numa operação só (se algo falhar, a antiga fica)."""
    return registrar_refeicao(db, user_id, nome, itens, agora, substitui=meal_id, fuso=fuso)


def apagar_refeicao(db, user_id: int, meal_id: int, agora: datetime, fuso: str = FUSO_PADRAO) -> dict:
    apagada = _apagar_refeicao(db, user_id, meal_id, dia=hoje(fuso, agora).isoformat())
    if apagada is None:
        raise ErroFerramenta(_SEM_REFEICAO.format(id=meal_id))
    return {"apagada": apagada}


def registrar_agua(db, user_id: int, ml: int, agora: datetime, fuso: str = FUSO_PADRAO) -> dict:
    if not 1 <= ml <= 2000:
        raise ErroFerramenta("Água: informe de 1 a 2000 ml por registro.")
    id_ = gravar_agua(db, user_id, hoje(fuso, agora).isoformat(), agora.isoformat(), ml)
    return {"id": id_, "ml": ml}


def apagar_agua(db, user_id: int, agua_id: int, agora: datetime, fuso: str = FUSO_PADRAO) -> dict:
    """Desfaz um registro de água de hoje (ex.: o aluno disse "3 copos" e virou 2000 ml)."""
    apagado = _apagar_agua(db, user_id, agua_id, dia=hoje(fuso, agora).isoformat())
    if apagado is None:
        raise ErroFerramenta(
            f"não há registro de água #{agua_id} de hoje. Os de hoje estão em saldo_do_dia (agua)."
        )
    return {"apagado": apagado}


def validar_ajuste_metas(
    db,
    user_id: int,
    kcal: int,
    proteina_g: int | None = None,
    carbo_g: int | None = None,
    gordura_g: int | None = None,
    agora: datetime | None = None,
    fuso: str = FUSO_PADRAO,
) -> Metas:
    """Limites em código: nunca abaixo do piso e déficit de no máximo 25% do gasto diário. O gasto é o real
    (comida × peso) quando há dados para ele; senão, o da fórmula."""
    perfil = _perfil(db, user_id)
    piso = PISO_KCAL[perfil.sexo]
    if kcal < piso:
        raise ErroFerramenta(
            f"{kcal} kcal fica abaixo do piso de segurança ({piso} kcal). Proponha outra meta."
        )
    real = gasto_real.do_usuario(db, user_id, hoje(fuso, agora or datetime.now(UTC)))
    formula = gasto_diario(perfil, *plano_das_metas(db, user_id))
    gasto, qual, diverge = formula, "gasto diário", False
    if real.get("disponivel"):
        # O gasto medido, preso a ±15% da fórmula: registro parcial (o viés mais comum) o subestima, e o lado
        # seguro do limite é um gasto maior. Fora da faixa, o coach é avisado para conferir os registros.
        medido = real["gasto_kcal"]
        gasto = min(max(medido, (1 - DIVERGENCIA_MAXIMA) * formula), (1 + DIVERGENCIA_MAXIMA) * formula)
        diverge = gasto != medido
        qual = "gasto real"
    minimo = round(gasto * (1 - DEFICIT_MAXIMO))
    if kcal < minimo:
        aviso = (
            f" O gasto medido ({real['gasto_kcal']} kcal) diverge muito da fórmula ({round(formula)} kcal): "
            "confira com o aluno se as refeições estão completas."
            if diverge
            else ""
        )
        raise ErroFerramenta(
            f"{kcal} kcal é um déficit maior que 25% do {qual} ({round(gasto)} kcal).{aviso} "
            f"O mínimo é {minimo} kcal. Se um nutricionista prescreveu menos, "
            "o aluno preenche a meta dele no Perfil."
        )
    maximo = round(gasto * 1.25)
    if kcal > maximo:
        raise ErroFerramenta(f"{kcal} kcal passa do máximo razoável ({maximo} kcal, 25% acima do {qual}).")
    for nome, valor, teto in (
        ("proteína", proteina_g, 400),
        ("carboidrato", carbo_g, 900),
        ("gordura", gordura_g, 250),
    ):
        if valor is not None and not 0 <= valor <= teto:
            raise ErroFerramenta(f"{nome} de {valor} g fora da faixa (0 a {teto} g).")
    formula = calcular_metas(perfil.model_copy(update={"meta_profissional_kcal": None}))
    proteina = proteina_g if proteina_g is not None else formula.proteina_g
    gordura = gordura_g if gordura_g is not None else formula.gordura_g
    carbo = carbo_g if carbo_g is not None else round(max((kcal - 4 * proteina - 9 * gordura) / 4, 0))
    total = 4 * proteina + 4 * carbo + 9 * gordura
    if abs(total - kcal) > 0.1 * kcal:
        raise ErroFerramenta(
            f"Os macros somam {total} kcal, longe da meta de {kcal} kcal (tolerância de 10%). Ajuste."
        )
    return Metas(
        kcal=kcal,
        proteina_g=proteina,
        carbo_g=carbo,
        gordura_g=gordura,
        agua_ml=formula.agua_ml,
        origem="coach",
    )


def aplicar_ajuste_metas(
    db,
    user_id: int,
    kcal: int,
    agora: datetime,
    proteina_g: int | None = None,
    carbo_g: int | None = None,
    gordura_g: int | None = None,
    fuso: str = FUSO_PADRAO,
) -> dict:
    metas = validar_ajuste_metas(db, user_id, kcal, proteina_g, carbo_g, gordura_g, agora=agora, fuso=fuso)
    db.execute(
        "UPDATE goals SET kcal = ?, proteina_g = ?, carbo_g = ?, gordura_g = ?, origem = 'coach', "
        "ajustada_em = ? WHERE user_id = ?",
        (metas.kcal, metas.proteina_g, metas.carbo_g, metas.gordura_g, agora.isoformat(), user_id),
    )
    return metas.model_dump()


def lembrar(db, user_id: int, tipo: str, texto: str) -> dict:
    try:
        texto = memorias._validar_texto(texto)
    except ValueError as e:
        raise ErroFerramenta(str(e)) from None
    try:
        memoria, criada = memorias.criar(db, user_id, tipo, texto, "coach")
    except memorias.LimiteDeMemorias as e:
        raise ErroFerramenta(
            f"o aluno já tem {memorias.LIMITES[e.tipo]} memórias desse tipo. "
            "Peça para ele revisar a lista na tela Perfil."
        ) from None
    return {"lembrado": memoria.model_dump(), "ja_existia": not criada}


def esquecer_gosto(db, user_id: int, id_: int) -> dict:
    memoria = memorias.apagar(db, user_id, id_, so_gostos=True)
    if memoria is not None:
        return {"esquecido": memoria.model_dump()}
    if memorias._ler(db, user_id, id_) is not None:
        raise ErroFerramenta(
            "restrições e condições físicas só o próprio aluno remove, na tela Perfil. "
            "Diga isso a ele e continue respeitando a restrição."
        )
    raise ErroFerramenta(f"não existe memória #{id_}. Confira os ids no bloco do aluno.")


# ---------- cardápio ----------


def planejar_semana(db, user_id: int, dados: SemanaIn, agora: datetime, fuso: str) -> dict:
    """A semana com os dias altos e a compensação, sem gravar: é o que o card mostra."""
    try:
        segunda, deltas = semana.planejar(db, user_id, hoje(fuso, agora), dados.proxima, dados.por_dia())
    except semana.SemanaInvalida as e:
        raise ErroFerramenta(f"{e}.") from None
    if deltas == semana.ler_deltas(db, user_id, segunda):
        raise ErroFerramenta("nada muda nessa semana. Confira os dias com o aluno.")
    return semana.resumir(db, user_id, segunda, deltas)


def aplicar_semana(db, user_id: int, dados: SemanaIn, visto: list[dict], agora: datetime, fuso: str) -> dict:
    """Grava só o que o aluno viu no card (`visto`): "a próxima semana" muda de sentido se ele aprova na
    segunda, e a compensação muda se uma refeição entrou no meio."""
    card = planejar_semana(db, user_id, dados, agora, fuso)
    if card["dias"] != visto:
        raise ErroFerramenta("o dia virou ou algo mudou desde a proposta. Proponha de novo.")
    semana.gravar(db, user_id, date.fromisoformat(card["semana"]), [d["delta"] for d in card["dias"]])
    return card


def planejar_ajuste_do_dia(
    db, user_id: int, evento: Evento | None, no_lugar_de: str | None, agora: datetime, fuso: str
) -> dict:
    """As porções do que falta hoje, sem gravar: é o que o card mostra."""
    try:
        return ajuste_dia.planejar(db, user_id, hoje(fuso, agora).isoformat(), evento, no_lugar_de)[0]
    except ajuste_dia.AjusteInvalido as e:
        raise ErroFerramenta(f"{e}.") from None


def aplicar_ajuste_do_dia(
    db, user_id: int, evento: Evento | None, no_lugar_de: str | None, visto: dict, agora: datetime, fuso: str
) -> dict:
    try:
        return ajuste_dia.aplicar(db, user_id, hoje(fuso, agora).isoformat(), evento, no_lugar_de, visto)
    except ajuste_dia.AjusteInvalido as e:
        raise ErroFerramenta(f"{e}.") from None


def ler_cardapio(db, user_id: int, agora: datetime, fuso: str = FUSO_PADRAO) -> dict:
    atual = _cardapio.ativo(db, user_id)
    if atual is None:
        raise ErroFerramenta(
            "o aluno ainda não tem cardápio. Se ele trouxe a dieta de um profissional, use "
            "importar_cardapio; senão, converse sobre refeições e preferências e use propor_cardapio."
        )
    meta, cardapio = atual
    segunda = semana.segunda_da_semana(hoje(fuso, agora))
    return {
        "versao": meta["versao"],
        # profissional: dieta trazida pelo aluno; mudança pedida por ele mantém a origem (sem a trava).
        "origem": meta["origem"],
        "cardapio": cardapio.model_dump(),
        "resumo": _cardapio.resumir(db, cardapio),
        # Dias altos e compensação, por cima do cardápio (None = semana normal).
        **{
            nome: semana.resumir(db, user_id, s, deltas) if any(deltas) else None
            for nome, s in (("semana_ajustada", segunda), ("proxima_semana_ajustada", segunda + timedelta(7)))
            for deltas in [semana.ajuste(db, user_id, s)]
        },
    }


def _mais_perto(erro: str, antes: list[dict], depois: list[dict], metas: Metas) -> bool:
    """O dia do `erro` já existia e não ficou mais longe da meta: o que começou à mão melhora aos poucos."""
    dia = next(b for b in depois if erro.startswith(f"dia {b['nome']}:"))
    era = next((b for b in antes if b["nome"] == dia["nome"]), None)
    if era is None:
        return False
    if "proteína" in erro:
        return dia["proteina_g"] >= era["proteina_g"]
    return abs(dia["kcal"] - metas.kcal) <= abs(era["kcal"] - metas.kcal)


def validar_cardapio(
    db,
    user_id: int,
    cardapio: _cardapio.CardapioIn,
    versao_base: int | None = None,
    origem: str | None = None,
    atualiza_meta: bool = False,
) -> dict:
    """Confere contra a meta atual, as restrições do aluno e a versão de partida; devolve o que o card mostra.

    Mesma regra do plano: se outro cardápio foi aprovado depois que o coach leu, aplicar este desfaria aquele.
    """
    _perfil(db, user_id)
    atual = _cardapio.ativo(db, user_id)
    versao_ativa = atual[0]["versao"] if atual else None
    if origem is None:
        # Mudança pedida pelo aluno numa dieta do profissional continua sendo dela: sem a trava de meta.
        origem = "profissional" if atual and atual[0]["origem"] == "profissional" else "coach"
    if versao_ativa != versao_base:
        raise ErroFerramenta(
            f"o cardápio mudou desde que esta proposta foi montada (agora é a versão {versao_ativa}). Nada "
            "foi gravado: leia o cardápio de novo (ler_cardapio) e proponha a partir dele."
        )
    metas = ler_metas(db, user_id)
    restricoes = [m.texto for m in memorias.listar(db, user_id) if m.tipo == "restricao"]
    try:
        resumo, erros, contrarias = _cardapio.problemas(
            db, cardapio, metas.kcal, metas.proteina_g, restricoes, user_id
        )
    except _cardapio.AlimentosInexistentes as e:
        raise ErroFerramenta(
            f"alimento_id que não existe na TACO: {', '.join(map(str, e.ids))}. Use buscar_alimento_taco."
        ) from None
    # Dieta de profissional vale como foi prescrita: sem a trava de meta, e restrição vira aviso no card (a
    # prescrição pode ter motivo; o aluno vê antes de aprovar). Do coach, as duas coisas barram.
    # Número "declarado" só vem de uma prescrição: no cardápio do coach, ele driblaria a trava de meta.
    declarados = [
        r.nome
        for m in cardapio.modelos
        for r in m.refeicoes
        if r.declarado is not None or any(a.declarado is not None for a in r.alternativas)
    ]
    if origem == "coach" and declarados:
        raise ErroFerramenta(
            "`declarado` só vale para a dieta trazida pelo aluno (importar_cardapio). No cardápio que você "
            f"monta, as calorias vêm da TACO: tire o declarado de {', '.join(sorted(set(declarados)))}."
        )
    # Como no plano de treino: barra só o que a mudança piora. O que o cardápio ativo já trazia (o aluno pode
    # ter mudado um dia à mão) vira aviso.
    ja_tinha: list[str] = []
    if origem == "coach" and atual is not None:
        antes = _cardapio.problemas(db, atual[1], metas.kcal, metas.proteina_g, restricoes, user_id)
        ja_tinha = [e for e in erros if _mais_perto(e, antes[0], resumo, metas)]
        ja_tinha += [c for c in contrarias if c in antes[2]]
    novos = [e for e in erros + contrarias if e not in ja_tinha]
    if origem == "coach" and novos:
        raise ErroFerramenta("o cardápio não passa nas regras: " + " | ".join(novos))
    card = {
        "modelos": resumo,
        "meta": {"kcal": round(metas.kcal), "proteina_g": round(metas.proteina_g)},
        "origem": origem,
        "avisos": ja_tinha,
        "meta_nova": None,
    }
    if origem == "profissional":
        card["avisos"] = contrarias + _cardapio.divergencias(db, cardapio)
    if origem == "profissional" and atualiza_meta:
        # A dieta importada vira a meta do app (como se o aluno preenchesse "meta do nutricionista"). Só na
        # importação: com as kcal declaradas quando a dieta traz, e pela TACO no que faltar.
        nova = _cardapio.media_do_dia(resumo)
        if not META_PROFISSIONAL_KCAL[0] <= nova["kcal"] <= META_PROFISSIONAL_KCAL[1]:
            card["avisos"].append(
                f"A meta do app não muda: {nova['kcal']} kcal por dia fica fora da faixa aceita "
                f"({META_PROFISSIONAL_KCAL[0]}–{META_PROFISSIONAL_KCAL[1]} kcal)."
            )
        else:
            card["meta_nova"] = nova
            # Sem as kcal escritas, a conta é pela TACO: o aluno confere o número no card antes de aprovar.
            if not all(r.declarado is not None for m in cardapio.modelos for r in m.refeicoes):
                card["avisos"].append(
                    "A dieta não traz as calorias de todas as refeições: a meta foi calculada pelos "
                    "alimentos (tabela TACO). Confira se bate com a da nutricionista."
                )
    return card


def avaliar_pratos(db, user_id: int, agora: datetime, pratos: list, fuso: str = FUSO_PADRAO) -> dict:
    """Opções de um restaurante, já decompostas pelo coach em alimentos da TACO: calcula cada prato e
    compara com o que falta no dia. Não registra nada."""
    if not 1 <= len(pratos) <= 10:
        raise ErroFerramenta("mande de 1 a 10 pratos para comparar.")
    saldo = saldo_do_dia(db, user_id, agora, fuso)
    faltam = {m: round(saldo["faltam"][m]) for m in ("kcal", "proteina_g")}
    avaliados = []
    for prato in pratos:
        # Os mesmos limites do registro de refeição: uma estimativa absurda não pode "caber" no dia.
        if not 1 <= len(prato.nome.strip()) <= 120:
            raise ErroFerramenta("cada prato precisa de um nome de até 120 caracteres.")
        if not 1 <= len(prato.itens) <= 30:
            raise ErroFerramenta(f"o prato '{prato.nome}' precisa de 1 a 30 alimentos.")
        if any(not 0 < i.gramas <= 2000 for i in prato.itens):
            raise ErroFerramenta(f"no prato '{prato.nome}', cada alimento precisa ter entre 1 e 2000 g.")
        try:
            itens = itens_da_taco(db, user_id, [(i.alimento_id, i.gramas) for i in prato.itens])
        except AlimentoInexistente as e:
            raise ErroFerramenta(
                f"alimento_id {e.args[0]} não existe na TACO (prato '{prato.nome}'). "
                "Use buscar_alimento_taco."
            ) from None
        brutos = {m: sum(i[m] for i in itens) for m in MACROS}
        totais = {m: round(v) for m, v in brutos.items()}
        avaliados.append(
            {
                "nome": prato.nome,
                **totais,
                "itens": [f"{i['nome']} · {i['gramas']:g} g" for i in itens],
                "cabe": totais["kcal"] <= faltam["kcal"],
                "proteina_por_100_kcal": round(100 * brutos["proteina_g"] / brutos["kcal"], 1)
                if brutos["kcal"]
                else 0,
            }
        )
    return {"faltam": faltam, "pratos": avaliados}


def ler_lista_compras(db, user_id: int, agora: datetime, fuso: str = FUSO_PADRAO) -> dict:
    lista = compras.montar(db, user_id, semana.segunda_da_semana(hoje(fuso, agora)))
    if lista is None:
        raise ErroFerramenta("o aluno ainda não tem cardápio, então não há lista de compras.")
    return lista


def aplicar_cardapio(
    db,
    user_id: int,
    cardapio: _cardapio.CardapioIn,
    versao_base: int | None = None,
    origem: str | None = None,
    atualiza_meta: bool = False,
) -> dict:
    # Meta ou restrições podem ter mudado até aprovar.
    card = validar_cardapio(db, user_id, cardapio, versao_base, origem, atualiza_meta)
    try:
        versao = _cardapio.gravar(db, user_id, cardapio, versao_base, card["origem"])
    except _cardapio.VersaoMudou as e:
        raise ErroFerramenta(
            f"o cardápio mudou enquanto esperava a aprovação (agora é a versão {e.ativa}). Nada foi gravado: "
            "leia o cardápio de novo (ler_cardapio) e proponha a partir dele."
        ) from None
    # Depois do cardápio: se a versão tivesse mudado, a meta não pode ter sido trocada sozinha.
    if card["meta_nova"] is not None:
        nova = card["meta_nova"]
        perfil = _perfil(db, user_id)
        try:
            gravar_perfil(
                db,
                user_id,
                perfil.model_copy(
                    update={
                        "meta_profissional_kcal": nova["kcal"],
                        "meta_profissional_proteina_g": min(nova["proteina_g"], 500),
                        "meta_profissional_carbo_g": min(nova["carbo_g"], 1000),
                        "meta_profissional_gordura_g": min(nova["gordura_g"], 300),
                    }
                ),
            )
        except Exception:
            log.exception("meta da dieta não gravou depois do cardápio")
            return {
                "versao": versao,
                "aviso": "o cardápio foi salvo, mas a meta não foi atualizada (falha ao gravar). Peça ao "
                "aluno para conferir a meta na tela Perfil.",
            }
    return {"versao": versao, "meta": card["meta_nova"]}


# ---------- treino ----------


def _legenda(plano: PlanoIn) -> dict[str, str]:
    return {
        e.exercicio_id: (ex.nome if (ex := por_id(e.exercicio_id)) else e.exercicio_id)
        for d in plano.dias
        for e in d.exercicios
    }


def rascunho_plano(db, user_id: int) -> dict:
    """Plano base em código a partir do perfil, com os pontos que não seguiram a preferência do aluno."""
    plano, pontos = gerar_plano_base(_perfil(db, user_id))
    ativo = plano_ativo(db, user_id)
    return {
        "plano": plano.model_dump(),
        "legenda": _legenda(plano),
        "pontos": pontos,
        # A proposta leva esta versão em versao_base: se o plano mudar antes da aprovação, nada é gravado.
        "versao_atual": ativo[0]["versao"] if ativo else None,
    }


def ler_plano(db, user_id: int, agora: datetime | None = None, fuso: str = FUSO_PADRAO) -> dict:
    ativo = plano_ativo(db, user_id)
    if ativo is None:
        raise ErroFerramenta(
            "o aluno ainda não tem plano de treino. Use rascunho_plano para começar a conversa."
        )
    meta, plano = ativo
    semana = semana_corrida(db, user_id)
    fila = dados_da_fila(db, user_id, plano, hoje(fuso, agora or datetime.now(UTC)), semana)
    perfil = _perfil(db, user_id)
    ciclo = ciclo_mod.ler_ciclo(db, user_id, plano)
    if fila and ciclo and not ciclo["concluido"]:
        do_dia = ciclo_mod.ajustar(plano, perfil, ciclo["semana"])[fila["proximo"]]
        ciclo["proximo_treino"] = [
            {
                "exercicio_id": e.exercicio_id,
                "series_nesta_semana": e.series,
                "tecnica": e.tecnica,
                "reserva": e.rir,
            }
            for e in do_dia
        ]
    return {
        "versao": meta["versao"],
        "plano": plano.model_dump(),
        "legenda": _legenda(plano),
        # O ciclo ajusta as séries na hora do treino; `plano` é a base e não leva esses números.
        "ciclo": ciclo,
        "semana_corrida": semana,
        "avisos": validar_plano(plano, perfil, semana_corrida=semana),
        # Musculação em rodízio: o treino de hoje é o próximo da fila (índice em `dias`), não o dia da semana.
        "fila": fila,
    }


def buscar_exercicio(db, user_id: int, termo: str) -> list[dict]:
    equipamento = _perfil(db, user_id).equipamento
    return [
        {"id": e.id, "nome": e.nome, "grupo": e.grupo}
        for e in buscar_no_catalogo(termo, user_id)
        if equipamento in e.equipamentos
    ][:15]


def validar_exercicios(db, user_id: int, exercicios: list[ExercicioProprioIn]) -> dict:
    """Exercícios que o catálogo não tem: confere e devolve o card."""
    if not 1 <= len(exercicios) <= 10:
        raise ErroFerramenta("proponha de 1 a 10 exercícios por vez.")
    nomes = [normalizar(e.nome) for e in exercicios]
    if len(set(nomes)) < len(nomes):
        raise ErroFerramenta("há um exercício repetido na lista.")
    for e in exercicios:
        try:
            meus_exercicios.conferir(db, user_id, e.nome)
        except meus_exercicios.ExercicioJaExiste as existente:
            raise ErroFerramenta(f"'{e.nome}' já existe: use o id {existente.id}.") from None
    if len(meus_exercicios.meus_exercicios(db, user_id)) + len(exercicios) > meus_exercicios.LIMITE_PROPRIOS:
        raise ErroFerramenta("a lista de exercícios do aluno está cheia: ele precisa apagar algum.")
    return {"exercicios": [e.model_dump() for e in exercicios]}


def criar_exercicios(db, user_id: int, exercicios: list[ExercicioProprioIn]) -> dict:
    validar_exercicios(db, user_id, exercicios)  # algo pode ter mudado até a aprovação
    return {"exercicios": meus_exercicios.salvar_exercicios(db, user_id, exercicios)}


def validar_proposta(
    db, user_id: int, plano: PlanoIn, versao_base: int | None = None, importado: bool = False
) -> dict:
    """Valida contra o perfil e a versão de partida; devolve o que o card mostra: as mudanças (vazio no
    primeiro plano) e a semana proposta em estrutura.

    `versao_base` é a versão que o coach leu ao montar a proposta. Se o plano ativo for outro (o aluno aprovou
    outra proposta no meio), aplicar esta desfaria aquela em silêncio: recusa.
    """
    perfil = _perfil(db, user_id)
    ativo = plano_ativo(db, user_id)
    versao_ativa = ativo[0]["versao"] if ativo else None
    if versao_ativa != versao_base:
        raise ErroFerramenta(
            f"o plano mudou desde que esta proposta foi montada (agora é a versão {versao_ativa}). Nada foi "
            "gravado: leia o plano de novo (ler_plano) e proponha a partir dele."
        )
    anterior = ativo[1] if ativo else None
    # Primeiro plano, ou plano anterior sem corrida (o aluno voltou a correr): o volume de corrida não pode
    # passar de 10% acima do rascunho em código. Sem isso, "sem corrida antes" seria "sem limite agora".
    tinha_corrida = anterior is not None and volume_corrida(anterior, 1) > 0
    referencia = anterior if tinha_corrida else referencia_de_volume(perfil)

    def regras(p: PlanoIn) -> set[str]:
        return {
            e
            for s in range(1, 10)
            for e in validar_plano(p, perfil, anterior=referencia, semana_corrida=s, anterior_pedal=anterior)
        }

    # Estrutura bloqueia sempre: sem o exercício no catálogo, ou com ele duas vezes no dia, o registro das
    # séries e a "última vez" se misturam.
    fora = sorted(
        {e.exercicio_id for d in plano.dias for e in d.exercicios if visivel(e.exercicio_id, user_id) is None}
    )
    repetidos = [
        f"{DIAS[d.dia]}: '{i}' repetido no mesmo dia"
        for d in plano.dias
        for i in sorted(
            {
                e.exercicio_id
                for e in d.exercicios
                if [x.exercicio_id for x in d.exercicios].count(e.exercicio_id) > 1
            }
        )
    ]
    if fora or repetidos:
        partes = (
            [f"exercícios fora do catálogo: {', '.join(fora)} (use buscar_exercicio)"] if fora else []
        ) + repetidos
        raise ErroFerramenta("o plano não passa: " + " | ".join(partes))
    erros = regras(plano)
    if importado:
        # Plano trazido pelo aluno (de um personal, ou o próprio PDF de volta): a prescrição manda, e o que
        # foge das regras do perfil vira aviso no card.
        avisos, erros = sorted(erros), set()
    else:
        # Uma mudança pedida não precisa consertar o que o plano ativo já trazia (ex.: um plano importado
        # fora do perfil): só barra o que ela piora; o resto aparece como aviso.
        ja_tinha = regras(anterior) & erros if anterior is not None else set()
        avisos, erros = sorted(ja_tinha), erros - ja_tinha
    if erros:
        raise ErroFerramenta("a proposta não passa nas regras do plano: " + " | ".join(sorted(erros)))
    mudancas = diferencas(anterior, plano)
    if anterior is not None and not mudancas:
        raise ErroFerramenta("nada muda em relação ao plano atual. Confira o que o aluno pediu.")
    card = {"mudancas": mudancas, "semana": resumo_semana(plano)}
    if avisos:
        card["avisos"] = avisos
    # Com o plano aprovado, o gasto de treino da meta sai dele: o card mostra se a meta muda.
    gravada = ler_metas(db, user_id)
    nova = calcular_metas(perfil, plano, semana_corrida(db, user_id))
    if gravada and gravada.origem == "formula" and nova.kcal != gravada.kcal:
        card["meta_kcal"] = {"antes": gravada.kcal, "depois": nova.kcal}
    if anterior is not None:
        card |= mudancas_por_divisao(anterior, plano)
    return card


def aplicar_plano(
    db, user_id: int, plano: PlanoIn, versao_base: int | None = None, importado: bool = False
) -> dict:
    # Perfil ou plano podem ter mudado até a aprovação: valida de novo.
    validar_proposta(db, user_id, plano, versao_base, importado)
    notas = ["Importado de um documento trazido pelo aluno."] if importado else None
    versao = gravar_plano(db, user_id, plano, "coach", notas)
    metas = recalcular_pela_formula(db, user_id)  # o gasto de treino passa a ser o do plano novo
    return {"versao": versao, "metas": metas.model_dump() if metas else None}


def validar_treino_do_dia(
    db, user_id: int, base_dia: int, nome: str, exercicios: list[ExercicioPlano]
) -> dict:
    """Ajuste só para hoje (mais curto, outro grupamento): confere e devolve o card. O plano não muda.

    `base_dia` é a divisão do plano que este treino é: ao finalizar, a fila anda como se ela tivesse sido
    feita (adiantada, se não era a vez dela).
    """
    perfil = _perfil(db, user_id)
    ativo = plano_ativo(db, user_id)
    if ativo is None:
        raise ErroFerramenta(
            "o aluno ainda não tem plano de treino. Use rascunho_plano para começar a conversa."
        )
    plano = ativo[1]
    if not 0 <= base_dia <= 6 or not plano.dias[base_dia].exercicios:
        raise ErroFerramenta(
            "base_dia precisa ser um dia de musculação do plano (use fila.proximo de ler_plano)."
        )
    if not exercicios:
        raise ErroFerramenta("o treino do dia precisa de pelo menos um exercício.")
    if len(exercicios) > 15:
        raise ErroFerramenta("no máximo 15 exercícios no treino do dia.")
    nome = " ".join(nome.split()) or plano.dias[base_dia].nome
    if len(nome) > 40:
        raise ErroFerramenta("o nome do treino do dia tem no máximo 40 caracteres (ex.: 'Inferior A curto').")
    erros = []
    for e in exercicios:
        ex = visivel(e.exercicio_id, user_id)
        if ex is None:
            erros.append(f"o exercício '{e.exercicio_id}' não existe no catálogo (use buscar_exercicio)")
        elif perfil.equipamento not in ex.equipamentos:
            erros.append(f"{ex.nome} precisa de outro equipamento (o aluno tem {perfil.equipamento})")
    if erros:
        raise ErroFerramenta("o treino do dia não passa: " + " | ".join(erros))
    if db.execute(
        "SELECT 1 FROM sessoes WHERE user_id = ? AND tipo = 'musculacao' AND finalizada_em IS NULL",
        (user_id,),
    ).fetchone():
        raise ErroFerramenta(
            "já há um treino aberto. Peça para o aluno finalizar ou descartar antes (tela Treino)."
        )
    dia = DiaPlano(dia=base_dia, nome=nome, exercicios=exercicios)
    return {
        "nome": nome,
        "base": plano.dias[base_dia].nome,
        "minutos": round(minutos_musculacao(dia)),
        "itens": [
            f"{por_id(e.exercicio_id).nome} · {e.series} × {e.reps_min}–{e.reps_max}{e.tecnicas()}"
            for e in dia.exercicios
        ],
    }


def registrar_musculacao_feita(
    db, user_id: int, agora: datetime, plano_dia: int, data: str | None, series: list | None, fuso: str
) -> dict:
    """Treino que o aluno fez e não registrou. Devolve o registro e a fila já andada."""
    dia_de_hoje = hoje(fuso, agora)
    try:
        dados = SessaoPassadaIn(plano_dia=plano_dia, data=data or dia_de_hoje, series=series or [])
    except ValidationError as e:
        raise ErroFerramenta(f"registro inválido: {e.errors()[0]['msg']}") from None
    try:
        feito = registrar_passada(db, user_id, dados, dia_de_hoje)
    except ErroRegistro as e:
        raise ErroFerramenta(e.mensagem) from None
    plano = plano_ativo(db, user_id)[1]
    return {**feito, "fila": dados_da_fila(db, user_id, plano, dia_de_hoje, semana_corrida(db, user_id))}


def _na_semana(db, user_id: int, dia: DiaPlano) -> list[ExercicioPlano]:
    """As séries são as que o aluno aprovou; do ciclo vem só a reserva pedida nesta semana."""
    semana = ciclo_mod.semana_do_ciclo(db, user_id, plano_ativo(db, user_id)[1])
    return ciclo_mod.com_rir(dia.exercicios, semana) if semana else dia.exercicios


def validar_ciclo(db, user_id: int, semana: int) -> dict:
    """O que o card mostra ao começar (1), mudar de semana (2 a 12) ou encerrar (0) o ciclo."""
    ativo = plano_ativo(db, user_id)
    if ativo is None or not any(d.exercicios for d in ativo[1].dias):
        raise ErroFerramenta("o aluno não tem musculação no plano: monte o plano antes do ciclo.")
    if not 0 <= semana <= ciclo_mod.SEMANAS:
        raise ErroFerramenta("semana vai de 1 a 12 (0 encerra o ciclo).")
    atual = ciclo_mod.ler_ciclo(db, user_id, ativo[1])
    if semana == 0:
        if atual is None:
            raise ErroFerramenta("não há ciclo para encerrar.")
        return {"mudancas": ["O ciclo termina: os treinos voltam às séries do plano."]}
    agora = f"semana {atual['semana']}" if atual and not atual["concluido"] else None
    if agora and atual["semana"] == semana:
        raise ErroFerramenta(f"o ciclo já está na semana {semana}.")
    bloco = f"bloco {(semana - 1) // 4 + 1}, {ciclo_mod.BLOCOS[(semana - 1) // 4]}"
    if ciclo_mod.leve(semana):
        efeito = (
            "Semana leve: de um terço a metade das séries a menos, 3 repetições na reserva e sem técnicas."
        )
    else:
        efeito = "As séries sobem a cada bloco, se couberem no seu tempo, e as semanas 4, 8 e 12 são leves."
    return {
        "mudancas": [
            f"{agora} → semana {semana} ({bloco})"
            if agora
            else f"Ciclo de 12 semanas, a partir da semana {semana} ({bloco})",
            efeito,
            "Cada semana é uma volta completa do rodízio. O plano não muda.",
        ]
    }


def aplicar_ciclo(db, user_id: int, semana: int) -> dict:
    validar_ciclo(db, user_id, semana)
    if semana == 0:
        ciclo_mod.encerrar(db, user_id)
        return {"ciclo": None}
    ciclo_mod.ir_para(db, user_id, semana)
    return {"ciclo": ciclo_mod.ler_ciclo(db, user_id, plano_ativo(db, user_id)[1])}


def aplicar_treino_do_dia(
    db, user_id: int, base_dia: int, nome: str, exercicios: list[ExercicioPlano], agora: datetime, fuso: str
) -> dict:
    # Valida de novo: um treino pode ter sido aberto, ou o plano trocado, entre a proposta e a aprovação.
    card = validar_treino_do_dia(db, user_id, base_dia, nome, exercicios)
    meta = plano_ativo(db, user_id)[0]
    # O coach não sabe onde o aluno está: vale o local do último treino ("última vez" da mesma academia).
    local = db.execute(
        "SELECT local FROM sessoes WHERE user_id = ? AND tipo = 'musculacao' AND local IS NOT NULL "
        "ORDER BY data DESC, id DESC LIMIT 1",
        (user_id,),
    ).fetchone()
    try:
        sessao_id = abrir_sessao(
            db,
            user_id,
            hoje(fuso, agora).isoformat(),
            card["nome"],
            meta["id"],
            base_dia,
            local["local"] if local else None,
            _na_semana(db, user_id, DiaPlano(dia=base_dia, nome=card["nome"], exercicios=exercicios)),
        )
    except SessaoJaAberta:
        raise ErroFerramenta("já há um treino aberto: nada foi criado.") from None
    return {"sessao_id": sessao_id, "aviso": "aberto na tela Treino: CONTINUAR TREINO"}


# ---------- registro de treino ----------


def _registro(
    funcao, modelo, db, user_id: int, agora: datetime, data: str | None, fuso: str = FUSO_PADRAO, **campos
) -> dict:
    dia = hoje(fuso, agora)
    try:
        quando = date.fromisoformat(data) if data else dia
    except ValueError:
        raise ErroFerramenta("registro recusado: a data precisa estar no formato AAAA-MM-DD") from None
    try:
        return funcao(db, user_id, dia, modelo(**campos, data=quando, plano_dia=quando.weekday()))
    except ValidationError as e:
        raise ErroFerramenta(
            "registro recusado: " + "; ".join(_campo_invalido(x) for x in e.errors())
        ) from None
    except aerobico.DataInvalida as e:
        raise ErroFerramenta(f"registro recusado: {e}") from None


LIMITES_REGISTRO = {
    "esforco": "o esforço precisa ser de 1 a 10",
    "duracao_min": "a duração precisa ser de 1 a 300 minutos",
    "distancia_km": "a distância precisa ser maior que 0 e no máximo 100 km",
    "fc_media": "a FC média precisa ser de 40 a 230 bpm",
    "modalidade": "a modalidade precisa ser bicicleta, eliptico, caminhada, escada ou remo",
    "nome": "o nome da atividade precisa ter de 2 a 30 caracteres (ex.: Jiu-jitsu)",
    "intensidade": "a intensidade precisa ser leve, moderada ou intensa",
    "distancia_m": "a distância do teste vai em metros, de 600 a 42195 (ex.: 2400)",
    "tempo_s": "o tempo do teste vai em segundos, de 180 a 21600 (ex.: 12 min = 720)",
}


def _campo_invalido(erro: dict) -> str:
    campo = str(erro["loc"][0]) if erro.get("loc") else ""
    if not campo:  # erro do modelo inteiro (ex.: velocidade impossível): a mensagem já diz o motivo
        return str(erro.get("msg", "valor inválido")).removeprefix("Value error, ")
    return LIMITES_REGISTRO.get(campo, f"{campo} inválido")


def registrar_corrida(
    db,
    user_id: int,
    agora: datetime,
    duracao_min: float,
    esforco: int,
    distancia_km: float | None = None,
    data: str | None = None,
    fuso: str = FUSO_PADRAO,
    fc_media: int | None = None,
) -> dict:
    return _registro(
        aerobico.registrar_corrida,
        aerobico.CorridaIn,
        db,
        user_id,
        agora,
        data,
        fuso=fuso,
        duracao_min=duracao_min,
        esforco=esforco,
        distancia_km=distancia_km,
        fc_media=fc_media,
    )


def registrar_cardio(
    db,
    user_id: int,
    agora: datetime,
    modalidade: str,
    duracao_min: float,
    data: str | None = None,
    fuso: str = FUSO_PADRAO,
) -> dict:
    return _registro(
        aerobico.registrar_cardio,
        aerobico.CardioIn,
        db,
        user_id,
        agora,
        data,
        fuso=fuso,
        modalidade=modalidade,
        duracao_min=duracao_min,
    )


def registrar_atividade(
    db,
    user_id: int,
    agora: datetime,
    nome: str,
    duracao_min: float,
    intensidade: str,
    data: str | None = None,
    fuso: str = FUSO_PADRAO,
) -> dict:
    return _registro(
        aerobico.registrar_atividade,
        aerobico.AtividadeIn,
        db,
        user_id,
        agora,
        data,
        fuso=fuso,
        nome=nome,
        duracao_min=duracao_min,
        intensidade=intensidade,
    )


def registrar_peso(
    db, user_id: int, agora: datetime, peso_kg: float, data: str | None = None, fuso: str = FUSO_PADRAO
) -> dict:
    """Grava a pesagem que o aluno contou e devolve a tendência (atual, variação por semana e se o peso do
    Perfil ficou desatualizado)."""
    _perfil(db, user_id)
    dia = hoje(fuso, agora)
    try:
        quando = date.fromisoformat(data) if data else None
    except ValueError:
        raise ErroFerramenta("pesagem recusada: a data precisa estar no formato AAAA-MM-DD") from None
    try:
        dados = peso.PesoIn(peso_kg=peso_kg, data=quando)
        pesagem = peso.registrar_peso(db, user_id, dia, dados)
    except ValidationError:
        raise ErroFerramenta("o peso precisa ser de 30 a 250 kg") from None
    except ValueError as e:
        raise ErroFerramenta(f"pesagem recusada: {e}") from None
    resumo = peso.ler_pesos(db, user_id, dia)
    resumo.pop("pesagens")
    return {"pesagem": pesagem, "resumo": resumo}


def ler_gasto_real(db, user_id: int, agora: datetime | None = None, fuso: str = FUSO_PADRAO) -> dict:
    return gasto_real.do_usuario(db, user_id, hoje(fuso, agora or datetime.now(UTC)))


def historico_exercicio(db, user_id: int, exercicio_id: str, local: str | None = None) -> dict:
    """As 5 últimas sessões finalizadas com o exercício (do local, se pedido) e a melhor série de sempre."""
    exercicio = visivel(exercicio_id, user_id)
    if exercicio is None:
        raise ErroFerramenta(f"exercício {exercicio_id!r} não existe no catálogo. Use buscar_exercicio.")
    filtro, args = "", [user_id, exercicio_id]
    if local:
        filtro, args = " AND lower(trim(s.local)) = lower(trim(?))", [*args, local]
    sessoes = db.execute(
        "SELECT DISTINCT s.id, s.data, s.local, s.iniciada_em FROM sessoes s "
        "JOIN series x ON x.sessao_id = s.id "
        f"WHERE s.user_id = ? AND x.exercicio_id = ? AND s.finalizada_em IS NOT NULL{filtro} "
        "ORDER BY s.iniciada_em DESC LIMIT 5",
        args,
    ).fetchall()
    melhor = db.execute(
        "SELECT x.carga_kg, x.reps, s.data FROM series x JOIN sessoes s ON s.id = x.sessao_id "
        "WHERE s.user_id = ? AND x.exercicio_id = ? AND s.finalizada_em IS NOT NULL "
        f"AND x.carga_kg IS NOT NULL AND x.tipo != 'aquecimento'{filtro} "
        "ORDER BY x.carga_kg DESC, x.reps DESC LIMIT 1",
        args,
    ).fetchone()
    return {
        "exercicio_id": exercicio_id,
        "nome": exercicio.nome,
        "sessoes": [
            {
                "data": s["data"],
                "local": s["local"],
                "series": [
                    dict(r)
                    for r in db.execute(
                        "SELECT carga_kg, reps, tipo FROM series WHERE sessao_id = ? AND exercicio_id = ? "
                        "ORDER BY ordem_exercicio, ordem",
                        (s["id"], exercicio_id),
                    )
                ],
            }
            for s in sessoes
        ],
        "melhor": dict(melhor) if melhor else None,
    }


def treinos_da_semana(db, user_id: int, agora: datetime, fuso: str = FUSO_PADRAO) -> dict:
    """O que foi feito de segunda a domingo desta semana e a situação da progressão da corrida."""
    dia = hoje(fuso, agora)
    seg = dia - timedelta(days=dia.weekday())
    dom = seg + timedelta(days=6)
    feitos = db.execute(
        "SELECT s.id, s.tipo, s.data, s.nome, s.local, s.duracao_min, s.distancia_km, s.esforco, "
        "s.modalidade, s.intensidade, s.sem_detalhes, COUNT(x.ordem) AS series FROM sessoes s "
        f"LEFT JOIN series x ON x.sessao_id = s.id AND x.{DE_TRABALHO} "
        "WHERE s.user_id = ? AND s.finalizada_em IS NOT NULL AND s.data BETWEEN ? AND ? "
        "GROUP BY s.id ORDER BY s.data, s.id",
        (user_id, seg.isoformat(), dom.isoformat()),
    ).fetchall()
    return {
        "de": seg.isoformat(),
        "ate": dom.isoformat(),
        "feitos": [{k: v for k, v in dict(r).items() if v is not None} for r in feitos],
        "progressao": aerobico.estado_progressao(db, user_id)
        if aerobico.tem_progressao(db, user_id)
        else None,
    }


# ---------- teste de corrida e zonas ----------


def registrar_teste_corrida(
    db,
    user_id: int,
    agora: datetime,
    distancia_m: int,
    tempo_s: int,
    fc_media: int | None = None,
    data: str | None = None,
    fuso: str = FUSO_PADRAO,
) -> dict:
    """Teste que o aluno CONTOU que fez. Devolve as zonas novas."""
    dia = hoje(fuso, agora)
    try:
        dados = zonas_mod.TesteIn(
            distancia_m=distancia_m, tempo_s=tempo_s, fc_media=fc_media, data=data or dia.isoformat()
        )
        zonas_mod.registrar_teste(db, user_id, dados, dia)
    except ValidationError as e:
        raise ErroFerramenta("teste recusado: " + "; ".join(_campo_invalido(x) for x in e.errors())) from None
    except HTTPException as e:
        raise ErroFerramenta(f"teste recusado: {e.detail}") from None
    return zonas_mod.zonas_atuais(db, user_id)


def ler_zonas(db, user_id: int) -> dict:
    atuais = zonas_mod.zonas_atuais(db, user_id)
    if atuais is None:
        raise ErroFerramenta(
            "o aluno ainda não fez o teste. Proponha o de Cooper (o mais longe possível em 12 min, pode "
            "alternar caminhada e corrida; serve a qualquer nível) ou 2,4 km no melhor ritmo, e registre com "
            "registrar_teste_corrida."
        )
    return atuais


# ---------- perfil de treino pela conversa ----------

ROTULOS_TREINO = {
    "modalidade": (
        "Cardio principal",
        {"corrida": "corrida", "cardio": "cardio de apoio", "ciclismo": "ciclismo"},
        "",
    ),
    "nivel": (
        "Experiência com musculação",
        {"iniciante": "iniciante", "intermediario": "intermediário", "avancado": "avançado"},
        "",
    ),
    "dias_semana": ("Dias de musculação por semana", None, ""),
    "minutos_sessao": ("Tempo por sessão de musculação", None, " min"),
    "equipamento": (
        "Onde treina",
        {"academia": "academia", "casa_halteres": "casa com halteres", "peso_corporal": "peso do corpo"},
        "",
    ),
    "nivel_corrida": (
        "Experiência com corrida",
        {"iniciante": "iniciante", "intermediario": "intermediário", "avancado": "avançado"},
        "",
    ),
    "corrida_quando": (
        "Quando correr",
        {
            "automatico": "tanto faz",
            "mesmo_dia": "depois da musculação",
            "dias_separados": "em dias separados",
        },
        "",
    ),
    "corridas_semana": ("Corridas por semana", {0: "não corre"}, ""),
    "minutos_corrida": ("Tempo de corrida", None, " min"),
    "minutos_cardio": ("Cardio leve por dia", None, " min"),
}


def _valor(campo: str, v) -> str:
    _, nomes, unidade = ROTULOS_TREINO[campo]
    if v is None:
        return "não faz" if campo == "minutos_cardio" else "—"
    return (nomes or {}).get(v, f"{v}{unidade}")


def validar_perfil_treino(db, user_id: int, mudancas: dict) -> tuple[PerfilIn, list[str]]:
    """O perfil com o que a conversa descobriu, e as linhas do card ("Dias de musculação por semana: 3 → 5").
    Só os campos do treino; o que não muda não aparece. Nada é gravado aqui."""
    atual = _perfil(db, user_id)
    pedidos = {k: v for k, v in mudancas.items() if k in ROTULOS_TREINO and v is not None}
    # 0 minutos de cardio leve = não faz mais (o campo vazio); o mínimo de 5 é para quem faz.
    if pedidos.get("minutos_cardio") == 0:
        pedidos["minutos_cardio"] = None
    try:
        novo = PerfilIn(**(atual.model_dump() | pedidos | {"treino_conversado": True}))
    except ValidationError as e:
        raise ErroFerramenta(
            "perfil recusado: " + "; ".join(_campo_invalido(x) for x in e.errors())
        ) from None
    # Só com a corrida escolhida (perfil antigo sem modalidade e 0 corridas é quem "não corre", e vale).
    if novo.modalidade == "corrida" and novo.corridas_semana == 0:
        raise ErroFerramenta(
            "corrida como cardio principal e 0 corridas por semana não combinam. Confirme com o aluno: "
            "se ele não vai correr, passe modalidade='cardio'; se vai, diga quantas corridas por semana."
        )

    def linha(c: str) -> str:
        rotulo, novo_valor = ROTULOS_TREINO[c][0], _valor(c, getattr(novo, c))
        # Antes da primeira conversa, o gravado é o padrão do formulário (só a modalidade o aluno escolheu).
        if not atual.treino_conversado and c != "modalidade":
            return f"{rotulo}: {novo_valor}"
        return f"{rotulo}: {_valor(c, getattr(atual, c))} → {novo_valor}"

    linhas = [
        linha(c)
        for c in ROTULOS_TREINO
        if getattr(atual, c) != getattr(novo, c)
        or (not atual.treino_conversado and c in pedidos and c != "modalidade")
    ]
    if not linhas:
        raise ErroFerramenta("nada muda no perfil de treino. Confira o que o aluno contou.")
    # A meta gravada, não a fórmula: uma meta ajustada pelo coach é sobrescrita ao aprovar, e o card diz isso.
    gravada = ler_metas(db, user_id)
    plano = plano_das_metas(db, user_id)
    antes = gravada.kcal if gravada else calcular_metas(atual, *plano).kcal
    depois = calcular_metas(novo, *plano).kcal
    if antes != depois:
        linhas.append(f"Meta de calorias do dia: {antes:,} → {depois:,} kcal".replace(",", "."))
    return novo, linhas


def aplicar_perfil_treino(db, user_id: int, mudancas: dict) -> dict:
    novo, linhas = validar_perfil_treino(db, user_id, mudancas)  # o perfil pode ter mudado até a aprovação
    metas = gravar_perfil(db, user_id, novo)
    return {"mudancas": linhas, "metas": metas.model_dump()}


# ---------- ciclismo ----------


def registrar_teste_ciclismo(
    db,
    user_id: int,
    agora: datetime,
    potencia_20min_w: int | None = None,
    ftp_w: int | None = None,
    data: str | None = None,
    fuso: str = FUSO_PADRAO,
) -> dict:
    dia = hoje(fuso, agora)
    try:
        dados = ciclismo_mod.TesteCiclismoIn(
            potencia_20min_w=potencia_20min_w, ftp_w=ftp_w, data=data or dia.isoformat()
        )
        return ciclismo_mod.registrar_teste(db, user_id, dados, dia)
    except ValidationError as e:
        raise ErroFerramenta("teste recusado: " + "; ".join(_campo_invalido(x) for x in e.errors())) from None
    except ciclismo_mod.DataNoFuturo as e:
        raise ErroFerramenta(f"teste recusado: {e}") from None


def ler_zonas_ciclismo(db, user_id: int) -> dict:
    return ciclismo_mod.zonas_atuais(db, user_id)


# ---------- suplementos ----------


def _suplemento(funcao, *args):
    try:
        return funcao(*args)
    except suplementos_mod.ErroSuplemento as e:
        raise ErroFerramenta(f"suplemento recusado: {e.mensagem}") from None


def ler_suplementos(db, user_id: int, agora: datetime, fuso: str = FUSO_PADRAO) -> dict:
    return {
        "suplementos": suplementos_mod.listar(db, user_id),
        "hoje": suplementos_mod.doses_do_dia(db, user_id, hoje(fuso, agora).isoformat()),
    }


def salvar_suplemento(db, user_id: int, agora: datetime, dados: dict, id_: int | None = None) -> dict:
    try:
        entrada = suplementos_mod.SuplementoIn(**dados)
    except ValidationError as e:
        motivos = "; ".join(str(x.get("msg", "")).removeprefix("Value error, ") for x in e.errors())
        raise ErroFerramenta(f"suplemento recusado: {motivos}") from None
    return _suplemento(suplementos_mod.salvar, db, user_id, entrada, agora.isoformat(), id_)


def remover_suplemento(db, user_id: int, id_: int) -> dict:
    _suplemento(suplementos_mod.remover, db, user_id, id_)
    return {"removido": id_}


def marcar_suplemento_tomado(
    db, user_id: int, agora: datetime, id_: int, horario: str, fuso: str = FUSO_PADRAO
) -> dict:
    dia = hoje(fuso, agora).isoformat()
    return _suplemento(suplementos_mod.marcar_tomado, db, user_id, id_, horario, dia, agora.isoformat())
