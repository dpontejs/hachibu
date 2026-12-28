import { useRef, useState } from "react";
import { api, mensagemDeErro, type CardapioSalvo } from "../api";
import { decimal, rotuloDoDia } from "../formato";
import NovaRefeicao from "../pages/NovaRefeicao";

type Dia = Awaited<ReturnType<typeof api.diasRegistrados>>[number];

/** Montar o cardápio sem o coach: do que já comeu num dia, ou em branco. */
export default function CriarCardapio({
  aoSalvar,
  recarregar,
}: {
  aoSalvar: (r: CardapioSalvo) => void;
  /** O cardápio pode já existir (outro aparelho, ou a resposta se perdeu): a tela passa a mostrá-lo. */
  recarregar: () => void;
}) {
  const emBranco = useRef<HTMLButtonElement>(null);
  const [modo, setModo] = useState<"em-branco" | "do-dia" | null>(null);
  const [dias, setDias] = useState<Dia[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  function escolherDia() {
    setModo("do-dia");
    setErro(null);
    api
      .diasRegistrados()
      .then(setDias)
      .catch((e) => setErro(mensagemDeErro(e)));
  }
  async function usar(data: string) {
    if (salvando) return;
    setSalvando(true);
    setErro(null);
    try {
      aoSalvar(await api.cardapioDoDia(data));
    } catch (e) {
      setErro(mensagemDeErro(e));
      setSalvando(false);
      recarregar();
    }
  }

  if (modo === "em-branco")
    return (
      <NovaRefeicao
        cardapio={null}
        dia={0}
        aoSalvar={aoSalvar}
        aoFechar={() => {
          setModo(null);
          recarregar();
          requestAnimationFrame(() => emBranco.current?.focus());
        }}
      />
    );
  return (
    <>
      <p className="rotulo px">MONTAR EU MESMO</p>
      <div className="cardapio__criar">
        <button type="button" className="botao-fantasma" aria-expanded={modo === "do-dia"} onClick={escolherDia}>
          Usar o que comi em um dia
        </button>
        <button ref={emBranco} type="button" className="botao-fantasma" onClick={() => setModo("em-branco")}>
          Começar em branco
        </button>
      </div>
      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}
      {modo === "do-dia" && dias === null && !erro && <p className="mudo">Carregando…</p>}
      {modo === "do-dia" && dias?.length === 0 && (
        <p className="mudo">Nenhum dia das últimas duas semanas tem refeições com os alimentos registrados.</p>
      )}
      {modo === "do-dia" && dias && dias.length > 0 && (
        <>
          <p className="mudo">
            O dia escolhido vale para a semana toda, e depois você muda o que quiser. Suplementos e refeições só com as
            calorias ficam de fora.
          </p>
          <ul className="cardapio__dias-feitos" aria-label="Dias registrados">
            {dias.map((d) => (
              <li key={d.data}>
                <button type="button" disabled={salvando} onClick={() => void usar(d.data)}>
                  <span>
                    <span className="px">{rotuloDoDia(d.data)}</span> <span className="vt">{decimal(d.kcal)} kcal</span>
                  </span>
                  <span className="mudo">{d.refeicoes.join(", ")}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
