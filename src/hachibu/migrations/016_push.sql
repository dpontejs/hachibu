-- Aparelhos inscritos no Web Push (aviso de fim do descanso). Um endpoint é um aparelho e pertence a uma
-- conta só: se outra conta entrar no mesmo aparelho e ativar o aviso, a inscrição passa para ela.
CREATE TABLE push_inscricoes (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    criado_em TEXT NOT NULL
)
