---
name: ciclismo
description: treino de bicicleta como modalidade principal, FTP e zonas de potência, FC ou esforço, base, ritmo e intervalado
---

# Ciclismo

## Zonas Z1–Z5
- As mesmas zonas da corrida (Z1 recuperação, Z2 base, Z3 moderado, Z4 limiar, Z5 intervalado; esforço 1-2,
  3-4, 5-6, 7-8, 9-10). O alvo vem da melhor medida que o aluno tiver: leia com `ler_zonas_ciclismo`.
  - **Medidor de potência:** % do FTP (Coggan). O FTP sai do teste de 20 min no máximo (o sistema faz × 0,95)
    ou é o que ele já conhece; registre com `registrar_teste_ciclismo`. Refazer a cada 6 semanas.
  - **Sem medidor, com relógio:** faixas de FC (Karvonen) com a FC de repouso do perfil.
  - **Sem nada:** esforço e teste da fala.
- Nunca calcule zonas: leia do sistema.

## Semana
- Cerca de 80% do volume em Z1–Z2 (base). Um a dois treinos fortes por semana (ritmo em Z3–Z4 ou intervalado
  em Z4–Z5), nunca em dias seguidos nem no dia seguinte a perna pesada na musculação.
- **Base** (Z2): 45–90 min contínuos. **Ritmo** (Z3–Z4): blocos de 10–20 min. **Intervalado** (Z4–Z5): 5–10
  min de aquecimento em Z1–Z2 + N × (3–5 min forte + recuperação em Z1) + desaquecimento. **Longo**: o maior
  da semana, em Z2.
- Iniciante: comece por base em Z2 (30–45 min) e suba o tempo no máximo 10% por semana.

## No plano
- O pedal vai no campo `pedal` do dia (`tipo`: base, ritmo, intervalado ou longo; `duracao_min`;
  `esforco_alvo`; `blocos` por tempo, cada um com a `zona` e, nos tiros, `repeticoes` e `recuperacao_min`).
  Ex.: intervalado = 10 min Z2 + 5 × (4 min Z5 + 3 min Z1) + 5 min Z1. A duração precisa bater com a soma.
- O sistema recusa pedal intervalado ou longo no dia seguinte a perna pesada, dois treinos duros de cardio
  (corrida ou pedal) em dias seguidos, e base ou longo com bloco em Z4–Z5.
- O pedal feito o aluno registra como bicicleta (registrar_cardio com modalidade bicicleta).
- Um aeróbico por dia: pedal não divide o dia com corrida nem com cardio. Giro de recuperação vai como
  `cardio` bicicleta leve num dia sem pedal (o pedal sempre conta como treino).
