-- Atividade fora do treino (sentado, em_pe, fisico). Perfis antigos ficam com NULL e contam como
-- não preenchidos: o aluno responde o Perfil de novo, e as metas atuais valem até ele salvar.
ALTER TABLE profiles ADD COLUMN atividade_diaria TEXT
