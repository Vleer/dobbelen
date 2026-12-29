package com.example.backend.service.sphinxbot;

import java.io.IOException;
import java.io.PrintStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/**
 * Level-2 self-play trainer: tabular regret matching over the abstract blueprint
 * actions, one Classic deal per iteration. Multithreaded, checkpointable.
 */
public final class SphinxBotTrainer {

    public static final class Config {
        public int D = 5;
        public int nmax = 4;
        public long deals = 10_000_000L;
        public int threads = Math.max(1, Runtime.getRuntime().availableProcessors());
        public long seed = 123456789L;
        public Path checkpoint = Path.of("sphinx-blueprint-d" + D + ".bin");
        public long checkpointEvery = 500_000L;
        public long evalDeals = 5_000L; // plateau evaluation sample (0 disables)
        public double plateauMinImprovement = 0.002;
        public int plateauPatience = 2;
        public long minDealsBeforePlateau = 1_000_000L;

        public static Config parse(String[] args) {
            Config c = new Config();
            for (int i = 0; i < args.length; i++) {
                String a = args[i];
                switch (a) {
                    case "--d", "--D" -> c.D = Integer.parseInt(args[++i]);
                    case "--nmax" -> c.nmax = Integer.parseInt(args[++i]);
                    case "--deals" -> c.deals = Long.parseLong(args[++i]);
                    case "--threads" -> c.threads = Integer.parseInt(args[++i]);
                    case "--seed" -> c.seed = Long.parseLong(args[++i]);
                    case "--out" -> c.checkpoint = Path.of(args[++i]);
                    case "--checkpoint-every" -> c.checkpointEvery = Long.parseLong(args[++i]);
                    case "--eval-deals" -> c.evalDeals = Long.parseLong(args[++i]);
                    case "--plateau-tol" -> c.plateauMinImprovement = Double.parseDouble(args[++i]);
                    case "--plateau-patience" -> c.plateauPatience = Integer.parseInt(args[++i]);
                    case "--min-deals" -> c.minDealsBeforePlateau = Long.parseLong(args[++i]);
                    default -> throw new IllegalArgumentException("Unknown arg " + a);
                }
            }
            if (c.checkpoint == null || c.checkpoint.toString().contains("d" + c.D)) {
                // default already incorporates D; keep explicit --out as-is
            }
            if (c.D < 3 || c.D > 6) throw new IllegalArgumentException("D must be 3..6");
            if (c.nmax < 2) throw new IllegalArgumentException("nmax must be >= 2");
            return c;
        }
    }

    private final Config cfg;
    private final HistogramSpace space;
    private final BotConfig botCfg = new BotConfig();
    private final PrintStream log;
    private BlueprintTable table;

    public SphinxBotTrainer(Config cfg, PrintStream log) {
        this.cfg = cfg;
        this.space = HistogramSpace.of(cfg.D);
        this.log = log;
        this.botCfg.wildOnes = false;
        this.botCfg.roundMode = false; // Classic DEAL
        this.botCfg.level = 2;
    }

    public static void main(String[] args) throws Exception {
        Config cfg = Config.parse(args);
        if (cfg.checkpoint.toString().equals("sphinx-blueprint-d" + 5 + ".bin")
                && cfg.D != 5) {
            // default path is based on default D=5; rebuild if D changed
            cfg.checkpoint = Path.of("sphinx-blueprint-d" + cfg.D + ".bin");
        }
        SphinxBotTrainer trainer = new SphinxBotTrainer(cfg, System.out);
        trainer.train();
    }

    public BlueprintTable train() throws IOException, InterruptedException {
        return train(null);
    }

    public BlueprintTable train(BlueprintTable existing) throws IOException, InterruptedException {
        table = existing != null ? existing : new BlueprintTable();
        if (cfg.checkpoint != null && Files.exists(cfg.checkpoint)) {
            try {
                table = BlueprintTable.load(cfg.checkpoint);
                log.println("Loaded checkpoint " + cfg.checkpoint + " visits=" + table.totalVisits());
            } catch (IOException e) {
                log.println("Could not load checkpoint, starting fresh: " + e.getMessage());
            }
        }
        long done = 0;
        long chunk = Math.max(1, cfg.checkpointEvery);
        if (cfg.evalDeals > 0) chunk = Math.min(chunk, Math.max(1, cfg.deals / Math.max(1, 10)));
        double lastWinRate = Double.NaN;
        int plateauCount = 0;
        long nextReport = 0;
        while (done < cfg.deals) {
            long end = Math.min(cfg.deals, done + chunk);
            runBatch(done, end);
            done = end;
            if (table.totalVisits() >= nextReport || done >= cfg.deals) {
                log.println("deals=" + done + " visits=" + table.totalVisits());
                nextReport = table.totalVisits() + 500_000L;
            }
            if (cfg.checkpoint != null) {
                table.save(cfg.checkpoint);
            }
            if (cfg.evalDeals > 0 && done >= Math.min(cfg.minDealsBeforePlateau, cfg.deals)) {
                double wr = evaluateVsLevelOne(cfg.evalDeals);
                log.println(String.format("plateau-check deals=%d winRate=%.4f", done, wr));
                if (!Double.isNaN(lastWinRate)) {
                    double improvement = wr - lastWinRate;
                    if (improvement < cfg.plateauMinImprovement) {
                        plateauCount++;
                    } else {
                        plateauCount = 0;
                    }
                    if (plateauCount >= cfg.plateauPatience) {
                        log.println("Win-rate plateau reached; stopping at deals=" + done);
                        break;
                    }
                }
                lastWinRate = wr;
            }
        }
        if (cfg.checkpoint != null) table.save(cfg.checkpoint);
        return table;
    }

    private void runBatch(long start, long end) throws InterruptedException {
        int threads = (int) Math.min(cfg.threads, Math.max(1, end - start));
        if (threads <= 1) {
            Random rng = new Random(cfg.seed + start * 0x9E3779B97F4A7C15L);
            for (long t = start; t < end; t++) {
                trainOneDeal(t, rng);
            }
            return;
        }
        ExecutorService ex = Executors.newFixedThreadPool(threads);
        try {
            List<Future<?>> futures = new ArrayList<>();
            long total = end - start;
            for (int w = 0; w < threads; w++) {
                long from = start + total * w / threads;
                long to = start + total * (w + 1) / threads;
                final int worker = w;
                futures.add(ex.submit(() -> {
                    Random rng = new Random(cfg.seed + (from * 0x9E3779B97F4A7C15L) + worker * 7919L);
                    for (long t = from; t < to; t++) {
                        trainOneDeal(t, rng);
                    }
                }));
            }
            for (Future<?> f : futures) {
                try {
                    f.get();
                } catch (ExecutionException e) {
                    Throwable cause = e.getCause();
                    if (cause instanceof RuntimeException re) throw re;
                    throw new RuntimeException(cause);
                }
            }
        } finally {
            ex.shutdownNow();
        }
    }

    /** One self-play deal iteration at global iteration index t. */
    public void trainOneDeal(long t, Random rng) {
        int n = 2 + rng.nextInt(cfg.nmax - 1);
        int[] hands = new int[n];
        for (int i = 0; i < n; i++) {
            hands[i] = space.rollHistogram(rng);
        }
        Beliefs beliefs = new Beliefs(space, n, false);
        int curQ = 0;
        int curF = 0;
        int bidder = -1;
        int turn = rng.nextInt(n);
        int[] valid;
        double[] sigma;
        int guard = 0;
        while (++guard < 2000) {
            int mover = turn;
            int[] ownCounts = space.countsRef(hands[mover]);
            DecisionSupport ds = new DecisionSupport(space, n, mover, (mover + 1) % n,
                    ownCounts, beliefs, curQ, curF, botCfg, 1.0 / n, 0.08);
            AbstractActionMapper.MappedDecision md = AbstractActionMapper.map(ds);
            List<Integer> validSlots = md.validSlots();
            if (validSlots.isEmpty()) return;
            valid = new int[validSlots.size()];
            for (int i = 0; i < valid.length; i++) valid[i] = validSlots.get(i);
            sigma = table.currentStrategy(md.key(), validSlots);

            double[] vA = new double[AbstractActionMapper.ACTION_SLOTS];
            for (int slot : valid) {
                BotAction action = md.actions()[slot];
                // Doubt/spot terminate immediately and never mutate beliefs.
                Beliefs rolloutBeliefs = action.isBid() ? beliefs.copy() : beliefs;
                vA[slot] = utilityAfterAction(action, mover, hands, n, curQ, curF,
                        bidder, mover, rolloutBeliefs, rng);
            }
            double v = 0;
            for (int slot : valid) v += sigma[slot] * vA[slot];
            table.update(md.key(), validSlots, sigma, vA, v, (double) (t + 1));

            // Advance with exploration mixture .9*sigma + .1*uniform.
            BotAction chosen = sampleAction(md.actions(), valid, sigma, rng);
            if (chosen.type() == BotAction.Type.DOUBT || chosen.type() == BotAction.Type.SPOT) {
                return;
            }
            int q = chosen.quantity();
            int f = chosen.face();
            beliefs.observeBid(mover, q, f, botCfg.lambda, botCfg.beta);
            curQ = q;
            curF = f;
            bidder = mover;
            turn = (mover + 1) % n;
        }
    }

    private double utilityAfterAction(BotAction action, int mover, int[] hands, int n,
                                      int curQ, int curF, int bidder, int original,
                                      Beliefs beliefs, Random rng) {
        int total = n * space.D;
        if (action.type() == BotAction.Type.DOUBT) {
            int actual = actualCount(hands, curF);
            int loser = actual >= curQ ? mover : bidder;
            return loser == original ? 0.0 : 1.0 / (n - 1);
        }
        if (action.type() == BotAction.Type.SPOT) {
            int actual = actualCount(hands, curF);
            if (actual == curQ) return 1.0 / n; // DEAL: all survivors
            int loser = mover;
            return loser == original ? 0.0 : 1.0 / (n - 1);
        }
        int q = action.quantity();
        int f = action.face();
        if (q < 1 || q > total || f < 1 || f > 6) {
            throw new IllegalStateException("Illegal mapped action " + action);
        }
        if (curQ > 0 && !ClassicRules.isLegalRaise(curQ, curF, q, f, total)) {
            throw new IllegalStateException("Illegal mapped raise " + action);
        }
        beliefs.observeBid(mover, q, f, botCfg.lambda, botCfg.beta);
        return rollout(original, hands, n, q, f, mover, (mover + 1) % n, beliefs, rng);
    }

    private double rollout(int original, int[] hands, int n, int curQ, int curF, int bidder,
                           int turn, Beliefs beliefs, Random rng) {
        int guard = 0;
        while (++guard < 2000) {
            int mover = turn;
            DecisionSupport ds = new DecisionSupport(space, n, mover, (mover + 1) % n,
                    space.countsRef(hands[mover]), beliefs, curQ, curF, botCfg, 1.0 / n, 0.08);
            AbstractActionMapper.MappedDecision md = AbstractActionMapper.map(ds);
            List<Integer> validSlots = md.validSlots();
            if (validSlots.isEmpty()) return 0.0;
            double[] sigma = table.currentStrategy(md.key(), validSlots);
            int[] valid = new int[validSlots.size()];
            for (int i = 0; i < valid.length; i++) valid[i] = validSlots.get(i);
            BotAction action = samplePolicy(md.actions(), valid, sigma, rng);
            if (action.type() == BotAction.Type.DOUBT) {
                int actual = actualCount(hands, curF);
                int loser = actual >= curQ ? mover : bidder;
                return loser == original ? 0.0 : 1.0 / (n - 1);
            }
            if (action.type() == BotAction.Type.SPOT) {
                int actual = actualCount(hands, curF);
                if (actual == curQ) return 1.0 / n;
                return mover == original ? 0.0 : 1.0 / (n - 1);
            }
            int q = action.quantity();
            int f = action.face();
            if (curQ > 0 && !ClassicRules.isLegalRaise(curQ, curF, q, f, n * space.D)) {
                throw new IllegalStateException("Illegal rollout raise " + action);
            }
            beliefs.observeBid(mover, q, f, botCfg.lambda, botCfg.beta);
            curQ = q;
            curF = f;
            bidder = mover;
            turn = (mover + 1) % n;
        }
        return 0.0;
    }

    private static BotAction sampleAction(BotAction[] actions, int[] valid, double[] sigma, Random rng) {
        double r = rng.nextDouble();
        if (r < 0.1) {
            return actions[valid[rng.nextInt(valid.length)]];
        }
        double target = (r - 0.1) / 0.9;
        double acc = 0;
        for (int slot : valid) {
            acc += sigma[slot];
            if (target <= acc) return actions[slot];
        }
        return actions[valid[valid.length - 1]];
    }

    private static BotAction samplePolicy(BotAction[] actions, int[] valid, double[] sigma, Random rng) {
        double r = rng.nextDouble();
        double acc = 0;
        for (int slot : valid) {
            acc += sigma[slot];
            if (r <= acc) return actions[slot];
        }
        return actions[valid[valid.length - 1]];
    }

    private int actualCount(int[] hands, int face) {
        int sum = 0;
        for (int h : hands) sum += space.countClassic(h, face);
        return sum;
    }

    private double evaluateVsLevelOne(long evalDeals) {
        // Simple eval used only for plateau detection: run self-play deals where
        // every seat is Sphinx (softmax blueprint) vs level-1? Keep it cheap:
        // measure average utility of blueprint seats vs level-1 seats in mixed deals.
        // For now evaluate the greedy blueprint against level-1 in 2..nmax seats.
        Random rng = new Random(cfg.seed ^ 0x5DEECE66DL);
        double total = 0;
        long count = 0;
        int n = Math.min(cfg.nmax, 4);
        runnerUp = table;
        for (long i = 0; i < evalDeals; i++) {
            int[] hands = new int[n];
            for (int j = 0; j < n; j++) hands[j] = space.rollHistogram(rng);
            Beliefs beliefs = new Beliefs(space, n, false);
            double[] util = playEvalDeal(hands, n, 0, beliefs, rng);
            total += util[0];
            count++;
        }
        return count == 0 ? 0 : total / count;
    }

    private double[] playEvalDeal(int[] hands, int n, int blueprintSeat, Beliefs beliefs, Random rng) {
        int curQ = 0;
        int curF = 0;
        int bidder = -1;
        int turn = rng.nextInt(n);
        int guard = 0;
        while (++guard < 2000) {
            int mover = turn;
            DecisionSupport ds = new DecisionSupport(space, n, mover, (mover + 1) % n,
                    space.countsRef(hands[mover]), beliefs, curQ, curF, botCfg, 1.0 / n, 0.08);
            AbstractActionMapper.MappedDecision md = AbstractActionMapper.map(ds);
            List<Integer> validSlots = md.validSlots();
            BotAction action;
            if (mover == blueprintSeat && runnerUp != null) {
                double[] bp = runnerUp.finalPolicy(md.key(), validSlots, 1);
                if (bp != null) {
                    int[] valid = new int[validSlots.size()];
                    for (int i = 0; i < valid.length; i++) valid[i] = validSlots.get(i);
                    action = samplePolicy(md.actions(), valid, bp, rng);
                } else {
                    action = LevelOneBot.choose(ds);
                }
            } else {
                action = LevelOneBot.choose(ds);
            }
            if (action.type() == BotAction.Type.DOUBT) {
                int actual = actualCount(hands, curF);
                int loser = actual >= curQ ? mover : bidder;
                return winnerUtilities(n, loser);
            }
            if (action.type() == BotAction.Type.SPOT) {
                int actual = actualCount(hands, curF);
                if (actual == curQ) {
                    double[] out = new double[n];
                    for (int i = 0; i < n; i++) out[i] = 1.0 / n;
                    return out;
                }
                return winnerUtilities(n, mover);
            }
            beliefs.observeBid(mover, action.quantity(), action.face(), botCfg.lambda, botCfg.beta);
            curQ = action.quantity();
            curF = action.face();
            bidder = mover;
            turn = (mover + 1) % n;
        }
        double[] out = new double[n];
        for (int i = 0; i < n; i++) out[i] = 1.0 / n;
        return out;
    }

    private BlueprintTable runnerUp;

    private double[] winnerUtilities(int n, int loser) {
        double[] out = new double[n];
        for (int i = 0; i < n; i++) {
            if (i != loser) out[i] = 1.0 / (n - 1);
        }
        return out;
    }
}
