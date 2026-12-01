-- Outras modalidades feitas (jiu-jitsu, futebol...) viram registros: o CHECK de tipo ganha 'atividade' e
-- entra a coluna intensidade. O SQLite não altera CHECK: a tabela é recriada.
-- Com foreign_keys=ON, apagar `sessoes` apagaria em cascata as séries e os exercícios. Por isso as filhas
-- são copiadas e removidas antes, e voltam depois, iguais às da migração 009.
CREATE TABLE copia_sessao_exercicios AS SELECT * FROM sessao_exercicios;
CREATE TABLE copia_series AS SELECT * FROM series;
DROP TABLE series;
DROP TABLE sessao_exercicios;

CREATE TABLE sessoes_nova (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tipo TEXT NOT NULL CHECK (tipo IN ('musculacao', 'corrida', 'cardio', 'atividade')),
    data TEXT NOT NULL,
    nome TEXT NOT NULL,
    plano_id INTEGER REFERENCES planos(id),
    plano_dia INTEGER,
    local TEXT,
    iniciada_em TEXT NOT NULL,
    finalizada_em TEXT,
    duracao_min REAL,
    distancia_km REAL,
    esforco INTEGER,
    modalidade TEXT,
    semana_progressao INTEGER,
    intensidade TEXT CHECK (intensidade IN ('leve', 'moderada', 'intensa'))
);
INSERT INTO sessoes_nova (id, user_id, tipo, data, nome, plano_id, plano_dia, local, iniciada_em,
    finalizada_em, duracao_min, distancia_km, esforco, modalidade, semana_progressao)
SELECT id, user_id, tipo, data, nome, plano_id, plano_dia, local, iniciada_em, finalizada_em, duracao_min,
    distancia_km, esforco, modalidade, semana_progressao FROM sessoes;
DROP TABLE sessoes;
ALTER TABLE sessoes_nova RENAME TO sessoes;
CREATE INDEX sessoes_usuario ON sessoes(user_id, data);
CREATE UNIQUE INDEX sessoes_uma_aberta ON sessoes(user_id, tipo) WHERE finalizada_em IS NULL;

CREATE TABLE sessao_exercicios (
    sessao_id INTEGER NOT NULL REFERENCES sessoes(id) ON DELETE CASCADE,
    ordem INTEGER NOT NULL,
    exercicio_id TEXT NOT NULL,
    series_planejadas INTEGER NOT NULL,
    reps_min INTEGER NOT NULL,
    reps_max INTEGER NOT NULL,
    descanso_s INTEGER NOT NULL,
    PRIMARY KEY (sessao_id, ordem)
);
CREATE TABLE series (
    sessao_id INTEGER NOT NULL REFERENCES sessoes(id) ON DELETE CASCADE,
    ordem_exercicio INTEGER NOT NULL,
    ordem INTEGER NOT NULL,
    exercicio_id TEXT NOT NULL,
    carga_kg REAL,
    reps INTEGER NOT NULL,
    feita_em TEXT NOT NULL,
    PRIMARY KEY (sessao_id, ordem_exercicio, ordem)
);
CREATE INDEX series_exercicio ON series(exercicio_id, sessao_id);
INSERT INTO sessao_exercicios SELECT * FROM copia_sessao_exercicios;
INSERT INTO series SELECT * FROM copia_series;
DROP TABLE copia_sessao_exercicios;
DROP TABLE copia_series
