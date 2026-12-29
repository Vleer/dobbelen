package com.example.backend.service.sphinxbot;

import java.util.List;

/** Level 1 EV bot: myopic argmax over masked legal actions. */
public final class LevelOneBot {

    private LevelOneBot() {}

    public static DecisionSupport.ScoredAction argmax(DecisionSupport ds) {
        List<DecisionSupport.ScoredAction> actions = ds.scoredActions();
        DecisionSupport.ScoredAction best = null;
        for (DecisionSupport.ScoredAction a : actions) {
            if (best == null || a.value() > best.value() + 1e-12
                    || (Math.abs(a.value() - best.value()) <= 1e-12
                        && DecisionSupport.tieBetter(a, best))) {
                best = a;
            }
        }
        return best;
    }

    public static BotAction choose(DecisionSupport ds) {
        return argmax(ds).action();
    }
}
