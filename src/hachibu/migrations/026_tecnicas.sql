-- Técnica (na última série) e biset (emendado com o exercício seguinte) copiados do plano para a sessão
ALTER TABLE sessao_exercicios ADD COLUMN tecnica TEXT;
ALTER TABLE sessao_exercicios ADD COLUMN biset INTEGER NOT NULL DEFAULT 0;
-- Volta do biset em que o exercício entrou: maior que 0 quando ele substitui outro no meio do treino
ALTER TABLE sessao_exercicios ADD COLUMN volta INTEGER NOT NULL DEFAULT 0;
-- O que cada série feita foi: normal, aquecimento, drop, rest_pause ou falha
ALTER TABLE series ADD COLUMN tipo TEXT NOT NULL DEFAULT 'normal'
