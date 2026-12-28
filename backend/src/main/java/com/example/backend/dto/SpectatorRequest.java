package com.example.backend.dto;

/**
 * Spectate / re-seat request in the lobby. {@code playerId} is the caller
 * (authenticated by token); {@code targetPlayerId} is who should spectate
 * (yourself, or — host only — somebody else).
 */
public class SpectatorRequest {
    private String playerId;
    private String targetPlayerId;
    /** true = become spectator, false = take a seat again. */
    private boolean spectator;

    public SpectatorRequest() {}

    public String getPlayerId() { return playerId; }
    public void setPlayerId(String playerId) { this.playerId = playerId; }

    public String getTargetPlayerId() { return targetPlayerId; }
    public void setTargetPlayerId(String targetPlayerId) { this.targetPlayerId = targetPlayerId; }

    public boolean isSpectator() { return spectator; }
    public void setSpectator(boolean spectator) { this.spectator = spectator; }
}
