package com.example.backend.dto;

/** Host-only lobby settings update: game mode + starting dice, before the game starts. */
public class GameSettingsRequest {
    private String playerId;
    /** "CLASSIC", "LIARS_DICE" or "MIXED". */
    private String gameMode;
    /** Starting dice per player (3–6). */
    private Integer startingDiceCount;
    /** Bot game toggle; null leaves it unchanged. */
    private Boolean botGame;
    /** Extra pause after each bot move in a bot game (ms); null leaves it unchanged. */
    private Integer botGameDelayMs;
    /** Simulate mode toggle (bot games); null leaves it unchanged. */
    private Boolean simulate;
    /** Target seconds per simulated game (ms); null leaves it unchanged. */
    private Integer simulateMsPerRound;
    /** How many games to simulate in total; null leaves it unchanged. */
    private Integer simulateGameCount;

    public GameSettingsRequest() {}

    public String getPlayerId() { return playerId; }
    public void setPlayerId(String playerId) { this.playerId = playerId; }

    public String getGameMode() { return gameMode; }
    public void setGameMode(String gameMode) { this.gameMode = gameMode; }

    public Integer getStartingDiceCount() { return startingDiceCount; }
    public void setStartingDiceCount(Integer startingDiceCount) { this.startingDiceCount = startingDiceCount; }

    public Boolean getBotGame() { return botGame; }
    public void setBotGame(Boolean botGame) { this.botGame = botGame; }

    public Integer getBotGameDelayMs() { return botGameDelayMs; }
    public void setBotGameDelayMs(Integer botGameDelayMs) { this.botGameDelayMs = botGameDelayMs; }

    public Boolean getSimulate() { return simulate; }
    public void setSimulate(Boolean simulate) { this.simulate = simulate; }

    public Integer getSimulateMsPerRound() { return simulateMsPerRound; }
    public void setSimulateMsPerRound(Integer simulateMsPerRound) { this.simulateMsPerRound = simulateMsPerRound; }

    public Integer getSimulateGameCount() { return simulateGameCount; }
    public void setSimulateGameCount(Integer simulateGameCount) { this.simulateGameCount = simulateGameCount; }
}
