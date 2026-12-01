-- Cardápio da semana, em versões como o plano de treino: cada aprovação grava uma foto nova (JSON com os
-- dias-modelo e a semana) e só ela fica ativa. A lista de compras e o "planejado hoje" saem daqui.
CREATE TABLE cardapios (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    versao INTEGER NOT NULL,
    dados TEXT NOT NULL,
    criado_em TEXT NOT NULL,
    ativo INTEGER NOT NULL DEFAULT 1,
    UNIQUE (user_id, versao)
);
CREATE UNIQUE INDEX cardapios_um_ativo ON cardapios(user_id) WHERE ativo = 1
