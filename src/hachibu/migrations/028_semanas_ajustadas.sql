-- Dias mais altos (praia, festa) compensados nos outros: a diferença em kcal de cada dia da semana (JSON, 7 números)
CREATE TABLE semanas_ajustadas (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    semana TEXT NOT NULL,
    deltas TEXT NOT NULL,
    PRIMARY KEY (user_id, semana)
)
