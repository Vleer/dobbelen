package com.example.backend.dto;

/** Manual step request for bot game step mode: direction -1 = back, +1 = forward. */
public class StepGameRequest {
    private String playerId;
    private Integer direction;

    public String getPlayerId() { return playerId; }
    public void setPlayerId(String playerId) { this.playerId = playerId; }

    public Integer getDirection() { return direction; }
    public void setDirection(Integer direction) { this.direction = direction; }
}
