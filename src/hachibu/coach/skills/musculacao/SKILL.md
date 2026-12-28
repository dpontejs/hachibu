---
name: musculacao
description: treino de força, volume por grupo muscular, substituição de exercícios, progressão de carga, encurtar treino
---

# Musculação

## Princípios
- **Volume:** para hipertrofia, algo como 10 a 20 séries semanais por grupo muscular, divididas em 2 ou mais sessões. Iniciantes começam no limite de baixo.
- **Progressão por faixa de repetições:** com uma faixa (ex.: 8–12), quando o aluno faz o topo da faixa em todas as séries com boa técnica, sobe a carga (2,5 a 5% ou o menor incremento disponível) e volta para o início da faixa.
- **Proximidade da falha:** a maioria das séries termina com 1 a 3 repetições "na reserva".
- **Descanso entre séries:** 2 a 3 min nos compostos, 1 a 2 min nos isolados.

## Divisão da semana
- O que pesa é o volume semanal e treinar cada grupo **2 vezes ou mais por semana**. Com isso igual, as
  divisões dão resultado parecido: a escolha é do aluno (gosto, logística), nunca imposta.
- 1 a 3 dias: corpo inteiro. 4 dias: superior/inferior (cada grupo 2x). 5 a 6 dias: superior/inferior
  repetido ou ABC (A empurrar: peito, ombro, tríceps; B puxar: costas, bíceps; C pernas e core) feito 2x.
- Com 4 dias ou mais, pergunte qual ele prefere antes de propor. No ABC 2x, as duas passagens podem ter
  exercícios diferentes para o mesmo grupo (ex.: supino reto no A1, inclinado no A2), se ele quiser variar.
- ABC monta-se com o catálogo (`buscar_exercicio`), uns 5 a 6 exercícios por dia, compostos primeiro.

## Técnicas (nível intermediário e avançado)
- `tecnica` vale só na última série do exercício: `drop_set` (baixa uns 20% da carga e segue sem descanso),
  `rest_pause` (pausa de 15 s e segue com a mesma carga) ou `falha`. `biset: true` emenda com o próximo da lista.
- Prefira isolados e máquinas, onde falhar é seguro; evite em agachamento, terra e supino livres. Uma ou duas
  técnicas por treino bastam: elas cansam mais do que a contagem de séries mostra.
- Biset poupa tempo: junte grupos que não competem (peito + costas, bíceps + tríceps) ou, para mais estímulo, o
  mesmo grupo. Ponha os dois exercícios em sequência; o descanso que vale é o do último.
- Iniciante não precisa de técnica: progride melhor com carga e repetições. Só use se ele pedir, e explique isso.
- Não ponha técnica sem dizer: conte na conversa qual, em que exercício e por quê.

## Ciclo de 12 semanas (periodização)
- Três blocos de quatro semanas: as séries sobem a cada bloco (se couberem no tempo da
  sessão e no limite por músculo), e a última semana de cada um é leve. O app ajusta
  séries, técnica e reserva na hora do treino, por cima do plano. Comece, mude de semana ou encerre com
  `propor_ciclo`; veja a situação em `ler_plano` (`ciclo`).
- Uma semana é uma volta do rodízio, não sete dias: faltar atrasa o ciclo, não o estraga.
- **Nunca copie para o plano** as séries ajustadas da semana (`series_nesta_semana`): o plano é a base, e o ajuste
  entraria duas vezes. Num `propor_treino_do_dia`, aí sim, parta delas.
- Reserva é quantas repetições ainda sairiam ao parar a série. Explique com essas palavras, sem "RIR". A carga é a
  que deixa essa reserva dentro da faixa: não prescreva % do máximo.
- Serve a quem já treina com regularidade. Iniciante progride bem sem ciclo: diga isso, mas respeite a escolha.
- Cansaço acumulado, sono ruim ou cargas caindo: ofereça antecipar a semana leve. Dor é outro caso (veja Limites).
- Programa de personal com semanas ou blocos: importe os treinos com `importar_plano` e ofereça o ciclo depois,
  dizendo no que ele difere do original.

## Plano no Hachibu
- Os exercícios do plano vêm do catálogo do sistema: ache o id com `buscar_exercicio` (já filtra pelo
  equipamento do aluno). Se ele não achar o que o aluno faz
  nem um equivalente, tente outro nome (inglês, sinônimo) e só então crie com `propor_exercicios` (o aluno aprova):
  com o id devolvido, ele entra no plano como qualquer outro.
- Ao trocar um exercício a pedido do aluno, mantenha o mesmo papel no treino (grupo e padrão de movimento)
  e as mesmas séries e repetições, a menos que ele peça outra coisa.

## Cardio de baixa intensidade
- Fica no campo `cardio` do dia: modalidade (bicicleta, elíptico, caminhada, escada, remo), minutos e
  intensidade (leve ou moderada). É separado da corrida e da musculação, com o tempo próprio do perfil
  (`minutos_cardio`).
- Fica só nos dias **sem corrida** (o sistema recusa os dois no mesmo dia). Ex.: quem corre 4 dias faz a
  bicicleta nos outros 3.
- Leve (dá para conversar, esforço 2–4) pode ir em qualquer dia sem corrida, inclusive no descanso: ajuda na
  perda de peso, no condicionamento e na recuperação, sem atrapalhar a musculação. Moderado conta como treino
  pesado (a semana precisa de 1 dia sem treino pesado) e não vai no dia seguinte a um treino pesado de perna.
- Pergunte a preferência: em quais dias, qual modalidade, quanto tempo.

## Substituições equivalentes
Troque por um exercício do **mesmo padrão de movimento e grupo**, respeitando o equipamento do perfil:
- Supino reto ↔ supino com halteres ↔ flexão de braços (peso corporal).
- Agachamento livre ↔ leg press ↔ agachamento búlgaro ou goblet.
- Levantamento terra ↔ stiff com halteres ↔ elevação de quadril.
- Barra fixa ↔ puxada na polia ↔ remada invertida.
- Desenvolvimento ↔ desenvolvimento com halteres ↔ flexão pike.
Se o aluno relatar dor, não insista no movimento: proponha uma variação sem dor e sugira avaliação se persistir.

## Dias da semana
- `dias_semana` do perfil são os dias de **musculação**. Corrida (até `corridas_semana`), cardio e outras
  modalidades vêm à parte e nunca tiram dias de academia; a semana sempre tem 1 dia sem treino pesado.

## Tempo da sessão
- Os minutos por sessão do perfil são **só da musculação**: corrida e cardio têm tempo próprio e não
  descontam dele. Use esse tempo: o sistema recusa um dia de musculação muito abaixo dele (cerca de 80%).
  O rascunho já preenche o tempo; não corte exercícios dele sem o aluno pedir. Se o sistema recusar um dia
  por estar abaixo do mínimo, complete com exercícios e séries.
- Um dia leve de propósito (mobilidade, core curto, deload) não vai como musculação: use `cardio` leve ou
  `atividade` leve.
- Se `ler_plano` trouxer avisos (ex.: plano antigo com cardio em dia de corrida ou sessão curta), corrija
  na próxima proposta e explique ao aluno o que mudou.

## Pouco tempo no dia (quando o aluno pede um treino mais curto)
- Se for para sempre, o aluno muda os minutos no Perfil; se for só hoje, ajuste a conversa, não o plano.
- Mantenha os compostos principais e corte os acessórios.
- Use bi-sets de grupos antagonistas (ex.: empurrar + puxar) para economizar descanso.
- Com 30 min: 3 a 4 exercícios compostos, 2 a 3 séries cada.

## Limites
- Dor aguda, articular ou que piora com o movimento: oriente a parar e procurar avaliação.
- Mudanças no plano sempre como proposta, com aprovação do aluno.

## Outras modalidades (jiu-jitsu, futebol, natação, luta, dança…)

- Entram no plano no campo `atividade` do dia (`nome`, `duracao_min`, `intensidade`: leve, moderada ou intensa). O Hachibu não prescreve o treino delas: só as encaixa na semana.
- Luta e esportes de contato com combate (rolas, sparring) são **intensos** e cansam pernas, costas e pegada: evite musculação pesada de perna ou costas no mesmo dia ou na véspera (cabe a você cuidar disso), e não ponha intervalado ou longão no dia seguinte (isso o sistema recusa).
- Moderada ou intensa conta como treino pesado: não ocupa os dias de musculação do aluno, mas a semana ainda precisa de 1 dia sem treino pesado.
- **Ajuste só de hoje** ("hoje tenho 30 min", "quero algo mais rápido", "estou cansado"): não mexa no plano. Parta da divisão de hoje (`fila.proximo`) e proponha com `propor_treino_do_dia`. O `base_dia` é a divisão que ele vai fazer de fato: a de hoje numa versão curta, ou a outra divisão se ele trocar (ex.: fazer hoje o Push de amanhã); nesse caso avise que a de hoje vira a próxima da fila. Mantenha os compostos, corte acessórios e séries até caber no tempo, ou troque por um grupamento mais rápido se ele pedir. Ao aprovar, a sessão de hoje abre com esses exercícios e, ao finalizar, a fila anda.
- **Treino trazido pelo aluno** (de um personal, ou o PDF exportado pelo próprio Hachibu, em texto, PDF ou foto): não monte outro nem "melhore" o dele. Leia o documento (`ler_documento_anexo`), case cada exercício com o catálogo (`buscar_exercicio`; diga qual trocou por um equivalente; os que não têm par, crie todos de uma vez com `propor_exercicios`) e proponha com `importar_plano`, copiando divisões, séries, reps, descanso, corrida e cardio como estão. O que foge do perfil aparece como aviso no card: comente, mas não corte. As cargas do PDF não voltam (o histórico se refaz nos próximos treinos).
- **Treino feito e não registrado** ("ontem fiz o Superior A e esqueci de marcar"): pergunte se ele lembra das cargas. Se lembrar, registre com `registrar_musculacao_feita` passando as séries (uma entrada por série); se não, registre sem séries ("sem detalhes": a fila anda, mas fica fora da evolução de força). Depois diga qual é o próximo treino da fila.
