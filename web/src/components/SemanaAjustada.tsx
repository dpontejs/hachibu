import { useEffect, useRef, useState } from "react";
import { api, mensagemDeErro, type SemanaAjuste } from "../api";
import { EVENTO_CARDAPIO, EVENTO_REGISTRO } from "../coach/abrir";
import { decimal } from "../formato";

const KCAL_PADRAO = "500";
const sinal = (n: number) => (n > 0 ? `+${decimal(n)}` : n < 0 ? `−${decimal(-n)}` : "normal");

/** Os sete dias com a meta de cada um: na prévia da tela e no card do coach. */
export function DiasDaSemana({ semana }: { semana: Pick<SemanaAjuste, "dias" | "saldo"> }) {
  return (
    <>
      <ul className="semana-ajuste__dias" aria-label="Meta de cada dia">
        {semana.dias.map((d) => (
          <li key={d.dia} className={d.delta > 0 ? "semana-ajuste__alto" : undefined}>
            <span>
              {d.dia} <span className="mudo">{`${Number(d.data.slice(8))}/${Number(d.data.slice(5, 7))}`}</span>
            </span>
            <span className="vt">{decimal(d.kcal)} kcal</span>
            <span className="mudo">{sinal(d.delta)}</span>
          </li>
        ))}
      </ul>
      {semana.saldo < 0 ? (
        <p>A semana fica {decimal(-semana.saldo)} kcal abaixo do normal, pelos dias que já baixaram.</p>
      ) : semana.saldo > 0 ? (
        <p>
          Ficam {decimal(semana.saldo)} kcal sem compensar: os outros dias já chegaram no limite de corte.
        </p>
      ) : (
        <p className="mudo">O total da semana fica igual.</p>
      )}
    </>
  );
}

/** "Vou comer mais em alguns dias": escolhe os dias altos desta semana ou da próxima, vê os sete e salva. */
export default function SemanaAjustada() {
  const [aberta, setAberta] = useState(false);
  const [semanas, setSemanas] = useState<Awaited<ReturnType<typeof api.semanas>> | null>(null);
  const [proxima, setProxima] = useState(false);
  // Kcal a mais por dia (0 = segunda), como texto; dia ausente = normal.
  const [extras, setExtras] = useState<Record<number, string>>({});
  const [previa, setPrevia] = useState<SemanaAjuste | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salvo, setSalvo] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const titulo = useRef<HTMLHeadingElement>(null);
  const botao = useRef<HTMLButtonElement>(null);

  const escolher = (s: SemanaAjuste, prox: boolean, hoje: string) => {
    setProxima(prox);
    setPrevia(null);
    setExtras(
      Object.fromEntries(s.dias.flatMap((d, i) => (d.delta > 0 && d.data >= hoje ? [[i, String(d.delta)]] : []))),
    );
  };

  function abrir() {
    setAberta(true);
    setErro(null);
    setSalvo(null);
    api
      .semanas()
      .then((s) => {
        setSemanas(s);
        escolher(s.atual, false, s.hoje);
        titulo.current?.focus();
      })
      .catch((e) => setErro(mensagemDeErro(e)));
  }
  function fechar() {
    setAberta(false);
    window.setTimeout(() => botao.current?.focus());
  }

  const lista = Object.entries(extras).map(([dia, kcal]) => ({ dia: Number(dia), kcal: Number(kcal) }));
  const validos = lista.length <= 6 && lista.every(({ kcal }) => Number.isInteger(kcal) && kcal >= 50 && kcal <= 2000);
  const chave = JSON.stringify({ proxima, extras: lista });

  // A prévia acompanha o que está escolhido; a conta é a do servidor, a mesma que grava.
  useEffect(() => {
    setPrevia(null);
    if (!aberta || !semanas || !validos || !lista.length) return;
    let vivo = true;
    const t = window.setTimeout(() => {
      api
        .previaSemana(JSON.parse(chave))
        .then((p) => {
          if (!vivo) return;
          setPrevia(p);
          setErro(null);
        })
        .catch((e) => vivo && setErro(mensagemDeErro(e)));
    }, 300);
    return () => {
      vivo = false;
      window.clearTimeout(t);
    };
    // `chave` resume a escolha inteira.
  }, [aberta, semanas, validos, chave]);

  async function salvar(dados: { proxima: boolean; extras: { dia: number; kcal: number }[] }) {
    if (salvando) return;
    setSalvando(true);
    setErro(null);
    try {
      const r = await api.ajustarSemana(dados);
      setSalvo(
        dados.extras.length
          ? "Semana ajustada. Na seguinte, tudo volta ao normal."
          : `Ajuste desfeito: os dias que faltam voltam ao normal.${
              r.saldo < 0 ? ` A semana fica ${decimal(-r.saldo)} kcal abaixo, pelos dias que já baixaram.` : ""
            }`,
      );
      fechar();
      // Muda a meta do Hoje, o cardápio e as compras.
      window.dispatchEvent(new Event(EVENTO_CARDAPIO));
      window.dispatchEvent(new Event(EVENTO_REGISTRO));
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setSalvando(false);
    }
  }

  const avisoErro = erro && (
    <p className="aviso" role="alert">
      {erro}
    </p>
  );
  if (!aberta)
    return (
      <>
        {salvo && <p role="status">{salvo}</p>}
        <button ref={botao} type="button" className="botao-fantasma" onClick={abrir}>
          VOU COMER MAIS EM ALGUNS DIAS
        </button>
      </>
    );

  const semana = semanas?.[proxima ? "proxima" : "atual"];
  const hoje = semanas?.hoje ?? ""; // o dia do servidor, que é quem recusa
  const temAjuste = semana?.dias.some((d) => d.delta !== 0 && d.data >= hoje);
  return (
    <section className="card semana-ajuste" aria-label="Dias em que vou comer mais">
      <h2 ref={titulo} tabIndex={-1}>
        Dias em que vou comer mais
      </h2>
      <p className="mudo">
        Praia, festa, viagem: os outros dias da semana baixam para compensar, com a mesma proteína e porções menores no
        cardápio.
      </p>
      {!semana ? (
        avisoErro || <p className="mudo">Carregando…</p>
      ) : (
        <>
          <div className="semana-ajuste__qual" role="group" aria-label="Qual semana">
            <button type="button" aria-pressed={!proxima} onClick={() => proxima && escolher(semanas!.atual, false, hoje)}>
              Esta semana
            </button>
            <button type="button" aria-pressed={proxima} onClick={() => !proxima && escolher(semanas!.proxima, true, hoje)}>
              Próxima
            </button>
          </div>
          <ul className="semana-ajuste__escolha" aria-label="Dias mais altos">
            {semana.dias.map((d, i) => {
              const passou = d.data < hoje;
              return (
                <li key={d.dia}>
                  <label>
                    <input
                      type="checkbox"
                      checked={i in extras}
                      disabled={passou}
                      onChange={(e) =>
                        setExtras(({ [i]: _, ...resto }) => (e.target.checked ? { ...resto, [i]: KCAL_PADRAO } : resto))
                      }
                    />
                    <span>
                      {d.dia}
                      {passou && <span className="mudo"> (já passou)</span>}
                    </span>
                  </label>
                  {i in extras && (
                    <label className="prato__gramas">
                      <span className="mudo">+</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        aria-label={`Kcal a mais ${d.dia}`}
                        value={extras[i]}
                        onChange={(e) => setExtras((x) => ({ ...x, [i]: e.target.value }))}
                      />
                      <span className="mudo">kcal</span>
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
          {lista.length > 6 && <p className="campo__erro">Deixe pelo menos um dia normal, para compensar.</p>}
          {lista.length <= 6 && !validos && <p className="campo__erro">Entre 50 e 2.000 kcal a mais em cada dia.</p>}
          {previa && <DiasDaSemana semana={previa} />}
          {avisoErro}
          <div className="treino__passado-botoes">
            <button type="button" className="botao-fantasma" onClick={fechar} disabled={salvando}>
              Cancelar
            </button>
            <button
              type="button"
              className="botao"
              disabled={!previa || salvando}
              onClick={() => void salvar({ proxima, extras: lista })}
            >
              {salvando ? "Salvando…" : "Ajustar a semana"}
            </button>
          </div>
          {temAjuste && (
            <button
              type="button"
              className="treino__livre"
              disabled={salvando}
              onClick={() => void salvar({ proxima, extras: [] })}
            >
              desfazer este ajuste
            </button>
          )}
        </>
      )}
    </section>
  );
}
