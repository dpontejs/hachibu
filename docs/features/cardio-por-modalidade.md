# Cardio por modalidade

- **Data:** 2026-12-22
- **Status:** entregue (PRs #54, #60–#65, #75)
- **ADRs:** —

## Objetivo

O aluno escolhe uma **modalidade principal** para o cardio: corrida (evoluir no esporte), ciclismo (idem) ou cardio de apoio à academia. A tela Treino passa a ter duas abas, **Musculação** e a da modalidade (Corrida, Ciclismo ou Cardio). Corrida e ciclismo ganham teste, zonas de intensidade e treinos em blocos, do iniciante ao avançado, com frequência cardíaca opcional. O planejamento sai mais da conversa com o coach e menos do formulário.

Entregas, um PR cada (ou poucos):
1. Modalidade principal no perfil e as abas, sem mudar o resto.
2. Corrida: teste, zonas e treinos em blocos (longão, rodagem, tiro), FC opcional, iniciante incluído.
3. Formulário curto e planejamento pelo coach (musculação e modalidade).
4. Ciclismo sobre o mesmo formato.

## Decisões

- **Um formato de treino para todas as modalidades.** O treino é uma lista de blocos (aquecimento, N × [esforço + recuperação], desaquecimento), e cada bloco aponta para uma **zona**. A zona vira o alvo da modalidade: pace na corrida, potência ou FC na bike, e sempre o esforço de 1 a 10. Guarda-se a zona, não o pace: um novo teste atualiza todos os treinos. Referências: "structured workout" (Garmin/Zwift) e zonas de intensidade (Seiler).
- **Zonas calculadas em código, não pelo coach.** O VDOT de Daniels sai do teste; o coach explica e usa as zonas. É o mesmo número sempre, e dá para testar.
- **Teste:** o de Cooper (12 min, pode alternar caminhada e corrida) vale para todos, inclusive o iniciante. Quem já corre pode usar 2,4 km ou uma prova recente. Todos entram na mesma fórmula.
- **FC opcional:** pelo método de Karvonen, com a FC máxima por Tanaka (208 − 0,7 × idade, ajustável) e a FC de repouso informada. Sem relógio, valem o esforço e o teste da fala.
- **Iniciante:** continua a progressão corre/anda (consenso ACSM/NHS), agora guiada por zona e esforço.
- **A aba da modalidade mostra tudo o que não é musculação:** corrida, cardio e outras atividades (jiu-jitsu, futebol...). O nome da aba segue a modalidade.
- **Abas por rota:** `/treino/musculacao` e `/treino/<modalidade>`. O voltar do celular funciona e o coach pode linkar a aba. `/treino` abre Musculação.

## Fora de escopo

- Strava/Garmin, GPS no app, plano para prova com data, natação.
- Ciclismo antes da entrega 4: até lá, a modalidade aceita só `corrida` e `cardio`.

## Contratos (entrega 1)

```python
# GET /api/plano: campo novo, derivado do perfil
"modalidade": "cardio" if perfil.corridas_semana == 0 else "corrida"
```

- Sem coluna, sem migração e sem campo em `PerfilIn`: ninguém escolhe a modalidade antes da entrega 3. A coluna `profiles.modalidade` entra quando houver uma escolha para guardar (formulário curto ou ciclismo).
- Front: rotas `treino/:aba` (`musculacao | corrida | cardio`); aba desconhecida leva a `/treino/musculacao`. `treino/sessao/:id` não muda.

## Contratos (entrega 2)

Em três PRs: **2a** teste e zonas (#60), **2b** treinos em blocos por zona (#61), **2c** FC média no registro (#62; o aviso de reteste entrou no 2a).

```python
# POST /api/corrida/testes  →  201 {"id", "data"}
class TesteIn(BaseModel):  # src/hachibu/treino/zonas.py
    distancia_m: int  # 600–42195
    tempo_s: int  # 180 s–6 h; fora de 0,95–6,5 m/s → 422 (digitado errado)
    fc_media: int | None = None  # 40–230
    data: date | None = None  # vazio = hoje; no futuro → 422


# GET /api/corrida/zonas  →  {"teste", "vdot", "estimativa", "zonas": [Z1..Z5], "fc_max", "reteste_em"} | 404 sem_teste
```

- Zonas por % do VDOT (Daniels e Gilbert): Z1 Recuperação 50–60%, Z2 Rodagem 60–75%, Z3 Moderado 75–84%, Z4 Limiar 84–88% (o T de Daniels), Z5 Intervalado 88–105%; esforço 1-2, 3-4, 5-6, 7-8, 9-10; o teste da fala de cada uma.
- FC por Karvonen (% da reserva 50/60/70/80/90/100) só com `profiles.fc_repouso`; `fc_max` informada ou Tanaka (208 − 0,7 × idade).
- Banco: migração `019_testes_corrida.sql` (tabela `testes_corrida`; `profiles.fc_max` e `profiles.fc_repouso`).
- Coach: `registrar_teste_corrida` (registro do que o aluno contou, sem aprovação, como as corridas) e `ler_zonas`.
- Reteste: 6 semanas depois do teste (`reteste_em`).
- `estimativa`: VDOT abaixo de 30 (fora das tabelas de Daniels; comum quando o Cooper foi caminhado): a tela e o coach dizem que os ritmos são aproximados.

## Contratos (entrega 3: formulário curto)

- `PerfilIn`: `nivel`, `dias_semana`, `minutos_sessao` e `equipamento` ganham padrão (iniciante, 3, 60, academia); novos `modalidade` (`corrida` | `cardio`, escolhida no cadastro) e `treino_conversado` (bool). Migração `021_perfil_curto.sql` (perfis antigos: `treino_conversado = 1`).
- `PUT /api/perfil` grava só o que veio: o que não foi enviado fica como está (o formulário curto não apaga o que o coach preencheu). Mandar algum campo do treino marca `treino_conversado`.
- Coach: `ajustar_perfil_treino(justificativa, modalidade?, nivel?, dias_semana?, minutos_sessao?, equipamento?, nivel_corrida?, corrida_quando?, corridas_semana?, minutos_corrida?, minutos_cardio?)`, com card "PERFIL DE TREINO" ("Dias de musculação por semana: 3 → 5") e aprovação; ao aprovar, as metas são recalculadas. Com `treino_conversado` falso, o coach começa pela conversa antes de montar o plano.
- Front: o Perfil pergunta corpo, objetivo, dia a dia e o cardio principal; depois do cadastro, as metas aparecem com o botão "MONTAR MEU PLANO COM O COACH" (abre o coach com o pedido escrito).
- Corridas sem resposta: nenhuma para o cardio de apoio, 3 para quem escolheu corrida (`corridas_pedidas`, usada pelas metas, pelo rascunho e pelo validador). Corrida escolhida com 0 corridas é recusada no `ajustar_perfil_treino`. `treino_conversado` só vira verdadeiro quando um campo de treino muda de valor.

## Contratos (entrega 4: ciclismo)

- Modalidade `ciclismo` (perfil, formulário, `ajustar_perfil_treino`); não conta corridas. Aba Ciclismo.
- Zonas Z1–Z5 de ciclismo (`GET /api/ciclismo/zonas`, nunca 404): potência por % do FTP (Coggan: até 55, 56–75, 76–90, 91–105, 106–120%), senão FC (Karvonen), sempre esforço. FTP em `testes_ciclismo` (migração 022), pelo teste de 20 min × 0,95 ou informado (`POST /api/ciclismo/testes`). Coach: `registrar_teste_ciclismo`, `ler_zonas_ciclismo`, skill `ciclismo`.
- `DiaPlano.pedal: PedalPlano` (base | ritmo | intervalado | longo, blocos por tempo, teto 300 min). Pedal de enchimento do Gemini (duração < 10) vira nenhum. `GET /api/plano` traz `zonas_ciclismo` (alvo de cada zona). Regras: pedal conta como treino; um aeróbico por dia (pedal não divide o dia com corrida ou cardio); pedal duro não vai depois de perna pesada; dois treinos duros de cardio (corrida ou pedal) nunca em dias seguidos; base/longo sem Z4–Z5. O pedal feito registra como cardio bicicleta.
- Gasto e teto (#75): com plano aprovado, o gasto de treino das metas sai dele (musculação pelos minutos do perfil; corrida, pedal, cardio e atividades pela duração e por METs aproximados); sem plano, pelo perfil. A meta do profissional não muda. O card do plano mostra a meta antes e depois. O pedal sobe no máximo 10% sobre o plano ativo, e a fila avisa o pedal duro no dia seguinte a uma perna pesada.

## Critérios de aceite (entrega 1)

- [x] `test_rota_do_plano_traz_a_modalidade_pelo_perfil`: dado o perfil com corridas, `GET /api/plano` devolve `corrida`; com `corridas_semana=0`, `cardio`.
- [x] `Treino: abre em Musculação, com as divisões e sem a semana de corrida`
- [x] `Treino: a aba Corrida mostra a corrida de hoje, a semana de corrida e a progressão, sem a musculação`
- [x] `Treino: com modalidade cardio, a segunda aba se chama Cardio`
- [x] `Treino: aba desconhecida volta para Musculação`
- [x] `Shell: o menu Treino fica ativo nas abas do treino`

## Verificação ponta a ponta

`make test`, depois abrir `/treino` no celular, trocar de aba, voltar com o gesto do aparelho e registrar uma corrida pela aba Corrida.

## Riscos e dúvidas abertas

- As metas de kcal usam hoje `corridas_semana` e `minutos_corrida` do formulário. Na entrega 3 elas passam a sair do plano aprovado.
