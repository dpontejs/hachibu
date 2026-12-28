import type { Cardapio } from "../api";

/** Para quais dias vale a mudança: todos os do dia-modelo ou só este. Some quando só este o usa. */
export default function ValePara({
  cardapio,
  dia,
  soNoDia,
  aoMudar,
}: {
  cardapio: Cardapio;
  /** 0 = segunda. */
  dia: number;
  soNoDia: boolean;
  aoMudar: (soNoDia: boolean) => void;
}) {
  const { modelo, dia: nomeDia } = cardapio.semana[dia];
  const dias = cardapio.semana.filter((d) => d.modelo === modelo).map((d) => d.dia);
  if (dias.length < 2) return null;
  return (
    <fieldset className="editar-refeicao__dias">
      <legend>Vale para</legend>
      <label>
        <input type="radio" name="vale-para" checked={!soNoDia} onChange={() => aoMudar(false)} />
        <span>
          Todos os dias {modelo} <span className="mudo">({dias.join(", ")})</span>
        </span>
      </label>
      <label>
        <input type="radio" name="vale-para" checked={soNoDia} onChange={() => aoMudar(true)} />
        <span>Só {nomeDia}</span>
      </label>
    </fieldset>
  );
}
