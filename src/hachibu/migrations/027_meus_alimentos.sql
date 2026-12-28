-- Alimento próprio (do rótulo): tem dono. Sem dono, é da TACO ou dos complementos, e vale para todos
ALTER TABLE foods ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
-- Porção do rótulo, em gramas (ou ml)
ALTER TABLE foods ADD COLUMN porcao_g REAL;
-- Apagado some da busca, mas continua valendo onde já é usado (cardápio, suplemento, histórico)
ALTER TABLE foods ADD COLUMN apagado INTEGER NOT NULL DEFAULT 0;
CREATE INDEX foods_dono ON foods(user_id)
