package com.example.backend.service;

import com.example.backend.model.Bid;
import com.example.backend.model.BidType;
import com.example.backend.model.Game;
import com.example.backend.model.GameMode;
import com.example.backend.model.GameRules;
import com.example.backend.model.Player;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;

import java.io.InputStream;
import java.math.BigInteger;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.ConcurrentHashMap;

/**
 * OefaBot — a port of the computer opponent from the standalone
 * "Dobbelen 3×3 tegen de computer" page ({@code Dobbelen-3x3-tegen-computer-adaptief.html}).
 *
 * <p>That opponent plays from a precomputed optimal strategy table for the
 * 2-player, 3-dice game: for every (role, own hand, bid mask) it stores a
 * probability distribution over actions. Role A is the player who moves at
 * even positions within a hand (the opener), role B the other seat; the mask
 * is the set of bid actions already made in the hand ({@code Σ 2^action});
 * the hand is one of the 56 sorted 3-dice combinations. Actions are encoded
 * {@code (quantity-1)*6 + (face-1)}, with {@code -2 = LIAR} (doubt) and
 * {@code -1 = SPOT ON}. The bot samples an action from the row's
 * distribution exactly like the original page does.</p>
 *
 * <p>Off-table states fall back to the original defaults: open {@code 1×5},
 * and doubt ({@code LIAR}) when facing a bid the table does not know.
 * Sampled bids are re-checked against this engine's (wider) raise rules, and
 * if a sampled bid no longer fits, the bot doubts instead.</p>
 *
 * <p>OefaBot is only eligible in Classic Dobbelen with 3 dice per player —
 * the configuration the strategy was solved for. Elsewhere the caller falls
 * back to another AI.</p>
 */
@Service
public class OefaBotService {

    public static final String AI_TYPE = "OEFA_BOT";
    private static final String RESOURCE = "/oefa-strategy.json";

    /** Action encodings from the original strategy table. */
    private static final int LIAR = -2;
    private static final int SPOT_ON = -1;

    private static final Map<String, Integer> HAND_INDICES = buildHandIndices();

    private static Map<String, Integer> buildHandIndices() {
        Map<String, Integer> indices = new HashMap<>();
        for (int first = 1; first <= 6; first++) {
            for (int second = first; second <= 6; second++) {
                for (int third = second; third <= 6; third++) {
                    indices.put(first + "," + second + "," + third, indices.size());
                }
            }
        }
        return Map.copyOf(indices);
    }

    private static class AIActionRecord {
        String gameId;
        int roundNumber;
        String currentPlayerId;
        long timestamp;

        AIActionRecord(String gameId, int roundNumber, String currentPlayerId, long timestamp) {
            this.gameId = gameId;
            this.roundNumber = roundNumber;
            this.currentPlayerId = currentPlayerId;
            this.timestamp = timestamp;
        }
    }

    public static class AIAction {
        private final String action; // "bid", "doubt", "spotOn"
        private Integer quantity;
        private Integer faceValue;
        private String summary;
        private List<String> details = List.of();

        public AIAction(String action) {
            this.action = action;
        }

        public AIAction(String action, int quantity, int faceValue) {
            this.action = action;
            this.quantity = quantity;
            this.faceValue = faceValue;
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

    private final Map<String, AIActionRecord> aiActionTracker = new ConcurrentHashMap<>();
    private final Map<String, Long> roundEndTimes = new ConcurrentHashMap<>();
    private Random random = new Random();

    /** policies[role] maps "handIndex/mask" -> distribution rows of [action, probability]. */
    private volatile List<Map<String, List<double[]>>> policies;
    private volatile List<List<double[]>> defaultOpening;
    private volatile List<List<double[]>> defaultAfterBid;
    private volatile boolean loadFailed;

    /** Test hook: deterministic sampling. */
    void setRandom(Random random) {
        this.random = random;
    }

    /** OefaBot only exists for 1v1 Classic Dobbelen with exactly 3 dice per player. */
    public static boolean isEligible(Game game) {
        return game != null
                && game.getGameMode() == GameMode.CLASSIC
                && game.getStartingDiceCount() == 3
                && game.getPlayers().size() == 2;
    }

    private void ensureLoaded() {
        if (policies != null || loadFailed) {
            return;
        }
        synchronized (this) {
            if (policies != null || loadFailed) {
                return;
            }
            try (InputStream in = OefaBotService.class.getResourceAsStream(RESOURCE)) {
                if (in == null) {
                    System.err.println("OefaBot: strategy resource " + RESOURCE + " not found");
                    loadFailed = true;
                    return;
                }
                JsonNode root = new ObjectMapper().readTree(in);
                List<Map<String, List<double[]>>> loadedPolicies = new ArrayList<>();
                List<List<double[]>> opening = new ArrayList<>();
                List<List<double[]>> afterBid = new ArrayList<>();
                for (JsonNode side : root.get("strategies")) {
                    Map<String, List<double[]>> byKey = new HashMap<>();
                    for (JsonNode row : side.get("policies")) {
                        // Row shape: [role, handIndex, mask, [[action, probability], ...]]
                        int hand = row.get(1).asInt();
                        String mask = row.get(2).asText();
                        byKey.put(hand + "/" + mask, parseDistribution(row.get(3)));
                    }
                    loadedPolicies.add(byKey);
                    JsonNode defaults = side.get("default_behavior");
                    opening.add(parseDistribution(defaults.get("opening")));
                    afterBid.add(parseDistribution(defaults.get("after_bid")));
                }
                defaultOpening = opening;
                defaultAfterBid = afterBid;
                policies = loadedPolicies;
                System.out.println("OefaBot: loaded strategy table ("
                        + loadedPolicies.get(0).size() + " + " + loadedPolicies.get(1).size() + " rows)");
            } catch (Exception e) {
                System.err.println("OefaBot: failed to load strategy table: " + e.getMessage());
                loadFailed = true;
            }
        }
    }

    private static List<double[]> parseDistribution(JsonNode node) {
        List<double[]> out = new ArrayList<>();
        if (node != null) {
            for (JsonNode entry : node) {
                out.add(new double[] { entry.get(0).asDouble(), entry.get(1).asDouble() });
            }
        }
        return out;
    }

    public boolean canAIAct(String gameId, int roundNumber, String currentPlayerId) {
        AIActionRecord last = aiActionTracker.get(currentPlayerId);
        if (last == null) {
            return true;
        }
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
        aiActionTracker.values().removeIf(r -> r.gameId.equals(gameId));
        roundEndTimes.remove(gameId);
    }

    /** No built-in delay either: OefaBot acts immediately, paced only by the selected delay. */
    public long getThinkingDelay(boolean isFirstTurn) {
        return 0;
    }

    /**
     * Choose an action the way the standalone page's computer would in the
     * equivalent state: same role (move parity in this hand), same sorted
     * 3-dice hand index, same bid mask, sampled from the same distribution.
     */
    public AIAction generateAction(Game game, Player bot) {
        ensureLoaded();

        List<Integer> myDice = bot.getDice() != null ? new ArrayList<>(bot.getDice()) : List.of();
        List<Bid> history = game.getCurrentHandBidHistory() != null
                ? game.getCurrentHandBidHistory() : List.of();

        // Moves already made in this hand are the RAISE bids (calls end a hand).
        List<Bid> raises = new ArrayList<>();
        BigInteger mask = BigInteger.ZERO;
        for (Bid bid : history) {
            if (bid.getType() == BidType.RAISE) {
                raises.add(bid);
                mask = mask.add(BigInteger.ONE.shiftLeft(encode(bid.getQuantity(), bid.getFaceValue())));
            }
        }
        int role = raises.size() % 2;

        boolean explain = !game.isSimulate();
        List<String> details = new ArrayList<>();
        List<Integer> sortedDice = new ArrayList<>(myDice);
        Collections.sort(sortedDice);
        int handIndex = -1;
        if (sortedDice.size() == 3) {
            Integer idx = HAND_INDICES.get(sortedDice.get(0) + "," + sortedDice.get(1) + "," + sortedDice.get(2));
            if (idx != null) handIndex = idx;
        }
        if (explain) details.add(String.format("OefaBot lookup: own dice=%s (sorted %s), role=%s (move #%d in hand), handIndex=%d, bid mask=%s.",
                myDice, sortedDice, role == 0 ? "A/opener" : "B/responder", raises.size() + 1, handIndex, mask));
        if (explain) details.add(String.format("Context: current bid=%s, total dice=%d, history entries=%d.",
                game.getCurrentBid() == null ? "none" : game.getCurrentBid().getQuantity() + "×" + game.getCurrentBid().getFaceValue(),
                Math.max(1, game.totalActiveDiceCount()), history.size()));

        List<double[]> row = null;
        String rowSource = "table row";
        if (policies != null && myDice.size() == 3 && handIndex >= 0) {
            row = policies.get(role).get(handIndex + "/" + mask);
            if (row == null || row.isEmpty()) {
                rowSource = "default behavior";
            }
        } else {
            rowSource = policies == null ? "hardcoded fallback" : "default behavior";
        }
        if (row == null || row.isEmpty()) {
            if (defaultOpening != null) {
                row = (mask.signum() == 0 ? defaultOpening.get(role) : defaultAfterBid.get(role));
                if (!"hardcoded fallback".equals(rowSource)) rowSource = "default " + (mask.signum() == 0 ? "opening" : "after-bid");
            } else {
                // Strategy table failed to load: original defaults, hardcoded.
                row = List.of(mask.signum() == 0 ? new double[] { 4, 1.0 } : new double[] { LIAR, 1.0 });
                rowSource = "hardcoded fallback";
            }
        }

        Bid currentBid = game.getCurrentBid();
        int totalDice = Math.max(1, game.totalActiveDiceCount());

        // Sample from the row, restricted to actions legal in this engine:
        // opponent lines our wider rules allow (e.g. jumps of more than the
        // original +6 positions) can leave table actions stranded below the
        // current bid, so illegals are skipped during the draw.
        List<double[]> legal = new ArrayList<>();
        int droppedIllegal = 0;
        for (double[] entry : row) {
            int action = (int) entry[0];
            if (isLegal(action, currentBid, totalDice)) {
                legal.add(entry);
            } else {
                droppedIllegal++;
            }
        }
        if (explain) details.add(String.format("Strategy distribution source=%s, row options=%d, legal=%d, dropped illegal=%d.",
                rowSource, row.size(), legal.size(), droppedIllegal));
        if (legal.isEmpty()) {
            // Nothing from the table fits anymore: doubt a standing bid, else
            // open low on our best face.
            if (currentBid != null) {
                if (explain) details.add("No table action was legal anymore, so the off-table fallback is DOUBT the standing bid.");
                String summary = "OefaBot: DOUBT — no legal table action remained";
                return new AIAction("doubt", null, null, summary, details);
            }
            int face = bestFace(myDice);
            if (explain) details.add("No table action was legal and there is no bid, so the off-table fallback opens 1×" + face + " on its best face.");
            String summary = "OefaBot: BID 1×" + face + " — off-table opening fallback";
            return new AIAction("bid", 1, face, summary, details);
        }

        double mass = 0;
        for (double[] entry : legal) mass += entry[1];
        if (explain) details.add("Legal action probabilities from the optimal strategy table:");
        for (int i = 0; i < legal.size() && i < 20; i++) {
            double[] entry = legal.get(i);
            double pct = mass > 0 ? entry[1] / mass * 100 : 0;
            if (explain) details.add(String.format("  %s — %.1f%% (weight %.4f)",
                    actionLabel((int) entry[0]), pct, entry[1]));
        }
        if (explain && legal.size() > 20) details.add("  … " + (legal.size() - 20) + " more legal actions");

        double roll = random.nextDouble() * mass;
        double cursor = roll;
        int chosen = (int) legal.get(legal.size() - 1)[0];
        for (double[] entry : legal) {
            cursor -= entry[1];
            if (cursor < 0) {
                chosen = (int) entry[0];
                break;
            }
        }
        double chosenWeight = 0;
        for (double[] entry : legal) {
            if ((int) entry[0] == chosen) { chosenWeight = entry[1]; break; }
        }
        if (explain) details.add(String.format("Sampled from the distribution: roll %.4f / mass %.4f → chose %s (%.1f%% probability).",
                roll, mass, actionLabel(chosen), mass > 0 ? chosenWeight / mass * 100 : 0));

        String summary = String.format("OefaBot: %s — optimal table (%s, role %s)", actionLabel(chosen),
                rowSource, role == 0 ? "A" : "B");
        if (chosen == LIAR) {
            return new AIAction("doubt", null, null, summary, details);
        }
        if (chosen == SPOT_ON) {
            return new AIAction("spotOn", null, null, summary, details);
        }
        int quantity = chosen / 6 + 1;
        int face = chosen % 6 + 1;
        return new AIAction("bid", quantity, face, summary, details);
    }

    private static String actionLabel(int action) {
        if (action == LIAR) return "DOUBT";
        if (action == SPOT_ON) return "SPOT ON";
        int quantity = action / 6 + 1;
        int face = action % 6 + 1;
        return "BID " + quantity + "×" + face;
    }

    static int encode(int quantity, int faceValue) {
        return (quantity - 1) * 6 + (faceValue - 1);
    }

    private boolean isLegal(int action, Bid currentBid, int totalDice) {
        if (action == LIAR || action == SPOT_ON) {
            return currentBid != null;
        }
        int quantity = action / 6 + 1;
        int face = action % 6 + 1;
        if (quantity < 1 || face < 1 || face > 6 || quantity > totalDice) {
            return false;
        }
        if (currentBid == null) {
            // Our engine allows any opening bid; the table only ever offers
            // its openings here anyway.
            return true;
        }
        return GameRules.isBidValid(new Bid(null, quantity, face, BidType.RAISE), currentBid);
    }

    private int bestFace(List<Integer> dice) {
        int[] counts = new int[7];
        for (int die : dice) {
            if (die >= 1 && die <= 6) counts[die]++;
        }
        int best = 5;
        int bestCount = -1;
        for (int face = 1; face <= 6; face++) {
            if (counts[face] > bestCount) {
                bestCount = counts[face];
                best = face;
            }
        }
        return best;
    }
}
