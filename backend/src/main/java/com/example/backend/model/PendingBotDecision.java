package com.example.backend.model;

/** Cached next bot move for step mode, computed before the user presses Step. */
public class PendingBotDecision {
    private String playerId;
    private String playerName;
    private String aiType;
    private String action;
    private Integer quantity;
    private Integer faceValue;

    public PendingBotDecision() {}

    public PendingBotDecision(String playerId, String playerName, String aiType,
                              String action, Integer quantity, Integer faceValue) {
        this.playerId = playerId;
        this.playerName = playerName;
        this.aiType = aiType;
        this.action = action;
        this.quantity = quantity;
        this.faceValue = faceValue;
    }

    public PendingBotDecision copy() {
        return new PendingBotDecision(playerId, playerName, aiType, action, quantity, faceValue);
    }

    public String getPlayerId() { return playerId; }
    public void setPlayerId(String playerId) { this.playerId = playerId; }

    public String getPlayerName() { return playerName; }
    public void setPlayerName(String playerName) { this.playerName = playerName; }

    public String getAiType() { return aiType; }
    public void setAiType(String aiType) { this.aiType = aiType; }

    public String getAction() { return action; }
    public void setAction(String action) { this.action = action; }

    public Integer getQuantity() { return quantity; }
    public void setQuantity(Integer quantity) { this.quantity = quantity; }

    public Integer getFaceValue() { return faceValue; }
    public void setFaceValue(Integer faceValue) { this.faceValue = faceValue; }
}
