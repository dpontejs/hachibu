"""Perfil do aluno e metas diárias por fórmula fixa, sem LLM (previsíveis e testáveis)."""

from typing import Literal

from pydantic import BaseModel, Field

FATOR_OBJETIVO = {"perder": 0.80, "manter": 1.00, "ganhar": 1.10}
PROTEINA_G_POR_KG = {"perder": 2.2, "manter": 1.8, "ganhar": 2.0}
GORDURA_G_POR_KG = 0.8
AGUA_ML_POR_KG = 35
PISO_KCAL = {"M": 1500, "F": 1200}

# Fator do dia a dia, fora do treino (gasto/taxa basal). FAO/OMS/ONU 2001, cap. 5: o estilo de vida
# sedentário vai de 1,40 a 1,69 (escritório ≈ 1,53). Usamos o piso de cada faixa: o treino entra à parte.
FATOR_DIA_A_DIA = {"sentado": 1.4, "em_pe": 1.6, "fisico": 1.8}
# METs do 2024 Adult Compendium of Physical Activities.
MET_MUSCULACAO = 3.5  # 02054: vários exercícios, 8-15 repetições (o descanso entre séries pesa)
MET_CORRIDA = {"iniciante": 6.0, "intermediario": 8.5, "avancado": 9.3}  # 12010, 12030, 12050
MET_CARDIO_LEVE = 4.0  # 01214: bicicleta ergométrica, 50 W, leve
# Plano aprovado. shortcut: METs aproximados por faixa do Compendium (bicicleta 4,0–11; esportes 3–10), sem
# o aparelho nem a modalidade exata; refinar se o gasto real (Progresso) divergir muito da fórmula.
MET_CARDIO = {"leve": MET_CARDIO_LEVE, "moderada": 5.5}
MET_PEDAL = {"base": 5.5, "longo": 5.5, "ritmo": 7.0, "intervalado": 8.5}
MET_ATIVIDADE = {"leve": 3.0, "moderada": 5.0, "intensa": 8.0}
# Sem preferências de corrida, o mesmo padrão do rascunho do plano: 3 corridas de iniciante.
CORRIDAS_PADRAO = 3
MINUTOS_CORRIDA_PADRAO = 30


class PerfilIn(BaseModel):
    sexo: Literal["M", "F"]
    idade: int = Field(ge=14, le=90)
    altura_cm: float = Field(ge=120, le=230)
    peso_kg: float = Field(ge=30, le=250)
    objetivo: Literal["perder", "manter", "ganhar"]
    # Do treino: vêm da conversa com o coach (ajustar_perfil_treino). Até lá, um padrão seguro de iniciante.
    nivel: Literal["iniciante", "intermediario", "avancado"] = "iniciante"
    dias_semana: int = Field(default=3, ge=1, le=7)
    minutos_sessao: int = Field(default=60, ge=15, le=180)
    equipamento: Literal["academia", "casa_halteres", "peso_corporal"] = "academia"
    # Fora do treino: define o fator do dia a dia (o treino é somado à parte).
    atividade_diaria: Literal["sentado", "em_pe", "fisico"]
    # Opcionais. condicoes_saude é dado sensível: nunca vai para logs.
    percentual_gordura: float | None = Field(default=None, ge=3, le=60)
    cintura_cm: float | None = Field(default=None, ge=40, le=200)
    condicoes_saude: str | None = Field(default=None, max_length=500)
    # Meta prescrita por nutricionista: quando existe, substitui a fórmula (quem examinou sabe mais).
    meta_profissional_kcal: int | None = Field(default=None, ge=1000, le=5000)
    meta_profissional_proteina_g: int | None = Field(default=None, ge=0, le=500)
    meta_profissional_carbo_g: int | None = Field(default=None, ge=0, le=1000)
    meta_profissional_gordura_g: int | None = Field(default=None, ge=0, le=300)
    # Corrida (opcionais): o nível pode ser diferente do da musculação. Vazio = iniciante, automático, 3.
    nivel_corrida: Literal["iniciante", "intermediario", "avancado"] | None = None
    corrida_quando: Literal["automatico", "mesmo_dia", "dias_separados"] | None = None
    corridas_semana: int | None = Field(default=None, ge=0, le=7)  # 0 = não corre
    # Tempo da corrida, separado do da musculação (minutos_sessao): um não desconta do outro.
    minutos_corrida: int | None = Field(default=None, ge=10, le=240)
    # Cardio de baixa intensidade (bicicleta, elíptico…), separado da corrida e da musculação.
    minutos_cardio: int | None = Field(default=None, ge=5, le=120)
    # FC para as zonas de corrida (Karvonen). Sem a máxima, estima por Tanaka (208 − 0,7 × idade).
    fc_max: int | None = Field(default=None, ge=120, le=230)
    fc_repouso: int | None = Field(default=None, ge=30, le=110)
    # Modalidade do cardio escolhida no cadastro; vazio = deduzida (corridas_semana 0 = cardio de apoio).
    modalidade: Literal["corrida", "cardio", "ciclismo"] | None = None
    # O coach já conversou sobre o treino (nível, dias, tempo, equipamento, preferências)?
    treino_conversado: bool = False


class Metas(BaseModel):
    kcal: int
    proteina_g: int
    carbo_g: int
    gordura_g: int
    agua_ml: int
    origem: Literal["formula", "profissional", "coach"] = "formula"


class Diagnostico(BaseModel):
    tmb: int
    formula: Literal["mifflin-st-jeor", "katch-mcardle"]
    # Fator do dia a dia (fora do treino) e gasto médio dos treinos por dia, somados no gasto diário.
    fator_atividade: float
    gasto_treinos: int
    gasto_diario: int
    # Diferença em kcal entre a meta e o gasto diário: negativo é déficit, positivo é superávit.
    ajuste_objetivo: int
    relacao_cintura_altura: float | None
    alerta_cintura: bool
    abaixo_do_piso: bool
    metas: Metas


def taxa_metabolica_basal(p: PerfilIn) -> float:
    if p.percentual_gordura is not None:
        # Katch-McArdle: usa a massa magra, mais precisa quando a composição corporal é conhecida.
        massa_magra = p.peso_kg * (1 - p.percentual_gordura / 100)
        return 370 + 21.6 * massa_magra
    # Mifflin-St Jeor.
    return 10 * p.peso_kg + 6.25 * p.altura_cm - 5 * p.idade + (5 if p.sexo == "M" else -161)


def _kcal_por_semana(met: float, peso_kg: float, minutos: float) -> float:
    # MET líquido (MET − 1): o repouso já está na taxa basal × fator do dia a dia.
    return (met - 1) * peso_kg * minutos / 60


def corridas_pedidas(p: PerfilIn) -> int:
    """Corridas por semana: as que o aluno disse; sem resposta, nenhuma para o cardio de apoio e o padrão
    (3) para quem escolheu corrida (ou perfil antigo, sem modalidade)."""
    if p.corridas_semana is not None:
        return p.corridas_semana
    return 0 if p.modalidade in ("cardio", "ciclismo") else CORRIDAS_PADRAO


def gasto_treinos(p: PerfilIn, plano=None, semana_corrida: int = 1) -> float:
    """Gasto médio por dia com treino: pelo plano aprovado, se houver (`PlanoIn`); senão, pelo perfil."""
    if plano is not None:
        return _gasto_do_plano(p, plano, semana_corrida)
    semana = _kcal_por_semana(MET_MUSCULACAO, p.peso_kg, p.dias_semana * p.minutos_sessao)
    corridas = corridas_pedidas(p)
    if corridas:
        met = MET_CORRIDA[p.nivel_corrida or "iniciante"]
        semana += _kcal_por_semana(met, p.peso_kg, corridas * (p.minutos_corrida or MINUTOS_CORRIDA_PADRAO))
    if p.minutos_cardio:
        # Aproximação do rascunho do plano: cardio leve nos dias sem corrida (pelas corridas pedidas).
        semana += _kcal_por_semana(MET_CARDIO_LEVE, p.peso_kg, (7 - min(corridas, 7)) * p.minutos_cardio)
    return semana / 7


def _gasto_do_plano(p: PerfilIn, plano, semana_corrida: int) -> float:
    """A semana do plano: musculação pelos minutos do perfil, e cada aeróbico e atividade pela duração."""
    from hachibu.treino.validador import corrida_efetiva  # o treino importa as metas: aqui, sob demanda

    met = MET_CORRIDA[p.nivel_corrida or "iniciante"]
    semana = 0.0
    for d in plano.dias:
        if d.exercicios:
            semana += _kcal_por_semana(MET_MUSCULACAO, p.peso_kg, p.minutos_sessao)
        if c := corrida_efetiva(d.corrida, semana_corrida):
            semana += _kcal_por_semana(met, p.peso_kg, c.duracao_min)
        if d.pedal:
            semana += _kcal_por_semana(MET_PEDAL[d.pedal.tipo], p.peso_kg, d.pedal.duracao_min)
        if d.cardio:
            semana += _kcal_por_semana(MET_CARDIO[d.cardio.intensidade], p.peso_kg, d.cardio.duracao_min)
        if d.atividade:
            semana += _kcal_por_semana(
                MET_ATIVIDADE[d.atividade.intensidade], p.peso_kg, d.atividade.duracao_min
            )
    return semana / 7


def gasto_diario(p: PerfilIn, plano=None, semana_corrida: int = 1) -> float:
    return taxa_metabolica_basal(p) * FATOR_DIA_A_DIA[p.atividade_diaria] + gasto_treinos(
        p, plano, semana_corrida
    )


def calcular_metas(p: PerfilIn, plano=None, semana_corrida: int = 1) -> Metas:
    proteina = PROTEINA_G_POR_KG[p.objetivo] * p.peso_kg
    gordura = GORDURA_G_POR_KG * p.peso_kg
    agua = round(AGUA_ML_POR_KG * p.peso_kg)
    if p.meta_profissional_kcal is not None:
        kcal = p.meta_profissional_kcal
        proteina = p.meta_profissional_proteina_g if p.meta_profissional_proteina_g is not None else proteina
        gordura = p.meta_profissional_gordura_g if p.meta_profissional_gordura_g is not None else gordura
        carbo = p.meta_profissional_carbo_g
        if carbo is None:
            carbo = max((kcal - 4 * proteina - 9 * gordura) / 4, 0)
        origem = "profissional"
    else:
        kcal = max(gasto_diario(p, plano, semana_corrida) * FATOR_OBJETIVO[p.objetivo], PISO_KCAL[p.sexo])
        carbo = max((kcal - 4 * proteina - 9 * gordura) / 4, 0)
        origem = "formula"
    return Metas(
        kcal=round(kcal),
        proteina_g=round(proteina),
        carbo_g=round(carbo),
        gordura_g=round(gordura),
        agua_ml=agua,
        origem=origem,
    )


def diagnostico(p: PerfilIn, plano=None, semana_corrida: int = 1) -> Diagnostico:
    metas = calcular_metas(p, plano, semana_corrida)
    gasto = round(gasto_diario(p, plano, semana_corrida))
    rca = round(p.cintura_cm / p.altura_cm, 2) if p.cintura_cm else None
    return Diagnostico(
        tmb=round(taxa_metabolica_basal(p)),
        formula="katch-mcardle" if p.percentual_gordura is not None else "mifflin-st-jeor",
        fator_atividade=FATOR_DIA_A_DIA[p.atividade_diaria],
        gasto_treinos=round(gasto_treinos(p, plano, semana_corrida)),
        gasto_diario=gasto,
        ajuste_objetivo=metas.kcal - gasto,
        relacao_cintura_altura=rca,
        # Cintura/altura >= 0,5 é um marcador conhecido de gordura abdominal.
        alerta_cintura=rca is not None and rca >= 0.5,
        abaixo_do_piso=metas.kcal < PISO_KCAL[p.sexo],
        metas=metas,
    )
