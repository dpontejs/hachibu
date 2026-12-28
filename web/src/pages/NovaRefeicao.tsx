import { useEffect, useRef, useState } from "react";
import { api, mensagemDeErro, type Cardapio, type CardapioSalvo } from "../api";
import EditorItens, { paraEnvio, totalDe, type ItemPrato } from "../components/EditorItens";
import ValePara from "../components/ValePara";
import { decimal } from "../formato";

const MAX_ITENS = 15;
const MAX_GRAMAS = 1500;
const SUGESTOES = ["Café da manhã", "Lanche da manhã", "Almoço", "Lanche da tarde", "Jantar", "Ceia"];

/** Acrescenta uma refeição ao dia. Sem `cardapio`, é a primeira, e cria um igual para a semana toda. */
export default function NovaRefeicao({
  cardapio: atual,
  dia,
  aoSalvar,
  aoFechar,
}: {
  cardapio: Cardapio | null;
  dia: number;
  aoSalvar: (r: CardapioSalvo) => void;
  aoFechar: () => void;
}) {
  // O cardápio de quando abriu: se ele mudar no meio, o servidor recusa pela versão.
  const [cardapio] = useState(atual);
  const modelo = cardapio?.semana[dia].modelo ?? null;
  const resumo = cardapio?.modelos.find((m) => m.nome === modelo);
  const meta = cardapio?.edicao?.meta;
  const [nome, setNome] = useState("");
  const [itens, setItens] = useState<ItemPrato[]>([]);
  const [soNoDia, setSoNoDia] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const titulo = useRef<HTMLHeadingElement>(null);
  useEffect(() => titulo.current?.focus(), []);

  async function salvar() {
    if (salvando) return;
    if (!nome.trim()) return setErro("Dê um nome à refeição.");
    const prontos = paraEnvio(itens, MAX_GRAMAS);
    if (!prontos) return setErro("Acrescente pelo menos um alimento, com as gramas.");
    setSalvando(true);
    setErro(null);
    try {
      aoSalvar(
        await api.novaRefeicaoDoCardapio({
          versao_base: cardapio?.versao ?? null,
          modelo,
          so_no_dia: soNoDia ? dia : null,
          nome: nome.trim(),
          itens: prontos,
        }),
      );
    } catch (e) {
      setErro(mensagemDeErro(e));
      setSalvando(false);
    }
  }

  const total = totalDe(itens);
  return (
    <section className="editar-refeicao" aria-label="Nova refeição">
      <h3 ref={titulo} tabIndex={-1}>
        {cardapio ? "Nova refeição" : "Primeira refeição"}
      </h3>
      {!cardapio && <p className="mudo">Vale para a semana toda. Depois você acrescenta as outras e muda dia a dia.</p>}
      <label className="campo">
        <span className="campo__rotulo">Nome da refeição</span>
        <input type="text" list="nomes-refeicao" maxLength={30} value={nome} onChange={(e) => setNome(e.target.value)} />
        <datalist id="nomes-refeicao">
          {SUGESTOES.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      </label>
      <EditorItens itens={itens} aoMudar={setItens} maxItens={MAX_ITENS} maxGramas={MAX_GRAMAS} titulo="ITENS">
        {resumo && (
          <p role="status">
            Total do dia: <span className="vt">{decimal(Math.round(resumo.kcal + total.kcal))}</span> kcal
            {meta && ` (meta ${decimal(meta.kcal)})`} ·{" "}
            <span className="vt">{Math.round(resumo.proteina_g + total.proteina_g)}</span> g de proteína
            {meta && ` (meta ${meta.proteina_g})`}
          </p>
        )}
        {cardapio && <ValePara cardapio={cardapio} dia={dia} soNoDia={soNoDia} aoMudar={setSoNoDia} />}
        {erro && (
          <p className="aviso" role="alert">
            {erro}
          </p>
        )}
        <div className="treino__passado-botoes">
          <button type="button" className="botao-fantasma" onClick={aoFechar} disabled={salvando}>
            Cancelar
          </button>
          <button type="button" className="botao" onClick={() => void salvar()} disabled={salvando}>
            {salvando ? "Salvando…" : "Salvar no cardápio"}
          </button>
        </div>
      </EditorItens>
    </section>
  );
}
