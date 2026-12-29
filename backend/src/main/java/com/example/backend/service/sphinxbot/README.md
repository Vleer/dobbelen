# SphinxBot (Classic Dobbelen)

SphinxBot is a public-information-only Classic Dobbelen bot supporting D = 3–6
and 2–8 players, with a separate trained blueprint per D and a strategy key that
adapts to opponent count (`n = 2/3/4+`), unknown dice `U`, own best-face count
and belief features. Registers as `SPHINX_BOT`; player names `SphinxBot`,
`SphinxBot 2`, …

## Levels

1. **Level 1 — EV bot** (`LevelOneBot`, `DecisionSupport`): public histogram
   beliefs (`HistogramSpace`, `Beliefs`), exact convolution for PT/PE, and the
   next-player sigmoid doubt model.
2. **Level 2 — Blueprint** (`AbstractActionMapper`, `BlueprintTable`,
   `BlueprintBot`, `SphinxBotTrainer`): tabular regret matching over abstract
   actions, opening and non-opening state keys, `Sum` final policy, fallback to
   level 1 when a key has fewer than 100 visits.
3. **Level 3 — Opponent model** (`OpponentModel`): per-opponent grid-fit of
   λ/β from revealed hands/bids and τ/s from doubt decisions; policy mixes the
   blueprint with softmax(Q_level1 / 0.02) using
   κ = 0.5 * k / (k + 50), where k is observed decisions of the next player.
   Level 2 is the shipped default (level 3 is available via `BotConfig.level = 3`
   but did not significantly beat the level-2 blueprint in headless evaluation).

Classic uses `SPOT_MODE = DEAL`: a correct spot-on returns the same survivors
to a new deal, so `R = 1/n`. Wild ones are parameterized in the belief math but
disabled at runtime for Classic.

## Training / evaluation commands

Compile first (`./gradlew compileJava`). From `backend/`:

```bash
java -cp <classes-and-deps> com.example.backend.service.sphinxbot.SphinxBotTrainer \
  --d 5 --nmax 4 --deals 10000000 --threads 4 \
  --out src/main/resources/sphinxbot/blueprint-d5.bin \
  --checkpoint-every 500000 --eval-deals 10000

java -cp <classes-and-deps> com.example.backend.service.sphinxbot.SphinxBotEvaluator \
  --d 5 --nmax 4 --rounds 100000 --bot-level 3 \
  --blueprint-dir src/main/resources/sphinxbot

java -cp <classes-and-deps> com.example.backend.service.sphinxbot.SphinxBotExploitability \
  --d 5 --n 3 --frozen src/main/resources/sphinxbot/blueprint-d5.bin \
  --train-deals 200000 --rounds 20000
```

The bot core is UI-independent, seedable (`SphinxBotService.setRandom`,
trainer/evaluator seeds), and reads only its own dice plus public bid history
and reveals.
