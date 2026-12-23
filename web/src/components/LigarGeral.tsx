import { useCallback, useEffect, useId, useState } from "react";
import { api, ApiError, mensagemDeErro } from "../api";

type Estado = { apelido: string | null } | "fora" | null;

/** Liga este aluno à conta dele na Geral (site de joguinhos), onde cada treino vale ingressos. */
export default function LigarGeral({ ir = (url) => window.location.assign(url) }: { ir?: (url: string) => void }) {
  const titulo = useId();
  const [estado, setEstado] = useState<Estado>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const ler = useCallback(
    () =>
      api
        .geral()
        .then(setEstado)
        .catch((e) => setEstado(e instanceof ApiError && e.status === 502 ? "fora" : null)),
    [],
  );

  useEffect(() => {
    void ler();
    // No app instalado, a Geral abre em outra janela: ao voltar, a ligação pode já ter sido feita.
    const voltou = () => document.visibilityState === "visible" && void ler();
    document.addEventListener("visibilitychange", voltou);
    return () => document.removeEventListener("visibilitychange", voltou);
  }, [ler]);

  async function fazer(acao: () => Promise<void>) {
    setErro(null);
    setOcupado(true);
    try {
      await acao();
    } catch (e) {
      setErro(e instanceof ApiError && e.status === 502 ? "Não deu para falar com a Geral agora." : mensagemDeErro(e));
    } finally {
      setOcupado(false);
    }
  }

  if (!estado) return null;
  return (
    <section className="memorias" aria-labelledby={titulo}>
      <h2 id={titulo} className="rotulo px">
        INGRESSOS NA GERAL
      </h2>
      {estado === "fora" ? (
        <p className="mudo memorias__nota">Não deu para falar com a Geral agora. Tente mais tarde.</p>
      ) : (
        <>
          {estado.apelido && (
            <p className="memorias__nota">
              Ligada a <strong>{estado.apelido}</strong>
            </p>
          )}
          <p className="mudo memorias__nota">
            Cada atividade vale 15 ingressos, até 30 por dia, para abrir caixas na loja da Geral.
          </p>
          <button
            type="button"
            className="botao-fantasma"
            disabled={ocupado}
            onClick={() =>
              void fazer(
                estado.apelido
                  ? async () => {
                      await api.desligarGeral();
                      setEstado({ apelido: null });
                    }
                  : async () => ir((await api.ligarGeral()).url),
              )
            }
          >
            {estado.apelido ? "DESLIGAR" : "LIGAR À GERAL"}
          </button>
        </>
      )}
      {erro && (
        <p className="erro" role="alert">
          {erro}
        </p>
      )}
    </section>
  );
}
