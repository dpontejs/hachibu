"""PDF com o plano de treino e a dieta, com a identidade do Hachibu: para compartilhar com alguém ou guardar
de backup (o coach importa a dieta de volta lendo o PDF).

O HTML é montado aqui com f-strings e `html.escape` (duas seções, poucos laços: sem motor de template) e o
WeasyPrint o converte, com as mesmas fontes do app.
"""

from datetime import date, timedelta
from html import escape
from pathlib import Path
from urllib.parse import unquote, urlparse

from fastapi import APIRouter, HTTPException, Query, Request, Response

from hachibu import cardapio as _cardapio
from hachibu.auth import UserId
from hachibu.db import Db
from hachibu.diario import _hoje as data_de_hoje
from hachibu.perfil import ler_metas
from hachibu.progresso import SEMANAS, e1rm, forca
from hachibu.treino.ciclismo import alvos_ciclismo
from hachibu.treino.diferencas import _corrida_legivel, atividade_legivel, cardio_legivel, pedal_legivel
from hachibu.treino.exercicios import por_id
from hachibu.treino.repositorio import plano_ativo, semana_corrida
from hachibu.treino.sessoes import ultima_vez
from hachibu.treino.validador import DIAS, corrida_efetiva
from hachibu.treino.zonas import ZONAS, zonas_atuais

router = APIRouter(prefix="/api")

PARTES = {"plano", "dieta", "historico"}
PADRAO = {"plano", "dieta"}  # sem `partes`: o que o PDF trazia antes do histórico
# Fontes do app: em produção vêm com o build do front (static_dir); em dev e nos testes, do código do front.
FONTES_DEV = Path(__file__).resolve().parents[2] / "web" / "public" / "fonts"

CSS = """
@page { size: A4; margin: 18mm 16mm; @bottom-right { content: counter(page) "/" counter(pages);
  font-family: VT323; font-size: 12pt; color: #8a90a2; } }
@font-face { font-family: "Press Start 2P"; src: url(press-start-2p-latin-400-normal.woff2); }
@font-face { font-family: VT323; src: url(vt323-latin-400-normal.woff2); }
@font-face { font-family: Oxanium; src: url(oxanium-latin-400-normal.woff2); }
@font-face { font-family: Oxanium; font-weight: 600; src: url(oxanium-latin-600-normal.woff2); }
body { font-family: Oxanium, sans-serif; font-size: 10.5pt; color: #12141a; line-height: 1.4; }
.capa { background: #12141a; color: #e8e9ee; border-radius: 10px; padding: 14px 18px; margin-bottom: 18px; }
h1, h2 { font-weight: normal; }
.capa h1 { font-family: "Press Start 2P"; font-size: 16pt; color: #7cf29a; margin: 0 0 6px; }
.capa p { margin: 0; color: #8a90a2; }
h2 { font-family: "Press Start 2P"; font-size: 10pt; margin: 22px 0 8px; padding-bottom: 6px;
  border-bottom: 3px solid #7cf29a; }
h3 { font-weight: 600; font-size: 11.5pt; margin: 14px 0 4px; }
.num { font-family: VT323; font-size: 13pt; }
.mudo { color: #5c6275; }
table { width: 100%; border-collapse: collapse; }
td { padding: 3px 6px; border-bottom: 1px solid #e3e5ec; vertical-align: top; }
td.num { text-align: right; white-space: nowrap; }
.bloco { break-inside: avoid; }
ul { margin: 2px 0 6px; padding-left: 16px; }
.opcao { margin-left: 12px; }
"""


def _min(valor: float) -> str:
    return f"{valor:g}".replace(".", ",")


def _carga(carga: float | None, reps: int) -> str:
    return f"{_min(carga)} kg × {reps}" if carga else f"corpo × {reps}"


def _ultima(db, user_id: int, exercicio_id: str) -> str | None:
    """A melhor série (1RM estimada; reps no peso do corpo) da última sessão com o exercício."""
    ultima = ultima_vez(db, user_id, exercicio_id, None)
    series = [x for x in ultima["series"] if x["tipo"] != "aquecimento"] if ultima else []
    if not series:
        return None
    melhor = max(series, key=lambda x: e1rm(x["carga_kg"], x["reps"]) if x["carga_kg"] else x["reps"])
    return _carga(melhor["carga_kg"], melhor["reps"])


def _evolucao(db, user_id: int, hoje: date) -> str:
    linhas = "".join(
        f'<tr><td>{escape(f["nome"])}</td><td class="num">{_min(f["inicio"])} → {_min(f["atual"])} '
        f"{f['unidade']} ({'+' if f['variacao'] >= 0 else ''}{_min(f['variacao'])})</td></tr>"
        for f in forca(db, user_id, hoje)
    )
    if not linhas:
        return ""
    return (
        '<div class="bloco"><h3>Evolução de força</h3>'
        f'<p class="mudo">1RM estimada (Epley) da melhor série de cada semana, nas últimas {SEMANAS} '
        f"semanas: a primeira → a mais recente.</p><table>{linhas}</table></div>"
    )


def _plano(db, user_id: int, hoje: date) -> str:
    ativo = plano_ativo(db, user_id)
    if ativo is None:
        return "<h2>PLANO DE TREINO</h2><p>Sem plano de treino ainda.</p>"
    _, plano = ativo
    semana = semana_corrida(db, user_id)
    atuais = zonas_atuais(db, user_id)
    ritmos = atuais["zonas"] if atuais else None
    alvos_bike = alvos_ciclismo(db, user_id)
    partes = ["<h2>PLANO DE TREINO</h2>"]
    divisoes = [d for d in plano.dias if d.exercicios]
    if divisoes:
        partes.append('<p class="mudo">Musculação em rodízio: faltou um dia, segue o próximo da lista.</p>')
    ultimas = {e.exercicio_id: _ultima(db, user_id, e.exercicio_id) for d in divisoes for e in d.exercicios}
    com_historico = any(ultimas.values())
    cabecalho = (
        '<tr class="mudo"><td></td><td class="num">plano</td><td class="num">descanso</td>'
        '<td class="num">Última vez</td></tr>'
        if com_historico
        else ""
    )
    for d in divisoes:
        linhas = "".join(
            f"<tr><td>{escape(ex.nome if (ex := por_id(e.exercicio_id)) else e.exercicio_id)}</td>"
            f'<td class="num">{e.series} × {e.reps_min}–{e.reps_max}{e.tecnicas()}</td>'
            f'<td class="num">{e.descanso_s} s</td>'
            + (f'<td class="num">{ultimas[e.exercicio_id] or "—"}</td>' if com_historico else "")
            + "</tr>"
            for e in d.exercicios
        )
        partes.append(f'<div class="bloco"><h3>{escape(d.nome)}</h3><table>{cabecalho}{linhas}</table></div>')
    partes.append(_evolucao(db, user_id, hoje))
    aerobicos = []
    for d in plano.dias:
        itens = []
        if corrida := corrida_efetiva(d.corrida, semana):
            # o treino da semana em blocos, com o ritmo de cada zona se houver teste
            texto = _corrida_legivel(corrida, ritmos, da_semana=True)
            itens.append(f"{texto} · esforço {corrida.esforco_alvo}")
        if d.pedal:
            itens.append(f"{pedal_legivel(d.pedal, alvos_bike)} · esforço {d.pedal.esforco_alvo}")
        if d.cardio:
            itens.append(cardio_legivel(d.cardio))
        if d.atividade:
            itens.append(atividade_legivel(d.atividade))
        if itens:
            aerobicos.append(f"<tr><td>{DIAS[d.dia]}</td><td>{escape(' + '.join(itens))}</td></tr>")
    if aerobicos:
        legenda = " · ".join(f"Z{z[0]} {z[1].lower()} (esforço {z[4]})" for z in ZONAS)
        partes.append(
            '<div class="bloco"><h3>Corrida e atividades na semana</h3>'
            f"<table>{''.join(aerobicos)}</table>"
            f'<p class="mudo">Zonas: {legenda}. Recuperação dos tiros sempre em Z1.</p></div>'
        )
    return "".join(partes)


def _itens(itens: list[str]) -> str:
    return "<ul>" + "".join(f"<li>{escape(i)}</li>" for i in itens) + "</ul>"


def _dieta(db, user_id: int) -> str:
    partes = ["<h2>DIETA</h2>"]
    if metas := ler_metas(db, user_id):
        partes.append(
            f'<p>Meta do dia: <span class="num">{metas.kcal}</span> kcal · '
            f'<span class="num">{metas.proteina_g}</span> g de proteína · '
            f'<span class="num">{metas.carbo_g}</span> g de carboidrato · '
            f'<span class="num">{metas.gordura_g}</span> g de gordura</p>'
        )
    ativo = _cardapio.ativo(db, user_id)
    if ativo is None:
        partes.append("<p>Sem dieta ainda.</p>")
        return "".join(partes)
    for bloco in _cardapio.resumir(db, ativo[1]):
        partes.append(
            f"<h3>Dia {escape(bloco['nome'])} · {escape(', '.join(bloco['dias']))}</h3>"
            f'<p class="mudo"><span class="num">{bloco["kcal"]}</span> kcal · '
            f'<span class="num">{bloco["proteina_g"]}</span> g de proteína</p>'
        )
        for r in bloco["refeicoes"]:
            html = (
                f'<div class="bloco"><strong>{escape(r["nome"])}</strong> '
                f'<span class="mudo num">{r["kcal"]} kcal</span>'
            )
            if len(r["opcoes"]) > 1:  # com alternativas, a padrão também leva o nome (ex.: Opção 1)
                html += f'<div class="opcao"><em>{escape(r["opcoes"][0]["nome"])}</em></div>'
            html += _itens(r["itens"])
            for o in r["opcoes"][1:]:  # a primeira é a padrão, já listada acima
                html += (
                    f'<div class="opcao"><em>ou {escape(o["nome"])}</em> '
                    f'<span class="mudo num">{o["kcal"]} kcal</span>'
                )
                html += _itens(o["itens"]) + "</div>"
            if r.get("obs"):
                html += f'<p class="mudo">{escape(r["obs"])}</p>'
            partes.append(html + "</div>")
    return "".join(partes)


def _series(series: list) -> str:
    return ", ".join(
        _carga(s["carga_kg"], s["reps"])
        + ("" if s["tipo"] == "normal" else f" ({s['tipo'].replace('_', '-')})")
        for s in series
    )


def _aerobico(row) -> str:
    partes = [f"{_min(row['duracao_min'])} min"] if row["duracao_min"] else []
    if row["distancia_km"]:
        partes.append(f"{_min(row['distancia_km'])} km")
    if row["modalidade"]:
        partes.insert(0, row["modalidade"])
    if row["intensidade"]:
        partes.append(row["intensidade"])
    if row["esforco"]:
        partes.append(f"esforço {row['esforco']}")
    return " · ".join(partes)


def _historico(db, user_id: int, hoje: date, semanas: int) -> str:
    """Os treinos finalizados no período, o mais recente primeiro: a musculação com as séries de cada
    exercício; corrida, cardio e atividades com tempo, distância e esforço."""
    titulo = f'<h2>HISTÓRICO</h2><p class="mudo">Treinos registrados nas últimas {semanas} semanas.</p>'
    sessoes = db.execute(
        "SELECT * FROM sessoes WHERE user_id = ? AND finalizada_em IS NOT NULL AND data > ? AND data <= ? "
        "ORDER BY data DESC, finalizada_em DESC",
        (user_id, (hoje - timedelta(weeks=semanas)).isoformat(), hoje.isoformat()),
    ).fetchall()
    if not sessoes:
        return f"<h2>HISTÓRICO</h2><p>Sem treinos registrados nas últimas {semanas} semanas.</p>"
    blocos = []
    for s in sessoes:
        quando = date.fromisoformat(s["data"]).strftime("%d/%m")
        cabeca = f'<h3><span class="num">{quando}</span> · {escape(s["nome"])}</h3>'
        if s["tipo"] != "musculacao":
            blocos.append(f'<div class="bloco">{cabeca}<p>{escape(_aerobico(s))}</p></div>')
            continue
        por_ex: dict[str, list] = {}
        for x in db.execute(
            "SELECT exercicio_id, carga_kg, reps, tipo FROM series WHERE sessao_id = ? "
            "ORDER BY ordem_exercicio, ordem",
            (s["id"],),
        ):
            por_ex.setdefault(x["exercicio_id"], []).append(x)
        linhas = "".join(
            f"<tr><td>{escape(ex.nome if (ex := por_id(i)) else i)}</td>"
            f'<td class="num">{_series(series)}</td></tr>'
            for i, series in por_ex.items()
        )
        corpo = f"<table>{linhas}</table>" if linhas else '<p class="mudo">Registrado sem as cargas.</p>'
        blocos.append(f'<div class="bloco">{cabeca}{corpo}</div>')
    return titulo + "".join(blocos)


def montar_html(db, user_id: int, partes: set[str], hoje: date, semanas: int = 4) -> str | None:
    """HTML do PDF, ou None quando nenhuma das partes pedidas existe (nada para exportar). O histórico
    sempre existe: sem treinos no período, diz isso."""
    tem_plano = "plano" in partes and plano_ativo(db, user_id) is not None
    tem_dieta = "dieta" in partes and _cardapio.ativo(db, user_id) is not None
    if not (tem_plano or tem_dieta or "historico" in partes):
        return None
    corpo = (
        (_plano(db, user_id, hoje) if "plano" in partes else "")
        + (_dieta(db, user_id) if "dieta" in partes else "")
        + (_historico(db, user_id, hoje, semanas) if "historico" in partes else "")
    )
    return (
        f'<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><style>{CSS}</style></head><body>'
        f'<div class="capa"><h1>HACHIBU</h1><p>Exportado em {hoje.strftime("%d/%m/%Y")}</p></div>'
        f"{corpo}</body></html>"
    )


def _buscar(url: str, fontes: Path) -> None:
    """Só as fontes do app: nenhum outro arquivo do servidor nem endereço de rede entra no PDF, mesmo se um
    dia algum texto escapar sem `escape` (defesa em camadas contra SSRF e leitura de arquivo local)."""
    if not url.startswith("file://"):
        raise ValueError(f"recurso externo recusado: {url}")
    caminho = Path(unquote(urlparse(url).path)).resolve()
    if not caminho.is_relative_to(fontes.resolve()):
        raise ValueError(f"arquivo fora das fontes recusado: {url}")


def gerar_pdf(html: str, fontes: Path) -> bytes:
    # Importa só quando usa: carrega o Pango, pesado para o resto do app.
    from weasyprint import HTML
    from weasyprint.urls import URLFetcher

    class SoFontes(URLFetcher):
        def fetch(self, url, headers=None):
            _buscar(url, fontes)  # recusa com ValueError: o WeasyPrint registra e segue sem o recurso
            return super().fetch(url, headers)

    return HTML(string=html, base_url=str(fontes) + "/", url_fetcher=SoFontes()).write_pdf()


@router.get("/exportar.pdf")
def exportar(
    request: Request, user_id: UserId, db: Db, partes: str = "", semanas: int = Query(4, ge=1, le=52)
) -> Response:
    pedidas = {p.strip() for p in partes.split(",") if p.strip()} or PADRAO
    if pedidas - PARTES:
        raise HTTPException(422, "parte_desconhecida")
    dia = data_de_hoje(request)
    html = montar_html(db, user_id, pedidas, date.fromisoformat(dia), semanas)
    if html is None:
        raise HTTPException(404, "nada_para_exportar")
    static = request.app.state.settings.static_dir
    fontes = Path(static) / "fonts" if static and (Path(static) / "fonts").is_dir() else FONTES_DEV
    return Response(
        gerar_pdf(html, fontes),
        media_type="application/pdf",
        # inline: no iPhone abre no visualizador (com compartilhar), em vez de ir para Downloads
        headers={"Content-Disposition": f'inline; filename="hachibu-{dia}.pdf"'},
    )
