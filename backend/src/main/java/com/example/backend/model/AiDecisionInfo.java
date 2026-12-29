package com.example.backend.model;

import java.util.ArrayList;
import java.util.List;

/** Human-readable explanation of the latest explained bot decision (Hard/Sphinx/Oefa). */
public class AiDecisionInfo {
    private String playerId;
    private String playerName;
    private String aiType;
    private String action;
    private Integer quantity;
    private Integer faceValue;
    private String summary;
    private List<String> details = new ArrayList<>();

    public AiDecisionInfo() {}

    public AiDecisionInfo(String playerId, String playerName, String aiType,
                          String action, Integer quantity, Integer faceValue,
                          String summary, List<String> details) {
        this.playerId = playerId;
        this.playerName = playerName;
        this.aiType = aiType;
        this.action = action;
        this.quantity = quantity;
        this.faceValue = faceValue;
        this.summary = summary;
        this.details = details != null ? new ArrayList<>(details) : new ArrayList<>();
    }

    public AiDecisionInfo copy() {
        return new AiDecisionInfo(playerId, playerName, aiType, action, quantity, faceValue,
                summary, details);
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

    public String getSummary() { return summary; }
    public void setSummary(String summary) { this.summary = summary; }

    public List<String> getDetails() { return details; }
    public void setDetails(List<String> details) {
        this.details = details != null ? new ArrayList<>(details) : new ArrayList<>();
    }
}
