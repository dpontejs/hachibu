# Treino e corrida

- **Data:** 2026-11-28
- **Status:** aprovada
- **ADRs:** —

## Objetivo

A aba TREINO passa a ter o plano da semana (musculação e corrida juntas) e o registro do que foi feito. O Hachibu monta um **plano base em código** a partir do perfil. Depois o aluno o ajusta conversando com o coach: troca exercícios, muda a divisão, sobe o nível. Toda mudança é validada em código e só vale depois de aprovada. O primeiro usuário é iniciante na corrida e está sem preparo, então a corrida começa alternando corrida e caminhada.

**Princípio:** tudo é personalizável (ver o princípio em `hachibu.md`). **O plano nasce de uma conversa com o coach**, não de um botão: o plano base em código é o rascunho que o coach usa (`rascunho_plano()` devolve o plano e os pontos em aberto), discute com o aluno e só então propõe (`propor_plano()`, validado e aprovado no card). Os pontos em que o rascunho não seguiu uma preferência viram perguntas do coach, não notas silenciosas.

**Mudança de 2026-11-28 (depois de testar o PR #14):** o plano era gerado direto por um botão, e isso foi trocado pela conversa. Também:
- **Dois tempos separados:** `minutos_sessao` passa a ser só a musculação, e `minutos_corrida` (novo, opcional) é o tempo da corrida. Um não desconta do outro.
- **Dia de recuperação:** um tipo de corrida `recuperacao` (caminhada leve ou mobilidade, esforço 1–3, até 40 min). A regra 2 passa a exigir pelo menos 1 dia **sem treino pesado** (descanso ou recuperação). Com 7 dias, o rascunho põe 1 de recuperação, e o coach pergunta se o aluno prefere descanso total.
- **Até 6 dias de musculação** (superior/inferior repetido 3 vezes). Com "depois da musculação", a corrida vai em todos os dias de musculação pedidos.

Ordem nova dos PRs: (1) plano base, validador e tela da semana **sem botão de gerar**; (2) plano pela conversa (`rascunho_plano`, `propor_plano` e o card com a semana); (3) registro estilo Hevy.


## Fora de escopo

- Carga-alvo e progressão automática de carga: a carga é digitada pelo aluno, e o app mostra a última usada.
- Ritmos por fórmula do 5 km: ficam para quando houver o primeiro 5 km. Também não há GPS, relógio, Strava ou Hevy.
- Aprovação parcial de uma proposta: aqui é tudo ou nada, com recusa com motivo.
- Cronômetro de intervalos com som ou vibração, e a tela Progresso (gráficos de carga e ritmo).

## Decisões

- **Catálogo de exercícios em código** (`exercicios.py`), com cerca de 70 itens: `id` (slug), nome, grupo muscular, padrão de movimento e equipamentos (`academia`, `casa_halteres`, `peso_corporal`). O aluno pode criar exercícios próprios (tabela `exercicios_proprios`). O plano e o histórico apontam para um id, para que a "última carga" não se parta entre nomes diferentes.
- **Plano base sem LLM** (`plano_base(perfil) -> PlanoIn`):
  - A divisão vem de `dias_semana`: 2 ou 3 dias dão corpo inteiro A/B; 4 ou mais dão superior/inferior, com até 4 dias de musculação.
  - As séries e repetições vêm do `nivel`, e a duração de `minutos_sessao`.
  - Os exercícios vêm do catálogo, filtrados pelo `equipamento`.
  - A corrida para `iniciante` usa a tabela de progressão de corrida e caminhada (`PROGRESSAO_INICIANTE`): 9 semanas, 3 sessões por semana, de "1 min correndo / 2 min andando × 7" até "25 min contínuos", com o tempo correndo subindo no máximo 50% por semana, sempre com 5 min de caminhada de aquecimento.
  - Para intermediário ou avançado, a corrida é 2 a 3 sessões leves por tempo, com uma mais longa.
  - As corridas vão nos dias sem perna pesada. Há pelo menos 1 dia de descanso total.
- **Nível de corrida separado** *(decisão do builder)*: campo opcional novo no perfil, `nivel_corrida: iniciante | intermediario | avancado`. Se ficar vazio, vale `iniciante`. Dá para ser intermediário na musculação e iniciante na corrida.
- **Preferências de cardio no perfil** (opcionais, todas com padrão):
  - `corrida_quando: automatico | mesmo_dia | dias_separados`, com padrão `automatico`:
    - `automatico`: a corrida vai para os dias livres (sempre sobra 1 dia sem treino pesado) e o que não couber vai depois da musculação.
    - `dias_separados`: só nos dias livres; se não couber, o rascunho pergunta. `mesmo_dia`: sempre depois da musculação.
  - `dias_semana` são os dias de **musculação**: corrida, cardio e outras modalidades vêm à parte e nunca tiram dias de academia.
  - `corridas_semana`: 0 a 7, sem valor = 3; é o limite de corridas do plano (iniciante: até 3). Com `mesmo_dia`, "cardio todo treino" é `corridas_semana = dias_semana`.
  - `minutos_sessao` é só da musculação; a corrida tem `minutos_corrida`, e um não desconta do outro.
- **Perna pesada** *(decisão do builder)*: um dia com 6 ou mais séries de quadríceps, posterior, glúteos ou panturrilha. É o mesmo limiar para alocar as corridas e para a regra 4. Corrida e caminhada ou corrida leve podem ficar no mesmo dia da musculação, ou no dia seguinte a perna. Só o intervalado e o longão evitam o dia seguinte a perna.
- **O plano base ignora as condições físicas**, porque são texto livre. A tela mostra "você tem condições registradas: peça ao coach para adaptar".
- **Versões:** cada plano aprovado vira uma versão nova. A anterior fica, porque o histórico aponta para ela.
- **Avanço da corrida iniciante** *(decisão do builder)*:
  - Os dias de corrida do plano marcados `progressao=true` mostram o treino da semana atual da tabela, que fica em `progressao_corrida.semana`. O `GET /plano` monta esses dias na hora.
  - O avanço **não cria versão nova** e não passa pela regra 5, porque a tabela já foi desenhada para progredir com segurança.
  - A conta é por sessões desde o último avanço, não pela semana do calendário. Qualquer corrida registrada conta, pela tela ou pelo coach.
  - A cada 3 corridas, se 2 ou mais tiverem esforço 9 ou 10, a semana se repete e a contagem recomeça. Senão, avança.
  - Depois da semana 9, a progressão termina (semana 10 = concluída): os dias continuam com os 25 min contínuos da semana 9, a tela mostra "progressão concluída" e o próximo passo (corridas leves por tempo) vem pela conversa com o coach, aprovado no card. Nada muda o plano sozinho.
  - Ao trocar para um plano sem progressão (ou voltar a ter), ou ao apagar o plano, o grupo aberto de corridas zera: corridas antigas não decidem a semana depois. A semana alcançada fica.
  - Se o coach substituir uma corrida da progressão por uma corrida fixa, aquele dia sai da progressão (`progressao=false`).
- **Perfil mudou e o plano ficou inválido** *(decisão do builder)*: a aba TREINO roda o validador contra o perfil atual e mostra o aviso "o plano não cabe no seu perfil atual", com "AJUSTAR COM O COACH".
- **O coach altera o plano propondo a semana inteira**: `propor_plano(plano: PlanoIn, justificativa)`. O código valida, calcula a diferença item a item para a versão atual e pausa com `interrupt()`. O card mostra só as mudanças. Ao aprovar, grava a versão nova com `origem="coach"`.
- **Plano trazido pelo aluno** (do personal, ou o PDF exportado pelo Hachibu; texto, PDF ou foto): `importar_plano(plano, justificativa)` copia como está. Só a estrutura barra (exercício fora do catálogo ou repetido no dia); as regras do perfil e de corrida viram aviso no card. A versão é gravada com a nota "Importado de um documento trazido pelo aluno." Depois, um `propor_plano` só é barrado pelo que a mudança piora: o que o plano já trazia aparece como aviso (PR #58).

## Regras do validador (`validar_plano(plano, perfil, anterior) -> list[str]`)

1. Todo exercício existe no catálogo ou nos exercícios próprios, e cabe no `equipamento` do perfil.
2. Há pelo menos 1 dia sem treino pesado. Os dias de musculação são no máximo `dias_semana`, e os dias com corrida no máximo `corridas_semana` (vazio = 3; iniciante até 3). Corrida, cardio e outras modalidades não contam nos dias de musculação.
3. A musculação do dia, `Σ séries × (40 s + descanso)`, é no máximo `minutos_sessao` × 1,15. A corrida tem o próprio limite: `minutos_corrida` × 1,15, ou, sem esse campo, 60 min para intermediário e 120 para avançado. O iniciante corre pela progressão. A recuperação vai até 40 min e não conta como dia de treino.
4. Não há intervalado nem longão no dia seguinte a um dia com 6 ou mais séries de pernas.
5. O volume de corrida da semana (minutos) é no máximo 1,10 × o da versão anterior. A primeira versão é livre.
6. O longão tem no máximo 40% do volume semanal de corrida. Com 3 corridas de 30 min, um teto de 30% deixaria o longão menor que a leve, por isso vale 40%.
7. Séries por grupo muscular na semana: no máximo 25. Séries e repetições dentro de faixas sãs (1–10 séries, 1–30 repetições).
8. Intervalado e longão nunca em dias seguidos.
9. O mesmo exercício não aparece duas vezes no mesmo dia.

O rascunho em código passa nessas regras em todas as combinações testadas. O que ele não pôde seguir das preferências vira **ponto** devolvido ao coach, que pergunta antes de propor. Toda proposta (`propor_plano`) é validada em todas as semanas da progressão e contra a versão de que partiu (`versao_base`): se o plano mudou no meio, nada é gravado. No primeiro plano, a regra 5 compara com o volume do rascunho.

## Contratos

```python
class ExercicioPlano(BaseModel): exercicio_id: str; series: int; reps_min: int; reps_max: int; descanso_s: int = 90
class CorridaPlano(BaseModel):
    progressao: bool = False                            # True: o treino vem da semana atual da tabela
    tipo: Literal["corrida_caminhada", "leve", "intervalado", "longao"]
    duracao_min: int
    corre_min: float | None = None; anda_min: float | None = None; repeticoes: int | None = None
    esforco_alvo: str  # ex. "3-4"
class DiaPlano(BaseModel):
    dia: int                                            # 0 = segunda
    nome: str                                           # "Superior A", "Descanso"
    exercicios: list[ExercicioPlano] = []
    corrida: CorridaPlano | None = None
class PlanoIn(BaseModel): dias: list[DiaPlano]          # 7 dias, extra=forbid

GET  /api/plano                 → {versao, origem, criado_em, dias, semana_corrida}  | 404 sem plano
GET  /api/exercicios?q=         → catálogo + próprios         POST /api/exercicios → 201 (próprio)
POST /api/sessoes               → 201 {tipo: musculacao|corrida, data, plano_dia, local?}
PUT  /api/sessoes/{id}          → séries [{exercicio_id, ordem, carga_kg?, reps}] | corrida {duracao_min, distancia_km?, esforco}
GET  /api/sessoes?de=&ate=      → histórico         GET /api/locais → locais já usados
GET  /api/exercicios/{id}/ultima?local= → séries da última sessão (do mesmo local; se não houver, de qualquer local)
```

- **Perfil:** colunas `nivel_corrida`, `corrida_quando` e `corridas_semana` em `profiles` (todas opcionais), e os campos num grupo "CORRIDA" do formulário.
- **Banco:** migração `006_treino.sql` com as tabelas `exercicios_proprios`, `planos` (versão, origem, ativo), `plano_dias`, `plano_exercicios`, `plano_corridas`, `progressao_corrida` (semana atual), `sessoes`, `series` e `corridas`. Toda tabela tem `user_id`.
- **Tools do coach:**
  - `ler_plano()`, `historico_exercicio(exercicio_id, local?)` e `historico_corrida()`;
  - `registrar_corrida(duracao_min, esforco, distancia_km?)`, que segue a mesma regra de avanço;
  - `rascunho_plano()` (plano base + pontos + `versao_atual`), `buscar_exercicio(termo)`;
  - `propor_plano(plano, justificativa, versao_base)`, com `interrupt()`. O card mostra só as diferenças, casadas por exercício.

## PRs

1. **Plano base e tela da semana:** catálogo, `plano_base`, validador, versões, `GET/POST /plano` e a aba TREINO com a semana e o dia de hoje (só leitura).
2. **Registro:** sessões no estilo Hevy (carga e repetições por série, já preenchidas com a última vez, e local opcional com sugestões), registro de corrida e avanço da progressão.
3. **Coach:** as tools, `propor_plano` com o card de diferenças, e a skill de corrida atualizada para iniciante.

## Critérios de aceite (como testes)

- [ ] `test_plano_base_iniciante_3_dias`: dado iniciante, 3 dias, 60 min, academia e `corrida_quando` automático, o plano tem corpo inteiro A/B e as 3 corridas e caminhadas da semana 1 nos dias livres, 1 dia de descanso, e passa no validador.
- [ ] `test_plano_base_cardio_todo_treino`: com `mesmo_dia`, 4 dias e `corridas_semana=4`, há corrida nos 4 dias de musculação.
- [ ] `test_plano_base_dias_separados`: com `dias_separados` e 3 dias de musculação, as 3 corridas ficam nos dias livres e nenhum dia tem as duas juntas.
- [ ] `test_plano_base_respeita_equipamento`: com `peso_corporal`, nenhum exercício exige academia ou halteres.
- [ ] `test_validador_*`: uma regra por teste (intervalado depois de perna, +15% de corrida, sem descanso, duração estourada, exercício inexistente).
- [ ] `test_ultima_carga_prefere_o_mesmo_local`: dados um supino de 30 kg no local A e um de 24 kg no local B (mais recente), quando se pede a última do local A, então a resposta é 30 kg. Sem local, a resposta é 24 kg.
- [ ] `test_progressao_avanca_e_repete`: 3 corridas com esforço ≤ 8 avançam a semana; esforço 9 em 2 delas repete a semana.
- [ ] `test_propor_plano_invalido_nao_pausa` e `test_propor_plano_aprovado_vira_versao_nova` (diferença no card, origem coach).
- [ ] `test_plano_e_sessoes_de_outro_usuario_404`.
- [ ] Gemini real: "não gosto de leg press, troca" → a proposta muda só esse item. "Sou avançado, monta um treino mais pesado" → a proposta passa no validador.

## Verificação ponta a ponta

`make test`. Depois, em produção: gerar o plano, registrar um treino de musculação com local, registrar uma corrida e pedir ao coach uma troca de exercício.

## Riscos e dúvidas abertas

- Uma tabela de progressão própria, inspirada em programas públicos de corrida e caminhada, sem copiar nenhum programa com marca.
- A estimativa de duração é grosseira, e por isso a tolerância é de 15%.
