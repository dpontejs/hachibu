import { useEffect, useRef, useState } from "react";
import { api, mensagemDeErro, type Cardapio, type CardapioSalvo, type ItemCardapio } from "../api";
import EditorItens, { itemPrato, paraEnvio, totalDe, type ItemPrato } from "../components/EditorItens";
import ValePara from "../components/ValePara";
import { decimal } from "../formato";

const MAX_ITENS = 15;
const MAX_GRAMAS = 1500;

/** Edita os itens de uma refeição do cardápio, com o total do dia ao lado da meta. */
export default function EditarRefeicao({
  cardapio: atual,
  dia,
  refeicao,
  opcao,
  aoSalvar,
  aoFechar,
}: {
  cardapio: Cardapio;
  /** 0 = segunda. */
  dia: number;
  refeicao: number;
  /** 0 = a padrão; as outras, na ordem da dieta. */
  opcao: number;
  aoSalvar: (r: CardapioSalvo) => void;
  aoFechar: () => void;
}) {
  // O cardápio de quando a edição abriu: se ele mudar no meio, o servidor recusa pela versão.
  const [cardapio] = useState(atual);
  const { modelo: nomeModelo } = cardapio.semana[dia];
  const [{ original, foraDaqui, meta, daDieta, escrito }] = useState(() => {
    const { modelos, alimentos, meta } = cardapio.edicao!;
    const r = modelos.find((m) => m.nome === nomeModelo)!.refeicoes[refeicao];
    const escolhida: { itens: ItemCardapio[]; declarado: unknown } = opcao === 0 ? r : r.alternativas[opcao - 1];
    const resumo = cardapio.modelos.find((m) => m.nome === nomeModelo)!;
    // O total do dia conta a opção padrão de cada refeição: as alternativas não entram.
    const desta = opcao === 0 ? resumo.refeicoes[refeicao] : null;
    return {
      original: escolhida.itens.map((i) => itemPrato(alimentos[i.alimento_id], i.gramas)),
      foraDaqui: { kcal: resumo.kcal - (desta?.kcal ?? 0), proteina_g: resumo.proteina_g - (desta?.proteina_g ?? 0) },
      meta,
      daDieta: escolhida.declarado !== null,
      escrito: desta?.kcal === undefined ? null : { kcal: desta.kcal, proteina_g: desta.proteina_g ?? 0 },
    };
  });
  const [itens, setItens] = useState<ItemPrato[]>(original);
  const [soNoDia, setSoNoDia] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const titulo = useRef<HTMLHeadingElement>(null);
  useEffect(() => titulo.current?.focus(), []);

  const nome = cardapio.modelos.find((m) => m.nome === nomeModelo)!.refeicoes[refeicao].nome;
  // Sem mudança, valem os números de antes (os escritos na dieta, se houver); mudou, vale a conta.
  const total = itens === original && escrito ? escrito : totalDe(itens);
  const prontos = paraEnvio(itens, MAX_GRAMAS);

  async function salvar() {
    if (!prontos || salvando) return;
    setSalvando(true);
    setErro(null);
    try {
      const r = await api.editarRefeicaoDoCardapio({
        versao_base: cardapio.versao,
        modelo: nomeModelo,
        refeicao,
        opcao,
        so_no_dia: soNoDia ? dia : null,
        itens: prontos,
      });
      aoSalvar(r);
    } catch (e) {
      setErro(mensagemDeErro(e));
      setSalvando(false);
    }
  }

  return (
    <section className="editar-refeicao" aria-label={`Editar ${nome}`}>
      <h3 ref={titulo} tabIndex={-1}>
        Editar {nome}
      </h3>
      <EditorItens itens={itens} aoMudar={setItens} maxItens={MAX_ITENS} maxGramas={MAX_GRAMAS} titulo="ITENS">
        {daDieta && (
          <p className="mudo">
            As calorias escritas na dieta eram dos itens antigos. Ao mudar, passa a valer a conta pelos alimentos.
          </p>
        )}
        {opcao === 0 && (
          <p role="status">
            Total do dia: <span className="vt">{decimal(Math.round(foraDaqui.kcal + total.kcal))}</span> kcal
            {meta && ` (meta ${decimal(meta.kcal)})`} ·{" "}
            <span className="vt">{Math.round(foraDaqui.proteina_g + total.proteina_g)}</span> g de proteína
            {meta && ` (meta ${meta.proteina_g})`}
          </p>
        )}
        <ValePara cardapio={cardapio} dia={dia} soNoDia={soNoDia} aoMudar={setSoNoDia} />
        {erro && (
          <p className="aviso" role="alert">
            {erro}
          </p>
        )}
        <div className="treino__passado-botoes">
          <button type="button" className="botao-fantasma" onClick={aoFechar} disabled={salvando}>
            Cancelar
          </button>
          <button type="button" className="botao" onClick={() => void salvar()} disabled={!prontos || salvando}>
            {salvando ? "Salvando…" : "Salvar no cardápio"}
          </button>
        </div>
      </EditorItens>
    </section>
  );
}
