"""Documento anexado ao coach (dieta em PDF ou foto do papel): o coach lê a transcrição antes de importar."""

from datetime import UTC, datetime

from hachibu.coach.foto import validar_foto
from hachibu.coach.tools import criar_tools
from hachibu.db import connect
from tests.coach_fake import chamada, roteiro
from tests.test_coach_rotas import enviar

PDF = b"%PDF-1.4 dieta da Dra. Ana"
AGORA = datetime(2026, 12, 2, 15, tzinfo=UTC)
DIETA = "Café: 1 pão francês, 1 ovo cozido (ou 2 fatias de pão integral). Almoço: 4 col. de arroz"


def test_pdf_e_aceito():
    validar_foto(PDF, "application/pdf")


def test_le_o_documento_anexado_e_manda_o_pdf_como_arquivo(settings, aluno):
    visao = roteiro(DIETA)
    tools = {
        t.name: t
        for t in criar_tools(settings.db_path, 1, lambda: AGORA, foto=(PDF, "application/pdf"), visao=visao)
    }
    assert "pão francês" in tools["ler_documento_anexo"].invoke({})
    blocos = visao.recebidas[0][-1].content
    arquivo = next(b for b in blocos if b["type"] == "file")
    assert arquivo["mime_type"] == "application/pdf"


def test_foto_do_papel_vai_como_imagem(settings, aluno):
    visao = roteiro(DIETA)
    tools = {
        t.name: t
        for t in criar_tools(
            settings.db_path, 1, lambda: AGORA, foto=(b"\\xff\\xd8x", "image/jpeg"), visao=visao
        )
    }
    tools["ler_documento_anexo"].invoke({})
    assert any(b["type"] == "image" for b in visao.recebidas[0][-1].content)


def test_sem_anexo_explica(settings, aluno):
    tools = {t.name: t for t in criar_tools(settings.db_path, 1, lambda: AGORA)}
    assert tools["ler_documento_anexo"].invoke({}).startswith("erro:")


def test_pdf_nao_vai_para_a_analise_de_prato(settings, aluno):
    tools = {
        t.name: t
        for t in criar_tools(
            settings.db_path, 1, lambda: AGORA, foto=(PDF, "application/pdf"), visao=roteiro()
        )
    }
    resposta = tools["analisar_foto_refeicao"].invoke({})
    assert resposta.startswith("erro:") and "ler_documento_anexo" in resposta


def test_pdf_pela_rota_chega_ao_coach(app, settings, aluno):
    app.state.modelo_coach = roteiro(chamada("ler_documento_anexo"), DIETA, "Li a sua dieta. Vou montar.")
    r = aluno.post(
        "/api/coach",
        data={"mensagem": "segue minha dieta"},
        files={"foto": ("dieta.pdf", PDF, "application/pdf")},
    )
    assert r.status_code == 200, r.text
    corpo = r.json()
    assert corpo["mensagens"][0]["texto"] == "segue minha dieta" and corpo["mensagens"][0]["foto"] is True
    db = connect(settings.db_path)
    db.close()


def test_aviso_ao_modelo_cita_as_duas_ferramentas(app, aluno):
    modelo = roteiro("Ok.")
    app.state.modelo_coach = modelo
    enviar(aluno, "segue", foto=(PDF, "application/pdf"))
    texto = modelo.recebidas[0][-1].content
    assert "ler_documento_anexo" in texto and "analisar_foto_refeicao" in texto
