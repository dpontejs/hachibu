-- Exercício que o aluno criou (o catálogo de todos fica no código). O id vai para planos, sessões e séries
CREATE TABLE exercicios_proprios (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    nome TEXT NOT NULL,
    nome_busca TEXT NOT NULL,
    grupo TEXT NOT NULL,
    padrao TEXT NOT NULL,
    equipamento TEXT NOT NULL,
    -- Apagado some da busca, mas o nome continua valendo no plano e no histórico
    apagado INTEGER NOT NULL DEFAULT 0
)
