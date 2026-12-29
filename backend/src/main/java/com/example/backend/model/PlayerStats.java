package com.example.backend.model;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Authoritative per-player statistics for a game, accumulated on the server.
 * Mirrors the frontend {@code PlayerGameStats} shape so the results panel can
 * be rendered directly from a game snapshot without depending on the client
 * having received every intermediate WebSocket frame (which is especially
 * important for fast simulations and headless runs).
 */
public class PlayerStats {
    public static final String[] HAND_TYPES = {
            "pair", "twoPair", "threeOfAKind", "fourOfAKind",
            "fiveOfAKind", "fullHouse", "yahtzee", "canis"
    };

    private String playerId;
    private String playerName;
    private int correctDoubts;
    private int wrongDoubts;
    private int correctSpotOns;
    private int wrongSpotOns;
    private int bluffsHeld;
    private int bluffsCaught;
    private int spotOnsFaced;
    private int eliminations;
    private int roundsWon;
    private int gamesWon;
    private int finalsReached;
    private Map<String, Integer> hands = emptyHands();

    public PlayerStats() {}

    public PlayerStats(String playerId, String playerName) {
        this.playerId = playerId;
        this.playerName = playerName;
    }

    private static Map<String, Integer> emptyHands() {
        Map<String, Integer> result = new LinkedHashMap<>();
        for (String hand : HAND_TYPES) {
            result.put(hand, 0);
        }
        return result;
    }

    public PlayerStats copy() {
        PlayerStats copy = new PlayerStats(playerId, playerName);
        copy.correctDoubts = correctDoubts;
        copy.wrongDoubts = wrongDoubts;
        copy.correctSpotOns = correctSpotOns;
        copy.wrongSpotOns = wrongSpotOns;
        copy.bluffsHeld = bluffsHeld;
        copy.bluffsCaught = bluffsCaught;
        copy.spotOnsFaced = spotOnsFaced;
        copy.eliminations = eliminations;
        copy.roundsWon = roundsWon;
        copy.gamesWon = gamesWon;
        copy.finalsReached = finalsReached;
        if (hands != null) {
            copy.hands = new LinkedHashMap<>(hands);
        }
        return copy;
    }

    public void incrementHand(String handType) {
        if (handType == null) return;
        if (hands == null) hands = emptyHands();
        hands.merge(handType, 1, Integer::sum);
    }

    public String getPlayerId() { return playerId; }
    public void setPlayerId(String playerId) { this.playerId = playerId; }

    public String getPlayerName() { return playerName; }
    public void setPlayerName(String playerName) { this.playerName = playerName; }

    public int getCorrectDoubts() { return correctDoubts; }
    public void setCorrectDoubts(int correctDoubts) { this.correctDoubts = correctDoubts; }

    public int getWrongDoubts() { return wrongDoubts; }
    public void setWrongDoubts(int wrongDoubts) { this.wrongDoubts = wrongDoubts; }

    public int getCorrectSpotOns() { return correctSpotOns; }
    public void setCorrectSpotOns(int correctSpotOns) { this.correctSpotOns = correctSpotOns; }

    public int getWrongSpotOns() { return wrongSpotOns; }
    public void setWrongSpotOns(int wrongSpotOns) { this.wrongSpotOns = wrongSpotOns; }

    public int getBluffsHeld() { return bluffsHeld; }
    public void setBluffsHeld(int bluffsHeld) { this.bluffsHeld = bluffsHeld; }

    public int getBluffsCaught() { return bluffsCaught; }
    public void setBluffsCaught(int bluffsCaught) { this.bluffsCaught = bluffsCaught; }

    public int getSpotOnsFaced() { return spotOnsFaced; }
    public void setSpotOnsFaced(int spotOnsFaced) { this.spotOnsFaced = spotOnsFaced; }

    public int getEliminations() { return eliminations; }
    public void setEliminations(int eliminations) { this.eliminations = eliminations; }

    public int getRoundsWon() { return roundsWon; }
    public void setRoundsWon(int roundsWon) { this.roundsWon = roundsWon; }

    public int getGamesWon() { return gamesWon; }
    public void setGamesWon(int gamesWon) { this.gamesWon = gamesWon; }

    public int getFinalsReached() { return finalsReached; }
    public void setFinalsReached(int finalsReached) { this.finalsReached = finalsReached; }

    public Map<String, Integer> getHands() { return hands; }
    public void setHands(Map<String, Integer> hands) {
        this.hands = emptyHands();
        if (hands != null) {
            this.hands.putAll(hands);
        }
    }
}
