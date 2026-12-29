package com.example.backend.service.sphinxbot;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;

/** Runtime action selection for levels 2 and 3. */
public final class BlueprintBot {

    private BlueprintBot() {}

    /** Detailed choice for the live decision-explanation panel. */
    public record ChoiceResult(BotAction action, String method, int key,
                               List<Integer> validSlots, double[] probabilities,
                               AbstractActionMapper.MappedDecision mapped,
                               long visits, long minVisits, double kappa) {}

    public static BotAction choose(DecisionSupport ds, BlueprintTable table, long blueprintMinVisits,
                                   int level, int nxObservedDecisions, Random rng) {
        return chooseWithDetails(ds, table, blueprintMinVisits, level, nxObservedDecisions, rng).action();
    }

    public static ChoiceResult chooseWithDetails(DecisionSupport ds, BlueprintTable table,
                                                 long blueprintMinVisits, int level,
                                                 int nxObservedDecisions, Random rng) {
        if (level <= 1 || table == null) {
            return new ChoiceResult(LevelOneBot.choose(ds),
                    table == null ? "Level-1 EV fallback (no blueprint table)" : "Level-1 EV (blueprint disabled)",
                    -1, List.of(), new double[AbstractActionMapper.ACTION_SLOTS], null, 0,
                    blueprintMinVisits, 0);
        }
        AbstractActionMapper.MappedDecision md = AbstractActionMapper.map(ds);
        List<Integer> valid = md.validSlots();
        if (valid.isEmpty()) {
            return new ChoiceResult(LevelOneBot.choose(ds), "Level-1 EV fallback (no valid mapped actions)",
                    md.key(), valid, new double[AbstractActionMapper.ACTION_SLOTS], md,
                    table.visits(md.key()), blueprintMinVisits, 0);
        }
        double[] bp = table.finalPolicy(md.key(), valid, blueprintMinVisits);
        long visits = table.visits(md.key());
        if (bp == null) {
            return new ChoiceResult(LevelOneBot.choose(ds),
                    "Level-1 EV fallback (blueprint visits below minimum)", md.key(), valid,
                    new double[AbstractActionMapper.ACTION_SLOTS], md, visits, blueprintMinVisits, 0);
        }
        if (level == 2) {
            int slot = sample(bp, valid, rng);
            return new ChoiceResult(md.actions()[slot], "Blueprint policy sample (level 2)",
                    md.key(), valid, bp, md, visits, blueprintMinVisits, 0);
        }

        // Level 3: mix blueprint with softmax(Q_level1 / 0.02), weighted by
        // kappa = 0.5 * k / (k + 50), where k is observed decisions of nx.
        double kappa = 0.5 * nxObservedDecisions / (nxObservedDecisions + 50.0);
        double[] mixed = new double[AbstractActionMapper.ACTION_SLOTS];
        for (int slot : valid) mixed[slot] = (1.0 - kappa) * bp[slot];
        if (kappa > 0) {
            double maxQ = Double.NEGATIVE_INFINITY;
            double[] q = new double[AbstractActionMapper.ACTION_SLOTS];
            for (int slot : valid) {
                q[slot] = ds.valueOf(md.actions()[slot]);
                if (q[slot] > maxQ) maxQ = q[slot];
            }
            double z = 0;
            double[] sm = new double[AbstractActionMapper.ACTION_SLOTS];
            for (int slot : valid) {
                sm[slot] = Math.exp((q[slot] - maxQ) / 0.02);
                z += sm[slot];
            }
            if (z > 0) {
                for (int slot : valid) mixed[slot] += kappa * sm[slot] / z;
            }
        }
        double total = 0;
        for (int slot : valid) total += mixed[slot];
        if (total <= 0) {
            return new ChoiceResult(LevelOneBot.choose(ds), "Level-1 EV fallback (empty mixed policy)",
                    md.key(), valid, bp, md, visits, blueprintMinVisits, kappa);
        }
        for (int slot : valid) mixed[slot] /= total;
        int slot = sampleNormalized(mixed, valid, total, rng);
        return new ChoiceResult(md.actions()[slot], "Blueprint + EV mix (level 3)",
                md.key(), valid, mixed, md, visits, blueprintMinVisits, kappa);
    }

    public static String slotName(int slot, boolean opening) {
        if (opening) {
            return switch (slot) {
                case AbstractActionMapper.OPEN_LOW -> "Low opening";
                case AbstractActionMapper.OPEN_MID -> "Mid opening";
                case AbstractActionMapper.OPEN_HIGH -> "High opening";
                case AbstractActionMapper.OPEN_BLUFF -> "Bluff opening";
                default -> "Slot " + slot;
            };
        }
        return switch (slot) {
            case AbstractActionMapper.SLOT_DOUBT -> "Doubt";
            case AbstractActionMapper.SLOT_SPOT -> "Spot On";
            case AbstractActionMapper.SLOT_SAFE -> "Safe";
            case AbstractActionMapper.SLOT_OWN -> "Own";
            case AbstractActionMapper.SLOT_OWN2 -> "Own2";
            case AbstractActionMapper.SLOT_SAME -> "Same";
            case AbstractActionMapper.SLOT_JUMP -> "Jump";
            case AbstractActionMapper.SLOT_BLUFF -> "Bluff";
            default -> "Slot " + slot;
        };
    }

    private static int sample(double[] probs, List<Integer> slots, Random rng) {
        double r = rng.nextDouble();
        double acc = 0;
        for (int slot : slots) {
            acc += probs[slot];
            if (r <= acc) return slot;
        }
        return slots.get(slots.size() - 1);
    }

    private static int sampleNormalized(double[] probs, List<Integer> slots, double total, Random rng) {
        double r = rng.nextDouble() * total;
        double acc = 0;
        for (int slot : slots) {
            acc += probs[slot];
            if (r <= acc) return slot;
        }
        return slots.get(slots.size() - 1);
    }
}
