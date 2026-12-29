-- Refeição do cardápio que o aluno pulou num dia: o cardápio não muda, só aquele dia.
-- nome: normalizado, como o par com o diário. ordem: qual delas, quando o dia tem duas com o mesmo nome.
CREATE TABLE refeicoes_puladas (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    nome TEXT NOT NULL,
    ordem INTEGER NOT NULL,
    PRIMARY KEY (user_id, data, nome, ordem)
)
