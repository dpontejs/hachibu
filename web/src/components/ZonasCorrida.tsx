import { useEffect, useId, useState, type FormEvent } from "react";
import { api, mensagemDeErro, type ZonasCorrida as Zonas } from "../api";

/** "13:24" → 804 s; "12" → 720 s; inválido → null. */
export function lerTempo(texto: string): number | null {
  const t = texto.trim();
  const m = /^(\d{1,3})(?::(\d{1,2}))?$/.exec(t);
  if (!m || (m[2] !== undefined && Number(m[2]) > 59)) return null;
  return Number(m[1]) * 60 + Number(m[2] ?? 0);
}

const data = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const km = (m: number) => String(m / 1000).replace(".", ",");
const relogio = (s: number) =>
  `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** As zonas Z1–Z5 da corrida, do teste mais recente; sem teste, explica e registra o teste. */
export default function ZonasCorrida({ hojeIso }: { hojeIso: string }) {
  const titulo = useId();
  const [zonas, setZonas] = useState<Zonas | null | undefined>(undefined);
  const [falhou, setFalhou] = useState(false);
  const [refazendo, setRefazendo] = useState(false);
  const carregar = () =>
    api
      .zonasCorrida()
      .then((z) => {
        setFalhou(false);
        setZonas(z);
      })
      // Falha de rede não é "sem teste": mostrar o formulário de primeiro teste confundiria quem já tem um.
      .catch(() => setFalhou(true));
  useEffect(() => {
    void carregar();
  }, []);
  if (zonas === undefined && !falhou) return null;
  return (
    <section className="zonas" aria-labelledby={titulo}>
      <h2 id={titulo} className="rotulo px">
        ZONAS DE CORRIDA
      </h2>
      {zonas === undefined ? (
        <p className="mudo">
          Não deu para carregar as zonas agora. Volte daqui a pouco.
        </p>
      ) : zonas && !refazendo ? (
        <>
          <p className="mudo">
            Teste de {data(zonas.teste.data)}: {km(zonas.teste.distancia_m)} km
            em {relogio(zonas.teste.tempo_s)} ·{" "}
            {zonas.reteste_em <= hojeIso ? (
              <strong className="zonas__reteste">
                hora de refazer o teste
              </strong>
            ) : (
              `refazer em ${data(zonas.reteste_em)}`
            )}
          </p>
          {zonas.estimativa && (
            <p className="treino__alerta" role="note">
              Ritmos são uma estimativa: o teste ficou abaixo da faixa que a
              tabela de Daniels cobre (comum quando parte dele foi caminhando).
              Refaça quando correr mais.
            </p>
          )}
          <table className="zonas__tabela">
            <thead>
              <tr>
                <th scope="col">Zona</th>
                <th scope="col">Nome</th>
                <th scope="col">Ritmo (min/km)</th>
                <th scope="col">Esforço</th>
                {zonas.fc_max !== null && <th scope="col">FC (bpm)</th>}
              </tr>
            </thead>
            <tbody>
              {zonas.zonas.map((z) => (
                <tr key={z.zona}>
                  <td className="px">Z{z.zona}</td>
                  <td>
                    {z.nome}
                    <span className="mudo zonas__fala"> {z.fala}</span>
                  </td>
                  <td className="vt">{z.pace}</td>
                  <td className="vt mudo">{z.esforco}</td>
                  {zonas.fc_max !== null && (
                    <td className="vt mudo">{z.fc} bpm</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mudo zonas__nota">
            Ritmo em min/km, pela fórmula VDOT de Daniels.
          </p>
          <button
            type="button"
            className="treino__livre"
            onClick={() => setRefazendo(true)}
          >
            registrar novo teste
          </button>
        </>
      ) : (
        <FormTeste
          comTeste={zonas !== null}
          onCancelar={zonas ? () => setRefazendo(false) : undefined}
          onSalvo={() => {
            setRefazendo(false);
            void carregar();
          }}
        />
      )}
    </section>
  );
}

function FormTeste({
  comTeste,
  onCancelar,
  onSalvo,
}: {
  comTeste: boolean;
  onCancelar?: () => void;
  onSalvo: () => void;
}) {
  const [distancia, setDistancia] = useState("");
  const [tempo, setTempo] = useState("");
  const [fc, setFc] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  // O Cooper costuma vir em metros ("2400"): de 100 para cima, é metro; abaixo, km ("2,4").
  const valor = Number(distancia.replace(",", "."));
  const metros = Math.round(valor >= 100 ? valor : valor * 1000);
  const segundos = lerTempo(tempo);
  const valido =
    metros > 0 && segundos !== null && (fc === "" || Number(fc) > 0);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!valido) return;
    setSalvando(true);
    setErro(null);
    try {
      await api.registrarTesteCorrida({
        distancia_m: metros,
        tempo_s: segundos!,
        fc_media: fc ? Number(fc) : null,
      });
      onSalvo();
    } catch (er) {
      setErro(mensagemDeErro(er));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form className="zonas__form" onSubmit={(e) => void salvar(e)}>
      {!comTeste && (
        <p className="mudo">
          Para ter ritmos por zona, faça um teste: o de <strong>Cooper</strong>{" "}
          (o mais longe possível em 12 min, pode alternar caminhada e corrida:
          serve para quem está começando) ou <strong>2,4 km</strong> no seu
          melhor ritmo. Depois anote aqui.
        </p>
      )}
      <div className="grade-2">
        <label className="campo">
          <span className="campo__rotulo">Distância (km ou metros)</span>
          <input
            type="text"
            inputMode="decimal"
            placeholder="ex.: 2,4 ou 2400"
            value={distancia}
            onChange={(e) => setDistancia(e.target.value)}
          />
        </label>
        <label className="campo">
          <span className="campo__rotulo">Tempo (min:seg)</span>
          <input
            type="text"
            inputMode="numeric"
            placeholder="ex.: 13:24 ou 12:00"
            value={tempo}
            onChange={(e) => setTempo(e.target.value)}
          />
        </label>
      </div>
      <label className="campo">
        <span className="campo__rotulo">FC média (opcional, bpm)</span>
        <input
          type="number"
          inputMode="numeric"
          min={40}
          max={230}
          value={fc}
          onChange={(e) => setFc(e.target.value)}
        />
      </label>
      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}
      <button type="submit" className="botao" disabled={!valido || salvando}>
        SALVAR TESTE
      </button>
      {onCancelar && (
        <button type="button" className="treino__livre" onClick={onCancelar}>
          cancelar
        </button>
      )}
    </form>
  );
}
