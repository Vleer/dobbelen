package com.example.backend.service.sphinxbot;

/** Rules for Classic Dobbelen (no wild ones), matching GameRules/GameService. */
public final class ClassicRules {

    private ClassicRules() {}

    public static boolean isBidValid(int prevQ, int prevF, int q, int f) {
        if (q < 1 || q > Integer.MAX_VALUE || f < 1 || f > 6) return false;
        if (prevQ <= 0) return true;
        return q > prevQ || (q == prevQ && f > prevF);
    }

    public static boolean isLegalRaise(int prevQ, int prevF, int q, int f, int totalDice) {
        if (q < 1 || q > totalDice || f < 1 || f > 6) return false;
        return isBidValid(prevQ, prevF, q, f);
    }

    public static int actualCount(int[][] handCounts, int face) {
        int sum = 0;
        for (int[] hand : handCounts) {
            sum += hand[face - 1];
        }
        return sum;
    }
}
