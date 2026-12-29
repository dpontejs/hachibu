-- Ajuste da dieta de um dia só (pizza hoje, refeição pulada redistribuída), como o aluno aprovou.
-- base: o dia-modelo de onde o ajuste partiu. Se o cardápio mudar, os dois diferem e o ajuste deixa de valer.
-- ajuste: JSON de cardapio.AjusteDoDia (as porções de hoje e o que entra fora do cardápio).
CREATE TABLE dias_ajustados (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    base TEXT NOT NULL,
    ajuste TEXT NOT NULL,
    PRIMARY KEY (user_id, data)
)
