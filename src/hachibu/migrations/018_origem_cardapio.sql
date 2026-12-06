-- Quem montou o cardápio: o coach (passa pela trava de meta) ou um profissional (dieta trazida pelo aluno, que
-- vale como foi prescrita).
ALTER TABLE cardapios ADD COLUMN origem TEXT NOT NULL DEFAULT 'coach' CHECK (origem IN ('coach', 'profissional'))
