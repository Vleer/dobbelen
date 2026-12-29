package com.example.backend.service.sphinxbot;

import java.util.Arrays;

/**
 * Public per-player beliefs over dice histograms for one deal.
 * Each row starts at the multinomial prior and is updated when that player bids.
 */
public final class Beliefs {

    public final HistogramSpace space;
    public final int n;
    public final boolean wildOnes;
    private final double[][] w; // [player][histogram]
    private final double[][][] marginalCache; // [player][face-1][count]

    public Beliefs(int D, int n, boolean wildOnes) {
        this(HistogramSpace.of(D), n, wildOnes);
    }

    public Beliefs(HistogramSpace space, int n, boolean wildOnes) {
        this.space = space;
        this.n = n;
        this.wildOnes = wildOnes;
        this.w = new double[n][space.H];
        double[] prior = space.priorCopy();
        for (int p = 0; p < n; p++) {
            System.arraycopy(prior, 0, w[p], 0, space.H);
        }
        this.marginalCache = new double[n][6][];
    }

    private Beliefs(HistogramSpace space, int n, boolean wildOnes, double[][] w,
                    double[][][] marginalCache) {
        this.space = space;
        this.n = n;
        this.wildOnes = wildOnes;
        this.w = w;
        this.marginalCache = marginalCache;
    }

    public Beliefs copy() {
        double[][] copy = new double[n][];
        double[][][] cacheCopy = new double[n][6][];
        for (int i = 0; i < n; i++) {
            copy[i] = w[i].clone();
            // Marginals are immutable once computed, so branches can share them.
            System.arraycopy(marginalCache[i], 0, cacheCopy[i], 0, 6);
        }
        return new Beliefs(space, n, wildOnes, copy, cacheCopy);
    }

    public int playerCount() {
        return n;
    }

    public double weight(int player, int histogram) {
        return w[player][histogram];
    }

    /** Read-only internal row for likelihood code (must not be mutated). */
    public double[] weightsRef(int player) {
        return w[player];
    }

    /** Likelihood multiplier for one bid on face (1..6). */
    public static double bidFactor(int c, int D, int face, boolean wildOnes,
                                   double lambda, double beta) {
        double p = wildOnes && face != 1 ? 2.0 / 6.0 : 1.0 / 6.0;
        return lambda + (1.0 - lambda) * Math.exp(beta * (c - D * p));
    }

    /** Apply a public bid by {@code player} to that player's belief row. */
    public void observeBid(int player, int quantity, int face, double lambda, double beta) {
        double[] row = w[player];
        double sum = 0;
        for (int h = 0; h < space.H; h++) {
            int c = space.effectiveCount(h, face, wildOnes);
            double f = bidFactor(c, space.D, face, wildOnes, lambda, beta);
            double v = row[h] * f;
            row[h] = v;
            sum += v;
        }
        normalize(row, sum);
        marginalCache[player] = new double[6][];
    }

    /** Apply a bid update to a copy of one player's row, returning the updated row. */
    public double[] updatedRowForBid(int player, int face, double lambda, double beta) {
        double[] row = w[player];
        double[] out = new double[space.H];
        double sum = 0;
        for (int h = 0; h < space.H; h++) {
            int c = space.effectiveCount(h, face, wildOnes);
            double f = bidFactor(c, space.D, face, wildOnes, lambda, beta);
            double v = row[h] * f;
            out[h] = v;
            sum += v;
        }
        normalize(out, sum);
        return out;
    }

    private static void normalize(double[] row, double sum) {
        if (sum <= 0 || !Double.isFinite(sum)) {
            double inv = 1.0 / row.length;
            Arrays.fill(row, inv);
            return;
        }
        double inv = 1.0 / sum;
        for (int i = 0; i < row.length; i++) {
            row[i] *= inv;
        }
    }

    /** Distribution of c_f under this player's current belief: result length D+1. */
    public double[] marginal(int player, int face) {
        int fi = face - 1;
        double[] cached = marginalCache[player][fi];
        if (cached != null) {
            return cached;
        }
        computeAllMarginals(player);
        return marginalCache[player][fi];
    }

    private void computeAllMarginals(int player) {
        double[][] outs = new double[6][space.D + 1];
        double[] row = w[player];
        if (!wildOnes) {
            for (int h = 0; h < space.H; h++) {
                double v = row[h];
                if (v == 0) continue;
                int[] c = space.countsRef(h);
                outs[0][c[0]] += v;
                outs[1][c[1]] += v;
                outs[2][c[2]] += v;
                outs[3][c[3]] += v;
                outs[4][c[4]] += v;
                outs[5][c[5]] += v;
            }
        } else {
            for (int h = 0; h < space.H; h++) {
                double v = row[h];
                if (v == 0) continue;
                int[] c = space.countsRef(h);
                int ones = c[0];
                outs[0][ones] += v;
                for (int f = 1; f < 6; f++) {
                    outs[f][c[f] + ones] += v;
                }
            }
        }
        marginalCache[player] = outs;
    }

    /**
     * Distribution of c_f under w_player updated with a hypothetical bid on face f.
     * Because the bid likelihood depends only on c_f, this can be computed from the
     * marginal alone.
     */
    public double[] updatedMarginalForBid(int player, int face, double lambda, double beta) {
        double[] marg = marginal(player, face);
        double[] out = new double[marg.length];
        double sum = 0;
        for (int c = 0; c < marg.length; c++) {
            double f = bidFactor(c, space.D, face, wildOnes, lambda, beta);
            double v = marg[c] * f;
            out[c] = v;
            sum += v;
        }
        if (sum <= 0 || !Double.isFinite(sum)) {
            return marg.clone();
        }
        for (int c = 0; c < out.length; c++) {
            out[c] /= sum;
        }
        return out;
    }

    /** Convolve distributions (index = count). */
    public static double[] convolve(double[] a, double[] b) {
        double[] out = new double[a.length + b.length - 1];
        for (int i = 0; i < a.length; i++) {
            if (a[i] == 0) continue;
            for (int j = 0; j < b.length; j++) {
                if (b[j] == 0) continue;
                out[i + j] += a[i] * b[j];
            }
        }
        return out;
    }

    public static double[] delta0() {
        return new double[] { 1.0 };
    }

    /** Tail array: tail[k] = P(X >= k) for k = 0..dist.length. */
    public static double[] tail(double[] dist) {
        double[] out = new double[dist.length + 1];
        for (int k = dist.length - 1; k >= 0; k--) {
            out[k] = out[k + 1] + dist[k];
        }
        return out;
    }

    public static double atLeast(double[] tail, int need) {
        if (need <= 0) return 1.0;
        if (need >= tail.length) return 0.0;
        return tail[need];
    }

    public static double exact(double[] dist, int need) {
        if (need < 0 || need >= dist.length) return 0.0;
        return dist[need];
    }

    /** Convolve marginals of all players except {@code excludeA} and {@code excludeB} for a face. */
    public double[] convolveOthers(int face, int excludeA, int excludeB) {
        double[] acc = delta0();
        for (int j = 0; j < n; j++) {
            if (j == excludeA || j == excludeB) continue;
            acc = convolve(acc, marginal(j, face));
        }
        return acc;
    }

    /** Convolve a supplied extra distribution before the selected players. */
    public double[] convolveWith(double[] first, int face, int excludeA, int excludeB) {
        double[] acc = first;
        for (int j = 0; j < n; j++) {
            if (j == excludeA || j == excludeB) continue;
            acc = convolve(acc, marginal(j, face));
        }
        return acc;
    }
}
