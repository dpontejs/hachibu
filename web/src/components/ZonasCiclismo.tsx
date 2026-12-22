import { useEffect, useId, useState, type FormEvent } from "react";
import { api, mensagemDeErro, type ZonasCiclismo as Zonas } from "../api";

const data = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Zonas Z1–Z5 do ciclismo: potência (com FTP), FC (com a FC de repouso no perfil) e sempre o esforço. */
export default function ZonasCiclismo({ hojeIso }: { hojeIso: string }) {
  const titulo = useId();
  const [zonas, setZonas] = useState<Zonas | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [registrando, setRegistrando] = useState(false);
  const carregar = () =>
    api
      .zonasCiclismo()
      .then((z) => {
        setFalhou(false);
        setZonas(z);
      })
      .catch(() => setFalhou(true));
  useEffect(() => {
    void carregar();
  }, []);
  if (!zonas && !falhou) return null;
  const comPotencia = zonas?.zonas.some((z) => z.potencia) ?? false;
  const comFc = zonas?.zonas.some((z) => z.fc) ?? false;
  return (
    <section className="zonas" aria-labelledby={titulo}>
      <h2 id={titulo} className="rotulo px">
        ZONAS DE CICLISMO
      </h2>
      {!zonas ? (
        <p className="mudo">
          Não deu para carregar as zonas agora. Volte daqui a pouco.
        </p>
      ) : (
        <>
          <p className="mudo">
            {zonas.ftp_w && zonas.teste && zonas.reteste_em
              ? `FTP ${zonas.ftp_w} W (teste de ${data(zonas.teste.data)}) · `
              : "Sem medidor de potência: as zonas vão por esforço"}
            {!zonas.ftp_w &&
              (comFc
                ? " e FC."
                : ". Com a FC de repouso no Perfil, também por FC.")}
            {zonas.reteste_em &&
              (zonas.reteste_em <= hojeIso ? (
                <strong className="zonas__reteste">
                  hora de refazer o teste
                </strong>
              ) : (
                `refazer em ${data(zonas.reteste_em)}`
              ))}
          </p>
          <table className="zonas__tabela">
            <thead>
              <tr>
                <th scope="col">Zona</th>
                <th scope="col">Nome</th>
                {comPotencia && <th scope="col">Potência</th>}
                {comFc && <th scope="col">FC (bpm)</th>}
                <th scope="col">Esforço</th>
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
                  {comPotencia && <td className="vt">{z.potencia}</td>}
                  {comFc && <td className="vt mudo">{z.fc}</td>}
                  <td className="vt mudo">{z.esforco}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {registrando || !zonas.ftp_w ? (
            <FormFtp
              onCancelar={zonas.ftp_w ? () => setRegistrando(false) : undefined}
              onSalvo={() => {
                setRegistrando(false);
                void carregar();
              }}
            />
          ) : (
            <button
              type="button"
              className="treino__livre"
              onClick={() => setRegistrando(true)}
            >
              registrar novo FTP
            </button>
          )}
        </>
      )}
    </section>
  );
}

function FormFtp({
  onCancelar,
  onSalvo,
}: {
  onCancelar?: () => void;
  onSalvo: () => void;
}) {
  const [teste, setTeste] = useState("");
  const [ftp, setFtp] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  // Um dos dois: a potência média do teste de 20 min (o servidor faz × 0,95) ou o FTP já conhecido.
  const valido = (teste !== "") !== (ftp !== "");

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!valido) return;
    setSalvando(true);
    setErro(null);
    try {
      await api.registrarTesteCiclismo(
        teste ? { potencia_20min_w: Number(teste) } : { ftp_w: Number(ftp) },
      );
      onSalvo();
    } catch (er) {
      setErro(mensagemDeErro(er));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form className="zonas__form" onSubmit={(e) => void salvar(e)}>
      <p className="mudo">
        Com medidor de potência: pedale 20 min no máximo que conseguir sustentar
        e anote a potência média, ou informe o seu FTP, se já souber.
      </p>
      <div className="grade-2">
        <label className="campo">
          <span className="campo__rotulo">Média no teste de 20 min (W)</span>
          <input
            type="number"
            inputMode="numeric"
            min={50}
            max={600}
            value={teste}
            onChange={(e) => setTeste(e.target.value)}
          />
        </label>
        <label className="campo">
          <span className="campo__rotulo">ou FTP (W)</span>
          <input
            type="number"
            inputMode="numeric"
            min={50}
            max={600}
            value={ftp}
            onChange={(e) => setFtp(e.target.value)}
          />
        </label>
      </div>
      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}
      <button type="submit" className="botao" disabled={!valido || salvando}>
        SALVAR FTP
      </button>
      {onCancelar && (
        <button type="button" className="treino__livre" onClick={onCancelar}>
          cancelar
        </button>
      )}
    </form>
  );
}
