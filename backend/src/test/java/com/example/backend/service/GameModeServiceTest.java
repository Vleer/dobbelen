package com.example.backend.service;

import com.example.backend.model.Game;
import com.example.backend.model.GameMode;
import com.example.backend.model.GameState;
import com.example.backend.model.Player;
import com.example.backend.repository.GameRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.quality.Strictness;
import org.mockito.junit.jupiter.MockitoSettings;
import org.springframework.messaging.simp.SimpMessagingTemplate;

import java.util.List;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class GameModeServiceTest {

    @Mock
    private SimpMessagingTemplate messagingTemplate;

    @Mock
    private GameRepository gameRepository;

    @Mock
    private EasyAIService easyAIService;

    @Mock
    private MediumAIService mediumAIService;

    @Mock
    private HardAIService hardAIService;

    @Mock
    private ScheduledThreadPoolExecutor gameTaskScheduler;

    @Mock
    private ThreadPoolExecutor aiTurnExecutor;

    @InjectMocks
    private GameService gameService;

    @BeforeEach
    void setUp() throws Exception {
        // Field-injected collaborators are not wired by constructor @InjectMocks.
        setField("messagingTemplate", messagingTemplate);
        setField("gameRepository", gameRepository);
        setField("easyAIService", easyAIService);
        setField("mediumAIService", mediumAIService);
        setField("hardAIService", hardAIService);
        // Both executors extend ThreadPoolExecutor, so wire them explicitly to
        // avoid ambiguous type-based @InjectMocks constructor resolution.
        setField("gameTaskScheduler", gameTaskScheduler);
        setField("aiTurnExecutor", aiTurnExecutor);
        when(gameTaskScheduler.schedule(any(Runnable.class), anyLong(), any(TimeUnit.class)))
                .thenReturn(mock(ScheduledFuture.class));
    }

    private void setField(String name, Object value) throws Exception {
        java.lang.reflect.Field f = GameService.class.getDeclaredField(name);
        f.setAccessible(true);
        f.set(gameService, value);
    }

    private Game create(GameMode mode, int dice) {
        return gameService.createGame(List.of("Alice", "Bob", "Carol"), mode, dice);
    }

    /** Force every active player onto the given dice (also syncs their pool size). */
    private void setAllDice(Game game, List<Integer> dice) {
        for (Player p : game.getPlayers()) {
            if (!p.isEliminated()) {
                p.setDice(new java.util.ArrayList<>(dice));
            }
        }
    }

    private Player otherThan(Game game, Player player) {
        return game.getPlayers().stream()
                .filter(p -> !p.isEliminated() && !p.getId().equals(player.getId()))
                .findFirst().orElseThrow();
    }

    /** Current player makes a false bid (1 of 6s with only 2s on the table); the next player doubts. */
    private Player loseHandAsBidder(Game game) {
        Player bidder = game.getCurrentPlayer();
        gameService.processBid(game.getId(), bidder.getId(), 1, 6);
        Player doubter = otherThan(game, bidder);
        gameService.processDoubt(game.getId(), doubter.getId());
        return bidder;
    }

    private void continueHand(Game game) {
        game.setCanContinue(true);
        gameService.continueGame(game.getId());
    }

    @Test
    void createGame_respectsModeAndDiceCount() {
        Game classic = create(GameMode.CLASSIC, 3);
        assertEquals(GameMode.CLASSIC, classic.getGameMode());
        assertEquals(3, classic.getStartingDiceCount());
        assertTrue(classic.getPlayers().stream().allMatch(p -> p.getDice().size() == 3));
        assertTrue(classic.getPlayers().stream().allMatch(p -> p.getDiceCount() == 3));

        Game liars = create(GameMode.LIARS_DICE, 6);
        assertEquals(GameMode.LIARS_DICE, liars.getGameMode());
        assertTrue(liars.getPlayers().stream().allMatch(p -> p.getDice().size() == 6));

        assertThrows(IllegalArgumentException.class, () -> create(GameMode.CLASSIC, 2));
        assertThrows(IllegalArgumentException.class, () -> create(GameMode.CLASSIC, 7));
        assertEquals(GameMode.LIARS_DICE, GameMode.fromString("liar's dice"));
        assertEquals(GameMode.CLASSIC, GameMode.fromString(null));
    }

    @Test
    void classic_losingBidderIsEliminatedFromRound() {
        Game game = create(GameMode.CLASSIC, 5);
        setAllDice(game, List.of(2, 2, 2, 2, 2));

        Player bidder = loseHandAsBidder(game);

        assertTrue(bidder.isEliminated());
        assertEquals(0, bidder.getDiceCount());
        assertTrue(game.getEliminatedPlayers().contains(bidder.getId()));
    }

    @Test
    void liarsDice_losingBidderLosesOneDieAndStaysIn() {
        Game game = create(GameMode.LIARS_DICE, 3);
        setAllDice(game, List.of(2, 2, 2));

        Player bidder = loseHandAsBidder(game);

        assertFalse(bidder.isEliminated());
        assertEquals(2, bidder.getDiceCount());
        assertEquals(0, bidder.getWinTokens());
        assertFalse(game.getEliminatedPlayers().contains(bidder.getId()));

        // Next hand rerolls the reduced pool.
        continueHand(game);
        assertEquals(2, bidder.getDice().size());
    }

    @Test
    void liarsDice_onesAreWild() {
        Game game = create(GameMode.LIARS_DICE, 3);
        setAllDice(game, List.of(1, 1, 1));

        Player bidder = game.getCurrentPlayer();
        gameService.processBid(game.getId(), bidder.getId(), 1, 5);
        Player doubter = otherThan(game, bidder);
        GameService.GameResult result = gameService.processDoubt(game.getId(), doubter.getId());

        // Wild ones make the bid hold, so the doubter loses a die instead.
        assertTrue(result.getActualCount() >= 1);
        assertEquals(2, doubter.getDiceCount());
        assertEquals(3, bidder.getDiceCount());
    }

    @Test
    void liarsDice_lastPlayerWithDiceWinsTheGameWithNoTokens() {
        Game game = create(GameMode.LIARS_DICE, 3);
        setAllDice(game, List.of(2));
        for (Player p : game.getPlayers()) p.setDiceCount(1);

        loseHandAsBidder(game);
        continueHand(game);
        setAllDice(game, List.of(2));
        loseHandAsBidder(game);

        assertEquals(GameState.GAME_ENDED, game.getState());
        assertNotNull(game.getGameWinner());
        assertEquals(game.getGameWinner(), game.getWinner());
        assertTrue(game.getPlayers().stream().allMatch(p -> p.getWinTokens() == 0));
        assertEquals(1, game.getActivePlayers().size());
        assertEquals(1, game.getActivePlayers().get(0).getDiceCount());
    }

    @Test
    void mixed_losingBidderLosesDieButRoundWinnerStillEarnsToken() {
        Game game = create(GameMode.MIXED, 3);
        setAllDice(game, List.of(2, 2, 2));

        Player firstLoser = loseHandAsBidder(game);
        assertFalse(firstLoser.isEliminated());
        assertEquals(2, firstLoser.getDiceCount());

        // Squeeze everyone to one die and finish the round.
        continueHand(game);
        setAllDice(game, List.of(2));
        for (Player p : game.getPlayers()) p.setDiceCount(1);
        loseHandAsBidder(game);
        continueHand(game);
        setAllDice(game, List.of(2));
        for (Player p : game.getPlayers()) p.setDiceCount(1);
        loseHandAsBidder(game);

        Player roundWinner = game.getActivePlayers().get(0);
        assertEquals(1, roundWinner.getWinTokens());
        assertEquals(GameState.ROUND_ENDED, game.getState());
        assertNull(game.getGameWinner());

        // Next round: everyone back to the starting dice, token kept.
        gameService.startNewRound(game.getId());
        assertTrue(game.getPlayers().stream().allMatch(p -> p.getDiceCount() == 3 && p.getDice().size() == 3));
        assertTrue(game.getPlayers().stream().allMatch(p -> !p.isEliminated()));
        assertEquals(1, roundWinner.getWinTokens());
        assertEquals(2, game.getRoundNumber());
    }

    @Test
    void updateGameSettings_hostOnlyInLobby() {
        Game game = gameService.createMultiplayerGame(true, GameMode.CLASSIC, 5);
        gameService.joinGame(game.getId(), "Hosty");
        Player host = game.getPlayers().get(0);

        gameService.updateGameSettings(game.getId(), host.getId(), GameMode.MIXED, 4);

        assertEquals(GameMode.MIXED, game.getGameMode());
        assertEquals(4, game.getStartingDiceCount());
        assertEquals(4, host.getDiceCount());

        Player stranger = new Player("Nope", "red");
        assertThrows(IllegalArgumentException.class,
                () -> gameService.updateGameSettings(game.getId(), stranger.getId(), GameMode.CLASSIC, 5));
    }

    @Test
    void oefaBot_onlyInClassicWithThreeDice() {
        Game ok = gameService.createGame(List.of("Alice", "OefaBot"), GameMode.CLASSIC, 3);
        assertEquals(OefaBotService.AI_TYPE, ok.getPlayers().get(1).getAiType());

        assertThrows(IllegalArgumentException.class,
                () -> gameService.createGame(List.of("Alice", "OefaBot", "Carol"), GameMode.CLASSIC, 3));
        assertThrows(IllegalArgumentException.class,
                () -> gameService.createGame(List.of("Alice", "OefaBot"), GameMode.CLASSIC, 5));
        assertThrows(IllegalArgumentException.class,
                () -> gameService.createGame(List.of("Alice", "OefaBot"), GameMode.LIARS_DICE, 3));
        assertThrows(IllegalArgumentException.class,
                () -> gameService.createGame(List.of("Alice", "OefaBot"), GameMode.MIXED, 3));
    }

    @Test
    void botGame_allowsSeatingFourthBotBeyondLobbyMax() {
        Game game = gameService.createMultiplayerGame(true, GameMode.CLASSIC, 5);
        gameService.joinGame(game.getId(), "Hosty");
        Player host = game.getPlayers().get(0);
        gameService.updateGameSettings(game.getId(), host.getId(), null, null, true, 1000);

        gameService.joinGame(game.getId(), "AI Henk");
        gameService.joinGame(game.getId(), "🧠AI Jan");
        gameService.joinGame(game.getId(), "🎯AI Piet");
        gameService.joinGame(game.getId(), "AI Kees");
        assertEquals(5, game.getPlayers().size());
        assertEquals(4, game.getPlayers().stream().filter(Player::isAI).count());

        assertThrows(IllegalArgumentException.class,
                () -> gameService.joinGame(game.getId(), "AI Klaas"));
    }

    @Test
    void oefaBot_limitEnforcedAtStartNotWhenAdding() {
        Game game = gameService.createMultiplayerGame(true, GameMode.CLASSIC, 3);
        gameService.joinGame(game.getId(), "Hosty");
        gameService.joinGame(game.getId(), "OefaBot");
        // A third player may join freely — no add-time enforcement.
        gameService.joinGame(game.getId(), "Guest");
        Player host = game.getPlayers().get(0);
        Player guest = game.getPlayers().stream()
                .filter(p -> p.getName().equals("Guest")).findFirst().orElseThrow();

        // Retuning mode/dice in the lobby is allowed too...
        gameService.updateGameSettings(game.getId(), host.getId(), GameMode.CLASSIC, 4);
        assertEquals(4, game.getStartingDiceCount());
        gameService.updateGameSettings(game.getId(), host.getId(), GameMode.CLASSIC, 3);

        // ...but starting with >2 seated players (or wrong dice) is blocked.
        assertThrows(IllegalArgumentException.class,
                () -> gameService.startMultiplayerGame(game.getId(), host.getId()));

        // Spectating the extra player makes it a 1v1 and the start succeeds.
        gameService.setSpectator(game.getId(), guest.getId(), guest.getId(), true);
        assertEquals(2, game.getPlayers().size());
        gameService.startMultiplayerGame(game.getId(), host.getId());
        assertEquals(GameState.COUNTDOWN, game.getState());
    }

    @Test
    void botGame_startMovesHumansToSpectatorsAndBotsPlay() throws Exception {
        Game game = gameService.createMultiplayerGame(true, GameMode.CLASSIC, 3);
        gameService.joinGame(game.getId(), "Hosty");
        gameService.joinGame(game.getId(), "Guest");
        gameService.joinGame(game.getId(), "AI Henk");
        gameService.joinGame(game.getId(), "🧠AI Jan");
        Player host = game.getPlayers().get(0);

        // Partial settings update: only bot fields, mode/dice untouched.
        gameService.updateGameSettings(game.getId(), host.getId(), null, null, true, 2500);
        assertTrue(game.isBotGame());
        assertEquals(2500, game.getBotGameDelayMs());
        assertEquals(GameMode.CLASSIC, game.getGameMode());
        assertEquals(3, game.getStartingDiceCount());

        gameService.startMultiplayerGame(game.getId(), host.getId());

        assertEquals(GameState.COUNTDOWN, game.getState());
        assertEquals(2, game.getPlayers().size());
        assertTrue(game.getPlayers().stream().allMatch(Player::isAI));
        assertEquals(2, game.getSpectators().size());
        assertTrue(game.getSpectators().stream().anyMatch(p -> p.getName().equals("Hosty")));
        assertTrue(game.getSpectators().stream().anyMatch(p -> p.getName().equals("Guest")));

        // Spectator keeps their token access (read/chat name resolution).
        Player spectator = game.getSpectator(host.getId());
        assertNotNull(spectator);
        assertTrue(spectator.matchesToken(spectator.getSessionToken()));
        assertEquals("Hosty", spectator.getName());

        // And the game actually starts with bot dice rolled.
        java.lang.reflect.Method doActualStart = GameService.class.getDeclaredMethod("doActualStart", String.class);
        doActualStart.setAccessible(true);
        doActualStart.invoke(gameService, game.getId());
        assertEquals(GameState.IN_PROGRESS, game.getState());
        assertTrue(game.getPlayers().stream().allMatch(p -> p.getDice().size() == 3));
    }

    @Test
    void botGame_startWithoutTwoBotsIsRejectedAndHumansStaySeated() {
        Game game = gameService.createMultiplayerGame(true, GameMode.CLASSIC, 5);
        gameService.joinGame(game.getId(), "Hosty");
        gameService.joinGame(game.getId(), "Guest");
        gameService.joinGame(game.getId(), "AI Henk");
        Player host = game.getPlayers().get(0);
        gameService.updateGameSettings(game.getId(), host.getId(), null, null, true, 1000);

        assertThrows(IllegalArgumentException.class,
                () -> gameService.startMultiplayerGame(game.getId(), host.getId()));
        assertEquals(3, game.getPlayers().size());
        assertTrue(game.getSpectators().isEmpty());
    }

    @Test
    void spectate_selfChosenCanUndo_hostImposedCannot() {
        Game game = gameService.createMultiplayerGame(true, GameMode.CLASSIC, 5);
        gameService.joinGame(game.getId(), "Hosty");
        gameService.joinGame(game.getId(), "Guest");
        gameService.joinGame(game.getId(), "AI Henk");
        Player host = game.getPlayers().get(0);
        Player guest = game.getPlayers().get(1);

        // Guest spectates themselves: out of the player count, free to return.
        gameService.setSpectator(game.getId(), guest.getId(), guest.getId(), true);
        assertEquals(2, game.getPlayers().size());
        assertEquals(1, game.getSpectators().size());
        assertFalse(game.getSpectators().get(0).isHostImposedSpectator());

        gameService.setSpectator(game.getId(), guest.getId(), guest.getId(), false);
        assertEquals(3, game.getPlayers().size());
        assertTrue(game.getSpectators().isEmpty());

        // A non-host cannot spectate somebody else.
        assertThrows(IllegalArgumentException.class,
                () -> gameService.setSpectator(game.getId(), guest.getId(), host.getId(), true));

        // Host imposes spectating on the guest — now locked for everyone.
        gameService.setSpectator(game.getId(), host.getId(), guest.getId(), true);
        assertTrue(game.getSpectators().get(0).isHostImposedSpectator());
        assertThrows(IllegalArgumentException.class,
                () -> gameService.setSpectator(game.getId(), guest.getId(), guest.getId(), false));
        assertThrows(IllegalArgumentException.class,
                () -> gameService.setSpectator(game.getId(), host.getId(), guest.getId(), false));
        assertEquals(2, game.getPlayers().size());
    }

    @Test
    void spectate_botsCannotSpectate() {
        Game game = gameService.createMultiplayerGame(true, GameMode.CLASSIC, 5);
        gameService.joinGame(game.getId(), "Hosty");
        gameService.joinGame(game.getId(), "AI Henk");
        Player host = game.getPlayers().get(0);
        Player bot = game.getPlayers().get(1);

        assertThrows(IllegalArgumentException.class,
                () -> gameService.setSpectator(game.getId(), host.getId(), bot.getId(), true));
        assertEquals(2, game.getPlayers().size());
    }

    @Test
    void botGameEnd_restartKeepsEverything_changeSettingsRestoresLobby() throws Exception {
        Game game = gameService.createMultiplayerGame(true, GameMode.CLASSIC, 3);
        gameService.joinGame(game.getId(), "Hosty");
        gameService.joinGame(game.getId(), "Guest");
        gameService.joinGame(game.getId(), "AI Henk");
        gameService.joinGame(game.getId(), "🧠AI Jan");
        Player host = game.getPlayers().get(0);
        Player guest = game.getPlayers().get(1);
        gameService.updateGameSettings(game.getId(), host.getId(), null, null, true, 2000);
        gameService.startMultiplayerGame(game.getId(), host.getId());

        java.lang.reflect.Method doActualStart = GameService.class.getDeclaredMethod("doActualStart", String.class);
        doActualStart.setAccessible(true);

        // Finish the game with a bot on 7 tokens, then Restart: same players,
        // same spectators, settings untouched, straight back into countdown.
        game.getPlayers().get(0).setWinTokens(7);
        game.setWinner(game.getPlayers().get(0).getId());
        game.setGameWinner(game.getPlayers().get(0).getId());
        game.setState(GameState.GAME_ENDED);
        gameService.restartEndedGame(game.getId(), host.getId());
        assertEquals(GameState.COUNTDOWN, game.getState());
        assertNull(game.getGameWinner());
        assertEquals(2, game.getPlayers().size());
        assertEquals(2, game.getSpectators().size());
        assertTrue(game.isBotGame());
        assertEquals(2000, game.getBotGameDelayMs());

        doActualStart.invoke(gameService, game.getId());
        assertEquals(GameState.IN_PROGRESS, game.getState());
        // Regression: a restarted game must not stay frozen on the reveal.
        assertFalse(game.isShowAllDice());
        assertTrue(game.getPlayers().stream().allMatch(p -> p.getWinTokens() == 0 && p.getDice().size() == 3));

        // Finish again, then Change settings: back to a WAITING lobby with
        // settings preserved and the humans seated again.
        game.setState(GameState.GAME_ENDED);
        gameService.returnEndedGameToLobby(game.getId(), guest.getId());
        assertEquals(GameState.WAITING_FOR_PLAYERS, game.getState());
        assertTrue(game.isWaitingForPlayers());
        assertEquals(4, game.getPlayers().size());
        assertTrue(game.getSpectators().isEmpty());
        assertTrue(game.getPlayers().stream().anyMatch(p -> p.getName().equals("Hosty")));
        assertTrue(game.getPlayers().stream().anyMatch(p -> p.getName().equals("Guest")));
        assertEquals(GameMode.CLASSIC, game.getGameMode());
        assertEquals(3, game.getStartingDiceCount());
        assertTrue(game.isBotGame());
        assertEquals(2000, game.getBotGameDelayMs());
    }

    @Test
    void simulate_settingsEpochAndHandSequence() throws Exception {
        Game game = gameService.createMultiplayerGame(true, GameMode.CLASSIC, 3);
        gameService.joinGame(game.getId(), "Hosty");
        gameService.joinGame(game.getId(), "AI Henk");
        gameService.joinGame(game.getId(), "🧠AI Jan");
        Player host = game.getPlayers().get(0);

        // Partial update: bot game + simulate on; delay snaps to an allowed option.
        gameService.updateGameSettings(game.getId(), host.getId(), null, null, true, null, true, 200);
        assertTrue(game.isSimulate());
        assertEquals(100, game.getSimulateMsPerMove());

        // Allowed options only: out-of-range targets snap to the nearest option.
        gameService.updateGameSettings(game.getId(), host.getId(), null, null, null, null, null, 99999);
        assertEquals(8000, game.getSimulateMsPerMove());
        gameService.updateGameSettings(game.getId(), host.getId(), null, null, null, null, null, 1);
        assertEquals(1, game.getSimulateMsPerMove());
        gameService.updateGameSettings(game.getId(), host.getId(), null, null, null, null, null, 8000);
        assertEquals(8000, game.getSimulateMsPerMove());
        // Game-count target clamps to 1–10000.
        gameService.updateGameSettings(game.getId(), host.getId(), null, null, null, null, null, null, 99999);
        assertEquals(10000, game.getSimulateGameCount());
        gameService.updateGameSettings(game.getId(), host.getId(), null, null, null, null, null, 200);

        gameService.startMultiplayerGame(game.getId(), host.getId());
        java.lang.reflect.Method doActualStart = GameService.class.getDeclaredMethod("doActualStart", String.class);
        doActualStart.setAccessible(true);
        doActualStart.invoke(gameService, game.getId());
        assertEquals(1, game.getEpoch());
        assertTrue(game.getSimulationStartedAtMs() > 0);

        // A doubt resolution advances the monotonic hand sequence. Pick the
        // doubter from whoever is not the bidder after the bid is placed.
        Player current = game.getCurrentPlayer();
        gameService.processBid(game.getId(), current.getId(), 1, 6);
        Player other = game.getPlayers().stream()
                .filter(p -> !p.getId().equals(game.getCurrentBid().getPlayerId()))
                .findFirst().orElseThrow();
        gameService.processDoubt(game.getId(), other.getId());
        assertEquals(1, game.getHandSequence());

        // Pause/resume toggles the held state.
        gameService.setSimulationPaused(game.getId(), host.getId(), true);
        assertTrue(game.isSimulationPaused());
        gameService.setSimulationPaused(game.getId(), host.getId(), false);
        assertFalse(game.isSimulationPaused());

        // Restarting an ended simulated game bumps the epoch on actual start.
        game.setState(GameState.GAME_ENDED);
        gameService.restartEndedGame(game.getId(), host.getId());
        assertEquals(GameState.COUNTDOWN, game.getState());
        doActualStart.invoke(gameService, game.getId());
        assertEquals(2, game.getEpoch());
        assertEquals(GameState.IN_PROGRESS, game.getState());
        assertFalse(game.isShowAllDice());
    }

    @Test
    void headlessSimulationCompletesExactlyConfiguredGamesAndTracksResults() {
        Game game = gameService.createMultiplayerGame(true, GameMode.CLASSIC, 3);
        gameService.joinGame(game.getId(), "Hosty");
        gameService.joinGame(game.getId(), "OefaBot");
        gameService.joinGame(game.getId(), "OefaBot 2");
        Player host = game.getPlayers().get(0);
        // Run the headless worker synchronously on the calling thread for the test.
        doAnswer(invocation -> {
            ((Runnable) invocation.getArgument(0)).run();
            return null;
        }).when(aiTurnExecutor).execute(any(Runnable.class));

        gameService.updateGameSettings(game.getId(), host.getId(), null, null,
                true, null, true, true, 1, 3);
        assertTrue(game.isSimulate());
        assertTrue(game.isSimulateHeadless());
        assertEquals(3, game.getSimulateGameCount());

        gameService.startMultiplayerGame(game.getId(), host.getId());

        assertEquals(GameState.GAME_ENDED, game.getState());
        assertEquals(3, game.getSimulateGamesCompleted());
        int gamesWon = game.getPlayerStats().values().stream()
                .mapToInt(com.example.backend.model.PlayerStats::getGamesWon)
                .sum();
        assertEquals(3, gamesWon);
    }

    @Test
    void combinedSimulationAlwaysRunsResultsOnlyInstantly() throws Exception {
        Game game = gameService.createMultiplayerGame(true, GameMode.CLASSIC, 3);
        assertEquals(5000, game.getBotGameDelayMs());
        gameService.joinGame(game.getId(), "Hosty");
        gameService.joinGame(game.getId(), "OefaBot");
        gameService.joinGame(game.getId(), "OefaBot 2");
        Player host = game.getPlayers().get(0);
        doAnswer(invocation -> {
            ((Runnable) invocation.getArgument(0)).run();
            return null;
        }).when(aiTurnExecutor).execute(any(Runnable.class));

        // Legacy payload asks for a separate non-headless mode and a slow
        // seconds-per-move pacing value; simulation is now always instant and
        // results-only, so both are ignored.
        gameService.updateGameSettings(game.getId(), host.getId(), null, null,
                true, null, true, false, 1, 2);
        assertEquals(1, game.getSimulateMsPerMove());
        assertTrue(game.isSimulateHeadless());
        gameService.startMultiplayerGame(game.getId(), host.getId());

        assertEquals(GameState.GAME_ENDED, game.getState());
        assertEquals(2, game.getSimulateGamesCompleted());
        int gamesWon = game.getPlayerStats().values().stream()
                .mapToInt(com.example.backend.model.PlayerStats::getGamesWon)
                .sum();
        assertEquals(2, gamesWon);
    }

    @Test
    void stepModeAdvancesOnlyOnRequestAndStepsBack() throws Exception {
        Game game = gameService.createMultiplayerGame(true, GameMode.CLASSIC, 3);
        gameService.joinGame(game.getId(), "Hosty");
        gameService.joinGame(game.getId(), "OefaBot");
        gameService.joinGame(game.getId(), "OefaBot 2");
        Player host = game.getPlayers().get(0);

        gameService.updateGameSettings(game.getId(), host.getId(), null, null,
                true, 5000, false, null, null, null, true);
        assertTrue(game.isBotGameStepMode());
        gameService.startMultiplayerGame(game.getId(), host.getId());
        java.lang.reflect.Method doActualStart = GameService.class.getDeclaredMethod("doActualStart", String.class);
        doActualStart.setAccessible(true);
        doActualStart.invoke(gameService, game.getId());
        assertEquals(GameState.IN_PROGRESS, game.getState());
        assertEquals(0, game.getStepIndex());
        assertFalse(game.canStepBack());
        assertTrue(game.canStepForward());
        // The upcoming decision is already previewed before the first step.
        assertNotNull(game.getLastAiDecision());
        assertNotNull(game.getPendingBotDecision());
        assertEquals(game.getCurrentPlayer().getId(), game.getLastAiDecision().getPlayerId());
        assertTrue(game.getLastAiDecision().getDetails().size() > 0);

        int bidCountBefore = game.getCurrentHandBidHistory().size();
        gameService.stepBotGame(game.getId(), host.getId(), 1);
        assertEquals(bidCountBefore + 1, game.getCurrentHandBidHistory().size());
        assertEquals(1, game.getStepIndex());
        assertTrue(game.canStepBack());
        assertNotNull(game.getLastAiDecision());
        assertTrue(game.getLastAiDecision().getDetails().size() > 0);

        int bidCountAfterForward = game.getCurrentHandBidHistory().size();
        gameService.stepBotGame(game.getId(), host.getId(), -1);
        assertEquals(0, game.getStepIndex());
        assertEquals(bidCountBefore, game.getCurrentHandBidHistory().size());
        gameService.stepBotGame(game.getId(), host.getId(), 1);
        assertEquals(1, game.getStepIndex());
        assertEquals(bidCountAfterForward, game.getCurrentHandBidHistory().size());
        assertEquals(game.getCurrentPlayer().getId(), game.getLastAiDecision().getPlayerId());
        assertNotNull(game.getPendingBotDecision());
    }

    @Test
    void simulateBroadcastShowsBotDiceFaceUp() {
        Game game = gameService.createMultiplayerGame(true, GameMode.CLASSIC, 3);
        gameService.joinGame(game.getId(), "Hosty");
        gameService.joinGame(game.getId(), "AI Henk");
        Player host = game.getPlayers().get(0);
        Player bot = game.getPlayers().get(1);
        bot.setDice(new java.util.ArrayList<>(List.of(6, 6, 6)));

        // Plain bot game: broadcast hides bot dice mid-hand.
        gameService.updateGameSettings(game.getId(), host.getId(), null, null, true, null, false, null);
        var hiddenResp = new com.example.backend.dto.GameResponse(game);
        var hiddenBot = hiddenResp.getPlayers().stream()
                .filter(p -> p.getName().startsWith("AI")).findFirst().orElseThrow();
        assertTrue(hiddenBot.getDice().isEmpty());

        // Simulate: every hand stays face-up for spectators.
        gameService.updateGameSettings(game.getId(), host.getId(), null, null, null, null, true, null);
        var shownResp = new com.example.backend.dto.GameResponse(game);
        var shownBot = shownResp.getPlayers().stream()
                .filter(p -> p.getName().startsWith("AI")).findFirst().orElseThrow();
        assertEquals(List.of(6, 6, 6), shownBot.getDice());
    }
}
