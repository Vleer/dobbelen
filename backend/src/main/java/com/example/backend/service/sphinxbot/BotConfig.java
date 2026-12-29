package com.example.backend.service.sphinxbot;

/** Parameters for SphinxBot. Defaults are the specification defaults. */
public final class BotConfig {
    /** Probability a bid does not update an opponent's hand belief. */
    public double lambda = 0.3;
    /** Strength of the exponential bid likelihood. */
    public double beta = 0.8;
    /** Ones are wild (off for Classic). Kept parameterised for the belief formulas/tests. */
    public boolean wildOnes = false;
    /**
     * Classic uses DEAL (correct spot-on returns the same survivors to a new deal),
     * so R = 1/n. Set true only for the ROUND variant (all N revived, R = 1/N).
     */
    public boolean roundMode = false;
    /** Original number of players N in ROUND mode; unused in DEAL / Classic. */
    public int roundStartN = 0;
    /** Whether the spot-on action is available to the bot. */
    public boolean allowSpot = true;
    /**
     * Runtime brain level: 1 = EV only, 2 = blueprint, 3 = blueprint + opponent model.
     * Level 2 is the shipped default because level 3 did not significantly beat the
     * blueprint in the headless evaluation; set 3 to enable the opponent-model mixture.
     */
    public int level = 2;
    /** Minimum blueprint visits before the learned table replaces level 1. */
    public long blueprintMinVisits = 100;

    public BotConfig copy() {
        BotConfig c = new BotConfig();
        c.lambda = lambda;
        c.beta = beta;
        c.wildOnes = wildOnes;
        c.roundMode = roundMode;
        c.roundStartN = roundStartN;
        c.allowSpot = allowSpot;
        c.level = level;
        c.blueprintMinVisits = blueprintMinVisits;
        return c;
    }

    public double pFace(int face) {
        return wildOnes && face != 1 ? 2.0 / 6.0 : 1.0 / 6.0;
    }
}
