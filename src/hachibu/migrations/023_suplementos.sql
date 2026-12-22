-- Rotina de suplementos: nome, dose, horários do dia (JSON, "HH:MM") e, se conta na dieta, o alimento e gramas.
CREATE TABLE suplementos (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    nome TEXT NOT NULL,
    dose TEXT NOT NULL,
    horarios TEXT NOT NULL,
    alimento_id INTEGER,
    gramas REAL,
    ativo INTEGER NOT NULL DEFAULT 1,
    criado_em TEXT NOT NULL
);
CREATE INDEX suplementos_usuario ON suplementos(user_id, ativo);
-- Cada dose tomada (um por suplemento, dia e horário). Com alimento, a refeição que entrou no diário.
CREATE TABLE suplementos_tomados (
    id INTEGER PRIMARY KEY,
    suplemento_id INTEGER NOT NULL REFERENCES suplementos(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    horario TEXT NOT NULL,
    meal_id INTEGER REFERENCES meals(id) ON DELETE SET NULL,
    criado_em TEXT NOT NULL,
    UNIQUE (suplemento_id, data, horario)
)
