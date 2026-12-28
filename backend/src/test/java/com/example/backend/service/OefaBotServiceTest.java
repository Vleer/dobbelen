package com.example.backend.service;

import com.example.backend.model.Bid;
import com.example.backend.model.BidType;
import com.example.backend.model.Game;
import com.example.backend.model.GameMode;
import com.example.backend.model.Player;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Random;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * OefaBot must reproduce the standalone 3×3 page's computer: same role
 * (move parity), same sorted-hand index, same bid mask, sampled from the
 * same precomputed distribution, with the same off-table defaults.
 */
class OefaBotServiceTest {

    private OefaBotService service;
    private Game game;
    private Player bot;

    @BeforeEach
    void setUp() {
        service = new OefaBotService();
        bot = new Player("OefaBot", "blue", OefaBotService.AI_TYPE);
        Player opponent = new Player("Alice", "red");
        game = new Game(List.of(bot, opponent));
        game.setGameMode(GameMode.CLASSIC);
        game.setStartingDiceCount(3);
    }

    @Test
    void opening_matchesTableRowForHand111() {
        // Role A, hand index 0 (1-1-1), mask 0: [[4, 0.111], [6, 0.889]]
        // i.e. 1×5 with p≈0.111 or 2×1 with p≈0.889 — never anything else.
        bot.setDice(new java.util.ArrayList<>(List.of(1, 1, 1)));
        for (long seed = 0; seed < 25; seed++) {
            service.setRandom(new Random(seed));
            OefaBotService.AIAction action = service.generateAction(game, bot);
            assertEquals("bid", action.getAction(), "seed " + seed);
            boolean is15 = action.getQuantity() == 1 && action.getFaceValue() == 5;
            boolean is21 = action.getQuantity() == 2 && action.getFaceValue() == 1;
            assertTrue(is15 || is21, "seed " + seed + " -> " + action.getQuantity() + "x" + action.getFaceValue());
        }
    }

    @Test
    void facing1x5_withOnes_raisesTo1x6LikeTheTable() {
        // After one bid (1×5, mask 16) it is role B's turn; hand 1-1-1 row is
        // [[5, ~1.0], ...] i.e. raise to 1×6.
        bot.setDice(new java.util.ArrayList<>(List.of(1, 1, 1)));
        Bid opening = new Bid(game.getPlayers().get(1).getId(), 1, 5, BidType.RAISE);
        game.setCurrentBid(opening);
        game.addBidToCurrentHand(opening);

        service.setRandom(new Random(7));
        OefaBotService.AIAction action = service.generateAction(game, bot);

        assertEquals("bid", action.getAction());
        assertEquals(1, action.getQuantity());
        assertEquals(6, action.getFaceValue());
    }

    @Test
    void offTableBid_fallsBackToOriginalDefaultDoubt() {
        // A mask with no table row (2^35, a 3×6 bid) uses the page's
        // after_bid default: always LIAR.
        bot.setDice(new java.util.ArrayList<>(List.of(2, 3, 4)));
        Bid bigBid = new Bid(game.getPlayers().get(1).getId(), 3, 6, BidType.RAISE);
        game.setCurrentBid(bigBid);
        game.addBidToCurrentHand(bigBid);

        OefaBotService.AIAction action = service.generateAction(game, bot);

        assertEquals("doubt", action.getAction());
    }

    @Test
    void eligibility_isClassicWithThreeDiceOnly() {
        assertTrue(OefaBotService.isEligible(game));
        game.setStartingDiceCount(5);
        org.junit.jupiter.api.Assertions.assertFalse(OefaBotService.isEligible(game));
        game.setStartingDiceCount(3);
        game.setGameMode(GameMode.LIARS_DICE);
        org.junit.jupiter.api.Assertions.assertFalse(OefaBotService.isEligible(game));
        game.setGameMode(GameMode.MIXED);
        org.junit.jupiter.api.Assertions.assertFalse(OefaBotService.isEligible(game));
    }
}
