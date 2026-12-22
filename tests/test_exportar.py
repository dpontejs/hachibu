"""Exportar plano de treino e dieta em PDF: compartilhar com alguém ou guardar de backup."""

from datetime import date

import pytest

from hachibu import cardapio as _cardapio
from hachibu.db import connect
from hachibu.exportar import montar_html
from hachibu.metas import PerfilIn
from hachibu.treino.base import plano_base
from hachibu.treino.repositorio import gravar_plano
from tests.test_cardapio import cardapio
from tests.test_metas import BASE

HOJE = date(2026, 12, 22)


def _gravar(settings, plano=True, dieta=True, **mudar_dieta):
    db = connect(settings.db_path)
    try:
        if plano:
            gravar_plano(db, 1, plano_base(PerfilIn(**BASE)), "coach")
        if dieta:
            _cardapio.gravar(db, 1, _cardapio.CardapioIn(**cardapio(**mudar_dieta)), None)
    finally:
        db.close()


def _html(settings, partes=frozenset({"plano", "dieta"}), semanas=4):
    db = connect(settings.db_path)
    try:
        return montar_html(db, 1, set(partes), HOJE, semanas)
    finally:
        db.close()


def test_exportar_pdf_devolve_um_pdf_com_o_nome_do_dia(settings, aluno):
    _gravar(settings)
    r = aluno.get("/api/exportar.pdf")
    assert r.status_code == 200
    assert r.headers["content-type"] == "application/pdf"
    assert r.content.startswith(b"%PDF")
    # inline: no iPhone abre no visualizador (com compartilhar), em vez de ir para Downloads
    assert r.headers["content-disposition"].startswith('inline; filename="hachibu-')


def test_html_traz_o_plano_e_a_dieta(settings, aluno):
    _gravar(settings)
    html = _html(settings)
    assert "Superior A" in html and "Inferior A" in html
    assert "Supino reto com barra" in html and "3 × 8–12" in html
    assert "Café" in html and "Almoço" in html and "Jantar" in html
    assert "2692" in html.replace(".", "")  # meta de kcal do perfil BASE
    assert "7 × (1 min Z2 + 2 min Z1)" in html  # semana 1 da progressão em blocos, não só o nome
    assert "Z2 rodagem (esforço 3-4)" in html  # a legenda das zonas
    assert "esforço 3-5" in html


def test_html_lista_as_opcoes_da_refeicao(settings, aluno):
    opcao = {"nome": "Opção 2 (Ovos)", "itens": [{"alimento_id": 488, "gramas": 100}]}
    modelos = [
        {"nome": "A", "refeicoes": [{**cardapio()["modelos"][0]["refeicoes"][0], "alternativas": [opcao]}]}
    ]
    _gravar(settings, plano=False, modelos=modelos, semana=["A"] * 7)
    html = _html(settings, {"dieta"})
    assert "Opção 2 (Ovos)" in html
    assert "Opção 1" in html  # a padrão também leva o nome, para ler e para o coach reimportar


def test_so_a_dieta_quando_pede_so_a_dieta(settings, aluno):
    _gravar(settings)
    html = _html(settings, {"dieta"})
    assert "Superior A" not in html and "Almoço" in html


def test_parte_que_falta_vira_uma_linha(settings, aluno):
    _gravar(settings, dieta=False)
    assert "Sem dieta ainda." in _html(settings)


def test_parte_desconhecida_e_422(settings, aluno):
    _gravar(settings)
    assert aluno.get("/api/exportar.pdf?partes=plano,senhas").status_code == 422


def test_sem_nada_para_exportar_e_404(aluno):
    r = aluno.get("/api/exportar.pdf")
    assert r.status_code == 404 and r.json()["detail"] == "nada_para_exportar"


def test_texto_do_aluno_e_escapado(settings, aluno):
    almoco = {**cardapio()["modelos"][0]["refeicoes"][1], "nome": "<b>Almoço</b>"}
    modelos = [{"nome": "A", "refeicoes": [cardapio()["modelos"][0]["refeicoes"][0], almoco]}]
    _gravar(settings, plano=False, modelos=modelos, semana=["A"] * 7)
    html = _html(settings, {"dieta"})
    assert "<b>Almoço</b>" not in html and "&lt;b&gt;Almoço&lt;/b&gt;" in html


@pytest.mark.parametrize("partes", ["", "plano", "dieta"])
def test_exige_login(client, partes):
    assert client.get(f"/api/exportar.pdf?partes={partes}").status_code == 401


def test_pdf_so_carrega_as_fontes_do_app(tmp_path):
    from hachibu.exportar import FONTES_DEV, gerar_pdf

    segredo = tmp_path / "segredo.png"
    segredo.write_bytes(b"x")
    vistos = []
    import hachibu.exportar as exp

    original = exp._buscar
    exp._buscar = lambda url, fontes: vistos.append(url) or original(url, fontes)
    try:
        pdf = gerar_pdf(f'<img src="file://{segredo}"><img src="http://169.254.169.254/x">', FONTES_DEV)
    finally:
        exp._buscar = original
    assert pdf.startswith(b"%PDF")
    assert vistos  # o WeasyPrint passou pelo nosso buscador
    with pytest.raises(ValueError):
        original(f"file://{segredo}", FONTES_DEV)
    with pytest.raises(ValueError):
        original("http://169.254.169.254/x", FONTES_DEV)


def _treino(settings, data: str, series: list[tuple[str, float | None, int]]):
    """Musculação finalizada em `data` com as séries (exercicio_id, carga, reps)."""
    db = connect(settings.db_path)
    try:
        cur = db.execute(
            "INSERT INTO sessoes (user_id, tipo, data, nome, plano_dia, iniciada_em, finalizada_em) "
            "VALUES (1, 'musculacao', ?, 'Superior A', 0, ?, ?)",
            (data, f"{data}T10:00:00", f"{data}T11:00:00"),
        )
        for i, (ex, carga, reps) in enumerate(series):
            db.execute(
                "INSERT INTO series (sessao_id, ordem_exercicio, ordem, exercicio_id, carga_kg, reps, "
                "feita_em) VALUES (?, ?, 0, ?, ?, ?, ?)",
                (cur.lastrowid, i, ex, carga, reps, f"{data}T10:30:00"),
            )
    finally:
        db.close()


def test_plano_mostra_a_melhor_serie_da_ultima_vez(settings, aluno):
    _gravar(settings, dieta=False)
    _treino(settings, "2026-12-01", [("supino_reto", 30, 10)])
    _treino(
        settings, "2026-12-15", [("supino_reto", 40, 5), ("supino_reto", 37.5, 10), ("barra_fixa", None, 8)]
    )
    html = _html(settings, {"plano"})
    assert "Última vez" in html
    assert "37,5 kg × 10" in html  # a melhor série (1RM estimada) da sessão mais recente
    assert "30 kg × 10" not in html  # a sessão antiga não entra na coluna


def test_plano_traz_a_evolucao_de_forca(settings, aluno):
    _gravar(settings, dieta=False)
    _treino(settings, "2026-12-01", [("supino_reto", 30, 10)])
    _treino(settings, "2026-12-15", [("supino_reto", 40, 10)])
    html = _html(settings, {"plano"})
    assert "Evolução de força" in html
    assert "40 → 53,3 kg (+13,3)" in html  # 1RM estimada (Epley), a mesma conta da aba Progresso


def test_sem_treinos_registrados_nao_ha_evolucao(settings, aluno):
    _gravar(settings, dieta=False)
    html = _html(settings, {"plano"})
    assert "Evolução de força" not in html and "Última vez" not in html


# ---------- histórico ----------


def _aerobico(settings, data: str, tipo: str, **campos):
    db = connect(settings.db_path)
    try:
        nomes = ", ".join(["user_id", "tipo", "data", "nome", "iniciada_em", "finalizada_em", *campos])
        marcas = ", ".join("?" for _ in range(6 + len(campos)))
        db.execute(
            f"INSERT INTO sessoes ({nomes}) VALUES ({marcas})",
            (1, tipo, data, tipo.capitalize(), f"{data}T07:00:00", f"{data}T08:00:00", *campos.values()),
        )
    finally:
        db.close()


def test_historico_lista_os_treinos_do_periodo(settings, aluno):
    _gravar(settings, dieta=False)
    _treino(settings, "2026-12-15", [("supino_reto", 40, 10), ("supino_reto", 40, 9)])
    _aerobico(settings, "2026-12-16", "corrida", duracao_min=30, distancia_km=5, esforco=6)
    _treino(settings, "2026-10-01", [("supino_reto", 20, 10)])  # fora das 4 semanas
    html = _html(settings, {"historico"})
    assert "HISTÓRICO" in html and "últimas 4 semanas" in html
    assert "15/12" in html and "Supino reto com barra" in html and "40 kg × 10, 40 kg × 9" in html
    assert "16/12" in html and "30 min · 5 km · esforço 6" in html
    assert "20 kg × 10" not in html


def test_historico_vazio_diz_que_nao_ha_treinos(settings, aluno):
    html = _html(settings, {"historico"})
    assert "Sem treinos registrados nas últimas 4 semanas." in html


def test_rota_aceita_historico_e_o_periodo(settings, aluno):
    _treino(settings, "2026-12-15", [("supino_reto", 40, 10)])
    assert aluno.get("/api/exportar.pdf?partes=historico&semanas=8").status_code == 200
    assert aluno.get("/api/exportar.pdf?partes=historico&semanas=0").status_code == 422
    assert aluno.get("/api/exportar.pdf?partes=historico&semanas=60").status_code == 422
