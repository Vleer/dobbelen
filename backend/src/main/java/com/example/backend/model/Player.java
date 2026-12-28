package com.example.backend.model;

import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.UUID;

public class Player {
    private String id;
    private String name;
    private List<Integer> dice;
    /**
     * How many dice this player currently holds. Authoritative pool size in
     * dice-loss modes (Liar's Dice / Mixed), where it shrinks as hands are lost
     * while the revealed dice list may still show the previous hand. While a
     * player is active and has been rolled it matches {@code dice.size()}.
     */
    private int diceCount;
    private boolean isEliminated;
    private int winTokens;
    private String color; // Player color
    private String aiType; // null for human, "EASY_AI", "MEDIUM_AI", or "HARD_AI" for AI players
    /**
     * True only while this player sits in the spectators list because the
     * host (or a host-started bot game) put them there. Such spectators
     * cannot seat themselves again; self-chosen spectators can.
     */
    private boolean hostImposedSpectator;

    /**
     * Secret proving this browser is this player.
     *
     * <p>Player ids were previously the only credential, and they are handed out to every client in
     * the game payload. Any caller could therefore read another player's hidden dice via
     * {@code GET /api/games/{id}/my-dice?playerId=<other>} or act as the host. This token is the
     * actual credential: it is generated once per player and only ever returned to the client that
     * created that player.
     *
     * <p>Excluded from JSON so it is never broadcast to other players in a game payload.
     */
    @com.fasterxml.jackson.annotation.JsonIgnore
    private String sessionToken;

    public Player() {
        this.id = UUID.randomUUID().toString();
        this.dice = new ArrayList<>();
        this.diceCount = GameRules.DEFAULT_DICE_PER_PLAYER;
        this.isEliminated = false;
        this.winTokens = 0;
        this.color = "blue";  // Default color
        this.aiType = null; // Default to human
        this.sessionToken = generateToken();
    }

    /** 256 bits from {@link SecureRandom}, URL-safe so it can travel in a header. */
    private static String generateToken() {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    /**
     * Constant-time token comparison. Returns false for null/blank tokens so a missing header can
     * never authenticate.
     */
    public boolean matchesToken(String candidate) {
        if (sessionToken == null || candidate == null || candidate.isEmpty()) {
            return false;
        }
        byte[] expected = sessionToken.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        byte[] actual = candidate.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        return java.security.MessageDigest.isEqual(expected, actual);
    }

    // Convenience constructor when only a name is known (used for lightweight copies)
    public Player(String name) {
        this();
        this.name = name;
    }

    public Player(String name, String color) {
        this();
        this.name = name;
        this.color = color;
    }

    public Player(String name, String color, String aiType) {
        this();
        this.name = name;
        this.color = color;
        this.aiType = aiType;
        if (aiType != null) {
            // AI players are driven by the server itself; they never make a request of their own,
            // so they have no client to hand a credential to. Leaving the token empty means the
            // host who added the AI never receives one and cannot act as the AI.
            this.sessionToken = null;
        }
    }

    public void rollDice() {
        rollDice(getDiceCount());
    }

    public void rollDice(int count) {
        dice.clear();
        this.diceCount = Math.max(0, count);
        for (int i = 0; i < this.diceCount; i++) {
            dice.add((int) (Math.random() * 6) + 1);
        }
    }

    /**
     * Current dice pool size. Falls back to the rolled dice when the pool was
     * never set on lightweight copies (e.g. previous-hand snapshots built via
     * {@link #setDice}), so callers always see a sane count for active players.
     */
    public int getDiceCount() {
        if (!isEliminated && diceCount == 0 && dice != null && !dice.isEmpty()) {
            return dice.size();
        }
        return diceCount;
    }

    public void setDiceCount(int diceCount) {
        this.diceCount = Math.max(0, diceCount);
    }

    /**
     * Lose one die (Liar's Dice / Mixed hand loss). Only the pool size drops;
     * the currently revealed dice stay visible until the next roll. Returns
     * true when that was the last die and the player is thereby eliminated.
     */
    public boolean loseOneDie() {
        int next = Math.max(0, getDiceCount() - 1);
        this.diceCount = next;
        if (next == 0) {
            eliminate();
            return true;
        }
        return false;
    }

    public void eliminate() {
        this.isEliminated = true;
        this.diceCount = 0;
        this.dice.clear(); // Clear dice when eliminated
    }

    public void reset() {
        this.isEliminated = false;
        this.dice.clear();
    }

    /** Start-of-round/game reset: back in, holding {@code startingDiceCount} dice. */
    public void resetForRound(int startingDiceCount) {
        this.isEliminated = false;
        this.diceCount = Math.max(0, startingDiceCount);
        this.dice.clear();
    }

    public void addWinToken() {
        this.winTokens++;
    }

    // Getters and Setters
    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public String getName() { return name; }
    public void setName(String name) { this.name = name; }

    public String getColor() { return color; }
    public void setColor(String color) { this.color = color; }

    public List<Integer> getDice() { return dice; }
    public void setDice(List<Integer> dice) {
        this.dice = dice;
        // Keep the pool size in step for freshly built copies/snapshots. Callers
        // applying a hand loss use loseOneDie()/setDiceCount() explicitly instead.
        this.diceCount = dice == null ? 0 : dice.size();
    }

    public boolean isEliminated() { return isEliminated; }
    public void setEliminated(boolean eliminated) { isEliminated = eliminated; }

    public int getWinTokens() {
        return winTokens;
    }

    public void setWinTokens(int winTokens) {
        this.winTokens = winTokens;
    }

    public String getAiType() {
        return aiType;
    }

    public void setAiType(String aiType) {
        this.aiType = aiType;
    }

    public boolean isAI() {
        return aiType != null && !aiType.isEmpty();
    }

    public boolean isHostImposedSpectator() { return hostImposedSpectator; }
    public void setHostImposedSpectator(boolean hostImposedSpectator) {
        this.hostImposedSpectator = hostImposedSpectator;
    }

    // Also ignored on the accessor so the credential stays out of any serialised payload even if the
// field annotation is ever refactored away.
@com.fasterxml.jackson.annotation.JsonIgnore
    public String getSessionToken() {
        return sessionToken;
    }

    public void setSessionToken(String sessionToken) {
        this.sessionToken = sessionToken;
    }

    /** Rotate the token, invalidating any previously issued credential. */
    public void rotateSessionToken() {
        this.sessionToken = generateToken();
    }
}
