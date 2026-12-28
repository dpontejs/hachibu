"""Catálogo de exercícios: o plano e o histórico apontam para um id estável.

Sem o catálogo, o mesmo exercício apareceria com nomes diferentes ("supino reto", "supino com barra") e a
"última carga" se partiria em duas.

O catálogo de todos está aqui, no código; os que cada aluno criou ficam no banco (`meus_exercicios.py`) e
entram em `_PROPRIOS`. Quem recebe um id de fora (rota ou coach) usa `visivel`; `por_id` é para o que já foi
conferido.
"""

from dataclasses import dataclass, replace

from hachibu.alimentos import normalizar

ACADEMIA = ("academia",)
HALTERES = ("academia", "casa_halteres")
CORPO = ("academia", "casa_halteres", "peso_corporal")
PERNAS = {"quadriceps", "posterior", "gluteos", "panturrilha", "adutores"}


@dataclass(frozen=True)
class Exercicio:
    id: str
    nome: str
    grupo: str
    padrao: str
    equipamentos: tuple[str, ...]
    # Outros nomes, só para a busca.
    apelidos: str = ""
    # Nos criados por um aluno: só ele vê. Apagado some da busca, mas o nome vale onde já é usado.
    dono: int | None = None
    apagado: bool = False


def _e(
    id_: str, nome: str, grupo: str, padrao: str, equipamentos: tuple[str, ...], apelidos: str = ""
) -> Exercicio:
    return Exercicio(id_, nome, grupo, padrao, equipamentos, apelidos)


CATALOGO: list[Exercicio] = [
    # peito
    _e("supino_reto", "Supino reto com barra", "peito", "empurrar_horizontal", ACADEMIA),
    _e("supino_inclinado", "Supino inclinado com barra", "peito", "empurrar_horizontal", ACADEMIA),
    _e("supino_halteres", "Supino reto com halteres", "peito", "empurrar_horizontal", HALTERES),
    _e(
        "supino_inclinado_halteres", "Supino inclinado com halteres", "peito", "empurrar_horizontal", HALTERES
    ),
    _e("crucifixo_halteres", "Crucifixo com halteres", "peito", "isolado", HALTERES, "fly"),
    _e("crossover", "Crossover na polia", "peito", "isolado", ACADEMIA, "cross over cruzamento cabo"),
    _e("supino_maquina", "Supino na máquina", "peito", "empurrar_horizontal", ACADEMIA),
    _e("flexao", "Flexão de braços", "peito", "empurrar_horizontal", CORPO),
    _e("flexao_declinada", "Flexão com pés elevados", "peito", "empurrar_horizontal", CORPO),
    _e("supino_declinado", "Supino declinado com barra", "peito", "empurrar_horizontal", ACADEMIA),
    _e("supino_smith", "Supino reto no Smith", "peito", "empurrar_horizontal", ACADEMIA),
    _e("supino_inclinado_smith", "Supino inclinado no Smith", "peito", "empurrar_horizontal", ACADEMIA),
    _e("supino_inclinado_maquina", "Supino inclinado na máquina", "peito", "empurrar_horizontal", ACADEMIA),
    _e(
        "crucifixo_maquina",
        "Crucifixo na máquina (peck deck)",
        "peito",
        "isolado",
        ACADEMIA,
        "voador fly mata borboleta",
    ),
    _e("crucifixo_inclinado_halteres", "Crucifixo inclinado com halteres", "peito", "isolado", HALTERES),
    _e(
        "crossover_baixo",
        "Crossover na polia de baixo para cima",
        "peito",
        "isolado",
        ACADEMIA,
        "cross over cruzamento cabo",
    ),
    _e(
        "supino_declinado_halteres", "Supino declinado com halteres", "peito", "empurrar_horizontal", HALTERES
    ),
    _e(
        "flexao_inclinada",
        "Flexão com as mãos elevadas",
        "peito",
        "empurrar_horizontal",
        CORPO,
        "flexao inclinada no banco",
    ),
    _e("flexao_joelhos", "Flexão com os joelhos apoiados", "peito", "empurrar_horizontal", CORPO),
    # costas
    _e(
        "puxada_frente",
        "Puxada na frente (polia)",
        "costas",
        "puxar_vertical",
        ACADEMIA,
        "pulley pulldown aberta",
    ),
    _e(
        "remada_baixa",
        "Remada baixa na polia",
        "costas",
        "puxar_horizontal",
        ACADEMIA,
        "seated row cabo triangulo",
    ),
    _e("remada_curvada", "Remada curvada com barra", "costas", "puxar_horizontal", ACADEMIA),
    _e(
        "remada_unilateral", "Remada unilateral com halter", "costas", "puxar_horizontal", HALTERES, "serrote"
    ),
    _e("pullover_halter", "Pullover com halter", "costas", "puxar_vertical", HALTERES),
    _e("barra_fixa", "Barra fixa", "costas", "puxar_vertical", CORPO, "pull up"),
    _e("remada_invertida", "Remada invertida", "costas", "puxar_horizontal", CORPO),
    _e("puxada_triangulo", "Puxada com triângulo (polia)", "costas", "puxar_vertical", ACADEMIA, "pulley"),
    _e("puxada_supinada", "Puxada supinada (polia)", "costas", "puxar_vertical", ACADEMIA, "pulley"),
    _e("puxada_maquina", "Puxada na máquina (articulada)", "costas", "puxar_vertical", ACADEMIA),
    _e("barra_graviton", "Barra fixa no graviton (assistida)", "costas", "puxar_vertical", ACADEMIA),
    _e("barra_supinada", "Barra fixa supinada", "costas", "puxar_vertical", CORPO, "chin up"),
    _e(
        "pulldown_polia",
        "Pulldown na polia (braços estendidos)",
        "costas",
        "puxar_vertical",
        ACADEMIA,
        "pullover na polia cabo",
    ),
    _e("remada_maquina", "Remada na máquina (articulada)", "costas", "puxar_horizontal", ACADEMIA),
    _e("remada_cavalinho", "Remada cavalinho (barra T)", "costas", "puxar_horizontal", ACADEMIA, "t bar"),
    _e("remada_curvada_halteres", "Remada curvada com halteres", "costas", "puxar_horizontal", HALTERES),
    _e("remada_smith", "Remada curvada no Smith", "costas", "puxar_horizontal", ACADEMIA),
    _e("encolhimento_barra", "Encolhimento com barra", "costas", "isolado", ACADEMIA, "trapezio"),
    _e("encolhimento_halteres", "Encolhimento com halteres", "costas", "isolado", HALTERES, "trapezio"),
    _e("superman", "Superman", "costas", "core", CORPO),
    _e("remada_unilateral_polia", "Remada unilateral na polia", "costas", "puxar_horizontal", ACADEMIA),
    _e(
        "remada_apoiada_halteres",
        "Remada com halteres apoiada no banco inclinado",
        "costas",
        "puxar_horizontal",
        HALTERES,
        "remada peito apoiado seal row",
    ),
    _e(
        "puxada_neutra",
        "Puxada com pegada neutra (polia)",
        "costas",
        "puxar_vertical",
        ACADEMIA,
        "pulley neutro",
    ),
    _e(
        "puxada_unilateral",
        "Puxada unilateral na polia",
        "costas",
        "puxar_vertical",
        ACADEMIA,
        "pulley unilateral",
    ),
    # ombros
    _e(
        "desenvolvimento_barra",
        "Desenvolvimento com barra",
        "ombros",
        "empurrar_vertical",
        ACADEMIA,
        "militar shoulder press",
    ),
    _e(
        "desenvolvimento_halteres",
        "Desenvolvimento com halteres",
        "ombros",
        "empurrar_vertical",
        HALTERES,
        "shoulder press",
    ),
    _e("elevacao_lateral", "Elevação lateral com halteres", "ombros", "isolado", HALTERES),
    _e("crucifixo_inverso", "Crucifixo inverso com halteres", "ombros", "isolado", HALTERES),
    _e("face_pull", "Face pull na polia", "ombros", "isolado", ACADEMIA),
    _e("flexao_pike", "Flexão pike", "ombros", "empurrar_vertical", CORPO),
    _e(
        "desenvolvimento_maquina",
        "Desenvolvimento na máquina",
        "ombros",
        "empurrar_vertical",
        ACADEMIA,
        "shoulder press",
    ),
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
    _e("remada_alta_polia", "Remada alta na polia", "ombros", "isolado", ACADEMIA, "upright row trapezio"),
    _e("remada_alta_barra", "Remada alta com barra", "ombros", "isolado", ACADEMIA, "upright row trapezio"),
    _e("elevacao_frontal_polia", "Elevação frontal na polia", "ombros", "isolado", ACADEMIA),
    _e(
        "crucifixo_inverso_polia",
        "Crucifixo inverso na polia",
        "ombros",
        "isolado",
        ACADEMIA,
        "posterior de ombro",
    ),
    # braços
    _e("rosca_direta", "Rosca direta com barra", "biceps", "isolado", ACADEMIA),
    _e("rosca_halteres", "Rosca alternada com halteres", "biceps", "isolado", HALTERES, "rosca direta"),
    _e("rosca_martelo", "Rosca martelo", "biceps", "isolado", HALTERES),
    _e("rosca_barra_w", "Rosca com barra W", "biceps", "isolado", ACADEMIA),
    _e("rosca_scott", "Rosca Scott com barra W", "biceps", "isolado", ACADEMIA),
    _e("rosca_scott_maquina", "Rosca Scott na máquina", "biceps", "isolado", ACADEMIA),
    _e("rosca_polia", "Rosca direta na polia", "biceps", "isolado", ACADEMIA),
    _e("rosca_martelo_corda", "Rosca martelo na polia com corda", "biceps", "isolado", ACADEMIA),
    _e("rosca_concentrada", "Rosca concentrada com halter", "biceps", "isolado", HALTERES),
    _e("rosca_inclinada", "Rosca no banco inclinado com halteres", "biceps", "isolado", HALTERES),
    _e(
        "rosca_polia_atras",
        "Rosca na polia com o braço atrás do corpo",
        "biceps",
        "isolado",
        ACADEMIA,
        "bayesian",
    ),
    _e(
        "rosca_spider",
        "Rosca spider com halteres (peito no banco)",
        "biceps",
        "isolado",
        HALTERES,
        "rosca aranha",
    ),
    _e("triceps_corda", "Tríceps na polia com corda", "triceps", "isolado", ACADEMIA, "pulley pushdown"),
    _e("triceps_testa", "Tríceps testa com halteres", "triceps", "isolado", HALTERES),
    _e("triceps_frances", "Tríceps francês com halter", "triceps", "isolado", HALTERES),
    _e("mergulho_banco", "Mergulho no banco", "triceps", "empurrar_vertical", CORPO, "dip"),
    _e("flexao_diamante", "Flexão diamante", "triceps", "empurrar_horizontal", CORPO),
    _e("triceps_barra", "Tríceps na polia com barra", "triceps", "isolado", ACADEMIA, "pulley pushdown"),
    _e("triceps_testa_barra", "Tríceps testa com barra W", "triceps", "isolado", ACADEMIA),
    _e("triceps_frances_polia", "Tríceps francês na polia com corda", "triceps", "isolado", ACADEMIA),
    _e("triceps_coice", "Tríceps coice com halter", "triceps", "isolado", HALTERES),
    _e("triceps_maquina", "Tríceps na máquina", "triceps", "isolado", ACADEMIA),
    _e("supino_fechado", "Supino fechado com barra", "triceps", "empurrar_horizontal", ACADEMIA),
    _e("mergulho_paralelas", "Mergulho nas paralelas", "triceps", "empurrar_vertical", ACADEMIA, "dip"),
    _e("triceps_unilateral_polia", "Tríceps unilateral na polia", "triceps", "isolado", ACADEMIA),
    _e(
        "mergulho_maquina",
        "Mergulho na máquina",
        "triceps",
        "empurrar_vertical",
        ACADEMIA,
        "dip graviton paralelas assistidas",
    ),
    # quadríceps
    _e("agachamento_livre", "Agachamento livre com barra", "quadriceps", "agachar", ACADEMIA),
    _e("agachamento_goblet", "Agachamento goblet", "quadriceps", "agachar", HALTERES),
    _e("agachamento_corporal", "Agachamento livre (peso do corpo)", "quadriceps", "agachar", CORPO),
    _e("leg_press", "Leg press", "quadriceps", "agachar", ACADEMIA, "leg 45"),
    _e("cadeira_extensora", "Cadeira extensora", "quadriceps", "isolado", ACADEMIA, "leg extension"),
    _e("afundo_halteres", "Afundo com halteres", "quadriceps", "afundo", HALTERES, "lunge"),
    _e("afundo", "Afundo (peso do corpo)", "quadriceps", "afundo", CORPO),
    _e(
        "bulgaro_halteres",
        "Agachamento búlgaro com halteres",
        "quadriceps",
        "afundo",
        HALTERES,
        "split squat",
    ),
    _e("bulgaro", "Agachamento búlgaro (peso do corpo)", "quadriceps", "afundo", CORPO, "split squat"),
    _e("agachamento_smith", "Agachamento no Smith", "quadriceps", "agachar", ACADEMIA),
    _e("agachamento_hack", "Agachamento hack (máquina)", "quadriceps", "agachar", ACADEMIA),
    _e("agachamento_frontal", "Agachamento frontal com barra", "quadriceps", "agachar", ACADEMIA),
    _e("agachamento_sumo_halter", "Agachamento sumô com halter", "quadriceps", "agachar", HALTERES),
    _e("afundo_barra", "Afundo com barra", "quadriceps", "afundo", ACADEMIA),
    _e("afundo_smith", "Afundo no Smith", "quadriceps", "afundo", ACADEMIA),
    _e(
        "passada_halteres", "Passada (avanço) com halteres", "quadriceps", "afundo", HALTERES, "walking lunge"
    ),
    _e("subida_banco", "Subida no banco com halteres", "quadriceps", "afundo", HALTERES, "step up caixote"),
    _e("leg_press_unilateral", "Leg press unilateral", "quadriceps", "agachar", ACADEMIA),
    _e("leg_press_horizontal", "Leg press horizontal", "quadriceps", "agachar", ACADEMIA),
    _e(
        "agachamento_pendulo",
        "Agachamento no pêndulo (máquina)",
        "quadriceps",
        "agachar",
        ACADEMIA,
        "pendulum",
    ),
    _e("agachamento_sumo_barra", "Agachamento sumô com barra", "quadriceps", "agachar", ACADEMIA),
    _e(
        "agachamento_isometrico",
        "Agachamento isométrico na parede",
        "quadriceps",
        "agachar",
        CORPO,
        "cadeirinha wall sit",
    ),
    _e("recuo_halteres", "Afundo para trás com halteres", "quadriceps", "afundo", HALTERES, "recuo reverso"),
    # posterior
    _e(
        "stiff_barra",
        "Stiff com barra",
        "posterior",
        "dobrar_quadril",
        ACADEMIA,
        "levantamento terra romeno rdl",
    ),
    _e(
        "stiff_halteres",
        "Stiff com halteres",
        "posterior",
        "dobrar_quadril",
        HALTERES,
        "levantamento terra romeno rdl",
    ),
    _e("levantamento_terra", "Levantamento terra", "posterior", "dobrar_quadril", ACADEMIA, "deadlift"),
    _e("mesa_flexora", "Mesa flexora", "posterior", "isolado", ACADEMIA, "leg curl"),
    _e("stiff_unilateral", "Stiff unilateral (peso do corpo)", "posterior", "dobrar_quadril", CORPO),
    _e("flexao_nordica", "Flexão nórdica", "posterior", "isolado", CORPO),
    _e("cadeira_flexora", "Cadeira flexora", "posterior", "isolado", ACADEMIA, "leg curl"),
    _e("flexora_em_pe", "Flexora em pé na máquina", "posterior", "isolado", ACADEMIA),
    _e(
        "stiff_smith",
        "Stiff no Smith",
        "posterior",
        "dobrar_quadril",
        ACADEMIA,
        "levantamento terra romeno rdl",
    ),
    _e("terra_sumo", "Levantamento terra sumô", "posterior", "dobrar_quadril", ACADEMIA),
    _e("bom_dia", "Bom dia com barra", "posterior", "dobrar_quadril", ACADEMIA, "good morning"),
    _e(
        "hiperextensao",
        "Hiperextensão lombar (banco romano)",
        "posterior",
        "dobrar_quadril",
        ACADEMIA,
        "extensao lombar",
    ),
    _e(
        "stiff_unilateral_halter",
        "Stiff unilateral com halter",
        "posterior",
        "dobrar_quadril",
        HALTERES,
        "terra romeno rdl",
    ),
    _e("aviao", "Avião (equilíbrio em uma perna)", "posterior", "dobrar_quadril", CORPO, "stiff unilateral"),
    _e(
        "terra_hexagonal",
        "Levantamento terra com barra hexagonal",
        "posterior",
        "dobrar_quadril",
        ACADEMIA,
        "trap bar deadlift",
    ),
    _e("flexora_unilateral", "Flexora unilateral na máquina", "posterior", "isolado", ACADEMIA, "leg curl"),
    _e("swing_halter", "Swing com halter ou kettlebell", "posterior", "dobrar_quadril", HALTERES, "balanco"),
    # glúteos
    _e(
        "elevacao_quadril_barra",
        "Elevação de quadril com barra",
        "gluteos",
        "dobrar_quadril",
        ACADEMIA,
        "hip thrust elevacao pelvica",
    ),
    _e(
        "elevacao_quadril_halter",
        "Elevação de quadril com halter",
        "gluteos",
        "dobrar_quadril",
        HALTERES,
        "hip thrust elevacao pelvica",
    ),
    _e("ponte_gluteo", "Ponte de glúteo", "gluteos", "dobrar_quadril", CORPO, "elevacao pelvica"),
    _e("abducao_maquina", "Cadeira abdutora", "gluteos", "isolado", ACADEMIA),
    _e(
        "elevacao_quadril_maquina",
        "Elevação de quadril na máquina",
        "gluteos",
        "dobrar_quadril",
        ACADEMIA,
        "hip thrust elevacao pelvica",
    ),
    _e(
        "elevacao_quadril_smith",
        "Elevação de quadril no Smith",
        "gluteos",
        "dobrar_quadril",
        ACADEMIA,
        "hip thrust elevacao pelvica",
    ),
    _e("gluteo_polia", "Glúteo na polia (coice)", "gluteos", "isolado", ACADEMIA, "kickback cabo"),
    _e("gluteo_maquina", "Glúteo na máquina (coice)", "gluteos", "isolado", ACADEMIA, "kickback"),
    _e("abducao_polia", "Abdução de quadril na polia", "gluteos", "isolado", ACADEMIA),
    _e("ponte_unilateral", "Ponte de glúteo unilateral", "gluteos", "dobrar_quadril", CORPO),
    _e("coice_solo", "Coice no solo (quatro apoios)", "gluteos", "isolado", CORPO, "gluteo kickback"),
    _e("abducao_solo", "Abdução de quadril deitado de lado", "gluteos", "isolado", CORPO),
    # panturrilha
    _e("panturrilha_em_pe", "Panturrilha em pé na máquina", "panturrilha", "panturrilha", ACADEMIA, "gemeos"),
    _e("panturrilha_sentado", "Panturrilha sentado", "panturrilha", "panturrilha", ACADEMIA, "gemeos solear"),
    _e("panturrilha_halter", "Panturrilha em pé com halter", "panturrilha", "panturrilha", HALTERES),
    _e("panturrilha_degrau", "Panturrilha no degrau", "panturrilha", "panturrilha", CORPO),
    _e("panturrilha_leg_press", "Panturrilha no leg press", "panturrilha", "panturrilha", ACADEMIA),
    _e("panturrilha_smith", "Panturrilha em pé no Smith", "panturrilha", "panturrilha", ACADEMIA),
    _e(
        "panturrilha_unilateral",
        "Panturrilha unilateral com halter",
        "panturrilha",
        "panturrilha",
        HALTERES,
        "gemeos",
    ),
    _e(
        "panturrilha_burrinho",
        "Panturrilha no burrinho",
        "panturrilha",
        "panturrilha",
        ACADEMIA,
        "gemeos donkey",
    ),
    # core
    _e("prancha", "Prancha", "core", "core", CORPO),
    _e("prancha_lateral", "Prancha lateral", "core", "core", CORPO),
    _e("abdominal_infra", "Abdominal infra", "core", "core", CORPO),
    _e("abdominal_polia", "Abdominal na polia", "core", "core", ACADEMIA, "flexao de tronco no cross corda"),
    _e("dead_bug", "Dead bug", "core", "core", CORPO),
    _e("abdominal_supra", "Abdominal supra", "core", "core", CORPO, "crunch"),
    _e("abdominal_maquina", "Abdominal na máquina", "core", "core", ACADEMIA),
    _e("elevacao_pernas_barra", "Elevação de pernas na barra fixa", "core", "core", CORPO),
    _e("roda_abdominal", "Roda abdominal", "core", "core", ACADEMIA, "ab wheel"),
    _e("pallof_polia", "Pallof press na polia", "core", "core", ACADEMIA),
    _e("abdominal_carga", "Abdominal com carga (anilha ou halter)", "core", "core", HALTERES, "com peso"),
    _e(
        "obliquo_carga",
        "Oblíquo com carga (inclinação lateral com halter)",
        "core",
        "core",
        HALTERES,
        "com peso flexao lateral",
    ),
    _e(
        "rotacao_tronco_carga",
        "Rotação de tronco com carga (sentado)",
        "core",
        "core",
        HALTERES,
        "russian twist com peso obliquo",
    ),
    _e(
        "rotacao_tronco_polia",
        "Rotação de tronco na polia",
        "core",
        "core",
        ACADEMIA,
        "woodchop lenhador obliquo",
    ),
    _e("abdominal_obliquo", "Abdominal oblíquo", "core", "core", CORPO),
    _e("abdominal_bicicleta", "Abdominal bicicleta", "core", "core", CORPO, "obliquo"),
    _e("abdominal_canivete", "Abdominal canivete", "core", "core", CORPO, "v-up"),
    _e("abdominal_declinado", "Abdominal no banco declinado", "core", "core", ACADEMIA),
    _e(
        "elevacao_pernas_paralelas",
        "Elevação de pernas nas paralelas (apoio)",
        "core",
        "core",
        ACADEMIA,
        "infra captain chair",
    ),
    _e("escalador", "Escalador", "core", "core", CORPO, "mountain climber"),
    _e("bird_dog", "Bird dog (perdigueiro)", "core", "core", CORPO),
    # adutores e antebraço
    _e("aducao_maquina", "Cadeira adutora", "adutores", "isolado", ACADEMIA, "aducao de quadril"),
    _e("aducao_polia", "Adução de quadril na polia", "adutores", "isolado", ACADEMIA),
    _e("aducao_solo", "Adução de quadril deitado de lado", "adutores", "isolado", CORPO),
    _e(
        "prancha_copenhague",
        "Prancha lateral de adutores",
        "adutores",
        "isolado",
        CORPO,
        "copenhague copenhagen",
    ),
    _e("rosca_punho_barra", "Rosca de punho com barra", "antebraco", "isolado", ACADEMIA),
    _e("rosca_punho_halteres", "Rosca de punho com halteres", "antebraco", "isolado", HALTERES),
    _e("rosca_inversa", "Rosca inversa com barra", "antebraco", "isolado", ACADEMIA, "rosca pronada"),
    _e(
        "caminhada_carga",
        "Caminhada com carga",
        "antebraco",
        "isolado",
        HALTERES,
        "farmer walk fazendeiro pegada",
    ),
]

_POR_ID = {e.id: e for e in CATALOGO}
# shortcut: cópia em memória, de um processo só; com mais de um, ler do banco a cada requisição.
_PROPRIOS: dict[str, Exercicio] = {}


def guardar_proprio(e: Exercicio) -> None:
    _PROPRIOS[e.id] = e


def esquecer_proprios() -> None:
    _PROPRIOS.clear()


def esconder_proprio(id_: str) -> None:
    _PROPRIOS[id_] = replace(_PROPRIOS[id_], apagado=True)


def por_id(id_: str) -> Exercicio | None:
    return _POR_ID.get(id_) or _PROPRIOS.get(id_)


def visivel(id_: str, user_id: int | None) -> Exercicio | None:
    """Como `por_id`, mas o exercício de outro aluno não existe."""
    e = por_id(id_)
    return e if e and e.dono in (None, user_id) else None


def _para(user_id: int | None) -> list[Exercicio]:
    """O que o aluno pode escolher: os dele primeiro, depois o catálogo."""
    # A lista é copiada antes de filtrar: outra requisição pode criar um exercício no meio.
    return [e for e in list(_PROPRIOS.values()) if e.dono == user_id and not e.apagado] + CATALOGO


# O músculo também acha o exercício ("bíceps", "posterior de coxa").
_MUSCULO = {"posterior": "posterior de coxa", "core": "core abdomen", "quadriceps": "quadriceps coxa"}
_LIGACAO = {"a", "as", "com", "da", "de", "do", "e", "em", "na", "no", "o", "para"}


def buscar(q: str, user_id: int | None = None) -> list[Exercicio]:
    """Toda palavra digitada precisa começar uma palavra do exercício, em qualquer ordem e sem contar o
    plural. Quem bate só pelo apelido vem depois."""
    digitados = normalizar(q).split()
    termos = [t for t in digitados if t not in _LIGACAO] or digitados
    termos = [t.removesuffix("s").removesuffix("e") if len(t) > 4 else t for t in termos]

    def bate(*textos: str) -> bool:
        palavras = normalizar(" ".join(textos)).split()
        return all(any(p.startswith(t) for p in palavras) for t in termos)

    def forte(e: Exercicio) -> bool:
        return bate(e.nome, _MUSCULO.get(e.grupo, e.grupo))

    achados = [
        e
        for e in _para(user_id)
        if bate(e.nome, _MUSCULO.get(e.grupo, e.grupo), e.apelidos, "" if e.dono else e.id)
    ]
    return sorted(achados, key=lambda e: not forte(e))


def substitutos(id_: str, equipamento: str, user_id: int | None = None) -> list[tuple[Exercicio, str]]:
    """Trocas para a academia lotada: mesmo grupo e padrão de movimento ("movimento", o mesmo estímulo)
    primeiro, depois o mesmo músculo ("musculo"); só o que cabe no equipamento do aluno.

    Core não troca um exercício que não é de core (ex.: superman, de lombar, não substitui uma puxada).
    """
    base = visivel(id_, user_id)
    if base is None:
        return []
    candidatos = [
        e
        for e in _para(user_id)
        if e.id != id_
        and e.grupo == base.grupo
        and equipamento in e.equipamentos
        and (e.padrao != "core" or base.padrao == "core")
    ]
    movimento = [(e, "movimento") for e in candidatos if e.padrao == base.padrao]
    musculo = [(e, "musculo") for e in candidatos if e.padrao != base.padrao]
    return movimento + musculo
