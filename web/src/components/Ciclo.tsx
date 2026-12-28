import { useState } from "react";
import { api, mensagemDeErro, type Ciclo as EstadoCiclo } from "../api";

/** Faz a mudança e recarrega o plano: a semana mexe nas séries de todos os dias. */
function useMudar(aoMudar: () => Promise<void>) {
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  async function mudar(acao: () => Promise<unknown>) {
    if (ocupado) return;
    setOcupado(true);
    setErro(null);
    try {
      await acao();
      await aoMudar();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setOcupado(false);
    }
  }
  const alerta = erro && (
    <p className="aviso" role="alert">
      {erro}
    </p>
  );
  return { ocupado, mudar, alerta };
}

/** Convite, fechado: explica o ciclo antes de começar. */
export function ComecarCiclo({ aoMudar }: { aoMudar: () => Promise<void> }) {
  const { ocupado, mudar, alerta } = useMudar(aoMudar);
  return (
    <details className="ciclo__convite">
      <summary>começar um ciclo de 12 semanas</summary>
      <p>
        São três blocos: as séries sobem a cada um, se couberem no seu tempo, e as semanas 4, 8 e 12 são leves, para recuperar. Cada exercício diz
        quantas repetições deixar na reserva, isto é, quantas ainda sairiam ao parar a série.
      </p>
      <p className="mudo">
        Uma semana é uma volta completa dos seus treinos: se faltar um dia, o ciclo espera. O plano não muda. Quem
        está começando a treinar ainda não precisa: subir a carga e as repetições já basta.
      </p>
      {alerta}
      <button
        type="button"
        className="botao"
        disabled={ocupado}
        onClick={() =>
          void mudar(() => api.irParaSemana(1)).then(() =>
            // O convite some, e o ciclo aparece no alto da página: o foco vai para lá.
            requestAnimationFrame(() => document.getElementById("ciclo")?.focus()),
          )
        }
      >
        {ocupado ? "Começando…" : "Começar ciclo"}
      </button>
    </details>
  );
}

/** Onde o aluno está no ciclo, e como mudar de semana. */
export default function Ciclo({ ciclo, aoMudar }: { ciclo: EstadoCiclo; aoMudar: () => Promise<void> }) {
  const { ocupado, mudar, alerta } = useMudar(aoMudar);

  if (ciclo.concluido)
    return (
      <section className="ciclo" aria-label="Ciclo de treino">
        <p>Você terminou o ciclo de 12 semanas! Os treinos voltaram às séries do plano.</p>
        {alerta}
        <div className="ciclo__acoes">
          <button type="button" className="treino__livre" disabled={ocupado} onClick={() => void mudar(() => api.irParaSemana(1))}>
            começar outro
          </button>
          <button type="button" className="treino__livre" disabled={ocupado} onClick={() => void mudar(api.encerrarCiclo)}>
            agora não
          </button>
        </div>
      </section>
    );

  const { semana, leve } = ciclo;
  const proximaLeve = ciclo.bloco * 4;
  const pedir = (pergunta: string, acao: () => Promise<unknown>) => window.confirm(pergunta) && void mudar(acao);
  return (
    <section id="ciclo" tabIndex={-1} className="ciclo" aria-label="Ciclo de treino">
      <p className="rotulo px">
        BLOCO {ciclo.bloco} · {ciclo.nome.toUpperCase()}
      </p>
      <p>
        Semana {semana} de 12{leve && ", leve"}{" "}
        <span className="mudo">
          · {ciclo.treinos_feitos} de {ciclo.treinos} treinos
        </span>
      </p>
      <div className="ciclo__semanas" aria-hidden="true">
        {Array.from({ length: 12 }, (_, i) => (
          <i
            key={i}
            className={[(i + 1) % 4 === 0 && "leve", i + 1 < semana && "feita", i + 1 === semana && "atual"]
              .filter(Boolean)
              .join(" ")}
          />
        ))}
      </div>
      {leve && <p className="mudo">Menos séries e mais folga, para o corpo recuperar. Não precisa compensar.</p>}
      {alerta}
      <div className="ciclo__acoes">
        {!leve ? (
          <button
            type="button"
            className="treino__livre"
            disabled={ocupado}
            onClick={() =>
              pedir(
                `Antecipar a semana leve? O ciclo vai da semana ${semana} para a ${proximaLeve}.`,
                () => api.irParaSemana(proximaLeve),
              )
            }
          >
            antecipar a semana leve
          </button>
        ) : (
          semana < 12 && (
            <button
              type="button"
              className="treino__livre"
              disabled={ocupado}
              onClick={() =>
                pedir(`Pular a semana leve e ir para a semana ${semana + 1}?`, () => api.irParaSemana(semana + 1))
              }
            >
              pular a semana leve
            </button>
          )
        )}
        <button
          type="button"
          className="treino__livre"
          disabled={ocupado}
          onClick={() => pedir("Encerrar o ciclo? Os treinos voltam às séries do plano.", api.encerrarCiclo)}
        >
          encerrar ciclo
        </button>
      </div>
    </section>
  );
}
