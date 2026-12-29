package com.example.backend.service;

import com.example.backend.model.Bid;
import com.example.backend.model.BidType;
import com.example.backend.model.Game;
import com.example.backend.model.GameMode;
import com.example.backend.model.Player;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class SphinxBotIntegrationTest {

    @Test
    void namePrefixResolvesToSphinxTypeAndIsRecognisedAsAi() {
        assertTrue(GameService.isAiPlayerName("SphinxBot"));
        assertTrue(GameService.isAiPlayerName("SphinxBot 2"));
        assertEquals(SphinxBotService.AI_TYPE, GameService.resolveAiTypeFromName("SphinxBot"));
        assertEquals(SphinxBotService.AI_TYPE, GameService.resolveAiTypeFromName("SphinxBot 3"));
    }

    @Test
    void sphinxEligibilityIsClassicWithD3To6EvenWith3Or4Players() {
        for (int d = 3; d <= 6; d++) {
            for (int n = 2; n <= 4; n++) {
                Game g = new Game();
                g.setGameMode(GameMode.CLASSIC);
                g.setStartingDiceCount(d);
                for (int i = 0; i < n; i++) {
                    g.getPlayers().add(new Player("P" + i, "blue"));
                }
                assertTrue(SphinxBotService.isEligible(g), "D=" + d + " n=" + n);
            }
        }
        Game liars = new Game();
        liars.setGameMode(GameMode.LIARS_DICE);
        liars.setStartingDiceCount(5);
        assertFalse(SphinxBotService.isEligible(liars));
        Game mixed = new Game();
        mixed.setGameMode(GameMode.MIXED);
        mixed.setStartingDiceCount(5);
        assertFalse(SphinxBotService.isEligible(mixed));
        Game d2 = new Game();
        d2.setGameMode(GameMode.CLASSIC);
        d2.setStartingDiceCount(6);
        d2.setStartingDiceCount(5);
        assertTrue(SphinxBotService.isEligible(d2));
    }

    @Test
    void learnFromRevealAcceptsPublicRevealWithoutThrowing() {
        SphinxBotService service = new SphinxBotService();
        Game game = new Game();
        game.setGameMode(GameMode.CLASSIC);
        game.setStartingDiceCount(5);
        Player bot = new Player("SphinxBot", "blue", SphinxBotService.AI_TYPE);
        Player a = new Player("Alice", "red");
        Player b = new Player("Bob", "green");
        game.getPlayers().addAll(List.of(bot, a, b));
        game.getPlayers().forEach(p -> p.setDice(new java.util.ArrayList<>(List.of(1, 2, 3, 4, 5))));
        Bid bid = new Bid(a.getId(), 2, 4, BidType.RAISE);
        game.setCurrentBid(bid);
        game.addBidToCurrentHand(bid);
        Bid bid2 = new Bid(b.getId(), 3, 4, BidType.RAISE);
        game.setCurrentBid(bid2);
        game.addBidToCurrentHand(bid2);
        game.setPreviousRoundPlayers(new java.util.ArrayList<>(List.of(bot, a, b)));
        game.setLastActionPlayerId(a.getId());
        game.setLastActionType(BidType.DOUBT);
        game.incrementHandSequence();
        assertDoesNotThrow(() -> service.learnFromReveal(game));
        // Same handSequence is deduped without throwing.
        assertDoesNotThrow(() -> service.learnFromReveal(game));
    }

    @Test
    void defaultShippedLevelGenerateActionIsLegalIn3PlayerClassicGame() {
        SphinxBotService service = new SphinxBotService();
        Game game = new Game();
        game.setGameMode(GameMode.CLASSIC);
        game.setStartingDiceCount(5);
        Player bot = new Player("SphinxBot", "blue", SphinxBotService.AI_TYPE);
        Player a = new Player("Alice", "red");
        Player b = new Player("Bob", "green");
        game.getPlayers().addAll(List.of(bot, a, b));
        game.getPlayers().forEach(p -> p.setDice(new java.util.ArrayList<>(List.of(1, 2, 2, 5, 6))));
        game.setCurrentPlayerIndex(0);
        Bid opening = new Bid(a.getId(), 1, 3, BidType.RAISE);
        game.setCurrentBid(opening);
        game.addBidToCurrentHand(opening);
        SphinxBotService.AIAction action = service.generateAction(game, bot);
        assertNotNull(action.getAction());
        if ("bid".equals(action.getAction())) {
            assertTrue(action.getQuantity() >= 1 && action.getQuantity() <= 15);
            assertTrue(action.getFaceValue() >= 1 && action.getFaceValue() <= 6);
        } else {
            assertTrue("doubt".equals(action.getAction()) || "spotOn".equals(action.getAction()));
        }
    }

    @Test
    void thinkingDelayIsZero() {
        SphinxBotService service = new SphinxBotService();
        assertEquals(0, service.getThinkingDelay(true));
        assertEquals(0, service.getThinkingDelay(false));
    }

    @Test
    void createGameAllows2to4PlayerClassicSphinxGamesAtAllDiceCounts() throws Exception {
        var scheduler = new java.util.concurrent.ScheduledThreadPoolExecutor(1);
        var executor = new java.util.concurrent.ThreadPoolExecutor(1, 1, 1,
                java.util.concurrent.TimeUnit.SECONDS, new java.util.concurrent.LinkedBlockingQueue<>());
        GameService service = new GameService(scheduler, executor);
        var repoField = GameService.class.getDeclaredField("gameRepository");
        repoField.setAccessible(true);
        repoField.set(service, org.mockito.Mockito.mock(
                com.example.backend.repository.GameRepository.class));
        try {
            for (int d = 3; d <= 6; d++) {
                List<String> names = List.of("Alice", "Bob", "SphinxBot");
                Game g = service.createGame(names, GameMode.CLASSIC, d);
                assertEquals(SphinxBotService.AI_TYPE,
                        g.getPlayers().get(2).getAiType());
                assertEquals(d, g.getStartingDiceCount());
            }
            Game two = service.createGame(List.of("Alice", "SphinxBot"), GameMode.CLASSIC, 5);
            assertEquals(2, two.getPlayers().size());
            Game four = service.createGame(List.of("Alice", "Bob", "Cara", "SphinxBot"),
                    GameMode.CLASSIC, 4);
            assertEquals(4, four.getPlayers().size());
        } finally {
            scheduler.shutdownNow();
            executor.shutdownNow();
        }
    }
}
