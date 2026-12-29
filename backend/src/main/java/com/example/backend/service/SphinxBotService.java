package com.example.backend.service;

import com.example.backend.model.Bid;
import com.example.backend.model.BidType;
import com.example.backend.model.Game;
import com.example.backend.model.GameMode;
import com.example.backend.model.Player;
import com.example.backend.service.sphinxbot.Beliefs;
import com.example.backend.service.sphinxbot.BlueprintBot;
import com.example.backend.service.sphinxbot.BlueprintTable;
import com.example.backend.service.sphinxbot.BotAction;
import com.example.backend.service.sphinxbot.BotConfig;
import com.example.backend.service.sphinxbot.DecisionSupport;
import com.example.backend.service.sphinxbot.HistogramSpace;
import com.example.backend.service.sphinxbot.LevelOneBot;
import com.example.backend.service.sphinxbot.OpponentModel;
import org.springframework.stereotype.Service;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * SphinxBot — a seedable, public-information-only Classic Dobbelen bot.
 *
 * <p>Supports D = 3..6 with one blueprint/deployment per dice count and adapts
 * to opponent count through the blueprint state key and per-opponent model.
 * Reads only the bot's own dice plus public bids/reveals; never reads hidden
 * opponent dice.</p>
 */
@Service
public class SphinxBotService {

    public static final String AI_TYPE = "SPHINX_BOT";
    public static final String NAME = "SphinxBot";
    public static final int MIN_D = 3;
    public static final int MAX_D = 6;
    public static final int NMAX_TRAINING = 4;

    public static class AIAction {
        private final String action;
        private final Integer quantity;
        private final Integer faceValue;
        private final String summary;
        private final List<String> details;

        public AIAction(String action) {
            this(action, null, null, null, null);
        }

        public AIAction(String action, int quantity, int faceValue) {
            this(action, Integer.valueOf(quantity), Integer.valueOf(faceValue), null, null);
        }

        public AIAction(String action, Integer quantity, Integer faceValue,
                        String summary, List<String> details) {
            this.action = action;
            this.quantity = quantity;
            this.faceValue = faceValue;
            this.summary = summary;
            this.details = details != null ? List.copyOf(details) : List.of();
        }

        public String getAction() { return action; }
        public Integer getQuantity() { return quantity; }
        public Integer getFaceValue() { return faceValue; }
        public String getSummary() { return summary; }
        public List<String> getDetails() { return details; }
    }

    private static class AIActionRecord {
        final String gameId;
        final int roundNumber;
        final String currentPlayerId;
        final long timestamp;

        AIActionRecord(String gameId, int roundNumber, String currentPlayerId, long timestamp) {
            this.gameId = gameId;
            this.roundNumber = roundNumber;
            this.currentPlayerId = currentPlayerId;
            this.timestamp = timestamp;
        }
    }

    private static final class GameTracker {
        final OpponentModel model = new OpponentModel();
        int lastLearnedHandSequence = Integer.MIN_VALUE;
    }

    private final Map<String, GameTracker> trackers = new ConcurrentHashMap<>();
    private final Map<String, AIActionRecord> aiActionTracker = new ConcurrentHashMap<>();
    private final Map<String, Long> roundEndTimes = new ConcurrentHashMap<>();
    private final Map<Integer, BlueprintTable> blueprintByD = new ConcurrentHashMap<>();
    private final Set<Integer> blueprintLoadAttempted = ConcurrentHashMap.newKeySet();

    private final BotConfig config = new BotConfig();
    private Random random = new Random();

    /** Test / training hook: deterministic sampling. */
    public void setRandom(Random random) {
        this.random = random;
    }

    public BotConfig config() {
        return config;
    }

    public void setBlueprintTable(int D, BlueprintTable table) {
        if (table == null) {
            blueprintByD.remove(D);
        } else {
            blueprintByD.put(D, table);
        }
        blueprintLoadAttempted.add(D);
    }

    public static boolean isEligible(Game game) {
        return game != null
                && game.getGameMode() == GameMode.CLASSIC
                && game.getStartingDiceCount() >= MIN_D
                && game.getStartingDiceCount() <= MAX_D;
    }

    private BlueprintTable blueprintFor(int D) {
        if (!blueprintLoadAttempted.add(D)) {
            return blueprintByD.get(D);
        }
        String resource = "/sphinxbot/blueprint-d" + D + ".bin";
        try (InputStream in = SphinxBotService.class.getResourceAsStream(resource)) {
            if (in == null) {
                System.out.println("SphinxBot: no blueprint resource " + resource + " (using level 1 until trained)");
                return null;
            }
            BlueprintTable table = BlueprintTable.load(in);
            blueprintByD.put(D, table);
            System.out.println("SphinxBot: loaded blueprint " + resource + " (" + table.totalVisits() + " visits)");
            return table;
        } catch (Exception e) {
            System.err.println("SphinxBot: failed to load " + resource + ": " + e.getMessage());
            return null;
        }
    }

    public boolean canAIAct(String gameId, int roundNumber, String currentPlayerId) {
        AIActionRecord last = aiActionTracker.get(currentPlayerId);
        if (last == null) return true;
        if (!last.gameId.equals(gameId) || last.roundNumber != roundNumber
                || !last.currentPlayerId.equals(currentPlayerId)) {
            return true;
        }
        return System.currentTimeMillis() - last.timestamp > 1000;
    }

    public void markAIAction(String gameId, int roundNumber, String currentPlayerId) {
        aiActionTracker.put(currentPlayerId,
                new AIActionRecord(gameId, roundNumber, currentPlayerId, System.currentTimeMillis()));
    }

    public boolean canActAfterRoundEnd(String gameId, boolean showAllDice) {
        if (!showAllDice) {
            roundEndTimes.remove(gameId);
            return true;
        }
        Long endTime = roundEndTimes.get(gameId);
        if (endTime == null) {
            roundEndTimes.put(gameId, System.currentTimeMillis());
            return false;
        }
        return System.currentTimeMillis() - endTime >= 8000;
    }

    public void clearGame(String gameId) {
        trackers.remove(gameId);
        aiActionTracker.values().removeIf(r -> r.gameId.equals(gameId));
        roundEndTimes.remove(gameId);
    }

    /** No built-in delay: SphinxBot acts immediately, paced only by the game's delay setting. */
    public long getThinkingDelay(boolean isFirstTurn) {
        return 0;
    }

    private GameTracker tracker(String gameId) {
        return trackers.computeIfAbsent(gameId, k -> new GameTracker());
    }

    /** Choose an action for the bot from its own dice + public game history only. */
    public AIAction generateAction(Game game, Player bot) {
        if (!isEligible(game)) {
            // Defensive fallback; GameService normally routes ineligible games to Hard AI.
            return new AIAction("doubt");
        }
        int D = game.getStartingDiceCount();
        HistogramSpace space = HistogramSpace.of(D);
        GameTracker tracker = tracker(game.getId());
        OpponentModel model = tracker.model;

        List<Player> active = game.getActivePlayers();
        int n = active.size();
        if (n < 2) {
            return new AIAction("doubt");
        }
        int me = -1;
        for (int i = 0; i < n; i++) {
            if (active.get(i).getId().equals(bot.getId())) {
                me = i;
                break;
            }
        }
        if (me < 0) {
            return new AIAction("doubt");
        }
        int nx = (me + 1) % n;
        String nxId = active.get(nx).getId();

        Beliefs beliefs = new Beliefs(space, n, false);
        Map<String, Integer> idToIndex = new HashMap<>();
        for (int i = 0; i < n; i++) idToIndex.put(active.get(i).getId(), i);

        List<Bid> history = game.getCurrentHandBidHistory() != null
                ? game.getCurrentHandBidHistory() : List.of();
        Bid lastRaise = null;
        for (Bid bid : history) {
            if (bid.getType() != BidType.RAISE) continue;
            Integer idx = idToIndex.get(bid.getPlayerId());
            if (idx == null) continue;
            applyPublicBid(beliefs, idx, bid.getPlayerId(), bid.getQuantity(), bid.getFaceValue(),
                    model, config.level);
            lastRaise = bid;
        }
        Bid cb = game.getCurrentBid();
        if (cb != null) {
            boolean already = lastRaise != null
                    && lastRaise.getQuantity() == cb.getQuantity()
                    && lastRaise.getFaceValue() == cb.getFaceValue()
                    && java.util.Objects.equals(lastRaise.getPlayerId(), cb.getPlayerId());
            if (!already) {
                Integer idx = idToIndex.get(cb.getPlayerId());
                if (idx != null) {
                    applyPublicBid(beliefs, idx, cb.getPlayerId(), cb.getQuantity(), cb.getFaceValue(),
                            model, config.level);
                }
            }
        }

        int[] ownCounts = new int[6];
        List<Integer> ownDice = bot.getDice();
        if (ownDice != null) {
            for (Integer d : ownDice) {
                if (d != null && d >= 1 && d <= 6) ownCounts[d - 1]++;
            }
        }

        double tau = config.level == 2 ? 1.0 / n : model.tau(nxId, n);
        double s = config.level == 2 ? BotConfigDefaults.S : model.s(nxId);

        int curQ = cb != null ? cb.getQuantity() : 0;
        int curF = cb != null ? cb.getFaceValue() : 0;
        DecisionSupport ds = new DecisionSupport(space, n, me, nx, ownCounts, beliefs,
                curQ, curF, config, tau, s);

        BotAction chosen;
        BlueprintBot.ChoiceResult choice = null;
        if (config.level <= 1) {
            chosen = LevelOneBot.choose(ds);
        } else {
            BlueprintTable table = blueprintFor(D);
            long k = model.observedDecisions(nxId);
            choice = BlueprintBot.chooseWithDetails(ds, table, config.blueprintMinVisits,
                    config.level, (int) Math.min(Integer.MAX_VALUE, k), random);
            chosen = choice.action();
        }

        List<String> details = new ArrayList<>();
        if (game.isSimulate()) {
            String summary = String.format("SphinxBot: %s — %s", actionText(chosen),
                    choice != null ? choice.method() : "Level-1 EV");
            return switch (chosen.type()) {
                case BID -> new AIAction("bid", chosen.quantity(), chosen.face(), summary, details);
                case DOUBT -> new AIAction("doubt", null, null, summary, details);
                case SPOT -> new AIAction("spotOn", null, null, summary, details);
            };
        }
        int[] ownCountsList = new int[6];
        for (int i = 0; i < 6; i++) ownCountsList[i] = ownCounts[i];
        details.add(String.format("Own dice=%s | counts (1..6)=%s | D=%d dice/player | active players=%d | unknown dice=%d.",
                ownDice, java.util.Arrays.toString(ownCountsList), D, n, ds.U));
        details.add(String.format("Current bid=%s | level=%d | opponent model: tau=%.4f, s=%.4f | next player=%s.",
                cb == null ? "none (opening)" : curQ + "×" + curF, config.level, tau, s, nxId));
        if (cb == null) {
            details.add(String.format("Exact belief probabilities: opening state — best own face has %d matching dice.",
                    ds.ownEffective(bestFaceForCounts(ownCounts))));
            details.add(String.format("Blueprint opening slots are Low/Mid/High on best face and Bluff on weakest non-one face (E = own %d + unknown %d/6 = %.2f).",
                    ds.ownEffective(bestFaceForCounts(ownCounts)), ds.U,
                    ds.ownEffective(bestFaceForCounts(ownCounts)) + ds.U / 6.0));
        } else {
            double pt = ds.pt(curQ, curF);
            double pe = ds.pe(curQ, curF);
            details.add(String.format("Exact belief probabilities: P(current bid true)=%.1f%% | P(exactly true)=%.1f%% | own matching dice=%d | impossible-bid cap=%d.",
                    pt * 100, pe * 100, ds.ownEffective(curF), ds.maxPossible(curF)));
        }
        if (choice != null) {
            details.add(String.format("Blueprint lookup: key=%d (%s), visits=%d (minimum %d) → %s.",
                    choice.key(), choice.mapped() != null && choice.mapped().opening() ? "opening" : "non-opening",
                    choice.visits(), choice.minVisits(), choice.method()));
            if (choice.kappa() > 0) {
                details.add(String.format("Level-3 mixing: kappa=%.3f (%.1f%% EV softmax / %.1f%% blueprint).",
                        choice.kappa(), choice.kappa() * 100, (1 - choice.kappa()) * 100));
            }
            boolean hasPolicy = false;
            for (double p : choice.probabilities()) if (p > 0) hasPolicy = true;
            if (hasPolicy && choice.mapped() != null) {
                boolean opening = choice.mapped().opening();
                details.add("Blueprint action distribution:");
                for (int slot : choice.validSlots()) {
                    BotAction a = choice.mapped().actions()[slot];
                    double p = choice.probabilities()[slot];
                    if (a == null) continue;
                    details.add(String.format("  %s [%s] — %.1f%%",
                            BlueprintBot.slotName(slot, opening), actionText(a), p * 100));
                }
            } else {
                details.add("Blueprint was not used; the Level-1 EV calculation ranked the masked legal actions directly.");
            }
        } else {
            details.add("Level-1 EV mode: comparing masked legal actions by exact expected value (no blueprint table).");
        }
        List<DecisionSupport.ScoredAction> scored = new ArrayList<>(ds.scoredActions());
        scored.sort((a, b) -> Double.compare(b.value(), a.value()));
        details.add("Top Level-1 EV candidates:");
        for (int i = 0; i < Math.min(8, scored.size()); i++) {
            DecisionSupport.ScoredAction a = scored.get(i);
            details.add(String.format("  %s — EV %.4f", actionText(a.action()), a.value()));
        }
        String summary = String.format("SphinxBot: %s — %s", actionText(chosen),
                choice != null ? choice.method() : "Level-1 EV");
        return switch (chosen.type()) {
            case BID -> new AIAction("bid", chosen.quantity(), chosen.face(), summary, details);
            case DOUBT -> new AIAction("doubt", null, null, summary, details);
            case SPOT -> new AIAction("spotOn", null, null, summary, details);
        };
    }

    private static String actionText(BotAction a) {
        return switch (a.type()) {
            case BID -> "BID " + a.quantity() + "×" + a.face();
            case DOUBT -> "DOUBT";
            case SPOT -> "SPOT ON";
        };
    }

    private static int bestFaceForCounts(int[] counts) {
        int best = 1;
        for (int f = 2; f <= 6; f++) {
            if (counts[f - 1] > counts[best - 1]
                    || (counts[f - 1] == counts[best - 1] && f > best)) {
                best = f;
            }
        }
        return best;
    }

    private static final class BotConfigDefaults {
        static final double LAMBDA = OpponentModel.DEFAULT_LAMBDA;
        static final double BETA = OpponentModel.DEFAULT_BETA;
        static final double S = OpponentModel.DEFAULT_S;
    }

    private static void applyPublicBid(Beliefs beliefs, int idx, String playerId, int qty, int face,
                                       OpponentModel model, int level) {
        double lambda;
        double beta;
        if (level == 2) {
            lambda = BotConfigDefaults.LAMBDA;
            beta = BotConfigDefaults.BETA;
        } else {
            lambda = model.lambda(playerId);
            beta = model.beta(playerId);
        }
        beliefs.observeBid(idx, qty, face, lambda, beta);
    }

    /**
     * Learn from a public reveal. Called by GameService at the same point Hard AI
     * learns: previousRoundPlayers holds the revealed hands of all active players.
     */
    public void learnFromReveal(Game game) {
        if (!isEligible(game)) return;
        if (game.getPlayers().stream().noneMatch(p -> AI_TYPE.equals(p.getAiType()))) {
            return;
        }
        // Level 2 uses the blueprint with default belief parameters (no opponent model).
        if (config.level == 2) return;
        int seq = game.getHandSequence();
        GameTracker tracker = tracker(game.getId());
        if (tracker.lastLearnedHandSequence == seq) return;
        tracker.lastLearnedHandSequence = seq;

        List<Player> snapshot = game.getPreviousRoundPlayers();
        if (snapshot == null || snapshot.isEmpty()) {
            snapshot = game.getActivePlayers();
        }
        if (snapshot.size() < 2) return;
        int D = game.getStartingDiceCount();
        HistogramSpace space = HistogramSpace.of(D);
        int n = snapshot.size();
        Map<String, Integer> idToIndex = new HashMap<>();
        int[] histByIndex = new int[n];
        for (int i = 0; i < n; i++) {
            Player p = snapshot.get(i);
            idToIndex.put(p.getId(), i);
            if (p.getDice() == null || p.getDice().size() != D) return;
            int h = space.indexOfDice(p.getDice());
            if (h < 0) return;
            histByIndex[i] = h;
        }

        List<Bid> history = game.getCurrentHandBidHistory() != null
                ? game.getCurrentHandBidHistory() : List.of();

        // Lambda/beta: revealed hand likelihood given this player's bids.
        List<List<Integer>> bidFacesByPlayer = new ArrayList<>(n);
        for (int i = 0; i < n; i++) bidFacesByPlayer.add(new ArrayList<>());
        for (Bid bid : history) {
            if (bid.getType() != BidType.RAISE) continue;
            Integer idx = idToIndex.get(bid.getPlayerId());
            if (idx != null) bidFacesByPlayer.get(idx).add(bid.getFaceValue());
        }
        for (int i = 0; i < n; i++) {
            List<Integer> faces = bidFacesByPlayer.get(i);
            if (faces.isEmpty()) continue;
            int[] arr = new int[faces.size()];
            for (int k = 0; k < arr.length; k++) arr[k] = faces.get(k);
            tracker.model.recordRevealedHand(snapshot.get(i).getId(), space, false, arr, histByIndex[i]);
        }

        // Tau/s: replay public beliefs through the bid sequence and record each
        // raise/doubt decision against the actor's revealed hand.
        Beliefs beliefs = new Beliefs(space, n, false);
        int prevQ = 0;
        int prevF = 0;
        for (Bid bid : history) {
            if (bid.getType() != BidType.RAISE) continue;
            Integer idx = idToIndex.get(bid.getPlayerId());
            if (idx == null) continue;
            if (prevQ > 0) {
                double pH = actorBidTrueProbability(beliefs, space, idx, histByIndex[idx], prevQ, prevF);
                tracker.model.recordDoubtDecision(bid.getPlayerId(), pH, false);
            }
            applyPublicBid(beliefs, idx, bid.getPlayerId(), bid.getQuantity(), bid.getFaceValue(),
                    tracker.model, config.level);
            prevQ = bid.getQuantity();
            prevF = bid.getFaceValue();
        }
        if (game.getLastActionType() == BidType.DOUBT
                && game.getLastActionPlayerId() != null && prevQ > 0) {
            Integer actorIdx = idToIndex.get(game.getLastActionPlayerId());
            if (actorIdx != null) {
                double pH = actorBidTrueProbability(beliefs, space, actorIdx,
                        histByIndex[actorIdx], prevQ, prevF);
                tracker.model.recordDoubtDecision(game.getLastActionPlayerId(), pH, true);
            }
        }
    }

    private static double actorBidTrueProbability(Beliefs beliefs, HistogramSpace space,
                                                  int actorIdx, int actorHist, int bidQ, int bidFace) {
        double[] acc = Beliefs.delta0();
        for (int j = 0; j < beliefs.n; j++) {
            if (j == actorIdx) continue;
            acc = Beliefs.convolve(acc, beliefs.marginal(j, bidFace));
        }
        int actorCount = space.countClassic(actorHist, bidFace);
        return Beliefs.atLeast(Beliefs.tail(acc), bidQ - actorCount);
    }
}
