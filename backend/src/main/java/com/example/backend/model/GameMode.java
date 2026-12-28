package com.example.backend.model;

/**
 * How a game is played.
 *
 * <ul>
 *   <li>{@link #CLASSIC} — Classic Dobbelen: losing a hand knocks you out of the
 *       round; the round winner earns a win token and the first to 7 tokens
 *       (win-by-2 in overtime) wins the game. Dice reset every round.</li>
 *   <li>{@link #LIARS_DICE} — Liar's Dice: a single game with no rounds or tokens.
 *       Losing a hand costs one die; at zero dice you are out. The last player
 *       with dice wins. Ones are wild.</li>
 *   <li>{@link #MIXED} — Dobbelen token race (rounds, first to 7) but losing a
 *       hand costs one die instead of knocking you out, until you reach zero
 *       dice and leave the round. Dice reset at the start of each round.</li>
 * </ul>
 */
public enum GameMode {
    CLASSIC,
    LIARS_DICE,
    MIXED;

    /** Parse a client-supplied mode, defaulting legacy/absent values to CLASSIC. */
    public static GameMode fromString(String value) {
        if (value == null || value.isBlank()) {
            return CLASSIC;
        }
        String normalized = value.trim().toUpperCase();
        // Accept a few friendly aliases from clients.
        switch (normalized) {
            case "LIARS", "LIAR", "LIAR'S DICE", "LIARS DICE", "LIARSDICE" -> normalized = "LIARS_DICE";
            case "CLASSIC_DOBBELEN", "DOBBELEN" -> normalized = "CLASSIC";
            default -> { }
        }
        try {
            return GameMode.valueOf(normalized);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("Unknown game mode: " + value);
        }
    }

    /** True when losing a hand costs a die instead of eliminating the player outright. */
    public boolean losesDice() {
        return this == LIARS_DICE || this == MIXED;
    }

    /** True when rounds award win tokens in a race to {@link GameRules#BASE_POINTS_TO_WIN}. */
    public boolean usesTokenRace() {
        return this == CLASSIC || this == MIXED;
    }

    /** Ones count towards any bid (classic Liar's Dice / Perudo rule). */
    public boolean wildOnes() {
        return this == LIARS_DICE;
    }

    /** Whether ones are wild when counting a bid on {@code faceValue}. */
    public boolean wildOnesFor(int faceValue) {
        return wildOnes() && faceValue != 1;
    }
}
