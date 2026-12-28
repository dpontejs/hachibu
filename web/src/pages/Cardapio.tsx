import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { api, mensagemDeErro, type Cardapio as CardapioSemana, type CardapioSalvo } from "../api";
import { abrirCoachCom, EVENTO_CARDAPIO } from "../coach/abrir";
import CriarCardapio from "../components/CriarCardapio";
import EscolhaOpcao from "../components/EscolhaOpcao";
import SemanaAjustada from "../components/SemanaAjustada";
import { decimal } from "../formato";
import EditarRefeicao from "./EditarRefeicao";
import NovaRefeicao from "./NovaRefeicao";
import OrganizarRefeicoes from "./OrganizarRefeicoes";

const CURTOS = ["SEG", "TER", "QUA", "QUI", "SEX", "SÁB", "DOM"];
// 0 = segunda, como no backend.
const diaDeHoje = () => (new Date().getDay() + 6) % 7;

/** A semana do cardápio aprovado: um dia por vez (hoje primeiro), com o dia-modelo e as refeições. */
export default function Cardapio() {
  const navegar = useNavigate();
  const [cardapio, setCardapio] = useState<CardapioSemana | null | undefined>(undefined);
  const [erro, setErro] = useState<string | null>(null);
  const [dia, setDia] = useState(diaDeHoje);
  // Refeição (posição no dia) e opção em edição, uma nova, ou a ordem do dia.
  const [editando, setEditando] = useState<{ refeicao: number; opcao: number } | "nova" | "organizar" | null>(null);
  const [salvo, setSalvo] = useState<string[] | null>(null);
  const painel = useRef<HTMLHeadingElement>(null);
  const fechar = () => {
    setEditando(null);
    painel.current?.focus();
  };

  function gravado({ cardapio: novo, avisos }: CardapioSalvo) {
    setCardapio(novo);
    setSalvo(avisos);
    setEditando(null);
    // Depois de desenhar: ao criar, o painel ainda não estava na tela.
    requestAnimationFrame(() => painel.current?.focus());
    // As compras (aba montada ao lado) saem do cardápio.
    window.dispatchEvent(new Event(EVENTO_CARDAPIO));
  }

  const carregar = useCallback(() => {
    api
      .cardapio()
      .then((r) => {
        setCardapio(r.cardapio);
        setErro(null);
      })
      .catch((e) => setErro(mensagemDeErro(e)));
  }, []);

  useEffect(() => {
    carregar();
    window.addEventListener(EVENTO_CARDAPIO, carregar);
    return () => window.removeEventListener(EVENTO_CARDAPIO, carregar);
  }, [carregar]);

  const titulo = <h1 className="comida__titulo">Cardápio da semana</h1>;
  const aviso = erro && (
    <p className="aviso" role="alert">
      {erro}
    </p>
  );
  if (cardapio === undefined)
    return (
      <section className="cardapio" aria-label="Cardápio">
        {titulo}
        {aviso || <p className="mudo">Carregando…</p>}
      </section>
    );

  if (cardapio === null)
    return (
      <section className="cardapio cardapio--vazio" aria-label="Cardápio">
        {titulo}
        {aviso}
        <p>Você ainda não tem cardápio da semana.</p>
        <p className="mudo">
          O coach pergunta quantas refeições você faz e do que gosta, monta dias que se repetem (fica mais fácil de
          comprar e de cozinhar) e só grava depois que você aprovar.
        </p>
        <button
          type="button"
          className="botao"
          onClick={() => abrirCoachCom("Monta meu cardápio da semana", navegar)}
        >
          MONTAR COM O COACH
        </button>
        <CriarCardapio aoSalvar={gravado} recarregar={carregar} />
        <SemanaAjustada />
      </section>
    );

  const { dia: nomeDia, modelo: nomeModelo } = cardapio.semana[dia];
  const modelo = cardapio.modelos.find((m) => m.nome === nomeModelo);
  // Semana com dias altos: no baixo, as porções menores; no alto, o cardápio não vale.
  const ajuste = cardapio.ajustes?.[dia] ?? null;
  const doDia = ajuste ? ajuste.modelo : modelo;
  const abrir = (o: NonNullable<typeof editando>) => {
    setSalvo(null);
    setEditando(o);
  };
  const cancelar = () => {
    fechar();
    carregar(); // se o servidor recusou por ter mudado em outro lugar, reabrir parte do atual
  };

  return (
    <section className="cardapio" aria-label="Cardápio">
      {titulo}
      {cardapio.origem === "profissional" && (
        <p className="mudo cardapio__origem">Dieta do seu nutricionista.</p>
      )}
      {aviso}
      <div className="cardapio__dias" role="group" aria-label="Dia da semana">
        {CURTOS.map((curto, i) => (
          <button
            key={curto}
            type="button"
            className={`cardapio__dia px${i === dia ? " cardapio__dia--on" : ""}`}
            aria-pressed={i === dia}
            aria-label={cardapio.semana[i].dia}
            onClick={() => {
              if (editando && i !== dia && !window.confirm("Sair da edição sem salvar?")) return;
              setDia(i);
              setEditando(null);
              setSalvo(null);
            }}
          >
            {curto}
          </button>
        ))}
      </div>

      {modelo && (
        <section className="card cardapio__painel" aria-label={nomeDia}>
          <div className="linha cardapio__cabeca">
            <h2 className="rotulo px" ref={painel} tabIndex={-1}>
              {CURTOS[dia]} · <span className="cardapio__modelo">DIA {modelo.nome.toUpperCase()}</span>
            </h2>
            {doDia && (
              <span className="cardapio__totais">
                <span className="vt">{decimal(doDia.kcal)}</span> <span className="mudo">kcal ·</span>{" "}
                <span className="vt">{doDia.proteina_g}</span> <span className="mudo">g prot</span>
              </span>
            )}
          </div>
          {ajuste && (
            <p className="cardapio__ajuste">
              {ajuste.delta > 0
                ? `Dia mais alto: +${decimal(ajuste.delta)} kcal. O cardápio não vale neste dia.`
                : `−${decimal(-ajuste.delta)} kcal neste dia, para compensar: as porções já estão menores.${
                    editando ? " Você está editando o cardápio normal; o desconto entra por cima." : ""
                  }`}
            </p>
          )}
          {salvo && (
            <div role="status">
              <p>Cardápio atualizado.</p>
              {salvo.length > 0 && (
                <ul className="treino__alerta">
                  {salvo.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {editando === "nova" ? (
            <NovaRefeicao cardapio={cardapio} dia={dia} aoFechar={cancelar} aoSalvar={gravado} />
          ) : editando === "organizar" ? (
            <OrganizarRefeicoes cardapio={cardapio} dia={dia} aoFechar={cancelar} aoSalvar={gravado} />
          ) : editando ? (
            <EditarRefeicao cardapio={cardapio} dia={dia} {...editando} aoFechar={cancelar} aoSalvar={gravado} />
          ) : null}
          {/* Escondida, e não desmontada, durante a edição: a opção escolhida em cada refeição continua. */}
          <div hidden={editando !== null}>
            <dl className="cardapio__refeicoes">
              {(doDia?.refeicoes ?? []).map((r, i) => (
                <Refeicao
                  key={`${modelo.nome}-${i}-${r.nome}`}
                  r={r}
                  aoEditar={
                    cardapio.edicao &&
                    ((opcao) => abrir({ refeicao: i, opcao }))
                  }
                />
              ))}
            </dl>
            {cardapio.edicao && doDia && (
              <div className="cardapio__acoes">
                {doDia.refeicoes.length < 8 && (
                  <button type="button" className="treino__livre" onClick={() => abrir("nova")}>
                    + refeição
                  </button>
                )}
                <button type="button" className="treino__livre" onClick={() => abrir("organizar")}>
                  organizar o dia
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      <SemanaAjustada />
      <button
        type="button"
        className="botao-fantasma"
        onClick={() => abrirCoachCom("Quero mudar meu cardápio: ", navegar)}
      >
        PEDIR MUDANÇA AO COACH
      </button>
    </section>
  );
}

type RefeicaoResumo = CardapioSemana["modelos"][number]["refeicoes"][number];

/** Uma refeição do dia; com opções na dieta, dá para ver cada uma. */
function Refeicao({ r, aoEditar }: { r: RefeicaoResumo; aoEditar?: (opcao: number) => void }) {
  const [escolhida, setEscolhida] = useState(0);
  const opcoes = r.opcoes ?? [];
  // Depois de uma recarga com menos opções, a escolha volta para uma que existe.
  const indice = Math.min(escolhida, Math.max(opcoes.length - 1, 0));
  const itens = opcoes.length > 1 ? opcoes[indice].itens : r.itens;
  return (
    <div className="cardapio__refeicao">
      <dt className="px">{r.nome}</dt>
      <dd>
        {opcoes.length > 1 && (
          <EscolhaOpcao nomes={opcoes.map((o) => o.nome)} valor={indice} aoMudar={setEscolhida} refeicao={r.nome} />
        )}
        <ul>
          {itens.map((item, j) => (
            <li key={j}>{item}</li>
          ))}
        </ul>
        {r.obs && <p className="mudo cardapio__obs">{r.obs}</p>}
        {aoEditar && (
          <button
            type="button"
            className="treino__livre cardapio__editar"
            aria-label={`Editar ${r.nome}`}
            onClick={() => aoEditar(indice)}
          >
            editar
          </button>
        )}
      </dd>
    </div>
  );
}
