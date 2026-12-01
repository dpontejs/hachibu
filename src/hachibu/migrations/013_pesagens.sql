-- Pesagens ao longo do tempo (o Perfil guarda só um peso). Uma por dia: pesar de novo no mesmo dia corrige.
CREATE TABLE pesagens (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    peso_kg REAL NOT NULL CHECK (peso_kg BETWEEN 30 AND 250),
    criado_em TEXT NOT NULL,
    UNIQUE (user_id, data)
)
