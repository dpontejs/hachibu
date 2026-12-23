import { useEffect, useId, useState } from "react";
import { api, mensagemDeErro, type LembreteAgua as Config } from "../api";
import { ativarPush, estadoPush, type EstadoPush } from "../push";

const HORAS = Array.from({ length: 24 }, (_, h) => h);

/** Lembrete de água: de hora em hora, na janela escolhida, só se a água estiver atrás do ritmo da meta. */
export default function LembreteAgua() {
  const titulo = useId();
  const [config, setConfig] = useState<Config | null>(null);
  const [push, setPush] = useState<{ estado: EstadoPush; chave: string | null } | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    api.lembreteAgua().then(setConfig).catch(() => {});
    estadoPush().then(setPush).catch(() => {});
  }, []);

  async function salvar(nova: Config) {
    setErro(null);
    const antes = config;
    setConfig(nova);
    try {
      // Ligar sem push inscrito não lembraria nada: pede a permissão junto.
      if (nova.ativo && push?.estado === "inativo" && push.chave)
        setPush({ ...push, estado: await ativarPush(push.chave) });
      await api.salvarLembreteAgua(nova);
    } catch (e) {
      setConfig(antes);
      setErro(mensagemDeErro(e));
    }
  }

  if (!config) return null;
  return (
    <section className="memorias" aria-labelledby={titulo}>
      <h2 id={titulo} className="rotulo px">
        ÁGUA
      </h2>
      <label className="campo campo--linha">
        <input
          type="checkbox"
          checked={config.ativo}
          onChange={(e) => void salvar({ ...config, ativo: e.target.checked })}
        />
        <span>Me lembrar quando eu estiver atrás da meta</span>
      </label>
      {config.ativo && (
        <p className="mudo memorias__nota">
          Das{" "}
          <select
            aria-label="Começa às"
            value={config.inicio}
            onChange={(e) => void salvar({ ...config, inicio: Number(e.target.value) })}
          >
            {HORAS.filter((h) => h <= Math.min(20, config.fim - 4)).map((h) => (
              <option key={h} value={h}>
                {h}h
              </option>
            ))}
          </select>{" "}
          às{" "}
          <select
            aria-label="Termina às"
            value={config.fim}
            onChange={(e) => void salvar({ ...config, fim: Number(e.target.value) })}
          >
            {HORAS.filter((h) => h >= Math.max(4, config.inicio + 4)).map((h) => (
              <option key={h} value={h}>
                {h}h
              </option>
            ))}
          </select>
          , no máximo um aviso por hora, dizendo quanto falta.
        </p>
      )}
      {config.ativo && push?.estado === "inativo" && push.chave && (
        <button
          type="button"
          className="botao-fantasma"
          onClick={() => {
            const chave = push.chave!;
            ativarPush(chave)
              .then((estado) => setPush({ estado, chave }))
              .catch(() => setErro("Não consegui ligar o aviso agora. Tente de novo."));
          }}
        >
          ATIVAR AVISOS NESTE APARELHO
        </button>
      )}
      {config.ativo && push?.estado === "bloqueado" && (
        <p className="mudo memorias__nota">
          As notificações do Hachibu estão bloqueadas. Para receber o lembrete, libere em Ajustes › Notificações.
        </p>
      )}
      {config.ativo && push?.estado === "instalar" && (
        <p className="mudo memorias__nota">
          Para receber o lembrete, adicione o Hachibu à tela inicial e abra por lá.
        </p>
      )}
      {erro && (
        <p className="erro" role="alert">
          {erro}
        </p>
      )}
    </section>
  );
}
