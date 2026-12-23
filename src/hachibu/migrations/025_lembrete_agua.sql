-- Lembrete de água por atraso: ligado pelo aluno, com a janela do dia (horas cheias, no fuso do app).
CREATE TABLE lembrete_agua (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    ativo INTEGER NOT NULL DEFAULT 0,
    inicio INTEGER NOT NULL DEFAULT 8,
    fim INTEGER NOT NULL DEFAULT 22
);

-- Lembrete de água já enviado (um por hora do dia): o laço não repete, nem depois de reiniciar o app.
CREATE TABLE agua_lembrada (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    hora INTEGER NOT NULL,
    PRIMARY KEY (user_id, data, hora)
)
