-- Ciclo de 12 semanas da musculação: em que semana o aluno estava em `desde`. O resto sai dos treinos feitos
CREATE TABLE ciclos (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    semana INTEGER NOT NULL,
    desde TEXT NOT NULL
);
-- Repetições na reserva pedidas no dia do treino (vazio = sem ciclo)
ALTER TABLE sessao_exercicios ADD COLUMN rir INTEGER
