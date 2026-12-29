package com.example.backend.service.sphinxbot;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

/** Tabular regret-matching blueprint: R[K][a] and Sum[K][a]. */
public final class BlueprintTable {

    private static final int MAGIC = 0x53504858; // SPHX
    private static final int VERSION = 1;

    private final double[][] regret = new double[AbstractActionMapper.KEY_COUNT][AbstractActionMapper.ACTION_SLOTS];
    private final double[][] sum = new double[AbstractActionMapper.KEY_COUNT][AbstractActionMapper.ACTION_SLOTS];
    private final long[] visits = new long[AbstractActionMapper.KEY_COUNT];
    private final Object[] locks = new Object[256];

    public BlueprintTable() {
        for (int i = 0; i < locks.length; i++) locks[i] = new Object();
    }

    public long visits(int key) {
        return visits[key];
    }

    /** Current regret-matching strategy over the valid slots (zeros elsewhere). */
    public double[] currentStrategy(int key, List<Integer> validSlots) {
        double[] sigma = new double[AbstractActionMapper.ACTION_SLOTS];
        synchronized (lock(key)) {
            double pos = 0;
            for (int slot : validSlots) {
                double r = Math.max(0.0, regret[key][slot]);
                sigma[slot] = r;
                pos += r;
            }
            if (pos > 0) {
                for (int slot : validSlots) sigma[slot] /= pos;
            } else {
                double u = 1.0 / validSlots.size();
                for (int slot : validSlots) sigma[slot] = u;
            }
        }
        return sigma;
    }

    /** Apply one regret-matching update for a decision. */
    public void update(int key, List<Integer> validSlots, double[] sigma,
                       double[] actionUtility, double expectedUtility, double iterationWeight) {
        synchronized (lock(key)) {
            visits[key]++;
            for (int slot : validSlots) {
                regret[key][slot] += actionUtility[slot] - expectedUtility;
                sum[key][slot] += iterationWeight * sigma[slot];
            }
        }
    }

    /**
     * Final blueprint policy = normalized Sum[K] over the slots valid in this state,
     * or null when the key has fewer than {@code minVisits} visits / zero mass.
     */
    public double[] finalPolicy(int key, List<Integer> validSlots, long minVisits) {
        if (visits[key] < minVisits) return null;
        double[] out = new double[AbstractActionMapper.ACTION_SLOTS];
        synchronized (lock(key)) {
            double total = 0;
            for (int slot : validSlots) {
                double v = Math.max(0.0, sum[key][slot]);
                out[slot] = v;
                total += v;
            }
            if (total <= 0) return null;
            for (int slot : validSlots) out[slot] /= total;
        }
        return out;
    }

    /** Raw normalized sum over all nonzero slots (useful for diagnostics). */
    public double[] finalPolicyAllSlots(int key, long minVisits, boolean opening) {
        if (visits[key] < minVisits) return null;
        int slots = opening ? 4 : AbstractActionMapper.ACTION_SLOTS;
        double[] out = new double[AbstractActionMapper.ACTION_SLOTS];
        synchronized (lock(key)) {
            double total = 0;
            for (int slot = 0; slot < slots; slot++) {
                double v = Math.max(0.0, sum[key][slot]);
                out[slot] = v;
                total += v;
            }
            if (total <= 0) return null;
            for (int slot = 0; slot < slots; slot++) out[slot] /= total;
        }
        return out;
    }

    private Object lock(int key) {
        return locks[key & (locks.length - 1)];
    }

    /** Merge another table into this one (used by parallel trainers). */
    public void merge(BlueprintTable other) {
        for (int key = 0; key < AbstractActionMapper.KEY_COUNT; key++) {
            if (other.visits[key] == 0 && allZero(other.regret[key]) && allZero(other.sum[key])) {
                continue;
            }
            synchronized (lock(key)) {
                visits[key] += other.visits[key];
                for (int a = 0; a < AbstractActionMapper.ACTION_SLOTS; a++) {
                    regret[key][a] += other.regret[key][a];
                    sum[key][a] += other.sum[key][a];
                }
            }
        }
    }

    private static boolean allZero(double[] a) {
        for (double v : a) if (v != 0) return false;
        return true;
    }

    public void save(Path path) throws IOException {
        Path parent = path.getParent();
        if (parent != null) Files.createDirectories(parent);
        try (OutputStream os = Files.newOutputStream(path);
             DataOutputStream out = new DataOutputStream(new BufferedOutputStream(os))) {
            save(out);
        }
    }

    public void save(OutputStream os) throws IOException {
        DataOutputStream out = new DataOutputStream(new BufferedOutputStream(os));
        out.writeInt(MAGIC);
        out.writeInt(VERSION);
        int count = 0;
        for (int k = 0; k < visits.length; k++) {
            if (visits[k] > 0 || !allZero(regret[k]) || !allZero(sum[k])) count++;
        }
        out.writeInt(count);
        for (int k = 0; k < visits.length; k++) {
            if (visits[k] == 0 && allZero(regret[k]) && allZero(sum[k])) continue;
            out.writeInt(k);
            out.writeLong(visits[k]);
            for (int a = 0; a < AbstractActionMapper.ACTION_SLOTS; a++) out.writeDouble(regret[k][a]);
            for (int a = 0; a < AbstractActionMapper.ACTION_SLOTS; a++) out.writeDouble(sum[k][a]);
        }
        out.flush();
    }

    public static BlueprintTable load(Path path) throws IOException {
        try (InputStream is = Files.newInputStream(path)) {
            return load(is);
        }
    }

    public static BlueprintTable load(InputStream is) throws IOException {
        DataInputStream in = new DataInputStream(new BufferedInputStream(is));
        int magic = in.readInt();
        if (magic != MAGIC) throw new IOException("Not a SphinxBot blueprint file");
        int version = in.readInt();
        if (version != VERSION) throw new IOException("Unsupported blueprint version " + version);
        BlueprintTable table = new BlueprintTable();
        int count = in.readInt();
        for (int i = 0; i < count; i++) {
            int key = in.readInt();
            if (key < 0 || key >= AbstractActionMapper.KEY_COUNT) {
                throw new IOException("Bad key " + key);
            }
            table.visits[key] = in.readLong();
            for (int a = 0; a < AbstractActionMapper.ACTION_SLOTS; a++) table.regret[key][a] = in.readDouble();
            for (int a = 0; a < AbstractActionMapper.ACTION_SLOTS; a++) table.sum[key][a] = in.readDouble();
        }
        return table;
    }

    public long totalVisits() {
        long total = 0;
        for (long v : visits) total += v;
        return total;
    }
}
