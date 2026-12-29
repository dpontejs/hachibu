-- Ajuste da dieta de um dia só (pizza hoje, refeição pulada redistribuída), como o aluno aprovou.
-- base: o dia-modelo de onde o ajuste partiu. Se o cardápio mudar, os dois diferem e o ajuste deixa de valer.
-- modelo: as mesmas refeições, na mesma ordem, com as porções de hoje.
-- evento: o que entra fora do cardápio (JSON), e no_lugar_de: a posição da refeição que ele substitui.
CREATE TABLE dias_ajustados (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    base TEXT NOT NULL,
    modelo TEXT NOT NULL,
    evento TEXT,
    no_lugar_de INTEGER,
    PRIMARY KEY (user_id, data)
)
