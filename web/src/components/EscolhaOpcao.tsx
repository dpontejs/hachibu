/** Opções de uma mesma refeição (Opção 1, 2, 3…): um botão por opção, uma escolhida. */
export default function EscolhaOpcao({
  nomes,
  valor,
  aoMudar,
}: {
  nomes: string[];
  valor: number;
  aoMudar: (i: number) => void;
}) {
  return (
    <div className="escolha-opcao" role="radiogroup" aria-label="Opção da refeição">
      {nomes.map((nome, i) => (
        <button
          key={i}
          type="button"
          role="radio"
          aria-checked={i === valor}
          className={i === valor ? "escolha-opcao__op escolha-opcao__op--on" : "escolha-opcao__op"}
          onClick={() => aoMudar(i)}
        >
          {nome}
        </button>
      ))}
    </div>
  );
}
