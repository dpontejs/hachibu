# Cardio por modalidade

- **Data:** 2026-12-22
- **Status:** aprovada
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

## Contratos (entrega 2, a detalhar no PR)

- Tabela `testes_corrida` (data, distância, tempo, FC média opcional) e as zonas derivadas do teste mais recente.
- Ferramentas do coach: `ler_zonas`; `propor_plano` com corridas em blocos e zonas.
- `CorridaPlano` com `blocos`; o pace é mostrado a partir das zonas atuais.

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
