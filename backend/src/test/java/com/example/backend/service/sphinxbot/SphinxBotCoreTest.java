package com.example.backend.service.sphinxbot;

import com.example.backend.model.Bid;
import com.example.backend.model.BidType;
import com.example.backend.model.Game;
import com.example.backend.model.GameMode;
import com.example.backend.model.Player;
import com.example.backend.service.SphinxBotService;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;

import static org.junit.jupiter.api.Assertions.*;

class SphinxBotCoreTest {

    @Test
    void histogramSpaceSizesAndPrioreSums() {
        int[] expected = { 56, 126, 252, 462 };
        for (int D = 3; D <= 6; D++) {
            HistogramSpace space = HistogramSpace.of(D);
            assertEquals(expected[D - 3], space.H, "H for D=" + D);
            double sum = 0;
            for (int h = 0; h < space.H; h++) {
                int total = 0;
                for (int f = 0; f < 6; f++) total += space.countsRef(h)[f];
                assertEquals(D, total);
                sum += space.prior(h);
                assertTrue(space.prior(h) > 0);
            }
            assertEquals(1.0, sum, 1e-12, "prior sum D=" + D);
        }
    }

    @Test
    void wildOneProbabilityTests() {
        // One die per player, wild ones, non-one face f: P(match)=2/6=1/3.
        HistogramSpace space = HistogramSpace.of(1);
        Beliefs one = new Beliefs(space, 1, true);
        double[] m = one.marginal(0, 2);
        assertEquals(2.0 / 3.0, m[0], 1e-12);
        assertEquals(1.0 / 3.0, m[1], 1e-12);

        // U=1, need 1 -> 1/3.
        assertEquals(1.0 / 3.0, Beliefs.atLeast(Beliefs.tail(m), 1), 1e-12);
        // U=2, need 1 -> 1 - (2/3)^2 = 5/9 = .555...
        double[] two = Beliefs.convolve(m, m);
        assertEquals(5.0 / 9.0, Beliefs.atLeast(Beliefs.tail(two), 1), 1e-12);
        // U=5, PE(need 1) = C(5,1)(1/3)(2/3)^4 = 80/243.
        double[] five = Beliefs.delta0();
        for (int i = 0; i < 5; i++) five = Beliefs.convolve(five, m);
        assertEquals(80.0 / 243.0, Beliefs.exact(five, 1), 1e-12);
    }

    @Test
    void ptIsOneWhenBidWithinOwnMatches() {
        int D = 3;
        int n = 2;
        Beliefs beliefs = new Beliefs(D, n, false);
        int[] own = { 0, 2, 0, 0, 0, 0 }; // two 2s
        DecisionSupport ds = new DecisionSupport(HistogramSpace.of(D), n, 0, 1, own, beliefs,
                1, 2, new BotConfig(), 0.5, 0.08);
        assertEquals(1.0, ds.pt(1, 2), 1e-12);
        assertEquals(1.0, ds.pt(2, 2), 1e-12);
    }

    @Test
    void beliefWeightsAndMarginalsSumToOneAfterUpdates() {
        int D = 5;
        int n = 3;
        Beliefs beliefs = new Beliefs(D, n, false);
        double[] prior = beliefs.weightsRef(1);
        double sum = 0;
        for (double v : prior) sum += v;
        assertEquals(1.0, sum, 1e-12);

        beliefs.observeBid(1, 3, 4, 0.3, 0.8);
        double[] w = beliefs.weightsRef(1);
        sum = 0;
        for (double v : w) sum += v;
        assertEquals(1.0, sum, 1e-12);

        for (int f = 1; f <= 6; f++) {
            double ms = 0;
            for (double v : beliefs.marginal(1, f)) ms += v;
            assertEquals(1.0, ms, 1e-12);
        }
        // Two bids update should remain normalized.
        beliefs.observeBid(1, 3, 4, 0.3, 0.8);
        sum = 0;
        for (double v : beliefs.weightsRef(1)) sum += v;
        assertEquals(1.0, sum, 1e-12);
    }

    @Test
    void dealModeDZeroSpotExcludedDoubtIffPtBelowOneOverN() {
        // n=2, D=4, own [6,6,5,4].
        int D = 4;
        int n = 2;
        int[] ownCounts = { 0, 0, 0, 1, 1, 2 }; // 4,5,6,6
        BotConfig cfg = new BotConfig();
        cfg.allowSpot = false;
        cfg.roundMode = false; // Classic / DEAL

        // High PT case: bid 2 of 6s, own holds one 6, U=4 -> PT = 1-(5/6)^4 = .5177 > 1/2.
        DecisionSupport high = new DecisionSupport(HistogramSpace.of(D), n, 0, 1, ownCounts,
                new Beliefs(D, n, false), 2, 6, cfg, 1.0 / n, 0.08);
        assertTrue(high.pt(2, 6) > 0.5);
        high.setNextDoubtProbabilityForTest(0.0);
        assertEquals(BotAction.Type.BID, LevelOneBot.choose(high).type());

        // Low PT case: bid 4 of 6s, own holds two 6s, U=4 -> need 2 -> .1319 < 1/2.
        int[] ownCountsLow = { 0, 0, 0, 1, 1, 2 }; // 4,5,6,6 -> two 6s
        DecisionSupport low = new DecisionSupport(HistogramSpace.of(D), n, 0, 1, ownCountsLow,
                new Beliefs(D, n, false), 4, 6, cfg, 1.0 / n, 0.08);
        assertTrue(low.pt(4, 6) < 0.5);
        low.setNextDoubtProbabilityForTest(0.0);
        assertEquals(BotAction.Type.DOUBT, LevelOneBot.choose(low).type());
    }

    @Test
    void masksNoDoubtAndImpossibleBids() {
        int D = 3;
        int n = 2;
        int[] own = { 0, 0, 2, 0, 0, 0 }; // two 3s
        BotConfig cfg = new BotConfig();
        Beliefs beliefs = new Beliefs(D, n, false);
        // Current bid 1 of 3s is already held -> doubt must be masked.
        DecisionSupport ds = new DecisionSupport(HistogramSpace.of(D), n, 0, 1, own, beliefs,
                1, 3, cfg, 0.5, 0.08);
        assertFalse(ds.maskedLegalActions().stream().anyMatch(a -> a.type() == BotAction.Type.DOUBT));
        for (BotAction a : ds.maskedLegalActions()) {
            if (a.isBid()) {
                assertTrue(a.quantity() <= ds.maxPossible(a.face()));
            }
        }
    }

    @Test
    void blueprintMappingDropsDuplicatesAndUsesOpeningSpec() {
        int D = 5;
        int n = 3;
        int[] own = { 1, 0, 0, 0, 0, 0 }; // one 1
        DecisionSupport ds = new DecisionSupport(HistogramSpace.of(D), n, 0, 1, own,
                new Beliefs(D, n, false), 0, 0, new BotConfig(), 1.0 / n, 0.08);
        AbstractActionMapper.MappedDecision md = AbstractActionMapper.map(ds);
        assertTrue(md.opening());
        assertTrue(md.key() < AbstractActionMapper.OPENING_KEYS);
        // Opening has only the 4 mapped slots (LOW/MID/HIGH/BLUFF), duplicates removed.
        List<Integer> valid = md.validSlots();
        assertTrue(valid.size() >= 1 && valid.size() <= 4);
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (int slot : valid) {
            assertTrue(seen.add(md.actions()[slot].toString()), "duplicate concrete action");
        }
    }

    @Test
    void botDoesNotReadHiddenOpponentDice() {
        // Same public state and own dice, different hidden opponent dice -> same deterministic action.
        BotAction a = actionWithHiddenDice(List.of(2, 2, 2));
        BotAction b = actionWithHiddenDice(List.of(6, 6, 6));
        assertEquals(a, b);

        Game a2 = actionGameWithHiddenDice(List.of(2, 2, 2));
        Game b2 = actionGameWithHiddenDice(List.of(6, 6, 6));
        // Ensure the opponent's hidden hands really differ.
        assertNotEquals(new ArrayList<>(a2.getPlayers().get(1).getDice()),
                new ArrayList<>(b2.getPlayers().get(1).getDice()));
    }

    private BotAction actionWithHiddenDice(List<Integer> opponentDice) {
        Game game = actionGameWithHiddenDice(opponentDice);
        SphinxBotService service = new SphinxBotService();
        service.config().level = 1;
        service.setRandom(new Random(1));
        SphinxBotService.AIAction action = service.generateAction(game, game.getPlayers().get(0));
        return switch (action.getAction()) {
            case "bid" -> BotAction.bid(action.getQuantity(), action.getFaceValue());
            case "doubt" -> BotAction.doubt();
            default -> BotAction.spot();
        };
    }

    private Game actionGameWithHiddenDice(List<Integer> opponentDice) {
        Player bot = new Player("SphinxBot", "blue", SphinxBotService.AI_TYPE);
        Player opp = new Player("Alice", "red");
        Game game = new Game(List.of(bot, opp));
        game.setGameMode(GameMode.CLASSIC);
        game.setStartingDiceCount(3);
        game.setCurrentPlayerIndex(0);
        bot.setDice(new ArrayList<>(List.of(1, 2, 4)));
        opp.setDice(new ArrayList<>(opponentDice));
        Bid opening = new Bid(opp.getId(), 2, 5, BidType.RAISE);
        game.setCurrentBid(opening);
        game.addBidToCurrentHand(opening);
        return game;
    }
}
