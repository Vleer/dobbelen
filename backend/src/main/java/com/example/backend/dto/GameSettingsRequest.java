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
    /** Step mode: bots advance only on manual step requests; null leaves it unchanged. */
    private Boolean botGameStepMode;
    /** Simulate mode toggle (bot games); null leaves it unchanged. */
    private Boolean simulate;
    /** Results-only / headless simulation toggle; null leaves it unchanged. */
    private Boolean simulateHeadless;
    /** Target seconds per simulated move (ms); null leaves it unchanged. */
    private Integer simulateMsPerMove;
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

    public Boolean getBotGameStepMode() { return botGameStepMode; }
    public void setBotGameStepMode(Boolean botGameStepMode) { this.botGameStepMode = botGameStepMode; }

    public Boolean getSimulate() { return simulate; }
    public void setSimulate(Boolean simulate) { this.simulate = simulate; }

    public Boolean getSimulateHeadless() { return simulateHeadless; }
    public void setSimulateHeadless(Boolean simulateHeadless) { this.simulateHeadless = simulateHeadless; }

    public Integer getSimulateMsPerMove() { return simulateMsPerMove; }
    public void setSimulateMsPerMove(Integer simulateMsPerMove) { this.simulateMsPerMove = simulateMsPerMove; }

    public Integer getSimulateGameCount() { return simulateGameCount; }
    public void setSimulateGameCount(Integer simulateGameCount) { this.simulateGameCount = simulateGameCount; }
}
