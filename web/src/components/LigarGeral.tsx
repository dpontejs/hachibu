import { useCallback, useEffect, useId, useRef, useState } from "react";
import { api, ApiError, mensagemDeErro } from "../api";

type Estado = { apelido: string | null } | "fora" | null;

/** Liga este aluno à conta dele na Geral (site de joguinhos), onde cada treino vale ingressos. */
export default function LigarGeral({ ir = (url) => window.location.assign(url) }: { ir?: (url: string) => void }) {
  const titulo = useId();
  const [estado, setEstado] = useState<Estado>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const vez = useRef(0); // só vale a leitura mais nova: uma antiga não desfaz o que veio depois

  const ler = useCallback(async () => {
    const minha = ++vez.current;
    try {
      const lido = await api.geral();
      if (minha !== vez.current) return;
      setEstado(lido);
      setErro(null);
    } catch (e) {
      if (minha !== vez.current) return;
      // Só o 404 (ligação desligada no servidor) esconde o cartão; numa queda fica o que já se sabia.
      const naoExiste = e instanceof ApiError && e.status === 404;
      setEstado((antes) => (naoExiste ? null : (antes ?? "fora")));
    }
  }, []);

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
    <section className="memorias geral" aria-labelledby={titulo}>
      <div className="geral__topo">
        <img src="/icons/geral.webp" alt="" width={56} height={56} />
        <h2 id={titulo} className="rotulo px">
          INGRESSOS NA GERAL
        </h2>
      </div>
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
            className={estado.apelido ? "botao-fantasma" : "botao geral__ligar"}
            disabled={ocupado}
            onClick={() =>
              void fazer(
                estado.apelido
                  ? async () => {
                      await api.desligarGeral();
                      vez.current++;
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
