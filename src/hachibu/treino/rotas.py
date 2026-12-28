"""Rotas do treino: a semana com os exercícios e a corrida da semana atual, e o catálogo.

Não há rota que gere o plano: ele nasce da conversa com o coach (rascunho em código + proposta aprovada).
Depois, o aluno também ajusta os exercícios de um dia pela tela.
"""

from datetime import date
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from hachibu.auth import UserId
from hachibu.db import Db
from hachibu.diario import _hoje
from hachibu.memorias import listar as listar_memorias
from hachibu.perfil import ler_perfil, recalcular_pela_formula
from hachibu.treino.aerobico import estado_progressao
from hachibu.treino.ciclismo import alvos_ciclismo
from hachibu.treino.ciclo import ajustar, ler_ciclo
from hachibu.treino.exercicios import buscar, por_id, substitutos, visivel
from hachibu.treino.fila import dados_da_fila
from hachibu.treino.modelos import DiaPlano, ExercicioPlano, PlanoIn
from hachibu.treino.repositorio import desativar_plano, gravar_plano, plano_ativo, semana_corrida
from hachibu.treino.validador import corrida_efetiva, validar_plano
from hachibu.treino.zonas import zonas_atuais

router = APIRouter(prefix="/api")


def _perfil(db, user_id: int):
    perfil = ler_perfil(db, user_id)
    if perfil is None:
        raise HTTPException(409, "perfil_incompleto")
    return perfil


def montar_semana(plano: PlanoIn, semana: int) -> list[dict]:
    """Dias com o nome de cada exercício e a corrida já resolvida para a semana atual da progressão."""
    dias = []
    for dia in plano.dias:
        exercicios = []
        for e in dia.exercicios:
            ex = por_id(e.exercicio_id)
            exercicios.append(
                e.model_dump()
                | {"nome": ex.nome if ex else e.exercicio_id, "grupo": ex.grupo if ex else None}
            )
        corrida = corrida_efetiva(dia.corrida, semana)
        dias.append(
            {
                "dia": dia.dia,
                "nome": dia.nome,
                "exercicios": exercicios,
                "corrida": corrida.model_dump() if corrida else None,
                "pedal": dia.pedal.model_dump() if dia.pedal else None,
                "cardio": dia.cardio.model_dump() if dia.cardio else None,
                "atividade": dia.atividade.model_dump() if dia.atividade else None,
            }
        )
    return dias


def _ciclo(db, user_id: int, plano: PlanoIn, perfil) -> dict | None:
    """Onde o ciclo está e como cada dia fica nesta semana (`dias` do plano continua sendo a base,
    que se edita)."""
    ciclo = ler_ciclo(db, user_id, plano)
    if ciclo is None or ciclo["concluido"]:
        return ciclo
    dias = ajustar(plano, perfil, ciclo["semana"])
    return ciclo | {"dias": [[e.model_dump(include={"series", "tecnica", "rir"}) for e in d] for d in dias]}


@router.get("/plano")
def obter_plano(request: Request, user_id: UserId, db: Db) -> dict:
    ativo = plano_ativo(db, user_id)
    if ativo is None:
        raise HTTPException(404, "plano_inexistente")
    meta, plano = ativo
    perfil = _perfil(db, user_id)
    semana = semana_corrida(db, user_id)
    condicoes = any(m.tipo == "condicao" for m in listar_memorias(db, user_id))
    atuais = zonas_atuais(db, user_id)
    return {
        "versao": meta["versao"],
        "origem": meta["origem"],
        "criado_em": meta["criado_em"],
        "semana_corrida": semana,
        "ciclo": _ciclo(db, user_id, plano, perfil),
        "progressao": estado_progressao(db, user_id),
        "dias": montar_semana(plano, semana),
        # O perfil pode ter mudado depois do plano: o aluno vê o que deixou de valer.
        "avisos": validar_plano(plano, perfil, semana_corrida=semana),
        "tem_condicoes": condicoes or bool(perfil.condicoes_saude and perfil.condicoes_saude.strip()),
        "fila": dados_da_fila(db, user_id, plano, date.fromisoformat(_hoje(request)), semana),
        # Derivada do perfil até o aluno poder escolher (corrida, ciclismo ou cardio de apoio).
        "modalidade": perfil.modalidade or ("cardio" if perfil.corridas_semana == 0 else "corrida"),
        # Ritmo de cada zona (do teste mais recente), para a tela mostrar o pace dos blocos; None sem teste.
        "zonas_corrida": [{"zona": z["zona"], "pace": z["pace"]} for z in atuais["zonas"]]
        if atuais
        else None,
        # O alvo de cada zona do pedal: potência, senão FC; só esforço não vira alvo (o bloco já diz a zona).
        "zonas_ciclismo": alvos_ciclismo(db, user_id),
    }


class EdicaoDiaIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    versao_base: int
    exercicios: list[ExercicioPlano] = Field(min_length=1, max_length=15)


@router.put("/plano/dias/{dia}/exercicios")
def editar_dia(
    dia: Annotated[int, Path(ge=0, le=6)], dados: EdicaoDiaIn, request: Request, user_id: UserId, db: Db
) -> dict:
    """O aluno muda à mão a musculação de um dia. Só a estrutura barra: o que foge do perfil volta em
    `avisos`, como num plano importado. Grava uma versão nova; a sessão já aberta não muda."""
    _perfil(db, user_id)
    ativo = plano_ativo(db, user_id)
    if ativo is None:
        raise HTTPException(404, "plano_inexistente")
    meta, plano = ativo
    if meta["versao"] != dados.versao_base:
        raise HTTPException(409, "plano_mudou")
    if not plano.dias[dia].exercicios:
        raise HTTPException(422, "dia_sem_musculacao")
    ids = [e.exercicio_id for e in dados.exercicios]
    if any(visivel(i, user_id) is None for i in ids):
        raise HTTPException(422, "exercicio_inexistente")
    if len(set(ids)) < len(ids):
        raise HTTPException(422, "exercicio_repetido")
    novo_dia = DiaPlano.model_validate(plano.dias[dia].model_dump() | {"exercicios": dados.exercicios})
    if novo_dia != plano.dias[dia]:
        novo = PlanoIn(dias=[novo_dia if d.dia == dia else d for d in plano.dias])
        gravar_plano(db, user_id, novo, "coach", ["Editado pelo aluno na tela."])
        recalcular_pela_formula(db, user_id)
    return obter_plano(request, user_id, db)


@router.delete("/plano", status_code=204)
def apagar_plano(user_id: UserId, db: Db) -> Response:
    """Recomeçar: o plano ativo sai (a versão fica no histórico) e o próximo nasce de nova conversa."""
    if not desativar_plano(db, user_id):
        raise HTTPException(404, "plano_inexistente")
    recalcular_pela_formula(db, user_id)  # sem plano, o gasto de treino volta a sair do perfil
    return Response(status_code=204)


@router.get("/exercicios/{exercicio_id}/substitutos")
def listar_substitutos(exercicio_id: str, user_id: UserId, db: Db) -> list[dict]:
    """Trocas do mesmo movimento e do mesmo grupo, no equipamento do perfil (academia lotada)."""
    perfil = ler_perfil(db, user_id)
    if perfil is None:
        raise HTTPException(409, "perfil_incompleto")
    return [
        {"id": e.id, "nome": e.nome, "grupo": e.grupo, "tipo": tipo}
        for e, tipo in substitutos(exercicio_id, perfil.equipamento, user_id)
    ]


@router.get("/exercicios")
def buscar_exercicios(user_id: UserId, q: str = "") -> list[dict]:
    return [
        {
            "id": e.id,
            "nome": e.nome,
            "grupo": e.grupo,
            "equipamentos": list(e.equipamentos),
            "meu": e.dono is not None,
        }
        for e in buscar(q, user_id)
    ]
