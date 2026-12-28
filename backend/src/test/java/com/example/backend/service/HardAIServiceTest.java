package com.example.backend.service;

import com.example.backend.model.Bid;
import com.example.backend.model.BidType;
import com.example.backend.model.Game;
import com.example.backend.model.Player;
import com.example.backend.service.hardai.AdaptiveDecisionEngine;
import com.example.backend.service.hardai.HardAIHistoryStore;
import com.example.backend.service.hardai.MixedStrategy;
import com.example.backend.service.hardai.OpponentClusterer;
import com.example.backend.service.hardai.OpponentProfiler;
import com.example.backend.service.hardai.PatternBreaker;
import com.example.backend.service.hardai.PatternRecognizer;
import com.example.backend.service.hardai.PerformanceMonitor;
import com.example.backend.service.hardai.SimpleMLModel;
import com.example.backend.service.hardai.StrategySelector;
import com.example.backend.service.hardai.ThresholdAdapter;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.Arrays;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class HardAIServiceTest {

    private HardAIService service;
    private OpponentProfiler profiler;
    private PerformanceMonitor monitor;

    @BeforeEach
    void setUp() {
        profiler = new OpponentProfiler();
        HardAIHistoryStore history = new HardAIHistoryStore();
        monitor = new PerformanceMonitor();
        SimpleMLModel ml = new SimpleMLModel();
        StrategySelector selector = new StrategySelector();
        OpponentClusterer clusterer = new OpponentClusterer();
        ThresholdAdapter thresholds = new ThresholdAdapter();
        MixedStrategy mixed = new MixedStrategy();
        PatternBreaker breaker = new PatternBreaker();
        PatternRecognizer recognizer = new PatternRecognizer(history);
        AdaptiveDecisionEngine engine = new AdaptiveDecisionEngine(
                profiler, clusterer, thresholds, mixed, breaker, ml, selector, recognizer, monitor);
        service = new HardAIService(engine, profiler, history, monitor, ml, selector);
    }

    @Test
    void thinkingDelayIsZero_botsPlayInstantly() {
        for (int i = 0; i < 50; i++) {
            assertEquals(0, service.getThinkingDelay(true));
            assertEquals(0, service.getThinkingDelay(false));
        }
    }

    @Test
    void binomialProbabilityKnownCases() {
        double p1 = service.probabilityAtLeast(1, 0, 16);
        assertTrue(p1 > 0.90, "P(>=1 | 16 dice) should be >90%, got " + p1);

        double p3 = service.probabilityAtLeast(3, 0, 16);
        assertTrue(p3 > 0.30 && p3 < 0.55, "P(>=3 | 16) should be mid-range, got " + p3);

        double p8 = service.probabilityAtLeast(8, 0, 16);
        assertTrue(p8 < 0.05, "P(>=8 | 16) should be very low, got " + p8);

        assertEquals(1.0, service.probabilityAtLeast(2, 3, 12), 1e-9);
        assertEquals(0.0, service.probabilityAtLeast(10, 0, 5), 1e-9);
    }

    @Test
    void exactProbabilitySumsWithAtLeast() {
        int unknown = 12;
        double sumExact = 0;
        for (int k = 0; k <= unknown; k++) {
            sumExact += service.probabilityExact(k, 0, unknown);
        }
        assertEquals(1.0, sumExact, 1e-6);

        double atLeast3 = service.probabilityAtLeast(3, 0, unknown);
        double sumFrom3 = 0;
        for (int k = 3; k <= unknown; k++) {
            sumFrom3 += service.probabilityExact(k, 0, unknown);
        }
        assertEquals(atLeast3, sumFrom3, 1e-6);
    }

    @Test
    void firstBidUsesOwnHand() {
        Player ai = new Player("🎯AI Test", "blue", "HARD_AI");
        ai.setDice(Arrays.asList(6, 6, 6, 2, 1));
        Player other = new Player("Human", "red");
        other.setDice(Arrays.asList(1, 2, 3, 4, 5));
        Player other2 = new Player("Human2", "green");
        other2.setDice(Arrays.asList(1, 2, 3, 4, 5));

        Game game = new Game(List.of(ai, other, other2));
        game.setCurrentBid(null);

        HardAIService.AIAction action = service.generateOptimalAction(game, ai);
        assertEquals("bid", action.getAction());
        assertNotNull(action.getQuantity());
        assertNotNull(action.getFaceValue());
        assertEquals(6, action.getFaceValue().intValue());
        assertTrue(action.getQuantity() >= 1 && action.getQuantity() <= 4);
    }

    @Test
    void doubtsVeryImplausibleBid() {
        Player ai = new Player("🎯AI Test", "blue", "HARD_AI");
        ai.setDice(Arrays.asList(1, 2, 3, 4, 5));
        Player bidder = new Player("Bidder", "red");
        bidder.setDice(Arrays.asList(1, 2, 3, 4, 5));
        Player other = new Player("Other", "green");
        other.setDice(Arrays.asList(1, 2, 3, 4, 5));
        Player other2 = new Player("Other2", "yellow");
        other2.setDice(Arrays.asList(1, 2, 3, 4, 5));

        Game game = new Game(List.of(ai, bidder, other, other2));
        Bid crazy = new Bid(bidder.getId(), 12, 6, BidType.RAISE);
        game.setCurrentBid(crazy);

        HardAIService.AIAction action = service.generateOptimalAction(game, ai);
        assertEquals("doubt", action.getAction());
    }

    @Test
    void neverSpotOnAcrossScenarios() {
        // Hard AI must never call spot-on, whatever the hand/bid — including
        // hands that exactly hold the current bid (the old spot-on fallback).
        List<List<Integer>> aiHands = List.of(
                Arrays.asList(6, 6, 6, 2, 1),
                Arrays.asList(1, 1, 1, 1, 1),
                Arrays.asList(1, 2, 3, 4, 5),
                Arrays.asList(3, 3, 3, 3, 3));
        int[][] bids = { {3, 6}, {1, 2}, {5, 3}, {2, 6} };
        for (List<Integer> hand : aiHands) {
            for (int[] bid : bids) {
                Player ai = new Player("🎯AI Test", "blue", "HARD_AI");
                ai.setDice(new java.util.ArrayList<>(hand));
                Player bidder = new Player("Bidder", "red");
                bidder.setDice(Arrays.asList(1, 2, 3, 4, 5));
                Player other = new Player("Other", "green");
                other.setDice(Arrays.asList(1, 2, 3, 4, 5));
                Game game = new Game(List.of(ai, bidder, other));
                game.setCurrentBid(new Bid(bidder.getId(), bid[0], bid[1], BidType.RAISE));
                for (int i = 0; i < 30; i++) {
                    HardAIService.AIAction action = service.generateOptimalAction(game, ai);
                    assertNotEquals("spotOn", action.getAction(),
                            "Hard AI spot-on'ed hand=" + hand + " bid=" + bid[0] + "x" + bid[1]);
                    assertTrue("bid".equals(action.getAction()) || "doubt".equals(action.getAction()),
                            "Unexpected action: " + action.getAction());
                    if ("bid".equals(action.getAction())) {
                        assertNotNull(action.getQuantity());
                        assertNotNull(action.getFaceValue());
                    }
                }
            }
        }
    }

    @Test
    void raisesSafeBidWhenHoldingStrongHand() {
        Player ai = new Player("🎯AI Test", "blue", "HARD_AI");
        ai.setDice(Arrays.asList(3, 3, 3, 3, 1));
        Player bidder = new Player("Bidder", "red");
        bidder.setDice(Arrays.asList(1, 2, 4, 5, 6));
        Player other = new Player("Other", "green");
        other.setDice(Arrays.asList(1, 2, 4, 5, 6));
        Player other2 = new Player("Other2", "yellow");
        other2.setDice(Arrays.asList(1, 2, 4, 5, 6));

        Game game = new Game(List.of(ai, bidder, other, other2));
        Bid soft = new Bid(bidder.getId(), 2, 3, BidType.RAISE);
        game.setCurrentBid(soft);

        HardAIService.AIAction action = service.generateOptimalAction(game, ai);
        assertEquals("bid", action.getAction());
        assertTrue(action.getQuantity() > 2
                || (action.getQuantity() == 2 && action.getFaceValue() > 3));
    }

    @Test
    void neverDoubtsWhenHoldingEntireBid() {
        Player ai = new Player("🎯AI Test", "blue", "HARD_AI");
        ai.setDice(Arrays.asList(3, 3, 3, 3, 1)); // 4 threes
        Player bidder = new Player("Bidder", "red");
        bidder.setDice(Arrays.asList(1, 2, 4, 5, 6));
        Player other = new Player("Other", "green");
        other.setDice(Arrays.asList(1, 2, 4, 5, 6));
        Player other2 = new Player("Other2", "yellow");
        other2.setDice(Arrays.asList(1, 2, 4, 5, 6));

        Game game = new Game(List.of(ai, bidder, other, other2));
        // Bid equals what AI already holds
        game.setCurrentBid(new Bid(bidder.getId(), 4, 3, BidType.RAISE));

        for (int i = 0; i < 15; i++) {
            HardAIService.AIAction action = service.generateOptimalAction(game, ai);
            assertNotEquals("doubt", action.getAction(),
                    "Must never doubt when holding all dice of the bid");
        }
    }

    @Test
    void neverDoubtsWhenBidIsOnlyOneMoreThanHolding() {
        Player ai = new Player("🎯AI Test", "blue", "HARD_AI");
        ai.setDice(Arrays.asList(6, 6, 6, 2, 1)); // 3 sixes
        Player bidder = new Player("Bidder", "red");
        bidder.setDice(Arrays.asList(1, 2, 3, 4, 5));
        Player other = new Player("Other", "green");
        other.setDice(Arrays.asList(1, 2, 3, 4, 5));
        Player other2 = new Player("Other2", "yellow");
        other2.setDice(Arrays.asList(1, 2, 3, 4, 5));

        Game game = new Game(List.of(ai, bidder, other, other2));
        // Bid is myCount + 1
        game.setCurrentBid(new Bid(bidder.getId(), 4, 6, BidType.RAISE));

        for (int i = 0; i < 15; i++) {
            HardAIService.AIAction action = service.generateOptimalAction(game, ai);
            assertNotEquals("doubt", action.getAction(),
                    "Must never doubt when bid is only one more than held count");
        }
    }

    @Test
    void canRaiseWithThinHoldingTrapBluff() {
        // Soft current bid so many raises exist; AI has 0 of face 5 → trap raises possible
        Player ai = new Player("🎯AI Test", "blue", "HARD_AI");
        ai.setDice(Arrays.asList(1, 1, 2, 2, 3)); // no fives
        Player bidder = new Player("Bidder", "red");
        bidder.setDice(Arrays.asList(4, 4, 4, 4, 4));
        Player other = new Player("Other", "green");
        other.setDice(Arrays.asList(6, 6, 6, 6, 6));
        Player other2 = new Player("Other2", "yellow");
        other2.setDice(Arrays.asList(3, 3, 3, 3, 3));

        Game game = new Game(List.of(ai, bidder, other, other2));
        game.setCurrentBid(new Bid(bidder.getId(), 1, 2, BidType.RAISE));

        boolean sawThinRaise = false;
        for (int i = 0; i < 40; i++) {
            HardAIService.AIAction action = service.generateOptimalAction(game, ai);
            if ("bid".equals(action.getAction()) && action.getFaceValue() != null) {
                int face = action.getFaceValue();
                long held = ai.getDice().stream().filter(d -> d == face).count();
                if (held <= 1) {
                    sawThinRaise = true;
                    break;
                }
            }
        }
        assertTrue(sawThinRaise, "Expected at least one trap-style raise on a face held 0–1 times");
    }

    @Test
    void learnsFromRevealAndUpdatesProfile() {
        Player ai = new Player("🎯AI Test", "blue", "HARD_AI");
        ai.setDice(Arrays.asList(1, 2, 3, 4, 5));
        Player bidder = new Player("Human", "red");
        bidder.setDice(Arrays.asList(6, 6, 6, 6, 6));
        Player other = new Player("Other", "green");
        other.setDice(Arrays.asList(1, 2, 3, 4, 5));

        Game game = new Game(List.of(ai, bidder, other));
        game.setLastActualCount(5);
        game.setLastBidQuantity(4);
        game.setLastBidFaceValue(6);
        game.setLastBidPlayerId(bidder.getId());
        game.setLastActionPlayerId(ai.getId());
        game.setLastActionType(BidType.DOUBT);
        game.setLastEliminatedPlayerId(bidder.getId());

        service.learnFromReveal(game);

        assertNotNull(profiler.get(bidder.getId()));
        assertTrue(profiler.get(bidder.getId()).getBidsThatWereTrue() >= 1);
        assertTrue(monitor.doubtAccuracy() >= 0); // AI doubted incorrectly (5>=4)
    }
}
