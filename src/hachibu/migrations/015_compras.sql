-- Itens da lista de compras marcados como comprados. A lista em si é calculada do cardápio. Aqui fica só a
-- marcação, por semana (segunda-feira): na semana seguinte a lista volta desmarcada.
CREATE TABLE compras_marcadas (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    semana TEXT NOT NULL,
    alimento_id INTEGER NOT NULL,
    PRIMARY KEY (user_id, semana, alimento_id)
)
