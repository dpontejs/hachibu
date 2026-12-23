"""Com 4 ou mais dias de musculação, a divisão é do aluno: o rascunho deixa a pergunta para o coach."""

from hachibu.metas import PerfilIn
from hachibu.treino.base import gerar_plano_base
from tests.test_perfil_curto import CURTO


def _pontos(dias):
    return gerar_plano_base(PerfilIn(**CURTO | {"dias_semana": dias, "modalidade": "cardio"}))[1]


def test_com_4_dias_ou_mais_pergunta_a_divisao():
    for dias in (4, 5, 6):
        assert any(p.startswith("Divisão:") for p in _pontos(dias)), dias


def test_corpo_inteiro_nao_pergunta():
    assert not any(p.startswith("Divisão:") for p in _pontos(3))
