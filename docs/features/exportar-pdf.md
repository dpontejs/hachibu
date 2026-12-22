# Exportar em PDF

- **Data:** 2026-12-22
- **Status:** entregue (PRs #55, #56, #57, #58, #59)
- **ADRs:** —

## Objetivo

O aluno baixa um PDF com a identidade do Hachibu contendo o plano de treino, a dieta atual ou os dois. Ele serve para compartilhar com alguém (personal, nutricionista) e como backup: se a conta se perder, o PDF volta pelo coach, que já importa dieta de documentos e vai importar o plano de treino na entrega 3.

Entregas:
1. PDF do plano de treino e da dieta, com o botão no Perfil.
2. Histórico de treinos no PDF, com escolha de período (padrão: últimas 4 semanas).
3. O coach importa o plano de treino de um PDF ou foto, no modelo do `importar_cardapio` (lê, propõe e o aluno aprova).

## Decisões

- **Gerado no servidor, de HTML + CSS, com WeasyPrint.** Usa as fontes e as cores do app, sai igual em qualquer aparelho (o PWA do iPhone só abre e compartilha) e dá para testar. Custo: uma dependência Python e as bibliotecas Pango na imagem Docker. Imprimir pelo navegador foi descartado porque é instável no PWA do iPhone; gerar o PDF no celular, porque deixa o app mais pesado e o layout teria que ser refeito.
- **A volta do backup é pelo coach, lendo o PDF.** Não há um arquivo de dados anexado: nada entra no plano sem conversa e aprovação.
- **Página clara, com a identidade nos detalhes:** títulos com a fonte pixel (Press Start 2P), números em VT323, texto em Oxanium e o verde `--acento` (#7cf29a) nos destaques. A página não é escura porque é para imprimir e ler em qualquer tela. Esta escolha foi minha.
- **Montagem do HTML com f-strings e `html.escape`,** sem motor de template: são duas seções e poucos laços. Esta escolha foi minha.
- **Link direto, em nova aba, com `Content-Disposition: inline`:** no iPhone abre o visualizador do Safari (OK e compartilhar) em vez de mandar para Downloads; o nome do arquivo vem do `filename`. O Perfil só oferece as partes que existem: um link para "nada" abriria o erro em JSON, sem saída no PWA.

## Fora de escopo

- Enviar por e-mail ou WhatsApp direto do app, exportar para Excel, PDF de outra pessoa.

## Contratos (entrega 1)

```python
# GET /api/exportar.pdf?partes=plano,dieta  →  200 application/pdf
#   Content-Disposition: inline; filename="hachibu-AAAA-MM-DD.pdf"
#   partes: lista separada por vírgula; valores aceitos {"plano", "dieta"}; vazio ou ausente = os dois
# src/hachibu/exportar.py
def montar_html(db, user_id: int, partes: set[str], hoje: date) -> str: ...
def gerar_pdf(html: str, fontes: Path) -> bytes: ...
```

- Dados: `plano_ativo` + `montar_semana` (divisões, exercícios, corrida, cardio, atividades), `cardapio.ativo` + `cardapio.resumir` (refeições, opções, quantidades) e `ler_metas` (kcal e macros).
- Fontes: os `.woff2` de `web/public/fonts`. Em produção ficam em `static_dir/fonts`; sem `static_dir` (testes, dev), usar `web/public/fonts`.
- Erros: parte desconhecida → 422; nenhuma das partes pedidas existe (sem plano e sem cardápio) → 404 `nada_para_exportar`. Uma parte pedida que não existe vira uma linha "Sem plano de treino ainda" e não é erro.
- Banco: nada novo.
- Recursos do PDF: só as fontes do app (`url_fetcher` restrito); qualquer outro arquivo ou endereço é recusado.

## Critérios de aceite (entrega 1)

- [x] `test_exportar_pdf_devolve_um_pdf_com_o_nome_do_dia`: dado um aluno com plano e cardápio, quando pede `/api/exportar.pdf`, então recebe `application/pdf`, os bytes começam com `%PDF` e o nome do arquivo tem a data.
- [x] `test_html_traz_o_plano_e_a_dieta`: o `montar_html` tem os nomes das divisões, os exercícios com séries × reps, as refeições com as opções e as metas.
- [x] `test_so_a_dieta_quando_pede_so_a_dieta`: com `partes=dieta`, nenhuma divisão aparece.
- [x] `test_parte_desconhecida_e_422` e `test_sem_nada_para_exportar_e_404`.
- [x] `test_texto_do_aluno_e_escapado`: um nome de refeição com `<b>` sai como texto.
- [x] `test_exige_login`: sem sessão, 401. O usuário vem sempre da sessão, então não há como pedir o PDF de outra pessoa.
- [x] Front: `Perfil: o link de exportar monta as partes marcadas`.

## Verificação ponta a ponta

`make test`, `docker build .` (a imagem tem que ter o Pango), e no celular: Perfil → Exportar → abrir o PDF → compartilhar. Conferir as fontes e os acentos no PDF.

## Riscos e dúvidas abertas

- WOFF2 no WeasyPrint precisa do `brotli`: conferido, as quatro fontes entram embutidas no PDF.
- A imagem cresce cerca de 50 MB.
