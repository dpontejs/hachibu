-- Formulário curto: nível, dias, tempo, equipamento e preferências passam a vir da conversa com o coach.
-- treino_conversado diz se isso já foi conversado (o coach pergunta antes de montar o plano). Quem já tinha
-- perfil respondeu tudo pelo formulário antigo: 1.
ALTER TABLE profiles ADD COLUMN treino_conversado INTEGER NOT NULL DEFAULT 1;
-- Modalidade do cardio escolhida (corrida ou cardio de apoio). Vazio = deduzida das corridas por semana.
ALTER TABLE profiles ADD COLUMN modalidade TEXT
