-- Teste de corrida (Cooper 12 min, 2,4 km ou prova): as zonas Z1–Z5 saem do mais recente.
CREATE TABLE testes_corrida (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    distancia_m INTEGER NOT NULL,
    tempo_s INTEGER NOT NULL,
    fc_media INTEGER,
    criado_em TEXT NOT NULL
);
CREATE INDEX testes_corrida_usuario ON testes_corrida(user_id, data);
-- FC opcional, para as zonas por Karvonen: sem a de repouso, as zonas ficam só com ritmo e esforço.
ALTER TABLE profiles ADD COLUMN fc_max INTEGER;
ALTER TABLE profiles ADD COLUMN fc_repouso INTEGER
