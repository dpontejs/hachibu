"""Migração 012: recriar `sessoes` (o CHECK de tipo ganha 'atividade') sem perder séries nem exercícios.

Com foreign_keys=ON, um DROP TABLE sessoes apagaria em cascata as séries de todas as sessões.
"""

import sqlite3

import pytest

from hachibu.db import MIGRATIONS_DIR, connect, migrate


def _banco_ate_011(caminho: str) -> None:
    conn = connect(caminho)
    conn.execute("CREATE TABLE schema_version (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)")
    for arquivo in sorted(MIGRATIONS_DIR.glob("*.sql")):
        if arquivo.name >= "012":
            break
        conn.execute("BEGIN")
        for comando in arquivo.read_text().split(";"):
            if comando.strip():
                conn.execute(comando)
        conn.execute("INSERT INTO schema_version VALUES (?, 'x')", (arquivo.name,))
        conn.execute("COMMIT")
    conn.execute("INSERT INTO users (id, email, senha_hash, criado_em) VALUES (1, 'a@x.com', 'h', 'x')")
    conn.execute(
        "INSERT INTO sessoes (id, user_id, tipo, data, nome, iniciada_em, finalizada_em, local) "
        "VALUES (7, 1, 'musculacao', '2026-11-28', 'Superior A', 'x', 'y', 'Smart Fit')"
    )
    conn.execute("INSERT INTO sessao_exercicios VALUES (7, 0, 'supino_reto', 3, 8, 12, 90)")
    conn.execute("INSERT INTO series VALUES (7, 0, 0, 'supino_reto', 40, 10, 'x')")
    conn.execute("INSERT INTO series VALUES (7, 0, 1, 'supino_reto', 40, 9, 'x')")
    conn.execute(
        "INSERT INTO sessoes (id, user_id, tipo, data, nome, iniciada_em, finalizada_em, duracao_min, "
        "esforco, semana_progressao) VALUES (8, 1, 'corrida', '2026-11-29', 'Corrida', 'x', 'y', 30, 6, 2)"
    )
    conn.close()


def test_migracao_012_preserva_series_e_aceita_atividade(tmp_path):
    caminho = str(tmp_path / "t.db")
    _banco_ate_011(caminho)
    conn = connect(caminho)
    # A partir da 011, a 012 é a primeira aplicada (as posteriores vêm junto).
    assert migrate(conn)[0] == "012_atividade_feita.sql"
    assert conn.execute("SELECT COUNT(*) FROM series WHERE sessao_id = 7").fetchone()[0] == 2
    assert (
        conn.execute("SELECT exercicio_id FROM sessao_exercicios WHERE sessao_id = 7").fetchone()[0]
        == "supino_reto"
    )
    corrida = conn.execute(
        "SELECT duracao_min, esforco, semana_progressao FROM sessoes WHERE id = 8"
    ).fetchone()
    assert tuple(corrida) == (30, 6, 2)
    conn.execute(
        "INSERT INTO sessoes (user_id, tipo, data, nome, iniciada_em, finalizada_em, duracao_min, "
        "intensidade) VALUES (1, 'atividade', '2026-11-30', 'Jiu-jitsu', 'x', 'y', 60, 'intensa')"
    )
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(
            "INSERT INTO sessoes (user_id, tipo, data, nome, iniciada_em) VALUES (1, 'yoga', 'd', 'n', 'x')"
        )
    indices = {
        r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL")
    }
    assert {"sessoes_usuario", "sessoes_uma_aberta", "series_exercicio"} <= indices
    tabelas = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    assert not {t for t in tabelas if t.startswith("copia_")}
    fk = conn.execute("PRAGMA foreign_key_list(series)").fetchone()
    assert (fk["table"], fk["on_delete"]) == ("sessoes", "CASCADE")
    # As chaves estrangeiras continuam valendo: apagar a sessão leva as séries junto.
    conn.execute("DELETE FROM sessoes WHERE id = 7")
    assert conn.execute("SELECT COUNT(*) FROM series").fetchone()[0] == 0
    assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
