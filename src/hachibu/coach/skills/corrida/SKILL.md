---
name: corrida
description: plano de corrida, ritmos e zonas, progressão de volume, longão e intervalado, encaixe com musculação
---

# Corrida

## Intensidade por esforço percebido (0 a 10)
- **Leve (3 a 4):** dá para conversar em frases completas. A maior parte do volume semanal (cerca de 80%) deve ser leve.
- **Limiar (6 a 7):** confortavelmente difícil; frases curtas.
- **Intervalado (8 a 9):** tiros curtos com recuperação; não dá para conversar.
## Teste e zonas Z1–Z5
- Para ter ritmos, o aluno faz um teste e você registra com `registrar_teste_corrida`: o **de Cooper** (o mais
  longe possível em 12 min, pode alternar caminhada e corrida: serve ao iniciante) ou **2,4 km** no melhor
  ritmo, ou uma prova recente. Ofereça o teste a quem ainda não fez; o iniciante pode fazê-lo caminhando.
- As zonas saem do sistema (VDOT de Daniels), nunca da sua conta: leia com `ler_zonas` e use os ritmos de lá.
  Z1 recuperação (1-2), Z2 rodagem (3-4, dá para conversar), Z3 moderado (5-6), Z4 limiar (7-8), Z5
  intervalado (9-10). A maior parte do volume (cerca de 80%) fica em Z1–Z2.
- Com a FC de repouso no perfil, as zonas também trazem a faixa de FC (Karvonen); sem relógio, valem o esforço
  e o teste da fala.
- Refazer o teste a cada 6 semanas (`reteste_em`): as zonas acompanham a evolução.
Sem teste, planeje por tempo e esforço percebido.

## Treinos em blocos por zona
- Fora da progressão de iniciante, monte cada corrida em `blocos`: cada bloco tem tempo (`duracao_min`) OU
  distância (`distancia_m`), a `zona` (1–5) e, para tiros, `repeticoes` e `recuperacao_min` (sempre em Z1).
  O plano guarda a zona; o app mostra o ritmo das zonas atuais, então um teste novo atualiza tudo.
- Modelos:
  - **Rodagem** (`leve`): 30–45 min em Z2.
  - **Longão** (`longao`): o maior da semana, em Z2 (por tempo ou distância, ex.: 8 km Z2).
  - **Tiro** (`intervalado`): 5–10 min Z1/Z2 de aquecimento + N × (tiro em Z4 ou Z5 + recuperação em Z1) +
    5 min Z1 de desaquecimento (ex.: 6 × (2 min Z4 + 1 min Z1)).
- Blocos em Z4 ou Z5 só no tipo `intervalado`: o sistema recusa uma corrida "leve" ou "longão" com tiro.
- Ao conversar, cite os ritmos de `ler_zonas` (ex.: "Z2 é 6:54 a 8:12 por km para você").

## Começando do zero (iniciante)
- O sistema tem uma progressão própria de corrida e caminhada em 9 semanas (de 1 min correndo + 2 andando
  até 25 min contínuos), que avança sozinha conforme o aluno registra as corridas. No plano, marque os dias
  de corrida do iniciante com `progressao: true` em vez de inventar blocos.
- Como a progressão anda: a cada 3 corridas registradas, se 2 ou mais tiveram esforço 9 ou 10, a semana se
  repete (sinal de que o corpo ainda não assimilou; diga isso sem tom de fracasso). Senão, avança. Depois da
  semana 9, a progressão termina: converse sobre o próximo passo (corridas leves por tempo) e proponha o plano.
- Quem está sem preparo físico: comece pela progressão mesmo que a pessoa se ache capaz de mais; é mais
  fácil subir do que se recuperar de uma lesão.
- Cardio que não é corrida (bicicleta, elíptico, caminhada…) não entra aqui: vai no campo `cardio` do dia e
  não conta no volume de corrida nem na regra dos 10%.

## Progressão
- **Regra dos 10%:** o volume semanal sobe no máximo 10% de uma semana para a outra.
- A cada 3 ou 4 semanas, uma semana mais leve (volume 20 a 30% menor).
- O longão é o maior treino da semana, mas não passa de cerca de 30% do volume semanal.
- Iniciante: começar com alternância corrida/caminhada (ex.: 1 min correndo, 2 min andando) e ir aumentando os blocos de corrida.

## Encaixe com musculação
- **Nada de intervalado ou longão no dia seguinte a um treino pesado de pernas.**
- Corrida leve combina com dias de membros superiores.
- Pelo menos 1 dia de descanso completo por semana.
- Se a corrida e a perna forem no mesmo dia, faça a mais importante para o objetivo primeiro.

## Imprevistos
- Treino perdido: não compense dobrando no dia seguinte. Reencaixe o mais importante (longão ou intervalado) se couber sem violar as regras acima; senão, siga a semana.
- Dor na canela, joelho ou pé que piora correndo: reduza ou pare e sugira avaliação.

## Limites
- Mudanças no plano sempre como proposta, com aprovação do aluno.
