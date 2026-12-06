import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api, mensagemDeErro, type Cardapio as CardapioSemana } from "../api";
import { abrirCoachCom, EVENTO_CARDAPIO } from "../coach/abrir";
import EscolhaOpcao from "../components/EscolhaOpcao";
import { decimal } from "../formato";

const CURTOS = ["SEG", "TER", "QUA", "QUI", "SEX", "SÁB", "DOM"];
// 0 = segunda, como no backend.
const diaDeHoje = () => (new Date().getDay() + 6) % 7;

/** A semana do cardápio aprovado: um dia por vez (hoje primeiro), com o dia-modelo e as refeições. */
export default function Cardapio() {
  const navegar = useNavigate();
  const [cardapio, setCardapio] = useState<CardapioSemana | null | undefined>(undefined);
  const [erro, setErro] = useState<string | null>(null);
  const [dia, setDia] = useState(diaDeHoje);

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
      </section>
    );

  const { dia: nomeDia, modelo: nomeModelo } = cardapio.semana[dia];
  const modelo = cardapio.modelos.find((m) => m.nome === nomeModelo);

  return (
    <section className="cardapio" aria-label="Cardápio">
      {titulo}
      {cardapio.origem === "profissional" && (
        <p className="mudo cardapio__origem">Dieta do seu nutricionista, como foi prescrita.</p>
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
            onClick={() => setDia(i)}
          >
            {curto}
          </button>
        ))}
      </div>

      {modelo && (
        <section className="card cardapio__painel" aria-label={nomeDia}>
          <div className="linha cardapio__cabeca">
            <h2 className="rotulo px">
              {CURTOS[dia]} · <span className="cardapio__modelo">DIA {modelo.nome.toUpperCase()}</span>
            </h2>
            <span className="cardapio__totais">
              <span className="vt">{decimal(modelo.kcal)}</span> <span className="mudo">kcal ·</span>{" "}
              <span className="vt">{modelo.proteina_g}</span> <span className="mudo">g prot</span>
            </span>
          </div>
          <dl className="cardapio__refeicoes">
            {modelo.refeicoes.map((r, i) => (
              <Refeicao key={`${modelo.nome}-${i}`} r={r} />
            ))}
          </dl>
        </section>
      )}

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
function Refeicao({ r }: { r: RefeicaoResumo }) {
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
      </dd>
    </div>
  );
}
