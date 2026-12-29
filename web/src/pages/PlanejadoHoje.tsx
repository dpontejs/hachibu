import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { api, mensagemDeErro, type PlanejadoHoje as Planejado, type RefeicaoPlanejada } from "../api";
import { abrirCoachCom, EVENTO_CARDAPIO } from "../coach/abrir";
import EscolhaOpcao from "../components/EscolhaOpcao";
import { decimal, gramasValidas } from "../formato";

/**
 * O que o cardápio planeja para hoje, na tela Hoje: a próxima refeição ainda não feita e o botão "comi isso",
 * que registra a refeição planejada (com as gramas ajustáveis) num toque. "Pular" tira a refeição da vez só
 * hoje, sem mexer nas metas. Sem cardápio, não aparece.
 * `registradas` muda sempre que a lista de refeições do dia muda (registrar, apagar, coach): aí recarrega.
 */
export default function PlanejadoHoje({
  registradas,
  aoRegistrar,
}: {
  registradas: string;
  aoRegistrar: () => Promise<void>;
}) {
  const navegar = useNavigate();
  const [plano, setPlano] = useState<Planejado | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [editando, setEditando] = useState(false);
  const [aviso, setAviso] = useState(false);
  const titulo = useRef<HTMLHeadingElement>(null);
  // Só a resposta mais nova vale: uma leitura pedida antes de pular traria a refeição de volta.
  const pedido = useRef(0);

  const carregar = useCallback(() => {
    const este = ++pedido.current;
    api
      .planejadoHoje()
      .then((r) => {
        if (este === pedido.current) setPlano(r.hoje ?? null);
      })
      .catch(() => {
        /* sem o planejado, a tela Hoje segue com o resto */
      });
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar, registradas]);

  useEffect(() => {
    window.addEventListener(EVENTO_CARDAPIO, carregar);
    return () => window.removeEventListener(EVENTO_CARDAPIO, carregar);
  }, [carregar]);

  if (!plano) return null;
  const feitas = plano.refeicoes.filter((r) => r.feita).length;
  const indice = plano.refeicoes.findIndex((r) => !r.feita && !r.pulada);
  const nomesPuladas = plano.refeicoes.filter((r) => r.pulada).map((r) => r.nome);
  const puladas = nomesPuladas.length;
  const proxima = indice >= 0 ? plano.refeicoes[indice] : null;

  // Registrou: a refeição sai da vez na hora, antes de o servidor confirmar (senão o mesmo "comi isso"
  // voltaria a aparecer e um segundo toque registraria duas vezes).
  function registrada() {
    setErro(null);
    setPlano((p) => p && { ...p, refeicoes: p.refeicoes.map((r, i) => (i === indice ? { ...r, feita: true } : r)) });
    void aoRegistrar();
  }

  async function pular(i: number, pulada: boolean) {
    const ajustado = plano!.ajuste !== null;
    const mudou = await mudar(() => api.pularRefeicao(plano!.data, i, plano!.refeicoes[i].nome, pulada));
    setAviso(mudou && ajustado && !pulada);
  }
  const desfazerAjuste = () => mudar(() => api.desfazerAjusteDoDia(plano!.data));

  async function mudar(pedir: () => Promise<{ hoje: Planejado | null }>) {
    if (ocupado) return false;
    setOcupado(true);
    setErro(null);
    setAviso(false);
    try {
      const { hoje } = await pedir();
      pedido.current++;
      setPlano(hoje);
      return true;
    } catch (e) {
      setErro(mensagemDeErro(e));
      carregar(); // se o cardápio mudou em outro lugar, a tela passa a mostrar o de agora
      return false;
    } finally {
      setOcupado(false);
      titulo.current?.focus(); // o botão tocado some da tela, ou perdeu o foco ao desabilitar
    }
  }

  return (
    <section className="card planejado" aria-labelledby="planejado-titulo">
      <div className="linha">
        <h2 id="planejado-titulo" className="rotulo px" tabIndex={-1} ref={titulo}>
          PLANEJADO HOJE · DIA {plano.modelo.toUpperCase()}
        </h2>
        <span className="mudo planejado__total">
          <span className="vt">{decimal(plano.kcal)}</span> kcal · <span className="vt">{plano.proteina_g}</span> g
        </span>
      </div>
      <p className="mudo planejado__conta" role="status">
        {feitas} de {plano.refeicoes.length} refeições do plano registradas
        {puladas > 0 && ` · ${puladas} ${puladas === 1 ? "pulada" : "puladas"}`}
      </p>
      {plano.ajuste && !editando && (
        <div className="planejado__ajuste">
          <span>
            Porções ajustadas para hoje
            {plano.ajuste.eventos.length > 0 &&
              `: ${plano.ajuste.eventos
                .map((e) => (e.no_lugar_de ? `${e.nome} no lugar de ${e.no_lugar_de}` : e.nome))
                .join("; ")}`}
          </span>
          <button type="button" className="botao-fantasma" disabled={ocupado} onClick={() => void desfazerAjuste()}>
            Voltar ao normal
          </button>
        </div>
      )}
      {aviso && plano.ajuste && (
        <p className="mudo" role="status">
          As porções ajustadas continuam: elas não contam com a refeição que voltou. Volte ao normal ou peça outro ajuste ao
          coach.
        </p>
      )}
      {plano.ajuste_caiu && !editando && (
        <div className="planejado__ajuste">
          <span>O cardápio mudou, e o ajuste de hoje deixou de valer. Peça outro ao coach se precisar.</span>
          <button type="button" className="botao-fantasma" disabled={ocupado} onClick={() => void desfazerAjuste()}>
            Entendi
          </button>
        </div>
      )}
      {proxima ? (
        // A chave muda se o cardápio mudar a refeição: o editor recomeça com os itens novos.
        <Proxima
          key={`${indice}:${proxima.nome}:${JSON.stringify(proxima.evento ?? proxima.opcoes ?? proxima.itens)}`}
          refeicao={proxima}
          aoRegistrar={registrada}
          aoPular={() => void pular(indice, true)}
          ocupado={ocupado}
          aoEditar={setEditando}
        />
      ) : puladas > 0 ? (
        <p>Não falta nenhuma refeição do plano de hoje.</p>
      ) : (
        <p>Todas as refeições do plano de hoje foram registradas.</p>
      )}
      {erro && (
        <p className="aviso" role="alert">
          {erro}
        </p>
      )}
      {/* Desfazer muda a refeição da vez: com o formulário aberto, os ajustes se perderiam. */}
      {puladas > 0 && !editando && (
        <ul className="planejado__puladas" aria-label="Refeições puladas">
          {plano.refeicoes.map(
            (r, i) =>
              r.pulada && (
                <li key={i}>
                  <span className="mudo">{r.nome}: pulada hoje</span>
                  <button
                    type="button"
                    className="botao-fantasma"
                    aria-label={`Desfazer: ${r.nome}`}
                    disabled={ocupado}
                    onClick={() => void pular(i, false)}
                  >
                    Desfazer
                  </button>
                </li>
              ),
          )}
        </ul>
      )}
      {puladas > 0 && plano.refeicoes.some((r) => !r.feita && !r.pulada && !r.evento) && !editando && (
        <button
          type="button"
          className="botao-fantasma planejado__redistribuir"
          onClick={() =>
            abrirCoachCom(
              `Pulei ${new Intl.ListFormat("pt-BR").format(nomesPuladas)} hoje. Redistribua no que falta do dia.`,
              navegar,
            )
          }
        >
          Redistribuir com o coach
        </button>
      )}
    </section>
  );
}

interface Linha {
  alimento_id: number;
  nome: string;
  gramas: string;
}

function Proxima({
  refeicao,
  aoRegistrar,
  aoPular,
  ocupado,
  aoEditar,
}: {
  refeicao: RefeicaoPlanejada;
  aoRegistrar: () => void;
  aoPular: () => void;
  ocupado: boolean;
  aoEditar: (editando: boolean) => void;
}) {
  const ajuda = useId();
  const [escolhida, setEscolhida] = useState(0);
  const opcoes = refeicao.opcoes ?? [];
  // A opção escolhida (a padrão, se a dieta não tem outras): é ela que aparece e que se registra.
  const indice = Math.min(escolhida, Math.max(opcoes.length - 1, 0));
  const atual = opcoes[indice] ?? refeicao;
  const [linhas, setLinhas] = useState<Linha[] | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const editando = linhas !== null;
  useEffect(() => {
    aoEditar(editando);
    return () => aoEditar(false);
  }, [aoEditar, editando]);

  // Por posição, não por alimento: o mesmo alimento pode aparecer duas vezes na refeição.
  const abrir = () => {
    setLinhas(atual.itens.map((i) => ({ ...i, gramas: String(i.gramas) })));
    setErro(null);
  };
  const validos = linhas !== null && linhas.length > 0 && linhas.every((l) => gramasValidas(l.gramas) !== null);

  // Fora do cardápio não há itens nem gramas: registra os valores estimados, que dá para corrigir na lista.
  async function registrarEvento(evento: NonNullable<RefeicaoPlanejada["evento"]>) {
    if (salvando) return;
    setSalvando(true);
    setErro(null);
    try {
      await api.addRefeicao({ nome: refeicao.nome, ...evento });
      aoRegistrar();
    } catch (e) {
      setErro(mensagemDeErro(e));
      setSalvando(false);
    }
  }

  async function registrar(ev: FormEvent) {
    ev.preventDefault();
    if (!linhas || !validos || salvando) return;
    setSalvando(true);
    setErro(null);
    try {
      await api.addRefeicaoTaco({
        nome: refeicao.nome,
        itens: linhas.map((l) => ({ alimento_id: l.alimento_id, gramas: gramasValidas(l.gramas)! })),
      });
      aoRegistrar();
    } catch (e) {
      setErro(mensagemDeErro(e));
      setSalvando(false);
    }
  }

  return (
    <div className="planejado__proxima">
      <div className="linha">
        <h3>{refeicao.nome}</h3>
        <span className="mudo">
          <span className="vt">{decimal(atual.kcal)}</span> kcal · <span className="vt">{atual.proteina_g}</span> g prot
        </span>
      </div>
      {linhas === null ? (
        <>
          {opcoes.length > 1 && (
            <EscolhaOpcao
              nomes={opcoes.map((o) => o.nome)}
              valor={indice}
              aoMudar={setEscolhida}
              refeicao={refeicao.nome}
            />
          )}
          {refeicao.evento && <p className="mudo">Fora do cardápio, com valores estimados.</p>}
          <ul className="planejado__itens">
            {atual.itens.map((i, k) => (
              <li key={k}>
                {i.nome} · {decimal(i.gramas)} g
              </li>
            ))}
          </ul>
          <div className="planejado__acoes">
            <button
              type="button"
              className="botao"
              onClick={() => (refeicao.evento ? void registrarEvento(refeicao.evento) : abrir())}
              disabled={ocupado || salvando}
            >
              COMI ISSO
            </button>
            <button
              type="button"
              className="botao-fantasma"
              aria-label={`Pular ${refeicao.nome}`}
              onClick={aoPular}
              disabled={ocupado || salvando}
            >
              Pular
            </button>
          </div>
          {erro && (
            <p className="aviso" role="alert">
              {erro}
            </p>
          )}
        </>
      ) : (
        <form onSubmit={registrar} className="planejado__edicao" aria-label={`Registrar ${refeicao.nome}`}>
          <p className="mudo" id={ajuda}>
            Ajuste as gramas do que comeu de fato (entre 1 e 2000 g).
          </p>
          <ul className="planejado__itens planejado__itens--edicao">
            {linhas.map((l, k) => {
              const invalida = gramasValidas(l.gramas) === null;
              return (
                <li key={k}>
                  <span className="planejado__nome">{l.nome}</span>
                  <span className="prato__gramas">
                    <input
                      type="number"
                      inputMode="decimal"
                      min={1}
                      max={2000}
                      aria-label={`gramas de ${l.nome}`}
                      aria-invalid={invalida}
                      aria-describedby={invalida ? ajuda : undefined}
                      value={l.gramas}
                      onChange={(e) => setLinhas(linhas.map((x, j) => (j === k ? { ...x, gramas: e.target.value } : x)))}
                    />
                    <span className="mudo">g</span>
                  </span>
                  <button
                    type="button"
                    className="botao-fantasma planejado__tirar"
                    aria-label={`tirar ${l.nome}`}
                    onClick={() => setLinhas(linhas.filter((_, j) => j !== k))}
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ul>
          {linhas.length === 0 && <p className="mudo">A refeição precisa de pelo menos um item. Cancele para recomeçar.</p>}
          {erro && (
            <p className="aviso" role="alert">
              {erro}
            </p>
          )}
          <div className="planejado__botoes">
            <button type="button" className="botao-fantasma" onClick={() => {
                setLinhas(null);
                setErro(null);
              }}
              disabled={salvando}>
              Cancelar
            </button>
            <button type="submit" className="botao" disabled={!validos || salvando}>
              {salvando ? "Registrando…" : "Registrar"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
