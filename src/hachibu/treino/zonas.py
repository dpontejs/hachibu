"""Teste de corrida e zonas de treino Z1–Z5.

O teste pode ser o de Cooper (o mais longe possível em 12 min, alternando caminhada e corrida: serve ao
iniciante), 2,4 km ou uma prova recente. Todos entram na mesma conta: o VDOT de Daniels e Gilbert, que estima
o VO2 de quem fez aquela distância naquele tempo. Cada zona é uma faixa de % do VDOT, e o ritmo dela sai da
conta inversa. As zonas saem sempre do teste mais recente: refazer o teste atualiza tudo.

FC (opcional): Karvonen, % da reserva (FC máx − FC de repouso) + FC de repouso. Sem a FC de repouso, só ritmo
e esforço. Sem a FC máxima, a estimativa de Tanaka (208 − 0,7 × idade).
"""

import math
from datetime import UTC, date, datetime, timedelta

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator

from hachibu.auth import UserId
from hachibu.db import Db
from hachibu.diario import _hoje as data_de_hoje

router = APIRouter(prefix="/api")

# (zona, nome, % do VDOT de, até, esforço 1–10, teste da fala, % da reserva de FC de, até)
ZONAS = [
    (1, "Recuperação", 0.50, 0.60, "1-2", "conversa à vontade", 0.50, 0.60),
    (2, "Rodagem", 0.60, 0.75, "3-4", "dá para conversar", 0.60, 0.70),
    (3, "Moderado", 0.75, 0.84, "5-6", "frases curtas", 0.70, 0.80),
    # Limiar até 88%: o T de Daniels (83–88%). Acima disso já é ritmo de intervalado.
    (4, "Limiar", 0.84, 0.88, "7-8", "poucas palavras", 0.80, 0.90),
    (5, "Intervalado", 0.88, 1.05, "9-10", "não dá para falar", 0.90, 1.00),
]
RETESTE = timedelta(weeks=6)
VELOCIDADE_MAXIMA = 6.5  # m/s (~2:34/km): acima disso o teste foi digitado errado
VELOCIDADE_MINIMA = 0.95  # m/s (3,4 km/h, caminhada lenta): abaixo, horas no lugar de minutos (VDOT negativo)
# As tabelas de Daniels começam no VDOT 30, e o custo de O2 da fórmula é o da corrida: abaixo disso (quem
# caminhou boa parte do Cooper) as zonas são uma extrapolação, e a tela e o coach dizem isso.
VDOT_TABELADO = 30


def vdot(distancia_m: float, tempo_s: float) -> float:
    """Daniels e Gilbert: o custo de O2 da velocidade dividido pela fração do VO2máx sustentável no tempo."""
    t = tempo_s / 60
    v = distancia_m / t  # m/min
    vo2 = -4.60 + 0.182258 * v + 0.000104 * v**2
    fracao = 0.8 + 0.1894393 * math.exp(-0.012778 * t) + 0.2989558 * math.exp(-0.1932605 * t)
    return vo2 / fracao


def _pace_s(vdot_: float, fracao: float) -> float:
    """Segundos por km na velocidade que custa `fracao` do VDOT (a conta inversa do custo de O2)."""
    alvo = vdot_ * fracao
    a, b, c = 0.000104, 0.182258, -4.60 - alvo
    v = (-b + math.sqrt(b * b - 4 * a * c)) / (2 * a)  # m/min
    return 60_000 / v


def pace(segundos: float) -> str:
    s = round(segundos)
    return f"{s // 60}:{s % 60:02d}"


def zonas(vdot_: float, fc_max: int | None = None, fc_repouso: int | None = None) -> list[dict]:
    saida = []
    for zona, nome, de, ate, esforco, fala, fc_de, fc_ate in ZONAS:
        lento, rapido = round(_pace_s(vdot_, de)), round(_pace_s(vdot_, ate))
        fc = None
        if fc_max and fc_repouso:
            reserva = fc_max - fc_repouso
            fc = f"{round(fc_repouso + fc_de * reserva)}–{round(fc_repouso + fc_ate * reserva)}"
        saida.append(
            {
                "zona": zona,
                "nome": nome,
                "pace_lento_s": lento,
                "pace_rapido_s": rapido,
                "pace": f"{pace(lento)}–{pace(rapido)}",
                "esforco": esforco,
                "fala": fala,
                "fc": fc,
            }
        )
    return saida


class TesteIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    distancia_m: int = Field(ge=600, le=42195)
    tempo_s: int = Field(ge=180, le=6 * 3600)
    fc_media: int | None = Field(default=None, ge=40, le=230)
    data: date | None = None

    @model_validator(mode="after")
    def _possivel(self):
        if self.distancia_m / self.tempo_s > VELOCIDADE_MAXIMA:
            raise ValueError("tempo curto demais para a distância: confira o que foi digitado")
        if self.distancia_m / self.tempo_s < VELOCIDADE_MINIMA:
            raise ValueError("tempo longo demais para a distância: o tempo vai em minutos e segundos")
        return self


def registrar_teste(db, user_id: int, dados: TesteIn, hoje: date) -> dict:
    data = dados.data or hoje
    if data > hoje:
        raise HTTPException(422, "data_no_futuro")
    cur = db.execute(
        "INSERT INTO testes_corrida (user_id, data, distancia_m, tempo_s, fc_media, criado_em) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (
            user_id,
            data.isoformat(),
            dados.distancia_m,
            dados.tempo_s,
            dados.fc_media,
            datetime.now(UTC).isoformat(),
        ),
    )
    return {"id": cur.lastrowid, "data": data.isoformat()}


def fc_do_perfil(db, user_id: int) -> tuple[int | None, int | None]:
    """(FC máxima, FC de repouso) do perfil; a máxima informada ou a de Tanaka (208 − 0,7 × idade)."""
    perfil = db.execute(
        "SELECT idade, fc_max, fc_repouso FROM profiles WHERE user_id = ?", (user_id,)
    ).fetchone()
    if perfil is None:
        return None, None
    fc_max = perfil["fc_max"] or (round(208 - 0.7 * perfil["idade"]) if perfil["idade"] else None)
    return fc_max, perfil["fc_repouso"]


def zonas_atuais(db, user_id: int) -> dict | None:
    """As zonas do teste mais recente, com a FC do perfil se houver; None sem teste."""
    teste = db.execute(
        "SELECT data, distancia_m, tempo_s, fc_media FROM testes_corrida WHERE user_id = ? "
        "ORDER BY data DESC, id DESC LIMIT 1",
        (user_id,),
    ).fetchone()
    if teste is None:
        return None
    fc_max, fc_repouso = fc_do_perfil(db, user_id)
    v = vdot(teste["distancia_m"], teste["tempo_s"])
    return {
        "teste": dict(teste),
        "vdot": round(v, 1),
        "estimativa": v < VDOT_TABELADO,
        "zonas": zonas(v, fc_max, fc_repouso),
        "fc_max": fc_max if fc_repouso else None,
        "reteste_em": (date.fromisoformat(teste["data"]) + RETESTE).isoformat(),
    }


@router.post("/corrida/testes", status_code=201)
def post_teste(dados: TesteIn, request: Request, user_id: UserId, db: Db) -> dict:
    return registrar_teste(db, user_id, dados, date.fromisoformat(data_de_hoje(request)))


@router.get("/corrida/zonas")
def get_zonas(user_id: UserId, db: Db) -> dict:
    atuais = zonas_atuais(db, user_id)
    if atuais is None:
        raise HTTPException(404, "sem_teste")
    return atuais
