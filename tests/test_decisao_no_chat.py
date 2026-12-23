"""A decisão do aluno num card (aprovar ou recusar, com o motivo) fica visível na conversa."""

from tests.coach_fake import chamada, roteiro
from tests.test_perfil_curto import CURTO, falar


def _proposta(settings, c):
    c.put("/api/perfil", json=CURTO)
    modelo = roteiro(chamada("ajustar_perfil_treino", {"dias_semana": 5, "justificativa": "x"}), "Ok.")
    falar(settings, modelo, "treino 5x")
    return modelo


def test_recusa_aparece_com_o_motivo(settings, make_user):
    modelo = _proposta(settings, make_user())
    r = falar(settings, modelo, decisao={"aprovar": False, "motivo": "prefiro 4 dias"})
    assert ("usuario", "Recusei: prefiro 4 dias") in [(m.papel, m.texto) for m in r.mensagens]


def test_recusa_sem_motivo(settings, make_user):
    modelo = _proposta(settings, make_user())
    r = falar(settings, modelo, decisao={"aprovar": False})
    assert ("usuario", "Recusei a proposta.") in [(m.papel, m.texto) for m in r.mensagens]


def test_aprovacao_aparece(settings, make_user):
    modelo = _proposta(settings, make_user())
    r = falar(settings, modelo, decisao={"aprovar": True})
    assert ("usuario", "Aprovei.") in [(m.papel, m.texto) for m in r.mensagens]
