import { useCallback, useEffect, useId, useState } from "react";
import { api, mensagemDeErro, type DoseSuplemento } from "../api";

/** As doses de suplemento do dia com o check. O que conta na dieta (whey) entra no diário ao marcar: o Hoje
 * recarrega (`aoMudar`). Sem suplementos na rotina, não aparece nada. */
export default function SuplementosHoje({
  aoMudar,
  versao,
}: {
  aoMudar: () => void;
  versao: string;
}) {
  const titulo = useId();
  const [doses, setDoses] = useState<DoseSuplemento[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const carregar = useCallback(
    () =>
      api
        .dosesHoje()
        .then((d) => setDoses(Array.isArray(d) ? d : []))
        .catch(() => {}),
    [],
  );
  // `versao` muda quando o diário do dia muda (ex.: a refeição do whey apagada): o check acompanha.
  useEffect(() => {
    void carregar();
  }, [carregar, versao]);
  if (!doses.length) return null;

  async function alternar(d: DoseSuplemento) {
    setOcupado(true);
    setErro(null);
    try {
      if (d.tomado_id === null)
        await api.marcarDose(d.suplemento_id, d.horario);
      else await api.desmarcarDose(d.tomado_id);
      await carregar();
      aoMudar();
    } catch (e) {
      setErro(mensagemDeErro(e));
      void carregar(); // a lista pode ter ficado velha (ex.: o coach mudou o horário)
    } finally {
      setOcupado(false);
    }
  }

  return (
    <section className="card suplementos" aria-labelledby={titulo}>
      <h2 id={titulo} className="rotulo px">
        SUPLEMENTOS
      </h2>
      <ul className="suplementos__lista">
        {doses.map((d) => (
          <li key={`${d.suplemento_id}-${d.horario}`}>
            <label className="suplementos__dose">
              <input
                type="checkbox"
                checked={d.tomado_id !== null}
                disabled={ocupado}
                onChange={() => void alternar(d)}
              />
              <span className="vt">{d.horario}</span> · {d.nome} · {d.dose}
            </label>
          </li>
        ))}
      </ul>
      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}
    </section>
  );
}
