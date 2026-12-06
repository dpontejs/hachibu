-- Treino registrado depois ("ontem fiz o Superior A") sem as cargas: conta para a fila da musculação, mas não
-- entra na evolução de força (que vem das séries).
ALTER TABLE sessoes ADD COLUMN sem_detalhes INTEGER NOT NULL DEFAULT 0
