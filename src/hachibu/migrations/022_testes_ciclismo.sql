-- Ciclismo: o FTP de cada teste (20 min no máximo × 0,95, ou informado). As zonas por potência saem do mais recente.
CREATE TABLE testes_ciclismo (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    ftp_w INTEGER NOT NULL,
    criado_em TEXT NOT NULL
);
CREATE INDEX testes_ciclismo_usuario ON testes_ciclismo(user_id, data)
