"""Formato do plano semanal: o mesmo para o plano base, a proposta do coach e a versão gravada."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Tecnica = Literal["drop_set", "rest_pause", "falha"]
TipoSerie = Literal["normal", "aquecimento", "drop", "rest_pause", "falha"]
# SQL: série que conta como treino feito (aquecimento, queda do drop e rest-pause não são uma série a mais).
DE_TRABALHO = "tipo IN ('normal', 'falha')"
TECNICAS = {"drop_set": "drop set", "rest_pause": "rest-pause", "falha": "até a falha"}


class ExercicioPlano(BaseModel):
    model_config = ConfigDict(extra="forbid")
    exercicio_id: str
    series: int = Field(ge=1, le=10)
    reps_min: int = Field(ge=1, le=30)
    reps_max: int = Field(ge=1, le=30)
    descanso_s: int = Field(default=90, ge=15, le=600)
    tecnica: Tecnica | None = Field(
        default=None,
        description="só na última série: drop_set (baixa a carga e segue sem descanso), rest_pause (pausa de "
        "15 s e segue com a mesma carga) ou falha. Vazio = séries normais",
    )
    biset: bool = Field(
        default=False,
        description="true = sem descanso, emendado com o PRÓXIMO exercício da lista (três seguidos: triset)",
    )

    @field_validator("tecnica", mode="before")
    @classmethod
    def _vazia(cls, v):
        # O conversor de schema do Gemini manda todos os campos: texto vazio é "não usado".
        return v or None

    @model_validator(mode="after")
    def _faixa(self):
        if self.reps_max < self.reps_min:
            raise ValueError("reps_max menor que reps_min")
        return self

    def tecnicas(self) -> str:
        """Ex.: " · drop set na última · biset com o próximo" (vazio sem técnica)."""
        partes = [f"{TECNICAS[self.tecnica]} na última"] if self.tecnica else []
        return "".join(f" · {p}" for p in partes + ["biset com o próximo"] * self.biset)


class PassoCorrida(BaseModel):
    """Um bloco do treino de corrida: tempo OU distância numa zona (Z1–Z5), com repetições e recuperação
    (ex.: 6 × (2 min Z4 + 1 min Z1)). O plano guarda a zona; o ritmo sai das zonas do teste mais recente."""

    model_config = ConfigDict(extra="forbid")
    duracao_min: float | None = Field(default=None, gt=0, le=180)
    distancia_m: int | None = Field(default=None, ge=100, le=42195)
    zona: int = Field(ge=1, le=5)
    repeticoes: int = Field(default=1, ge=1, le=30)
    recuperacao_min: float | None = Field(default=None, gt=0, le=10)

    @model_validator(mode="before")
    @classmethod
    def _zero_e_nao_usado(cls, dados):
        # O conversor de schema do Gemini manda todos os campos: zero é "não usado" (e vale o padrão).
        if isinstance(dados, dict):
            dados = {k: v for k, v in dados.items() if not (v == 0 and k != "zona")}
        return dados

    @model_validator(mode="after")
    def _tempo_ou_distancia(self):
        if (self.duracao_min is None) == (self.distancia_m is None):
            raise ValueError("cada bloco tem tempo (duracao_min) ou distância (distancia_m), um dos dois")
        return self

    def minutos(self) -> float | None:
        if self.duracao_min is None:
            return None
        return self.repeticoes * (self.duracao_min + (self.recuperacao_min or 0))


class CorridaPlano(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # True: o treino vem da semana atual da progressão de iniciante (o plano guarda só a marcação).
    progressao: bool = False
    tipo: Literal["corrida_caminhada", "leve", "intervalado", "longao"]
    duracao_min: int = Field(ge=5, le=240)
    corre_min: float | None = Field(default=None, ge=0, le=240)
    anda_min: float | None = Field(default=None, ge=0, le=30)
    repeticoes: int | None = Field(default=None, ge=1, le=30)
    esforco_alvo: str = Field(max_length=10)
    blocos: list[PassoCorrida] = Field(default_factory=list, max_length=10)

    @model_validator(mode="after")
    def _coerente(self):
        if self.progressao and self.tipo != "corrida_caminhada":
            raise ValueError("progressao só vale para tipo corrida_caminhada")
        # O conversor de schema do Gemini obriga todos os campos: blocos fora de corrida e caminhada
        # (ou zerados) são enchimento e viram None, para não virar diferença falsa nem plano estranho.
        if self.tipo != "corrida_caminhada" or not self.corre_min:
            self.corre_min = self.anda_min = self.repeticoes = None
        _conferir_duracao(self.blocos, self.duracao_min, 240)
        return self


def _conferir_duracao(blocos: list[PassoCorrida], duracao_min: int, teto: int) -> None:
    """Blocos só por tempo: a duração precisa bater com a soma deles (nada é trocado em silêncio) e a soma
    não escapa do teto."""
    minutos = [b.minutos() for b in blocos]
    if minutos and None not in minutos:
        soma = sum(minutos)
        if soma > teto:
            raise ValueError(f"a soma dos blocos ({soma:g} min) passa de {teto} min")
        if abs(soma - duracao_min) > max(2, 0.1 * soma):
            raise ValueError(f"a duração ({duracao_min} min) não bate com a soma dos blocos ({soma:g} min)")


class PedalPlano(BaseModel):
    """Treino de bicicleta de quem tem o ciclismo como modalidade: blocos por zona, sempre por tempo (a
    distância na bike depende do terreno e do vento). O alvo de cada zona vem do FTP, da FC ou do esforço."""

    model_config = ConfigDict(extra="forbid")
    tipo: Literal["base", "ritmo", "intervalado", "longo"]
    duracao_min: int = Field(ge=10, le=300)
    esforco_alvo: str = Field(max_length=10)
    blocos: list[PassoCorrida] = Field(default_factory=list, max_length=10)

    @model_validator(mode="after")
    def _coerente(self):
        if any(b.distancia_m is not None for b in self.blocos):
            raise ValueError("no pedal os blocos vão por tempo (duracao_min), não por distância")
        _conferir_duracao(self.blocos, self.duracao_min, 300)
        return self


Modalidade = Literal["bicicleta", "eliptico", "caminhada", "escada", "remo"]


class CardioPlano(BaseModel):
    """Cardio que não é corrida (bicicleta, elíptico, caminhada…). Leve não conta como treino pesado."""

    model_config = ConfigDict(extra="forbid")
    modalidade: Modalidade
    duracao_min: int = Field(ge=5, le=120)
    intensidade: Literal["leve", "moderada"]


class AtividadePlano(BaseModel):
    """Outra modalidade que o aluno pratica (jiu-jitsu, futebol, natação, dança…). Texto livre: o Hachibu não
    prescreve o treino dela, só a encaixa na semana. Moderada ou intensa conta como dia de treino."""

    model_config = ConfigDict(extra="forbid")
    nome: str = Field(min_length=2, max_length=30)
    duracao_min: int = Field(ge=10, le=240)
    intensidade: Literal["leve", "moderada", "intensa"]


NOMES_DE_NADA = {"", "-", "n/a", "na", "nenhum", "nenhuma", "descanso", "sem atividade", "nada", "none"}


def _atividade_enchimento(atividade) -> bool:
    """O que o Gemini manda quando é obrigado a preencher a atividade de um dia sem atividade: nome vazio
    ou de "nada", ou duração abaixo do mínimo. Vira None (sem diferença falsa e sem derrubar a proposta)."""
    if not isinstance(atividade, dict):
        return False
    nome = " ".join(str(atividade.get("nome") or "").split()).casefold().rstrip(".")
    duracao = atividade.get("duracao_min")
    return nome in NOMES_DE_NADA or len(nome) < 2 or not isinstance(duracao, int | float) or duracao < 10


class DiaPlano(BaseModel):
    model_config = ConfigDict(extra="forbid")

    @model_validator(mode="before")
    @classmethod
    def _recuperacao_antiga(cls, dados):
        """Planos gravados antes do cardio guardavam a recuperação como tipo de corrida: vira cardio leve.

        As versões são fotos imutáveis no banco, então o formato antigo precisa continuar legível.
        """
        if isinstance(dados, dict):
            # O schema do Gemini obriga a preencher o opcional: sem nome ou sem minutos é enchimento.
            # O mesmo para o pedal: sem duração de verdade (0, vazio) é enchimento.
            pedal = dados.get("pedal")
            if isinstance(pedal, dict) and not (
                isinstance(pedal.get("duracao_min"), int | float) and pedal["duracao_min"] >= 10
            ):
                dados = {**dados, "pedal": None}
            if _atividade_enchimento(dados.get("atividade")):
                dados = {**dados, "atividade": None}
            corrida = dados.get("corrida")
            if isinstance(corrida, dict) and corrida.get("tipo") == "recuperacao":
                dados = {
                    **dados,
                    "corrida": None,
                    "cardio": dados.get("cardio")
                    or {
                        "modalidade": "caminhada",
                        "duracao_min": corrida.get("duracao_min", 30),
                        "intensidade": "leve",
                    },
                }
        return dados

    dia: int = Field(ge=0, le=6)  # 0 = segunda
    nome: str = Field(max_length=40)
    exercicios: list[ExercicioPlano] = Field(default_factory=list, max_length=15)
    corrida: CorridaPlano | None = None
    pedal: PedalPlano | None = None
    cardio: CardioPlano | None = None
    atividade: AtividadePlano | None = None

    @model_validator(mode="after")
    def _biset_precisa_de_par(self):
        # O último do dia não tem próximo (ex.: o par dele foi tirado).
        if self.exercicios and self.exercicios[-1].biset:
            self.exercicios[-1] = self.exercicios[-1].model_copy(update={"biset": False})
        return self


class PlanoIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    dias: list[DiaPlano] = Field(min_length=7, max_length=7)

    @model_validator(mode="after")
    def _sete_dias(self):
        if sorted(d.dia for d in self.dias) != list(range(7)):
            raise ValueError("o plano precisa ter os 7 dias da semana, de 0 (segunda) a 6 (domingo)")
        self.dias.sort(key=lambda d: d.dia)
        return self
