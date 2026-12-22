-- Lembrete de suplemento já enviado (um por dose do dia): o laço não repete, nem depois de reiniciar o app.
CREATE TABLE suplementos_lembrados (
    suplemento_id INTEGER NOT NULL REFERENCES suplementos(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    horario TEXT NOT NULL,
    PRIMARY KEY (suplemento_id, data, horario)
)
