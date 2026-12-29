package com.example.backend.service.sphinxbot;

import java.io.IOException;
import java.io.PrintStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;

/**
 * Headless Classic round evaluator for SphinxBot levels against baseline
 * opponents. A "round" plays deals until one player is left standing.
 */
public final class SphinxBotEvaluator {

    public static final class Config {
        public int D = 5;
        public int nmax = 4;
        public long rounds = 100_000L;
        public long seed = 987654321L;
        public int botLevel = 3;
        public Path blueprintDir = null; // loads blueprint-d{D}.bin if present
        public String[] opponents = { "random", "honest", "threshold", "bluffer", "oldhard", "level1" };

        public static Config parse(String[] args) {
            Config c = new Config();
            for (int i = 0; i < args.length; i++) {
                switch (args[i]) {
                    case "--d", "--D" -> c.D = Integer.parseInt(args[++i]);
                    case "--nmax" -> c.nmax = Integer.parseInt(args[++i]);
                    case "--rounds" -> c.rounds = Long.parseLong(args[++i]);
                    case "--seed" -> c.seed = Long.parseLong(args[++i]);
                    case "--bot-level" -> c.botLevel = Integer.parseInt(args[++i]);
                    case "--blueprint-dir" -> c.blueprintDir = Path.of(args[++i]);
                    case "--opponents" -> c.opponents = args[++i].split(",");
                    default -> throw new IllegalArgumentException("Unknown arg " + args[i]);
                }
            }
            return c;
        }
    }

    public record RevealRaise(int bidderPos, int quantity, int face) {}

    public static final class RevealInfo {
        public final int[] histByPos;
        public final List<String> activeIds;
        public final List<RevealRaise> raises;
        public final String actorId;
        public final int actorPos;
        public final boolean doubt;
        public final boolean spot;

        RevealInfo(int[] histByPos, List<String> activeIds, List<RevealRaise> raises,
                   String actorId, int actorPos, boolean doubt, boolean spot) {
            this.histByPos = histByPos;
            this.activeIds = activeIds;
            this.raises = raises;
            this.actorId = actorId;
            this.actorPos = actorPos;
            this.doubt = doubt;
            this.spot = spot;
        }
    }

    public interface EvalAgent {
        String id();
        void onDealStart(HistogramSpace space, int n, int myPos, int ownHist, List<String> activeIds);
        BotAction act(int myPos, int curQ, int curF, int turn);
        default void onBid(int bidderPos, String bidderId, int q, int f) {}
        default void onReveal(RevealInfo info) {}
        default void onRoundEnd(int winnerPos) {}
    }

    private abstract static class BaseAgent implements EvalAgent {
        final String id;
        final Random rng;
        protected HistogramSpace space;
        protected int n;
        protected int myPos;
        protected int[] ownCounts;
        protected List<String> activeIds;

        BaseAgent(String id, Random rng) {
            this.id = id;
            this.rng = rng;
        }

        @Override public String id() { return id; }

        @Override
        public void onDealStart(HistogramSpace space, int n, int myPos, int ownHist, List<String> activeIds) {
            this.space = space;
            this.n = n;
            this.myPos = myPos;
            this.ownCounts = space.countsOf(ownHist);
            this.activeIds = new ArrayList<>(activeIds);
        }

        protected int totalDice() { return n * space.D; }

        protected List<BotAction> legalRaises(int curQ, int curF, boolean maskImpossible) {
            List<BotAction> out = new ArrayList<>();
            int total = totalDice();
            int U = (n - 1) * space.D;
            for (int q = 1; q <= total; q++) {
                for (int f = 1; f <= 6; f++) {
                    if (curQ > 0 && !ClassicRules.isLegalRaise(curQ, curF, q, f, total)) continue;
                    if (maskImpossible && q > ownCounts[f - 1] + U) continue;
                    out.add(BotAction.bid(q, f));
                }
            }
            return out;
        }
    }

    /** Random legal action. */
    public static final class RandomAgent extends BaseAgent {
        public RandomAgent(String id, Random rng) { super(id, rng); }

        @Override
        public BotAction act(int myPos, int curQ, int curF, int turn) {
            List<BotAction> actions = new ArrayList<>();
            if (curQ > 0) {
                actions.add(BotAction.doubt());
                actions.add(BotAction.spot());
            }
            actions.addAll(legalRaises(curQ, curF, false));
            if (actions.isEmpty()) return BotAction.doubt();
            return actions.get(rng.nextInt(actions.size()));
        }
    }

    /** Honest baseline: bids on its best face and doubts bids above expectation. */
    public static final class HonestAgent extends BaseAgent {
        public HonestAgent(String id, Random rng) { super(id, rng); }

        private int bestFace() {
            int best = 1;
            for (int f = 2; f <= 6; f++) {
                if (ownCounts[f - 1] > ownCounts[best - 1]
                        || (ownCounts[f - 1] == ownCounts[best - 1] && f > best)) {
                    best = f;
                }
            }
            return best;
        }

        @Override
        public BotAction act(int myPos, int curQ, int curF, int turn) {
            int total = totalDice();
            int best = bestFace();
            if (curQ == 0) {
                return BotAction.bid(1, best);
            }
            int U = (n - 1) * space.D;
            double expected = ownCounts[curF - 1] + U / 6.0;
            if (curQ > expected) return BotAction.doubt();
            int q = best > curF ? curQ : curQ + 1;
            if (q <= total && q <= ownCounts[best - 1] + U / 6.0 + 1.0) {
                return BotAction.bid(q, best);
            }
            return BotAction.doubt();
        }
    }

    /** Belief-based threshold opponent: doubts when PT < threshold. */
    public static final class ThresholdAgent extends BaseAgent {
        private final double threshold;
        private final BotConfig cfg = new BotConfig();
        private Beliefs beliefs;

        public ThresholdAgent(String id, Random rng, double threshold) {
            super(id, rng);
            this.threshold = threshold;
            this.cfg.allowSpot = false;
        }

        @Override
        public void onDealStart(HistogramSpace space, int n, int myPos, int ownHist, List<String> activeIds) {
            super.onDealStart(space, n, myPos, ownHist, activeIds);
            beliefs = new Beliefs(space, n, false);
        }

        @Override
        public void onBid(int bidderPos, String bidderId, int q, int f) {
            beliefs.observeBid(bidderPos, q, f, cfg.lambda, cfg.beta);
        }

        @Override
        public BotAction act(int myPos, int curQ, int curF, int turn) {
            int nx = (myPos + 1) % n;
            DecisionSupport ds = new DecisionSupport(space, n, myPos, nx, ownCounts,
                    beliefs, curQ, curF, cfg, 1.0 / n, 0.08);
            int best = 1;
            for (int f = 2; f <= 6; f++) {
                if (ownCounts[f - 1] > ownCounts[best - 1]) best = f;
            }
            if (curQ == 0) return BotAction.bid(1, best);
            if (ds.pt(curQ, curF) < threshold) return BotAction.doubt();
            int q = best > curF ? curQ : curQ + 1;
            if (q <= totalDice() && q <= ds.maxPossible(best)) {
                return BotAction.bid(q, best);
            }
            return BotAction.doubt();
        }
    }

    /** Raises aggressively/randomly 70% of the time. */
    public static final class HeavyBlufferAgent extends BaseAgent {
        public HeavyBlufferAgent(String id, Random rng) { super(id, rng); }

        @Override
        public BotAction act(int myPos, int curQ, int curF, int turn) {
            List<BotAction> raises = legalRaises(curQ, curF, true);
            if (curQ == 0) {
                if (raises.isEmpty()) return BotAction.bid(1, rng.nextInt(6) + 1);
                return raises.get(rng.nextInt(raises.size()));
            }
            if (!raises.isEmpty() && rng.nextDouble() < 0.7) {
                return raises.get(rng.nextInt(raises.size()));
            }
            if (rng.nextDouble() < 0.65) {
                // Bias toward bluffy high faces when not raising.
                return raises.isEmpty() ? BotAction.doubt() : raises.get(rng.nextInt(raises.size()));
            }
            return BotAction.doubt();
        }
    }

    /** SphinxBot itself at levels 1, 2 or 3. */
    public static final class SphinxAgent extends BaseAgent {
        private final int level;
        private final BlueprintTable table;
        private final long minVisits;
        private final BotConfig cfg = new BotConfig();
        private final OpponentModel model = new OpponentModel();
        private Beliefs beliefs;

        public SphinxAgent(String id, Random rng, int level, BlueprintTable table, long minVisits) {
            super(id, rng);
            this.level = level;
            this.table = table;
            this.minVisits = minVisits;
            this.cfg.level = level;
        }

        public OpponentModel model() { return model; }

        @Override
        public void onDealStart(HistogramSpace space, int n, int myPos, int ownHist, List<String> activeIds) {
            super.onDealStart(space, n, myPos, ownHist, activeIds);
            beliefs = new Beliefs(space, n, false);
        }

        private double lambdaFor(String id) {
            return level == 2 ? OpponentModel.DEFAULT_LAMBDA : model.lambda(id);
        }

        private double betaFor(String id) {
            return level == 2 ? OpponentModel.DEFAULT_BETA : model.beta(id);
        }

        @Override
        public void onBid(int bidderPos, String bidderId, int q, int f) {
            beliefs.observeBid(bidderPos, q, f, lambdaFor(bidderId), betaFor(bidderId));
        }

        @Override
        public BotAction act(int myPos, int curQ, int curF, int turn) {
            int nx = (myPos + 1) % n;
            String nxId = activeIds.get(nx);
            double tau = level == 2 ? 1.0 / n : model.tau(nxId, n);
            double s = level == 2 ? OpponentModel.DEFAULT_S : model.s(nxId);
            DecisionSupport ds = new DecisionSupport(space, n, myPos, nx, ownCounts,
                    beliefs, curQ, curF, cfg, tau, s);
            if (level <= 1) {
                return LevelOneBot.choose(ds);
            }
            long k = model.observedDecisions(nxId);
            return BlueprintBot.choose(ds, table, minVisits, level,
                    (int) Math.min(Integer.MAX_VALUE, k), rng);
        }

        @Override
        public void onReveal(RevealInfo info) {
            if (level == 2) return;
            int nActive = info.activeIds.size();
            if (nActive < 2) return;
            // Lambda/beta likelihood from bids per player.
            List<List<Integer>> facesByPos = new ArrayList<>(nActive);
            for (int i = 0; i < nActive; i++) facesByPos.add(new ArrayList<>());
            for (RevealRaise r : info.raises) {
                if (r.bidderPos() >= 0 && r.bidderPos() < nActive) {
                    facesByPos.get(r.bidderPos()).add(r.face());
                }
            }
            HistogramSpace sp = HistogramSpace.of(space.D);
            for (int i = 0; i < nActive; i++) {
                List<Integer> fs = facesByPos.get(i);
                if (fs.isEmpty()) continue;
                int[] arr = new int[fs.size()];
                for (int k = 0; k < arr.length; k++) arr[k] = fs.get(k);
                model.recordRevealedHand(info.activeIds.get(i), sp, false, arr, info.histByPos[i]);
            }
            // Tau/s logistic fit from raises and the final doubt.
            Beliefs replay = new Beliefs(sp, nActive, false);
            int prevQ = 0;
            int prevF = 0;
            for (RevealRaise r : info.raises) {
                int pos = r.bidderPos();
                if (pos < 0 || pos >= nActive) continue;
                if (prevQ > 0) {
                    double pH = actorProbability(replay, sp, pos, info.histByPos[pos], prevQ, prevF);
                    model.recordDoubtDecision(info.activeIds.get(pos), pH, false);
                }
                replay.observeBid(pos, r.quantity(), r.face(),
                        lambdaFor(info.activeIds.get(pos)), betaFor(info.activeIds.get(pos)));
                prevQ = r.quantity();
                prevF = r.face();
            }
            if (info.doubt && prevQ > 0 && info.actorPos >= 0 && info.actorPos < nActive) {
                double pH = actorProbability(replay, sp, info.actorPos,
                        info.histByPos[info.actorPos], prevQ, prevF);
                model.recordDoubtDecision(info.actorId, pH, true);
            }
        }

        private double actorProbability(Beliefs b, HistogramSpace sp, int actorPos, int actorHist,
                                        int bidQ, int bidFace) {
            double[] acc = Beliefs.delta0();
            for (int j = 0; j < b.n; j++) {
                if (j == actorPos) continue;
                acc = Beliefs.convolve(acc, b.marginal(j, bidFace));
            }
            int m = sp.countClassic(actorHist, bidFace);
            return Beliefs.atLeast(Beliefs.tail(acc), bidQ - m);
        }
    }

    /** Old Hard AI wrapper (existing adaptive engine) for comparison. */
    public static final class OldHardAgent extends BaseAgent {
        private final com.example.backend.service.HardAIService service;
        private final String gameId;
        private final Random rngForIds = new Random(4242);
        private com.example.backend.model.Game game;
        private int[] seatIds;
        private final Map<String, com.example.backend.model.Player> playersById = new HashMap<>();

        public OldHardAgent(String id, Random rng) {
            super(id, rng);
            this.service = createHardAI();
            this.gameId = "eval-" + id + "-" + rng.nextInt(1_000_000);
        }

        private static com.example.backend.service.HardAIService createHardAI() {
            var profiler = new com.example.backend.service.hardai.OpponentProfiler();
            var history = new com.example.backend.service.hardai.HardAIHistoryStore();
            var monitor = new com.example.backend.service.hardai.PerformanceMonitor();
            var ml = new com.example.backend.service.hardai.SimpleMLModel();
            var selector = new com.example.backend.service.hardai.StrategySelector();
            var engine = new com.example.backend.service.hardai.AdaptiveDecisionEngine(
                    profiler,
                    new com.example.backend.service.hardai.OpponentClusterer(),
                    new com.example.backend.service.hardai.ThresholdAdapter(),
                    new com.example.backend.service.hardai.MixedStrategy(),
                    new com.example.backend.service.hardai.PatternBreaker(),
                    ml, selector,
                    new com.example.backend.service.hardai.PatternRecognizer(history),
                    monitor);
            return new com.example.backend.service.HardAIService(engine, profiler, history, monitor, ml, selector);
        }

        @Override
        public void onDealStart(HistogramSpace space, int n, int myPos, int ownHist, List<String> activeIds) {
            super.onDealStart(space, n, myPos, ownHist, activeIds);
            // A fresh lightweight Game per deal is enough for old Hard's decision state.
            List<com.example.backend.model.Player> ps = new ArrayList<>();
            playersById.clear();
            for (int i = 0; i < n; i++) {
                int h = i == myPos ? ownHist : space.rollHistogram(rng); // hidden dice never read by old Hard for others except it does read own only
                com.example.backend.model.Player p = new com.example.backend.model.Player(
                        "E" + i, "blue", "HARD_AI");
                p.setId(activeIds.get(i));
                p.setDice(new ArrayList<>(toList(space.diceOf(h))));
                p.setDiceCount(space.D);
                ps.add(p);
                playersById.put(p.getId(), p);
            }
            game = new com.example.backend.model.Game(ps);
            game.setId(gameId);
            game.setGameMode(com.example.backend.model.GameMode.CLASSIC);
            game.setStartingDiceCount(space.D);
            game.setCurrentPlayerIndex(myPos);
            game.setDealerIndex(0);
            game.setRoundStartDealerIndex(0);
            game.setCurrentBid(null);
            game.clearCurrentHandBidHistory();
        }

        private static List<Integer> toList(int[] arr) {
            List<Integer> l = new ArrayList<>(arr.length);
            for (int v : arr) l.add(v);
            return l;
        }

        @Override
        public BotAction act(int myPos, int curQ, int curF, int turn) {
            if (game == null) return BotAction.doubt();
            // Keep old Hard's view in sync with the simulator's current bid.
            if (curQ > 0 && activeIds != null && bidderId != null) {
                // currentBid was set by onBid
            }
            com.example.backend.model.Player bot = game.getPlayers().get(myPos);
            game.setCurrentPlayerIndex(myPos);
            com.example.backend.service.HardAIService.AIAction a =
                    service.generateOptimalAction(game, bot);
            if ("doubt".equals(a.getAction())) return BotAction.doubt();
            if ("spotOn".equals(a.getAction())) return BotAction.spot();
            return BotAction.bid(a.getQuantity(), a.getFaceValue());
        }

        private String bidderId;

        @Override
        public void onBid(int bidderPos, String bidderId, int q, int f) {
            if (game == null) return;
            var prev = game.getCurrentBid();
            var newBid = new com.example.backend.model.Bid(bidderId, q, f,
                    com.example.backend.model.BidType.RAISE);
            game.setPreviousBid(prev);
            game.setCurrentBid(newBid);
            game.addBidToCurrentHand(newBid);
            var bidder = game.getPlayers().get(bidderPos);
            service.onBidPlaced(game, bidder, q, f, prev);
            this.bidderId = bidderId;
        }

        @Override
        public void onReveal(RevealInfo info) {
            if (game == null) return;
            List<com.example.backend.model.Player> snapshot = new ArrayList<>();
            for (int i = 0; i < info.activeIds.size(); i++) {
                var p = game.getPlayers().get(i);
                var copy = new com.example.backend.model.Player(p.getName(), "blue", "HARD_AI");
                copy.setId(info.activeIds.get(i));
                copy.setDice(new ArrayList<>(toList(space.diceOf(info.histByPos[i]))));
                copy.setDiceCount(space.D);
                snapshot.add(copy);
            }
            game.setPreviousRoundPlayers(snapshot);
            int lastQ = info.raises.isEmpty() ? 0 : info.raises.get(info.raises.size() - 1).quantity();
            int lastF = info.raises.isEmpty() ? 0 : info.raises.get(info.raises.size() - 1).face();
            String lastBidder = info.raises.isEmpty() ? null
                    : info.activeIds.get(info.raises.get(info.raises.size() - 1).bidderPos());
            game.setLastBidQuantity(lastQ);
            game.setLastBidFaceValue(lastF);
            game.setLastBidPlayerId(lastBidder);
            int actual = 0;
            if (lastF > 0) {
                for (int h : info.histByPos) actual += space.countClassic(h, lastF);
            }
            game.setLastActualCount(actual);
            game.setLastActionPlayerId(info.actorId);
            game.incrementHandSequence();
            if (info.doubt) {
                game.setLastActionType(com.example.backend.model.BidType.DOUBT);
                game.setLastEliminatedPlayerId(info.actorId); // approximate; old Hard only uses ->AI check
                service.learnFromReveal(game);
            } else if (info.spot) {
                game.setLastActionType(com.example.backend.model.BidType.SPOT_ON);
                service.learnFromReveal(game);
            }
        }
    }

    public static final class EvalResult {
        public final long rounds;
        public final long wins;
        public final double winRate;
        public final double ci95Low;
        public final double ci95High;
        public final double baseline;

        EvalResult(long rounds, long wins, int n) {
            this.rounds = rounds;
            this.wins = wins;
            this.winRate = rounds == 0 ? 0 : (double) wins / rounds;
            double z = 1.96;
            double denom = 1.0 + z * z / Math.max(1, rounds);
            double centre = (winRate + z * z / (2.0 * Math.max(1, rounds))) / denom;
            double half = z * Math.sqrt(winRate * (1 - winRate) / Math.max(1, rounds)
                    + z * z / (4.0 * Math.max(1, rounds) * Math.max(1, rounds))) / denom;
            this.ci95Low = Math.max(0, centre - half);
            this.ci95High = Math.min(1, centre + half);
            this.baseline = 1.0 / n;
        }

        @Override
        public String toString() {
            return String.format("win=%.2f%% (95%% CI %.2f%%..%.2f%%) baseline=%.2f%%",
                    winRate * 100, ci95Low * 100, ci95High * 100, baseline * 100);
        }
    }

    private final Config cfg;
    private final HistogramSpace space;
    private final Random rng;
    private final PrintStream log;
    private final BlueprintTable blueprint; // for bot seat

    public SphinxBotEvaluator(Config cfg, PrintStream log) throws IOException {
        this.cfg = cfg;
        this.space = HistogramSpace.of(cfg.D);
        this.rng = new Random(cfg.seed);
        this.log = log;
        BlueprintTable table = null;
        if (cfg.blueprintDir != null) {
            Path p = cfg.blueprintDir.resolve("blueprint-d" + cfg.D + ".bin");
            if (Files.exists(p)) table = BlueprintTable.load(p);
        }
        this.blueprint = table;
    }

    public static void main(String[] args) throws Exception {
        Config cfg = Config.parse(args);
        SphinxBotEvaluator ev = new SphinxBotEvaluator(cfg, System.out);
        ev.runAll();
    }

    public void runAll() {
        for (String oppRaw : cfg.opponents) {
            String opp = oppRaw.trim();
            if (opp.isEmpty()) continue;
            for (int n = 2; n <= cfg.nmax; n++) {
                EvalAgent[][] built = buildAgents(opp, n);
                EvalAgent bot = built[0][0];
                EvalAgent[] opps = built[1];
                long wins = 0;
                for (long r = 0; r < cfg.rounds; r++) {
                    List<EvalAgent> seats = new ArrayList<>(n);
                    int botSeat = (int) (r % n);
                    int oi = 0;
                    for (int s = 0; s < n; s++) {
                        if (s == botSeat) seats.add(bot);
                        else seats.add(opps[oi++]);
                    }
                    if (playRound(seats, r, rng) == bot) wins++;
                }
                EvalResult res = new EvalResult(cfg.rounds, wins, n);
                log.println(String.format("D=%d n=%d opp=%-9s Sphinx(level%d) %s",
                        cfg.D, n, opp, cfg.botLevel, res));
            }
        }
    }

    private EvalAgent[][] buildAgents(String opponent, int n) {
        EvalAgent bot = new SphinxAgent("bot", new Random(cfg.seed ^ 0xB0B), cfg.botLevel,
                blueprint, 100);
        EvalAgent[] opps = new EvalAgent[n - 1];
        for (int i = 0; i < opps.length; i++) {
            String id = "opp" + i;
            opps[i] = switch (opponent) {
                case "random" -> new RandomAgent(id, new Random(rng.nextLong()));
                case "honest" -> new HonestAgent(id, new Random(rng.nextLong()));
                case "threshold" -> new ThresholdAgent(id, new Random(rng.nextLong()), 0.5);
                case "bluffer" -> new HeavyBlufferAgent(id, new Random(rng.nextLong()));
                case "oldhard" -> new OldHardAgent(id, new Random(rng.nextLong()));
                case "level1" -> new SphinxAgent(id, new Random(rng.nextLong()), 1, null, 100);
                case "level2" -> new SphinxAgent(id, new Random(rng.nextLong()), 2, blueprint, 100);
                case "level3" -> new SphinxAgent(id, new Random(rng.nextLong()), 3, blueprint, 100);
                default -> throw new IllegalArgumentException("Unknown opponent " + opponent);
            };
        }
        return new EvalAgent[][] { { bot }, opps };
    }

    /**
     * Evaluate an explicit agent roster, rotating seats so seats.get(0) sits in
     * each seat equally often. Returns seats.get(0)'s round win rate.
     */
    public EvalResult evaluateSeats(List<EvalAgent> seats, long rounds, long seed) {
        int n = seats.size();
        EvalAgent target = seats.get(0);
        Random local = new Random(seed);
        long wins = 0;
        for (long r = 0; r < rounds; r++) {
            int targetSeat = (int) (r % n);
            List<EvalAgent> rotated = new ArrayList<>(n);
            int oi = 1;
            for (int s = 0; s < n; s++) {
                if (s == targetSeat) rotated.add(target);
                else rotated.add(seats.get(oi++));
            }
            if (playRound(rotated, r, local) == target) wins++;
        }
        return new EvalResult(rounds, wins, n);
    }

    private EvalAgent playRound(List<EvalAgent> seats, long roundIndex, Random localRng) {
        int n = seats.size();
        List<EvalAgent> active = new ArrayList<>(seats);
        int dealerSeat = (int) ((roundIndex / n) % n);
        while (active.size() > 1) {
            // Determine starter: dealer if active else next active after dealer's old index.
            EvalAgent dealer = seats.get(dealerSeat);
            int startPos = 0;
            int dealerIdx = active.indexOf(dealer);
            if (dealerIdx >= 0) {
                startPos = dealerIdx;
            } else {
                // next active after eliminated dealer seat in circular seat order
                for (int offset = 1; offset <= n; offset++) {
                    EvalAgent cand = seats.get((dealerSeat + offset) % n);
                    int idx = active.indexOf(cand);
                    if (idx >= 0) {
                        startPos = idx;
                        break;
                    }
                }
            }
            // Roll fresh hands for active players.
            int m = active.size();
            int[] hands = new int[m];
            for (int i = 0; i < m; i++) hands[i] = space.rollHistogram(localRng);
            List<String> activeIds = new ArrayList<>(m);
            for (EvalAgent a : active) activeIds.add(a.id());
            for (int i = 0; i < m; i++) {
                active.get(i).onDealStart(space, m, i, hands[i], activeIds);
            }
            int curQ = 0;
            int curF = 0;
            int bidderPos = -1;
            int turn = startPos;
            List<RevealRaise> raises = new ArrayList<>();
            int guard = 0;
            while (++guard < 5000) {
                EvalAgent actor = active.get(turn);
                BotAction action = actor.act(turn, curQ, curF, turn);
                if (action.type() == BotAction.Type.DOUBT) {
                    int actual = actualCount(hands, curF);
                    int loserPos = actual >= curQ ? turn : bidderPos;
                    notifyReveal(active, hands, raises, activeIds, actor.id(), turn, true, false);
                    EvalAgent loser = active.remove(loserPos);
                    if (active.size() == 1) {
                        return active.get(0);
                    }
                    // dealer stays same object index in seats; loop recalculates starter
                    break;
                } else if (action.type() == BotAction.Type.SPOT) {
                    int actual = actualCount(hands, curF);
                    notifyReveal(active, hands, raises, activeIds, actor.id(), turn, false, true);
                    if (actual == curQ) {
                        // Correct spot-on: new deal with same survivors, dealer/start same.
                        // Emit reveal, then start fresh deal with same active list.
                        break;
                    } else {
                        EvalAgent loser = active.remove(turn);
                        if (active.size() == 1) return active.get(0);
                        break;
                    }
                } else {
                    int q = action.quantity();
                    int f = action.face();
                    int total = m * space.D;
                    if (q < 1 || q > total || f < 1 || f > 6
                            || (curQ > 0 && !ClassicRules.isLegalRaise(curQ, curF, q, f, total))) {
                        // Defensive fallback: treat invalid action as a doubt.
                        int actual = curQ > 0 ? actualCount(hands, curF) : 0;
                        int loserPos = curQ > 0 ? (actual >= curQ ? turn : bidderPos) : turn;
                        notifyReveal(active, hands, raises, activeIds, actor.id(), turn, true, false);
                        active.remove(loserPos);
                        if (active.size() == 1) return active.get(0);
                        break;
                    }
                    curQ = q;
                    curF = f;
                    bidderPos = turn;
                    raises.add(new RevealRaise(turn, q, f));
                    for (int i = 0; i < m; i++) {
                        active.get(i).onBid(turn, activeIds.get(turn), q, f);
                    }
                    turn = (turn + 1) % m;
                }
            }
        }
        return active.get(0);
    }

    private static void notifyReveal(List<EvalAgent> active, int[] hands, List<RevealRaise> raises,
                                     List<String> activeIds, String actorId, int actorPos,
                                     boolean doubt, boolean spot) {
        RevealInfo info = new RevealInfo(hands.clone(), new ArrayList<>(activeIds),
                new ArrayList<>(raises), actorId, actorPos, doubt, spot);
        for (EvalAgent a : active) a.onReveal(info);
    }

    private int actualCount(int[] hands, int face) {
        int sum = 0;
        for (int h : hands) sum += space.countClassic(h, face);
        return sum;
    }
}
