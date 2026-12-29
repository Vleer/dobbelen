package com.example.backend.service.sphinxbot;

import java.util.Objects;

/** A concrete decision in a Classic deal: bid, doubt, or spot-on. */
public record BotAction(Type type, int quantity, int face) {

    public enum Type { BID, DOUBT, SPOT }

    public BotAction {
        if (type == null) {
            throw new IllegalArgumentException("type");
        }
        if (type == Type.BID && (quantity < 1 || face < 1 || face > 6)) {
            throw new IllegalArgumentException("Invalid bid " + quantity + "x" + face);
        }
    }

    public static BotAction bid(int quantity, int face) {
        return new BotAction(Type.BID, quantity, face);
    }

    public static BotAction doubt() {
        return new BotAction(Type.DOUBT, 0, 0);
    }

    public static BotAction spot() {
        return new BotAction(Type.SPOT, 0, 0);
    }

    public boolean isBid() {
        return type == Type.BID;
    }

    public String wireAction() {
        return switch (type) {
            case BID -> "bid";
            case DOUBT -> "doubt";
            case SPOT -> "spotOn";
        };
    }

    @Override
    public String toString() {
        return switch (type) {
            case BID -> "BID(" + quantity + "x" + face + ")";
            case DOUBT -> "DOUBT";
            case SPOT -> "SPOT";
        };
    }

    public boolean sameConcrete(BotAction other) {
        return other != null && Objects.equals(type, other.type)
                && quantity == other.quantity && face == other.face;
    }
}
