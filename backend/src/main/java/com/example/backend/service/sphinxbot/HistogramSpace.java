package com.example.backend.service.sphinxbot;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.ConcurrentHashMap;

/**
 * All dice-count histograms for D dice, with their multinomial prior.
 * H = C(D + 5, 5): 56 (D=3), 126 (D=4), 252 (D=5), 462 (D=6).
 */
public final class HistogramSpace {

    private static final Map<Integer, HistogramSpace> CACHE = new ConcurrentHashMap<>();
    private static final int CODE_SIZE = 117_649; // 7^6
    private static final int[] POW7 = new int[6];

    static {
        int p = 1;
        for (int i = 0; i < 6; i++) {
            POW7[i] = p;
            p *= 7;
        }
    }

    public final int D;
    public final int H;
    /** counts[h][face-1], face 1..6. */
    private final int[][] counts;
    /** cByFace[face-1][h] = effective count for classic (same as counts). */
    private final int[][] cByFace;
    private final double[] prior;
    private final int[] indexByCode;

    public static HistogramSpace of(int D) {
        if (D < 1 || D > 12) {
            throw new IllegalArgumentException("Unsupported dice count " + D);
        }
        return CACHE.computeIfAbsent(D, HistogramSpace::build);
    }

    private HistogramSpace(int D, int H, int[][] counts, int[][] cByFace, double[] prior, int[] indexByCode) {
        this.D = D;
        this.H = H;
        this.counts = counts;
        this.cByFace = cByFace;
        this.prior = prior;
        this.indexByCode = indexByCode;
    }

    private static HistogramSpace build(int D) {
        List<int[]> vectors = new ArrayList<>();
        int[] cur = new int[6];
        enumerate(0, D, cur, vectors);
        int H = vectors.size();
        int[][] counts = new int[H][6];
        int[][] cByFace = new int[6][H];
        int[] indexByCode = new int[CODE_SIZE];
        Arrays.fill(indexByCode, -1);
        double[] prior = new double[H];
        double[] fact = new double[D + 1];
        fact[0] = 1;
        for (int i = 1; i <= D; i++) {
            fact[i] = fact[i - 1] * i;
        }
        double oneSixthPow = Math.pow(1.0 / 6.0, D);
        for (int h = 0; h < H; h++) {
            int[] v = vectors.get(h);
            counts[h] = v.clone();
            int code = 0;
            double denom = 1.0;
            for (int f = 0; f < 6; f++) {
                cByFace[f][h] = v[f];
                code += v[f] * POW7[f];
                denom *= fact[v[f]];
            }
            indexByCode[code] = h;
            prior[h] = fact[D] / denom * oneSixthPow;
        }
        return new HistogramSpace(D, H, counts, cByFace, prior, indexByCode);
    }

    private static void enumerate(int face, int remaining, int[] cur, List<int[]> out) {
        if (face == 5) {
            cur[5] = remaining;
            out.add(cur.clone());
            return;
        }
        for (int c = 0; c <= remaining; c++) {
            cur[face] = c;
            enumerate(face + 1, remaining - c, cur, out);
        }
    }

    /** Index for a face-count vector of length 6 (values 0..D, sum D in normal use). */
    public int indexOfCounts(int[] c) {
        int code = 0;
        for (int f = 0; f < 6; f++) {
            if (c[f] < 0 || c[f] > D) return -1;
            code += c[f] * POW7[f];
        }
        return indexByCode[code];
    }

    public int indexOfDice(List<Integer> dice) {
        int[] c = new int[6];
        for (Integer d : dice) {
            if (d == null || d < 1 || d > 6) {
                throw new IllegalArgumentException("Invalid die " + d);
            }
            c[d - 1]++;
        }
        return indexOfCounts(c);
    }

    public int[] diceOf(int h) {
        int[] out = new int[D];
        int at = 0;
        for (int f = 0; f < 6; f++) {
            for (int i = 0; i < counts[h][f]; i++) {
                out[at++] = f + 1;
            }
        }
        return out;
    }

    public int[] countsOf(int h) {
        return counts[h].clone();
    }

    /** Read-only internal row: callers must not mutate. */
    public int[] countsRef(int h) {
        return counts[h];
    }

    public double prior(int h) {
        return prior[h];
    }

    public double[] priorCopy() {
        return prior.clone();
    }

    /** Effective count of face (1..6) in histogram h, including wild ones if enabled. */
    public int effectiveCount(int h, int face, boolean wildOnes) {
        int direct = cByFace[face - 1][h];
        if (wildOnes && face != 1) {
            return direct + cByFace[0][h];
        }
        return direct;
    }

    /** Effective count for classic (no wild ones). */
    public int countClassic(int h, int face) {
        return cByFace[face - 1][h];
    }

    /** Roll D fair dice and return the corresponding histogram index. */
    public int rollHistogram(Random rng) {
        int[] c = new int[6];
        for (int i = 0; i < D; i++) {
            c[rng.nextInt(6)]++;
        }
        return indexOfCounts(c);
    }

    /** Sample a histogram directly from the multinomial prior. */
    public int samplePrior(Random rng) {
        double r = rng.nextDouble();
        double acc = 0;
        for (int h = 0; h < H; h++) {
            acc += prior[h];
            if (r <= acc) return h;
        }
        return H - 1;
    }
}
