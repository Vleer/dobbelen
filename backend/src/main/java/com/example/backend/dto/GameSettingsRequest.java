package com.example.backend.dto;

/** Host-only lobby settings update: game mode + starting dice, before the game starts. */
public class GameSettingsRequest {
    private String playerId;
    /** "CLASSIC", "LIARS_DICE" or "MIXED". */
    private String gameMode;
    /** Starting dice per player (3–6). */
    private Integer startingDiceCount;

    public GameSettingsRequest() {}

    public String getPlayerId() { return playerId; }
    public void setPlayerId(String playerId) { this.playerId = playerId; }

    public String getGameMode() { return gameMode; }
    public void setGameMode(String gameMode) { this.gameMode = gameMode; }

    public Integer getStartingDiceCount() { return startingDiceCount; }
    public void setStartingDiceCount(Integer startingDiceCount) { this.startingDiceCount = startingDiceCount; }
}
