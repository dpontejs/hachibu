"""Ciclismo: zonas Z1–Z5 com o mesmo nome, esforço e teste da fala da corrida, e o alvo da melhor medida que o
aluno tiver.

- Com medidor de potência: % do FTP (a potência sustentável por cerca de uma hora), no modelo de Coggan
  resumido a 5 zonas. O FTP sai do teste de 20 min no máximo × 0,95, ou é informado.
- Sem medidor, com a FC de repouso no perfil: Karvonen, a mesma conta da corrida.
- Sem nada: só o esforço 1–10 e o teste da fala.
"""

from datetime import UTC, date, datetime

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator

from hachibu.auth import UserId
from hachibu.db import Db
from hachibu.diario import _hoje as data_de_hoje
from hachibu.treino.zonas import RETESTE, ZONAS, fc_do_perfil

router = APIRouter(prefix="/api")

# % do FTP de cada zona (Coggan: Z1 até 55%, Z2 56–75%, Z3 76–90%, Z4 91–105%, Z5 106–120%)
FTP = {1: (None, 0.55), 2: (0.56, 0.75), 3: (0.76, 0.90), 4: (0.91, 1.05), 5: (1.06, 1.20)}
FATOR_20MIN = 0.95


def zonas_ciclismo(
    ftp_w: int | None = None, fc_max: int | None = None, fc_repouso: int | None = None
) -> list[dict]:
    saida = []
    for zona, nome, _, _, esforco, fala, fc_de, fc_ate in ZONAS:
        potencia = None
        if ftp_w:
            de, ate = FTP[zona]
            ate_w = round(ate * ftp_w)
            potencia = f"até {ate_w} W" if de is None else f"{round(de * ftp_w)}–{ate_w} W"
        fc = None
        if fc_max and fc_repouso:
            reserva = fc_max - fc_repouso
            fc = f"{round(fc_repouso + fc_de * reserva)}–{round(fc_repouso + fc_ate * reserva)}"
        saida.append(
            {"zona": zona, "nome": nome, "potencia": potencia, "fc": fc, "esforco": esforco, "fala": fala}
        )
    return saida


class TesteCiclismoIn(BaseModel):
    """O teste de 20 min (a potência média) ou o FTP já conhecido: um dos dois."""

    model_config = ConfigDict(extra="forbid")
    potencia_20min_w: int | None = Field(default=None, ge=50, le=600)
    ftp_w: int | None = Field(default=None, ge=50, le=600)
    data: date | None = None

    @model_validator(mode="after")
    def _um_dos_dois(self):
        if (self.potencia_20min_w is None) == (self.ftp_w is None):
            raise ValueError("informe a potência média do teste de 20 min ou o FTP, um dos dois")
        return self

    def ftp(self) -> int:
        return self.ftp_w or round(self.potencia_20min_w * FATOR_20MIN)


class DataNoFuturo(ValueError):
    pass


def registrar_teste(db, user_id: int, dados: TesteCiclismoIn, hoje: date) -> dict:
    data = dados.data or hoje
    if data > hoje:
        raise DataNoFuturo("a data do teste não pode ser no futuro")
    db.execute(
        "INSERT INTO testes_ciclismo (user_id, data, ftp_w, criado_em) VALUES (?, ?, ?, ?)",
        (user_id, data.isoformat(), dados.ftp(), datetime.now(UTC).isoformat()),
    )
    return zonas_atuais(db, user_id)


def zonas_atuais(db, user_id: int) -> dict:
    """Sempre há zonas: sem teste, por FC (se o perfil tiver) ou só por esforço."""
    teste = db.execute(
        "SELECT data, ftp_w FROM testes_ciclismo WHERE user_id = ? ORDER BY data DESC, id DESC LIMIT 1",
        (user_id,),
    ).fetchone()
    fc_max, fc_repouso = fc_do_perfil(db, user_id)
    return {
        "ftp_w": teste["ftp_w"] if teste else None,
        "teste": dict(teste) if teste else None,
        "zonas": zonas_ciclismo(teste["ftp_w"] if teste else None, fc_max, fc_repouso),
        "reteste_em": (date.fromisoformat(teste["data"]) + RETESTE).isoformat() if teste else None,
    }


def alvos_ciclismo(db, user_id: int) -> list[dict] | None:
    """O alvo de cada zona do pedal, para a tela, o card e o PDF: potência, senão FC. Só esforço não vira
    alvo (o bloco já diz a zona); sem nenhum, None."""
    alvos = [
        {"zona": z["zona"], "pace": z["potencia"] or (z["fc"] and f"{z['fc']} bpm")}
        for z in zonas_atuais(db, user_id)["zonas"]
    ]
    return [a for a in alvos if a["pace"]] or None


@router.post("/ciclismo/testes", status_code=201)
def post_teste(dados: TesteCiclismoIn, request: Request, user_id: UserId, db: Db) -> dict:
    try:
        return registrar_teste(db, user_id, dados, date.fromisoformat(data_de_hoje(request)))
    except DataNoFuturo as e:
        raise HTTPException(422, str(e)) from None


@router.get("/ciclismo/zonas")
def get_zonas(user_id: UserId, db: Db) -> dict:
    return zonas_atuais(db, user_id)
