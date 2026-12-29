package com.example.backend.service.sphinxbot;

import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Per-opponent fitted parameters. Level 3 fits lambda/beta from revealed hands
 * and tau/s from the opponent's doubt/not-doubt decisions.
 */
public final class OpponentModel {

    public static final double DEFAULT_LAMBDA = 0.3;
    public static final double DEFAULT_BETA = 0.8;
    public static final double DEFAULT_S = 0.08;

    public static final double[] LAMBDA_GRID = { 0.05, 0.15, 0.30, 0.45, 0.60, 0.75, 0.90 };
    public static final double[] BETA_GRID = { 0.2, 0.4, 0.6, 0.8, 1.0, 1.4, 1.8 };
    public static final int LB_GRID_SIZE = LAMBDA_GRID.length * BETA_GRID.length;

    public static final double[] TAU_GRID = buildTauGrid();
    public static final double[] S_GRID = { 0.01, 0.02, 0.04, 0.06, 0.08, 0.12, 0.16, 0.24, 0.32 };
    public static final int TS_GRID_SIZE = TAU_GRID.length * S_GRID.length;

    private static double[] buildTauGrid() {
        // 0.05 .. 0.95 in steps of 0.05, plus exact 1/n defaults.
        double[] base = new double[19];
        for (int i = 0; i < base.length; i++) base[i] = 0.05 * (i + 1);
        return base;
    }

    private static final class Params {
        long bidObservations;
        int bidFacesTotal;
        double[] lambdaScores = new double[LB_GRID_SIZE];
        long decisionObservations;
        double[] tauScores = new double[TS_GRID_SIZE];
        boolean tauScoresInitialized;
    }

    private final Map<String, Params> opponents = new ConcurrentHashMap<>();

    public void clear() {
        opponents.clear();
    }

    public void clearPlayer(String id) {
        opponents.remove(id);
    }

    private Params params(String id) {
        return opponents.computeIfAbsent(id, k -> new Params());
    }

    public long observedDecisions(String playerId) {
        Params p = opponents.get(playerId);
        return p == null ? 0 : p.decisionObservations;
    }

    public double lambda(String playerId) {
        Params p = opponents.get(playerId);
        if (p == null || p.bidObservations < 5) return DEFAULT_LAMBDA;
        return LAMBDA_GRID[bestIndex(p.lambdaScores) / BETA_GRID.length];
    }

    public double beta(String playerId) {
        Params p = opponents.get(playerId);
        if (p == null || p.bidObservations < 5) return DEFAULT_BETA;
        return BETA_GRID[bestIndex(p.lambdaScores) % BETA_GRID.length];
    }

    public double tau(String playerId, int n) {
        Params p = opponents.get(playerId);
        if (p == null || p.decisionObservations < 10) return 1.0 / n;
        return TAU_GRID[bestIndex(p.tauScores) / S_GRID.length];
    }

    public double s(String playerId) {
        Params p = opponents.get(playerId);
        if (p == null || p.decisionObservations < 10) return DEFAULT_S;
        return S_GRID[bestIndex(p.tauScores) % S_GRID.length];
    }

    private static int bestIndex(double[] scores) {
        int best = 0;
        double bestVal = Double.NEGATIVE_INFINITY;
        for (int i = 0; i < scores.length; i++) {
            if (scores[i] > bestVal) {
                bestVal = scores[i];
                best = i;
            }
        }
        return best;
    }

    /**
     * Maximise the likelihood of a revealed hand given this opponent's bid faces
     * in the deal. Empty bid sequences carry no lambda/beta information.
     */
    public void recordRevealedHand(String playerId, HistogramSpace space, boolean wildOnes,
                                   int[] bidFaces, int actualHistogram) {
        if (bidFaces == null || bidFaces.length == 0) return;
        Params p = params(playerId);
        int[] faceCount = new int[7];
        for (int f : bidFaces) {
            if (f >= 1 && f <= 6) faceCount[f]++;
        }
        double logPriorActual = Math.log(Math.max(1e-300, space.prior(actualHistogram)));

        // Group by distinct faces for a bit less work.
        int[] distinct = new int[6];
        int dn = 0;
        for (int f = 1; f <= 6; f++) {
            if (faceCount[f] > 0) distinct[dn++] = f;
        }

        int g = 0;
        for (double lambda : LAMBDA_GRID) {
            for (double beta : BETA_GRID) {
                // factor[f][c] cached locally for this grid point.
                double[][] factor = new double[7][space.D + 1];
                for (int fi = 0; fi < dn; fi++) {
                    int f = distinct[fi];
                    for (int c = 0; c <= space.D; c++) {
                        factor[f][c] = Math.pow(
                                Beliefs.bidFactor(c, space.D, f, wildOnes, lambda, beta),
                                faceCount[f]);
                    }
                }
                double z = 0;
                for (int h = 0; h < space.H; h++) {
                    double prod = 1;
                    for (int fi = 0; fi < dn; fi++) {
                        int f = distinct[fi];
                        int c = space.effectiveCount(h, f, wildOnes);
                        prod *= factor[f][c];
                        if (prod == 0) break;
                    }
                    z += space.prior(h) * prod;
                }
                double prodActual = 1;
                for (int fi = 0; fi < dn; fi++) {
                    int f = distinct[fi];
                    int c = space.effectiveCount(actualHistogram, f, wildOnes);
                    prodActual *= factor[f][c];
                }
                double logLik = logPriorActual + Math.log(Math.max(1e-300, prodActual))
                        - Math.log(Math.max(1e-300, z));
                p.lambdaScores[g] += logLik;
                g++;
            }
        }
        p.bidObservations++;
        p.bidFacesTotal += bidFaces.length;
    }

    /** Record one doubt/not-doubt decision by this opponent at public P_h. */
    public void recordDoubtDecision(String playerId, double pH, boolean doubted) {
        Params p = params(playerId);
        int g = 0;
        for (double tau : TAU_GRID) {
            for (double s : S_GRID) {
                double probDoubt = DecisionSupport.sigmoid((tau - pH) / s);
                if (doubted) {
                    p.tauScores[g] += Math.log(Math.max(1e-12, probDoubt));
                } else {
                    p.tauScores[g] += Math.log(Math.max(1e-12, 1.0 - probDoubt));
                }
                g++;
            }
        }
        p.decisionObservations++;
    }
}
