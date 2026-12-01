-- Itens da lista de compras marcados como comprados. A lista em si é calculada do cardápio. Aqui fica a
-- marcação, por semana (segunda-feira), com as gramas que a lista pedia na hora: se o cardápio aumentar o
-- item depois, ele volta a faltar. Na semana seguinte a lista volta desmarcada.
CREATE TABLE compras_marcadas (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    semana TEXT NOT NULL,
    alimento_id INTEGER NOT NULL,
    gramas REAL NOT NULL,
    PRIMARY KEY (user_id, semana, alimento_id)
)
