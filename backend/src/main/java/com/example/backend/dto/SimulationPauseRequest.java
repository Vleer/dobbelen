package com.example.backend.dto;

/** Pause/resume a running simulation (bot game with simulate on). */
public class SimulationPauseRequest {
    private String playerId;
    private boolean paused;

    public SimulationPauseRequest() {}

    public String getPlayerId() { return playerId; }
    public void setPlayerId(String playerId) { this.playerId = playerId; }

    public boolean isPaused() { return paused; }
    public void setPaused(boolean paused) { this.paused = paused; }
}
