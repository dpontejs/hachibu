"""Catálogo de exercícios: o plano e o histórico apontam para um id estável.

Sem o catálogo, o mesmo exercício apareceria com nomes diferentes ("supino reto", "supino com barra") e a
"última carga" se partiria em duas.
"""

import unicodedata
from dataclasses import dataclass

ACADEMIA = ("academia",)
HALTERES = ("academia", "casa_halteres")
CORPO = ("academia", "casa_halteres", "peso_corporal")
PERNAS = {"quadriceps", "posterior", "gluteos", "panturrilha"}


@dataclass(frozen=True)
class Exercicio:
    id: str
    nome: str
    grupo: str
    padrao: str
    equipamentos: tuple[str, ...]


def _e(id_: str, nome: str, grupo: str, padrao: str, equipamentos: tuple[str, ...]) -> Exercicio:
    return Exercicio(id_, nome, grupo, padrao, equipamentos)


CATALOGO: list[Exercicio] = [
    # peito
    _e("supino_reto", "Supino reto com barra", "peito", "empurrar_horizontal", ACADEMIA),
    _e("supino_inclinado", "Supino inclinado com barra", "peito", "empurrar_horizontal", ACADEMIA),
    _e("supino_halteres", "Supino reto com halteres", "peito", "empurrar_horizontal", HALTERES),
    _e(
        "supino_inclinado_halteres", "Supino inclinado com halteres", "peito", "empurrar_horizontal", HALTERES
    ),
    _e("crucifixo_halteres", "Crucifixo com halteres", "peito", "isolado", HALTERES),
    _e("crossover", "Crossover na polia", "peito", "isolado", ACADEMIA),
    _e("supino_maquina", "Supino na máquina", "peito", "empurrar_horizontal", ACADEMIA),
    _e("flexao", "Flexão de braços", "peito", "empurrar_horizontal", CORPO),
    _e("flexao_declinada", "Flexão com pés elevados", "peito", "empurrar_horizontal", CORPO),
    _e("supino_declinado", "Supino declinado com barra", "peito", "empurrar_horizontal", ACADEMIA),
    _e("supino_smith", "Supino reto no Smith", "peito", "empurrar_horizontal", ACADEMIA),
    _e("supino_inclinado_smith", "Supino inclinado no Smith", "peito", "empurrar_horizontal", ACADEMIA),
    _e("supino_inclinado_maquina", "Supino inclinado na máquina", "peito", "empurrar_horizontal", ACADEMIA),
    _e("crucifixo_maquina", "Crucifixo na máquina (peck deck)", "peito", "isolado", ACADEMIA),
    _e("crucifixo_inclinado_halteres", "Crucifixo inclinado com halteres", "peito", "isolado", HALTERES),
    _e("crossover_baixo", "Crossover na polia de baixo para cima", "peito", "isolado", ACADEMIA),
    # costas
    _e("puxada_frente", "Puxada na frente (polia)", "costas", "puxar_vertical", ACADEMIA),
    _e("remada_baixa", "Remada baixa na polia", "costas", "puxar_horizontal", ACADEMIA),
    _e("remada_curvada", "Remada curvada com barra", "costas", "puxar_horizontal", ACADEMIA),
    _e("remada_unilateral", "Remada unilateral com halter", "costas", "puxar_horizontal", HALTERES),
    _e("pullover_halter", "Pullover com halter", "costas", "puxar_vertical", HALTERES),
    _e("barra_fixa", "Barra fixa", "costas", "puxar_vertical", CORPO),
    _e("remada_invertida", "Remada invertida", "costas", "puxar_horizontal", CORPO),
    _e("puxada_triangulo", "Puxada com triângulo (polia)", "costas", "puxar_vertical", ACADEMIA),
    _e("puxada_supinada", "Puxada supinada (polia)", "costas", "puxar_vertical", ACADEMIA),
    _e("puxada_maquina", "Puxada na máquina (articulada)", "costas", "puxar_vertical", ACADEMIA),
    _e("barra_graviton", "Barra fixa no graviton (assistida)", "costas", "puxar_vertical", ACADEMIA),
    _e("barra_supinada", "Barra fixa supinada", "costas", "puxar_vertical", CORPO),
    _e("pulldown_polia", "Pulldown na polia (braços estendidos)", "costas", "puxar_vertical", ACADEMIA),
    _e("remada_maquina", "Remada na máquina (articulada)", "costas", "puxar_horizontal", ACADEMIA),
    _e("remada_cavalinho", "Remada cavalinho (barra T)", "costas", "puxar_horizontal", ACADEMIA),
    _e("remada_curvada_halteres", "Remada curvada com halteres", "costas", "puxar_horizontal", HALTERES),
    _e("remada_smith", "Remada curvada no Smith", "costas", "puxar_horizontal", ACADEMIA),
    _e("encolhimento_barra", "Encolhimento com barra", "costas", "isolado", ACADEMIA),
    _e("encolhimento_halteres", "Encolhimento com halteres", "costas", "isolado", HALTERES),
    _e("superman", "Superman", "costas", "core", CORPO),
    # ombros
    _e("desenvolvimento_barra", "Desenvolvimento com barra", "ombros", "empurrar_vertical", ACADEMIA),
    _e("desenvolvimento_halteres", "Desenvolvimento com halteres", "ombros", "empurrar_vertical", HALTERES),
    _e("elevacao_lateral", "Elevação lateral com halteres", "ombros", "isolado", HALTERES),
    _e("crucifixo_inverso", "Crucifixo inverso com halteres", "ombros", "isolado", HALTERES),
    _e("face_pull", "Face pull na polia", "ombros", "isolado", ACADEMIA),
    _e("flexao_pike", "Flexão pike", "ombros", "empurrar_vertical", CORPO),
    _e("desenvolvimento_maquina", "Desenvolvimento na máquina", "ombros", "empurrar_vertical", ACADEMIA),
    _e("desenvolvimento_smith", "Desenvolvimento no Smith", "ombros", "empurrar_vertical", ACADEMIA),
    _e(
        "desenvolvimento_arnold",
        "Desenvolvimento Arnold com halteres",
        "ombros",
        "empurrar_vertical",
        HALTERES,
    ),
    _e("elevacao_lateral_polia", "Elevação lateral na polia", "ombros", "isolado", ACADEMIA),
    _e("elevacao_lateral_maquina", "Elevação lateral na máquina", "ombros", "isolado", ACADEMIA),
    _e("elevacao_frontal", "Elevação frontal com halteres", "ombros", "isolado", HALTERES),
    _e("elevacao_frontal_barra", "Elevação frontal com barra", "ombros", "isolado", ACADEMIA),
    _e("crucifixo_inverso_maquina", "Crucifixo inverso na máquina (voador)", "ombros", "isolado", ACADEMIA),
    # braços
    _e("rosca_direta", "Rosca direta com barra", "biceps", "isolado", ACADEMIA),
    _e("rosca_halteres", "Rosca alternada com halteres", "biceps", "isolado", HALTERES),
    _e("rosca_martelo", "Rosca martelo", "biceps", "isolado", HALTERES),
    _e("rosca_barra_w", "Rosca com barra W", "biceps", "isolado", ACADEMIA),
    _e("rosca_scott", "Rosca Scott com barra W", "biceps", "isolado", ACADEMIA),
    _e("rosca_scott_maquina", "Rosca Scott na máquina", "biceps", "isolado", ACADEMIA),
    _e("rosca_polia", "Rosca direta na polia", "biceps", "isolado", ACADEMIA),
    _e("rosca_martelo_corda", "Rosca martelo na polia com corda", "biceps", "isolado", ACADEMIA),
    _e("rosca_concentrada", "Rosca concentrada com halter", "biceps", "isolado", HALTERES),
    _e("rosca_inclinada", "Rosca no banco inclinado com halteres", "biceps", "isolado", HALTERES),
    _e("triceps_corda", "Tríceps na polia com corda", "triceps", "isolado", ACADEMIA),
    _e("triceps_testa", "Tríceps testa com halteres", "triceps", "isolado", HALTERES),
    _e("triceps_frances", "Tríceps francês com halter", "triceps", "isolado", HALTERES),
    _e("mergulho_banco", "Mergulho no banco", "triceps", "empurrar_vertical", CORPO),
    _e("flexao_diamante", "Flexão diamante", "triceps", "empurrar_horizontal", CORPO),
    _e("triceps_barra", "Tríceps na polia com barra", "triceps", "isolado", ACADEMIA),
    _e("triceps_testa_barra", "Tríceps testa com barra W", "triceps", "isolado", ACADEMIA),
    _e("triceps_frances_polia", "Tríceps francês na polia com corda", "triceps", "isolado", ACADEMIA),
    _e("triceps_coice", "Tríceps coice com halter", "triceps", "isolado", HALTERES),
    _e("triceps_maquina", "Tríceps na máquina", "triceps", "isolado", ACADEMIA),
    _e("supino_fechado", "Supino fechado com barra", "triceps", "empurrar_horizontal", ACADEMIA),
    _e("mergulho_paralelas", "Mergulho nas paralelas", "triceps", "empurrar_vertical", ACADEMIA),
    # quadríceps
    _e("agachamento_livre", "Agachamento livre com barra", "quadriceps", "agachar", ACADEMIA),
    _e("agachamento_goblet", "Agachamento goblet", "quadriceps", "agachar", HALTERES),
    _e("agachamento_corporal", "Agachamento livre (peso do corpo)", "quadriceps", "agachar", CORPO),
    _e("leg_press", "Leg press", "quadriceps", "agachar", ACADEMIA),
    _e("cadeira_extensora", "Cadeira extensora", "quadriceps", "isolado", ACADEMIA),
    _e("afundo_halteres", "Afundo com halteres", "quadriceps", "afundo", HALTERES),
    _e("afundo", "Afundo (peso do corpo)", "quadriceps", "afundo", CORPO),
    _e("bulgaro_halteres", "Agachamento búlgaro com halteres", "quadriceps", "afundo", HALTERES),
    _e("bulgaro", "Agachamento búlgaro (peso do corpo)", "quadriceps", "afundo", CORPO),
    _e("agachamento_smith", "Agachamento no Smith", "quadriceps", "agachar", ACADEMIA),
    _e("agachamento_hack", "Agachamento hack (máquina)", "quadriceps", "agachar", ACADEMIA),
    _e("agachamento_frontal", "Agachamento frontal com barra", "quadriceps", "agachar", ACADEMIA),
    _e("agachamento_sumo_halter", "Agachamento sumô com halter", "quadriceps", "agachar", HALTERES),
    _e("afundo_barra", "Afundo com barra", "quadriceps", "afundo", ACADEMIA),
    _e("afundo_smith", "Afundo no Smith", "quadriceps", "afundo", ACADEMIA),
    _e("passada_halteres", "Passada (avanço) com halteres", "quadriceps", "afundo", HALTERES),
    _e("subida_banco", "Subida no banco com halteres", "quadriceps", "afundo", HALTERES),
    # posterior
    _e("stiff_barra", "Stiff com barra", "posterior", "dobrar_quadril", ACADEMIA),
    _e("stiff_halteres", "Stiff com halteres", "posterior", "dobrar_quadril", HALTERES),
    _e("levantamento_terra", "Levantamento terra", "posterior", "dobrar_quadril", ACADEMIA),
    _e("mesa_flexora", "Mesa flexora", "posterior", "isolado", ACADEMIA),
    _e("stiff_unilateral", "Stiff unilateral (peso do corpo)", "posterior", "dobrar_quadril", CORPO),
    _e("flexao_nordica", "Flexão nórdica", "posterior", "isolado", CORPO),
    _e("cadeira_flexora", "Cadeira flexora", "posterior", "isolado", ACADEMIA),
    _e("flexora_em_pe", "Flexora em pé na máquina", "posterior", "isolado", ACADEMIA),
    _e("stiff_smith", "Stiff no Smith", "posterior", "dobrar_quadril", ACADEMIA),
    _e("terra_sumo", "Levantamento terra sumô", "posterior", "dobrar_quadril", ACADEMIA),
    _e("bom_dia", "Bom dia com barra", "posterior", "dobrar_quadril", ACADEMIA),
    _e("hiperextensao", "Hiperextensão lombar (banco romano)", "posterior", "dobrar_quadril", ACADEMIA),
    # glúteos
    _e("elevacao_quadril_barra", "Elevação de quadril com barra", "gluteos", "dobrar_quadril", ACADEMIA),
    _e("elevacao_quadril_halter", "Elevação de quadril com halter", "gluteos", "dobrar_quadril", HALTERES),
    _e("ponte_gluteo", "Ponte de glúteo", "gluteos", "dobrar_quadril", CORPO),
    _e("abducao_maquina", "Cadeira abdutora", "gluteos", "isolado", ACADEMIA),
    _e("elevacao_quadril_maquina", "Elevação de quadril na máquina", "gluteos", "dobrar_quadril", ACADEMIA),
    _e("elevacao_quadril_smith", "Elevação de quadril no Smith", "gluteos", "dobrar_quadril", ACADEMIA),
    _e("gluteo_polia", "Glúteo na polia (coice)", "gluteos", "isolado", ACADEMIA),
    _e("gluteo_maquina", "Glúteo na máquina (coice)", "gluteos", "isolado", ACADEMIA),
    _e("abducao_polia", "Abdução de quadril na polia", "gluteos", "isolado", ACADEMIA),
    _e("ponte_unilateral", "Ponte de glúteo unilateral", "gluteos", "dobrar_quadril", CORPO),
    # panturrilha
    _e("panturrilha_em_pe", "Panturrilha em pé na máquina", "panturrilha", "panturrilha", ACADEMIA),
    _e("panturrilha_sentado", "Panturrilha sentado", "panturrilha", "panturrilha", ACADEMIA),
    _e("panturrilha_halter", "Panturrilha em pé com halter", "panturrilha", "panturrilha", HALTERES),
    _e("panturrilha_degrau", "Panturrilha no degrau", "panturrilha", "panturrilha", CORPO),
    _e("panturrilha_leg_press", "Panturrilha no leg press", "panturrilha", "panturrilha", ACADEMIA),
    _e("panturrilha_smith", "Panturrilha em pé no Smith", "panturrilha", "panturrilha", ACADEMIA),
    # core
    _e("prancha", "Prancha", "core", "core", CORPO),
    _e("prancha_lateral", "Prancha lateral", "core", "core", CORPO),
    _e("abdominal_infra", "Abdominal infra", "core", "core", CORPO),
    _e("abdominal_polia", "Abdominal na polia", "core", "core", ACADEMIA),
    _e("dead_bug", "Dead bug", "core", "core", CORPO),
    _e("abdominal_supra", "Abdominal supra", "core", "core", CORPO),
    _e("abdominal_maquina", "Abdominal na máquina", "core", "core", ACADEMIA),
    _e("elevacao_pernas_barra", "Elevação de pernas na barra fixa", "core", "core", CORPO),
    _e("roda_abdominal", "Roda abdominal", "core", "core", ACADEMIA),
    _e("pallof_polia", "Pallof press na polia", "core", "core", ACADEMIA),
]

_POR_ID = {e.id: e for e in CATALOGO}


def por_id(id_: str) -> Exercicio | None:
    return _POR_ID.get(id_)


def _sem_acento(texto: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", texto) if not unicodedata.combining(c)).casefold()


def buscar(q: str) -> list[Exercicio]:
    termo = _sem_acento(q.strip())
    return [e for e in CATALOGO if termo in _sem_acento(e.nome) or termo in e.id]


def substitutos(id_: str, equipamento: str) -> list[tuple[Exercicio, str]]:
    """Trocas para a academia lotada: mesmo grupo e padrão de movimento ("movimento", o mesmo estímulo)
    primeiro, depois o mesmo músculo ("musculo"); só o que cabe no equipamento do aluno.

    Core não troca um exercício que não é de core (ex.: superman, de lombar, não substitui uma puxada).
    """
    base = por_id(id_)
    if base is None:
        return []
    candidatos = [
        e
        for e in CATALOGO
        if e.id != id_
        and e.grupo == base.grupo
        and equipamento in e.equipamentos
        and (e.padrao != "core" or base.padrao == "core")
    ]
    movimento = [(e, "movimento") for e in candidatos if e.padrao == base.padrao]
    musculo = [(e, "musculo") for e in candidatos if e.padrao != base.padrao]
    return movimento + musculo
