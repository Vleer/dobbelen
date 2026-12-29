package com.example.backend.service;

import com.example.backend.model.*;
import com.example.backend.dto.*;
import com.example.backend.repository.GameRepository;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import jakarta.annotation.PostConstruct;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.ThreadPoolExecutor;

@Service
public class GameService {
    private static final long RECONNECT_TIMEOUT_MS = 300_000; // 5 minutes for current player to reconnect
    private static final long HOST_INACTIVITY_TIMEOUT_MS = 3 * 60 * 60 * 1000L; // 3 hours for host when game has started
    /** Public lobby list: host must have had the lobby tab visible (presence ping) within this window */
    private static final long PUBLIC_LOBBY_HOST_PRESENCE_TTL_MS = 5 * 60 * 1000L;

    private final Map<String, Game> games = new ConcurrentHashMap<>();
    private final Set<String> processingAITurns = ConcurrentHashMap.newKeySet(); // Track games currently processing AI
                                                                                 // turns
    /** Games running a results-only (headless) simulation: per-move broadcasts are suppressed. */
    private final Set<String> headlessSimulationsRunning = ConcurrentHashMap.newKeySet();
    /** Simulations driven by their own loop (headless or paced visible): no scheduler AI/timers. */
    private final Set<String> simulationLoopsRunning = ConcurrentHashMap.newKeySet();
    /** Last activity timestamp (gameId:playerId -> epoch ms) for disconnect/reconnect timeout */
    private final Map<String, Long> lastActivityByGameAndPlayer = new ConcurrentHashMap<>();
    /**
     * Pending delayed tasks per game so they can be cancelled when the game goes away. Without this
     * the {@link ScheduledFuture}s pile up in the scheduler queue for finished/cancelled games.
     */
    private final Map<String, Set<ScheduledFuture<?>>> pendingTasksByGame = new ConcurrentHashMap<>();

    private final ScheduledThreadPoolExecutor gameTaskScheduler;
    private final ThreadPoolExecutor aiTurnExecutor;

    public GameService(
            @Qualifier("gameTaskScheduler") ScheduledThreadPoolExecutor gameTaskScheduler,
            @Qualifier("aiTurnExecutor") ThreadPoolExecutor aiTurnExecutor) {
        this.gameTaskScheduler = gameTaskScheduler;
        this.aiTurnExecutor = aiTurnExecutor;
    }

    @Autowired
    private SimpMessagingTemplate messagingTemplate;

    @Autowired
    private GameRepository gameRepository;

    @Autowired
    private EasyAIService easyAIService;

    @Autowired
    private MediumAIService mediumAIService;

    @Autowired
    private HardAIService hardAIService;

    @Autowired
    private OefaBotService oefaBotService = new OefaBotService();

    @Autowired
    private SphinxBotService sphinxBotService = new SphinxBotService();

    /**
     * On startup, clear all in-memory games.
     * This ensures that when a new version of the application is published,
     * stale games from previous versions are cleaned up.
     */
    @PostConstruct
    public void clearGamesOnStartup() {
        games.clear();
        gameRepository.deleteAll();
        System.out.println("STARTUP: Cleared all in-memory games");
    }

    private static final int MAX_PLAYERS = 8;
    private static final int MAX_PLAYER_NAME_LENGTH = 20;

    /**
     * Verify that {@code token} really belongs to {@code playerId} in this game.
     *
     * <p>Player ids were previously treated as a credential, but they are broadcast to every client
     * in the game payload and appear in URLs. That let any caller impersonate any player: read their
     * hidden dice, bid for them, or act as the host. The per-player session token is now the real
     * credential and is only ever issued to the client that created that player.
     *
     * @throws SecurityException if the player exists but the token does not match
     */
    public Player authenticate(Game game, String playerId, String token) {
        if (playerId == null || playerId.isBlank()) {
            throw new SecurityException("Missing player id");
        }
        Player player = game.getPlayers().stream()
                .filter(p -> p.getId().equals(playerId))
                .findFirst()
                // Bot-game spectators keep their token and may read the
                // (dice-hidden) game, they just cannot act as players.
                .orElseGet(() -> game.getSpectator(playerId));
        if (player == null) {
            throw new IllegalArgumentException("Player not found in game");
        }
        if (!player.matchesToken(token)) {
            throw new SecurityException("Invalid player token");
        }
        return player;
    }

    /** Convenience overload that loads the game first. */
    public Player authenticate(String gameId, String playerId, String token) {
        return authenticate(getGame(gameId), playerId, token);
    }

    /**
     * Schedule a one-shot delayed task on the shared scheduler and remember it, so it can be
     * cancelled when the game is removed. Replaces the previous
     * {@code new java.util.Timer().schedule(...)} which leaked a thread per call.
     */
    private void scheduleForGame(String gameId, long delayMs, Runnable task) {
        // Holds the scheduled handle so the task can deregister itself once it has run.
        java.util.concurrent.atomic.AtomicReference<ScheduledFuture<?>> selfRef =
                new java.util.concurrent.atomic.AtomicReference<>();
        try {
            ScheduledFuture<?> future = gameTaskScheduler.schedule(() -> {
                // The game may have been removed/cancelled while we were waiting.
                if (!games.containsKey(gameId)) {
                    ScheduledFuture<?> self = selfRef.get();
                    if (self != null) {
                        forgetTask(gameId, self);
                    }
                    return;
                }
                try {
                    task.run();
                } finally {
                    ScheduledFuture<?> self = selfRef.get();
                    if (self != null) {
                        forgetTask(gameId, self);
                    }
                }
            }, delayMs, java.util.concurrent.TimeUnit.MILLISECONDS);
            selfRef.set(future);

            Set<ScheduledFuture<?>> pending = pendingTasksByGame.computeIfAbsent(gameId,
                    id -> ConcurrentHashMap.newKeySet());
            pending.add(future);
        } catch (RejectedExecutionException e) {
            // Scheduler is shutting down - nothing left to schedule for.
            System.err.println("Could not schedule task for game " + gameId + ": " + e.getMessage());
        }
    }

    private void forgetTask(String gameId, ScheduledFuture<?> future) {
        Set<ScheduledFuture<?>> pending = pendingTasksByGame.get(gameId);
        if (pending != null) {
            pending.remove(future);
            if (pending.isEmpty()) {
                pendingTasksByGame.remove(gameId, pending);
            }
        }
    }

    /**
     * Remove a game and every piece of per-game state we keep in memory. Previously only the
     * {@code games} entry was dropped; the reconnect-activity map, the AI services' per-game maps
     * and the HardAI history lists kept growing for every game the server had ever hosted.
     */
    private void removeGame(String gameId) {
        games.remove(gameId);

        // Cancel any pending delayed work (countdown, reveal timers, auto-continue, next round).
        Set<ScheduledFuture<?>> pending = pendingTasksByGame.remove(gameId);
        if (pending != null) {
            pending.forEach(f -> f.cancel(false));
        }

        processingAITurns.remove(gameId);
        headlessSimulationsRunning.remove(gameId);
        simulationLoopsRunning.remove(gameId);

        // Drop reconnect/heartbeat timestamps belonging to this game.
        String prefix = gameId + ":";
        lastActivityByGameAndPlayer.keySet().removeIf(key -> key.startsWith(prefix));

        easyAIService.clearGame(gameId);
        mediumAIService.clearGame(gameId);
        hardAIService.clearGame(gameId);
        if (oefaBotService != null) {
            oefaBotService.clearGame(gameId);
        }
        if (sphinxBotService != null) {
            sphinxBotService.clearGame(gameId);
        }
    }

    /** Validate a player name: AI players have prefixed names; human players are alphanumeric, max 12 chars. */
    private void validatePlayerName(String name) {
        if (name == null || name.isEmpty()) {
            throw new IllegalArgumentException("Player name cannot be empty");
        }
        boolean isAi = isAiPlayerName(name);
        if (!isAi && !name.matches("[a-zA-Z0-9]{1,12}")) {
            throw new IllegalArgumentException(
                    "Player name must be letters/numbers only, max 12 characters: " + name);
        }
        if (name.length() > MAX_PLAYER_NAME_LENGTH) {
            throw new IllegalArgumentException("Player name too long: " + name);
        }
    }

    /**
     * OefaBot's strategy was solved for the 2-player (1v1) Classic game with
     * 3 dice — nowhere else. {@code playerCount} is the seated player count
     * the game would have with OefaBot in it.
     */
    private static void assertOefaEligible(GameMode mode, int diceCount, boolean hasOefa, int playerCount) {
        if (hasOefa && !(mode == GameMode.CLASSIC && diceCount == 3 && playerCount == 2)) {
            throw new IllegalArgumentException(
                    "OefaBot only supports 1v1 Classic Dobbelen with 3 dice per player");
        }
    }

    /**
     * Start-time OefaBot gate (the only place the 1v1 limit is enforced for
     * multiplayer games): the players who will actually play — seated
     * non-spectators, or just the bots in a bot game — must be exactly two
     * in Classic with 3 dice when OefaBot is among them.
     */
    private static void assertOefaStartEligible(Game game, List<Player> playing) {
        boolean hasOefa = playing.stream().anyMatch(p -> OefaBotService.AI_TYPE.equals(p.getAiType()));
        if (hasOefa && !(game.getGameMode() == GameMode.CLASSIC
                && game.getStartingDiceCount() == 3 && playing.size() == 2)) {
            throw new IllegalArgumentException(
                    "OefaBot only supports 1v1 Classic Dobbelen with 3 dice per player"
                            + " — spectate or remove extra players before starting");
        }
    }

    public Game createGame(List<String> playerNames) {
        return createGame(playerNames, GameMode.CLASSIC, GameRules.DEFAULT_DICE_PER_PLAYER);
    }

    public Game createGame(List<String> playerNames, GameMode gameMode, int startingDiceCount) {
        // 2-player games exist only with a 1v1-capable bot (OefaBot or SphinxBot); everything else needs 3+.
        boolean bot1v1 = playerNames != null && playerNames.size() == 2
                && playerNames.stream().anyMatch(n -> {
                    String aiType = resolveAiTypeFromName(n);
                    return OefaBotService.AI_TYPE.equals(aiType) || SphinxBotService.AI_TYPE.equals(aiType);
                });
        if (playerNames == null || (playerNames.size() < 3 && !bot1v1)) {
            throw new IllegalArgumentException("Game requires at least 3 players");
        }
        if (playerNames.size() > MAX_PLAYERS) {
            throw new IllegalArgumentException("Game supports at most " + MAX_PLAYERS + " players");
        }
        int diceCount = GameRules.normalizeDicePerPlayer(startingDiceCount);
        GameMode mode = gameMode != null ? gameMode : GameMode.CLASSIC;

        List<Player> players = new ArrayList<>();
        for (int i = 0; i < playerNames.size(); i++) {
            String color = COLOR_ORDER[i % COLOR_ORDER.length];
            String name = playerNames.get(i);
            validatePlayerName(name);
            String aiType = resolveAiTypeFromName(name);
            System.out.println("Creating player " + name + " with color " + color + " (AI: " + aiType + ")");
            players.add(new Player(name, color, aiType));
        }

        assertOefaEligible(mode, diceCount,
                players.stream().anyMatch(p -> OefaBotService.AI_TYPE.equals(p.getAiType())),
                players.size());

        Game game = new Game(players);
        game.setGameMode(mode);
        game.setStartingDiceCount(diceCount);

        // Roll initial dice for all players
        for (Player player : game.getPlayers()) {
            player.rollDice(diceCount);
        }

        games.put(game.getId(), game);
        gameRepository.save(game);
        return game;
    }

    public Game createGame(List<CreateGameRequest.PlayerInfo> playerInfos, boolean usePlayerInfo) {
        return createGame(playerInfos, usePlayerInfo, GameMode.CLASSIC, GameRules.DEFAULT_DICE_PER_PLAYER);
    }

    public Game createGame(List<CreateGameRequest.PlayerInfo> playerInfos, boolean usePlayerInfo,
            GameMode gameMode, int startingDiceCount) {
        boolean bot1v1 = playerInfos != null && playerInfos.size() == 2
                && playerInfos.stream().anyMatch(i -> {
                    String aiType = i.getAiType() != null ? i.getAiType() : resolveAiTypeFromName(i.getName());
                    return OefaBotService.AI_TYPE.equals(aiType) || SphinxBotService.AI_TYPE.equals(aiType);
                });
        if (playerInfos == null || (playerInfos.size() < 3 && !bot1v1)) {
            throw new IllegalArgumentException("Game requires at least 3 players");
        }
        if (playerInfos.size() > MAX_PLAYERS) {
            throw new IllegalArgumentException("Game supports at most " + MAX_PLAYERS + " players");
        }
        int diceCount = GameRules.normalizeDicePerPlayer(startingDiceCount);
        GameMode mode = gameMode != null ? gameMode : GameMode.CLASSIC;

        List<Player> players = new ArrayList<>();
        for (int i = 0; i < playerInfos.size(); i++) {
            CreateGameRequest.PlayerInfo info = playerInfos.get(i);
            validatePlayerName(info.getName());
            String color = COLOR_ORDER[i % COLOR_ORDER.length];
            System.out.println("Creating player " + info.getName() + " with color " + color +
                    " (AI: " + info.isAI() + ", type: " + info.getAiType() + ")");
            players.add(new Player(info.getName(), color, info.getAiType()));
        }

        assertOefaEligible(mode, diceCount,
                players.stream().anyMatch(p -> OefaBotService.AI_TYPE.equals(p.getAiType())),
                players.size());

        Game game = new Game(players);
        game.setGameMode(mode);
        game.setStartingDiceCount(diceCount);

        // Roll initial dice for all players
        for (Player player : game.getPlayers()) {
            player.rollDice(diceCount);
        }

        games.put(game.getId(), game);
        gameRepository.save(game);
        return game;
    }

    public Game getGame(String gameId) {
        Game game = games.get(gameId);
        if (game != null) {
            return game;
        }

        return gameRepository.findById(gameId)
                .map(loaded -> {
                    games.put(gameId, loaded);
                    return loaded;
                })
                .orElseThrow(() -> new IllegalArgumentException("Game not found: " + gameId));
    }

    public List<Game> getAllGames() {
        List<Game> inMemory = new ArrayList<>(games.values());
        if (!inMemory.isEmpty()) {
            return inMemory;
        }
        return gameRepository.findAll();
    }

    public void startNewRound(String gameId) {
        Game game = getGame(gameId);
        System.out.println("🔄 NEW_ROUND: startNewRound called for game " + gameId + " at " + System.currentTimeMillis()
                + ", showAllDice=" + (game != null ? game.isShowAllDice() : "null"));
        
        // Game may have been removed (e.g. last players left)
        if (game == null) {
            System.out.println("NEW_ROUND: Game " + gameId + " no longer exists, skipping");
            return;
        }

        if (game.hasGameWinner()) {
            System.out.println("Game already has winner, not starting new round");
            return; // Don't start new round if game is over
        }

        // Liar's Dice is a single game: hands continue via continueGame(), never rounds.
        if (game.getGameMode() == GameMode.LIARS_DICE) {
            System.out.println("Liar's Dice game has no rounds, not starting new round");
            return;
        }

        System.out.println("Starting new round " + (game.getRoundNumber() + 1) + " for game " + gameId);

        // Round reset: bring everyone back with a full set of dice.
        // Elimination (and dice loss in Mixed) is per-round only.
        game.getEliminatedPlayers().clear();
        for (Player player : game.getPlayers()) {
            player.resetForRound(game.getStartingDiceCount());
            player.rollDice(game.getStartingDiceCount());
        }

        // Always start the round with the dealer (button already advanced at round end)
        if (game.getDealerIndex() < game.getPlayers().size()) {
            game.setCurrentPlayerIndex(game.getDealerIndex());
        }
        game.markRoundStartDealer();
        game.setCurrentBid(null);
        game.setPreviousBid(null);
        game.setWinner(null);
        game.setState(GameState.IN_PROGRESS);
        game.setRoundNumber(game.getRoundNumber() + 1);
        // Simulate pacing is per round: restart the round clock/move counter.
        game.setSimulationStartedAtMs(System.currentTimeMillis());
        game.setSimulationMoveCount(0);
        game.setTwoPlayerRoundStartIndex(null);
        game.setShowAllDice(false);
        game.clearCurrentHandBidHistory();

        Player newCurrent = game.getCurrentPlayer();
        if (newCurrent != null) recordActivity(gameId, newCurrent.getId());
        if (game.isBotGameStepMode()) {
            prepareNextStepDecision(game, gameId);
            game.recordStepSnapshot();
        }
        System.out.println("New round started. State: " + game.getState() + ", Current player: "
                + (newCurrent != null ? newCurrent.getName() : "none") + ", Dealer: "
                + (game.getDealer() != null ? game.getDealer().getName() : "none"));
        broadcastGameUpdate(gameId);
    }

    // Use GameRules for bid validation and dice counting

    public GameResult processDoubt(String gameId, String doubtingPlayerId) {
        recordActivity(gameId, doubtingPlayerId);
        Game game = getGame(gameId);
        // Verify the doubting player is an active (non-eliminated) member of this game
        boolean isActivePlayer = game.getActivePlayers().stream()
                .anyMatch(p -> p.getId().equals(doubtingPlayerId));
        if (!isActivePlayer) {
            throw new IllegalArgumentException("Player is not an active participant in this game");
        }
        Bid currentBid = game.getCurrentBid();
        
        if (currentBid == null) {
            throw new IllegalStateException("No current bid to doubt");
        }
        if (currentBid.getPlayerId() != null && currentBid.getPlayerId().equals(doubtingPlayerId)) {
            throw new IllegalArgumentException("Cannot doubt your own bid");
        }

        List<Player> activePlayers = game.getActivePlayers();
        // Ones are wild only in Liar's Dice (and only towards non-one bids);
        // Classic/Mixed count exact face matches, as before.
        int actualCount = com.example.backend.model.GameRules.countDiceWithValue(activePlayers,
                currentBid.getFaceValue(), game.getGameMode().wildOnesFor(currentBid.getFaceValue()));
        game.incrementHandSequence();
        
        System.out.println("DOUBT: Player " + doubtingPlayerId + " doubted " +
                currentBid.getQuantity() + " " + currentBid.getFaceValue() + "s. " +
                "Actual count: " + actualCount);

        String eliminatedPlayerId;
        if (actualCount >= currentBid.getQuantity()) {
            // Bid was accurate or understated - doubter is eliminated
            eliminatedPlayerId = doubtingPlayerId;
        } else {
            // Bid was overstated - bidder is eliminated
            eliminatedPlayerId = currentBid.getPlayerId();
        }

        // Store previous round players before rerolling (deep copy) - only active
        // players
        List<Player> previousPlayers = new ArrayList<>();
        for (Player player : activePlayers) {
            Player copy = new Player(player.getName());
            copy.setId(player.getId());
            copy.setDice(new ArrayList<>(player.getDice())); // Copy dice values
            copy.setDiceCount(player.getDiceCount()); // Pool size at reveal (pre-loss)
            copy.setEliminated(player.isEliminated());
            copy.setWinTokens(player.getWinTokens());
            copy.setColor(player.getColor()); // Copy color so it's available even if player leaves
            copy.setAiType(player.getAiType()); // Copy aiType for completeness
            previousPlayers.add(copy);
        }
        game.setPreviousRoundPlayers(previousPlayers);

        // Store result data
        game.setLastActualCount(actualCount);
        game.setLastBidQuantity(currentBid.getQuantity());
        game.setLastBidFaceValue(currentBid.getFaceValue());
        game.setLastBidPlayerId(currentBid.getPlayerId());
        game.setLastEliminatedPlayerId(eliminatedPlayerId);
        game.setLastActionPlayerId(doubtingPlayerId);
        game.setLastActionType(BidType.DOUBT);

        hardAIService.learnFromReveal(game);
        if (sphinxBotService != null) sphinxBotService.learnFromReveal(game);

        // Add the DOUBT action to current hand history
        Bid doubtAction = new Bid(doubtingPlayerId, 0, 0, BidType.DOUBT);
        game.addBidToCurrentHand(doubtAction);
        System.out.println("📝 Added DOUBT action to history. Current hand history size: "
                + game.getCurrentHandBidHistory().size());

        // Show all dice for 15 seconds
        System.out
                .println("🎲 DOUBT: Setting showAllDice=true for game " + gameId + " at " + System.currentTimeMillis());
        game.setShowAllDice(true);
        game.setCanContinue(false); // Disable continue button initially
        broadcastGameUpdate(gameId); // Broadcast dice reveal
        System.out.println("🎲 DOUBT: Broadcasted game update with showAllDice=true for game " + gameId);

        // Apply the loss: eliminated outright (Classic) or down one die
        // (Liar's Dice / Mixed, eliminated only when that was the last die).
        game.applyHandLoss(eliminatedPlayerId);

        // Reset the current bid after elimination
        game.setCurrentBid(null);

        // After elimination, the turn should start with the dealer or next
        // non-eliminated player after dealer
        int dealerIndex = game.getDealerIndex();
        int attempts = 0;
        int nextIndex = dealerIndex;

        // Find the next non-eliminated player starting from the dealer
        while (game.getEliminatedPlayers().contains(game.getPlayers().get(nextIndex).getId())
                && attempts < game.getPlayers().size()) {
            nextIndex = (nextIndex + 1) % game.getPlayers().size();
            attempts++;
        }
        game.setCurrentPlayerIndex(nextIndex);
        // Button follows who starts this hand; round-end rotation still uses roundStartDealerIndex
        game.syncDealerToHandStarter(nextIndex);

        // If elimination resulted in 2 active players, set the start index for the
        // 2-player phase
        List<Player> activeAfterElimination = game.getActivePlayers();
        if (activeAfterElimination.size() == 2 && game.getTwoPlayerRoundStartIndex() == null) {
            // If eliminated player had the dealer button, the next non-eliminated after
            // them starts
            int startIndex;
            int eliminatedIndex = -1;
            for (int i = 0; i < game.getPlayers().size(); i++) {
                if (game.getPlayers().get(i).getId().equals(eliminatedPlayerId)) {
                    eliminatedIndex = i;
                    break;
                }
            }
            if (eliminatedIndex == game.getRoundStartDealerIndex()) {
                // Find next non-eliminated player after the eliminated round-start dealer
                int idx = (eliminatedIndex + 1) % game.getPlayers().size();
                int attempts2 = 0;
                while (game.getEliminatedPlayers().contains(game.getPlayers().get(idx).getId())
                        && attempts2 < game.getPlayers().size()) {
                    idx = (idx + 1) % game.getPlayers().size();
                    attempts2++;
                }
                startIndex = idx;
            } else {
                // Otherwise, keep the current player as the one to start the 2-player phase
                startIndex = game.getCurrentPlayerIndex();
            }
            game.setTwoPlayerRoundStartIndex(startIndex);
        }

        // If one player left, they win the round; finish round and schedule next. Otherwise enable continue.
        if (activeAfterElimination.size() == 1) {
            Player roundWinner = activeAfterElimination.get(0);
            finishRoundWithOneWinner(game, gameId, roundWinner);
        } else {
            scheduleEnableContinue(gameId);
        }

        // Record authoritative results after gameWinner/round state is final.
        game.recordRevealStats();

        // Re-broadcast so clients see updated dealer / turn after elimination
        broadcastGameUpdate(gameId);

        return new GameResult(game, eliminatedPlayerId, actualCount, currentBid.getQuantity());
    }

    public GameResult processSpotOn(String gameId, String spotOnPlayerId) {
        recordActivity(gameId, spotOnPlayerId);
        Game game = getGame(gameId);
        // Verify the player is an active (non-eliminated) member of this game
        boolean isActivePlayer = game.getActivePlayers().stream()
                .anyMatch(p -> p.getId().equals(spotOnPlayerId));
        if (!isActivePlayer) {
            throw new IllegalArgumentException("Player is not an active participant in this game");
        }
        Bid currentBid = game.getCurrentBid();
        
        if (currentBid == null) {
            throw new IllegalStateException("No current bid to call spot on");
        }

        List<Player> activePlayers = game.getActivePlayers();
        // Ones are wild only in Liar's Dice (and only towards non-one bids);
        // Classic/Mixed count exact face matches, as before.
        int actualCount = com.example.backend.model.GameRules.countDiceWithValue(activePlayers,
                currentBid.getFaceValue(), game.getGameMode().wildOnesFor(currentBid.getFaceValue()));
        game.incrementHandSequence();
        
        System.out.println("SPOT ON: Player " + spotOnPlayerId + " called spot on for " +
                currentBid.getQuantity() + " " + currentBid.getFaceValue() + "s. " +
                "Actual count: " + actualCount);

        if (actualCount == currentBid.getQuantity()) {
            // Store previous round players before rerolling (deep copy) - only active
            // players
            List<Player> previousPlayers = new ArrayList<>();
            for (Player player : activePlayers) {
                Player copy = new Player(player.getName());
                copy.setId(player.getId());
                copy.setDice(new ArrayList<>(player.getDice())); // Copy dice values
            copy.setDiceCount(player.getDiceCount()); // Pool size at reveal (pre-loss)
                copy.setEliminated(player.isEliminated());
                copy.setWinTokens(player.getWinTokens());
                copy.setColor(player.getColor()); // Copy color so it's available even if player leaves
                copy.setAiType(player.getAiType()); // Copy aiType for completeness
                previousPlayers.add(copy);
            }
            game.setPreviousRoundPlayers(previousPlayers);

            // Store result data
            game.setLastActualCount(actualCount);
            game.setLastBidQuantity(currentBid.getQuantity());
            game.setLastBidFaceValue(currentBid.getFaceValue());
            game.setLastBidPlayerId(currentBid.getPlayerId());
            game.setLastEliminatedPlayerId(null); // No elimination for correct spot-on
            game.setLastActionPlayerId(spotOnPlayerId);
            game.setLastActionType(BidType.SPOT_ON);

            hardAIService.learnFromReveal(game);
        if (sphinxBotService != null) sphinxBotService.learnFromReveal(game);

            // Add the SPOT_ON action to current hand history
            Bid spotOnAction = new Bid(spotOnPlayerId, 0, 0, BidType.SPOT_ON);
            game.addBidToCurrentHand(spotOnAction);
            System.out.println("📝 Added SPOT_ON (correct) action to history. Current hand history size: "
                    + game.getCurrentHandBidHistory().size());

            // Show all dice for 15 seconds
            System.out.println("🎲 SPOT_ON_CORRECT: Setting showAllDice=true for game " + gameId + " at "
                    + System.currentTimeMillis());
            game.setShowAllDice(true);
            game.setCanContinue(false); // Disable continue button initially
            broadcastGameUpdate(gameId); // Broadcast dice reveal
            System.out.println("🎲 SPOT_ON_CORRECT: Broadcasted game update with showAllDice=true for game " + gameId);
            
            // Spot on is correct - round resets with same players
            // Reset the current bid
            game.setCurrentBid(null);

            // After a correct spot-on, start with the dealer
            int dealerIndex = game.getDealerIndex();
            int attempts = 0;
            int nextIndex = dealerIndex;

            // Find the next non-eliminated player starting from the dealer
            while (game.getEliminatedPlayers().contains(game.getPlayers().get(nextIndex).getId())
                    && attempts < game.getPlayers().size()) {
                nextIndex = (nextIndex + 1) % game.getPlayers().size();
                attempts++;
            }
            game.setCurrentPlayerIndex(nextIndex);
            game.syncDealerToHandStarter(nextIndex);

            // Schedule to enable continue button after 15 seconds
            scheduleEnableContinue(gameId);
        } else {
            // Store previous round players before rerolling (deep copy) - only active
            // players
            List<Player> previousPlayers = new ArrayList<>();
            for (Player player : activePlayers) {
                Player copy = new Player(player.getName());
                copy.setId(player.getId());
                copy.setDice(new ArrayList<>(player.getDice())); // Copy dice values
            copy.setDiceCount(player.getDiceCount()); // Pool size at reveal (pre-loss)
                copy.setEliminated(player.isEliminated());
                copy.setWinTokens(player.getWinTokens());
                copy.setColor(player.getColor()); // Copy color so it's available even if player leaves
                copy.setAiType(player.getAiType()); // Copy aiType for completeness
                previousPlayers.add(copy);
            }
            game.setPreviousRoundPlayers(previousPlayers);

            // Store result data
            game.setLastActualCount(actualCount);
            game.setLastBidQuantity(currentBid.getQuantity());
            game.setLastBidFaceValue(currentBid.getFaceValue());
            game.setLastBidPlayerId(currentBid.getPlayerId());
            game.setLastEliminatedPlayerId(spotOnPlayerId);
            game.setLastActionPlayerId(spotOnPlayerId);
            game.setLastActionType(BidType.SPOT_ON);

            hardAIService.learnFromReveal(game);
        if (sphinxBotService != null) sphinxBotService.learnFromReveal(game);

            // Add the SPOT_ON action to current hand history
            Bid spotOnAction = new Bid(spotOnPlayerId, 0, 0, BidType.SPOT_ON);
            game.addBidToCurrentHand(spotOnAction);
            System.out.println("📝 Added SPOT_ON (wrong) action to history. Current hand history size: "
                    + game.getCurrentHandBidHistory().size());

            // Show all dice for 15 seconds
            System.out.println("🎲 SPOT_ON_WRONG: Setting showAllDice=true for game " + gameId + " at "
                    + System.currentTimeMillis());
            game.setShowAllDice(true);
            game.setCanContinue(false); // Disable continue button initially
            broadcastGameUpdate(gameId); // Broadcast dice reveal
            System.out.println("🎲 SPOT_ON_WRONG: Broadcasted game update with showAllDice=true for game " + gameId);

            // Spot on is wrong - spot-on player loses (out, or down one die in dice-loss modes)
            game.applyHandLoss(spotOnPlayerId);

            // Reset the current bid after elimination
            game.setCurrentBid(null);

            // After elimination, the turn should start with the dealer or next
            // non-eliminated player after dealer
            int dealerIndex = game.getDealerIndex();
            int attempts = 0;
            int nextIndex = dealerIndex;

            // Find the next non-eliminated player starting from the dealer
            while (game.getEliminatedPlayers().contains(game.getPlayers().get(nextIndex).getId())
                    && attempts < game.getPlayers().size()) {
                nextIndex = (nextIndex + 1) % game.getPlayers().size();
                attempts++;
            }
            game.setCurrentPlayerIndex(nextIndex);
            // Button follows who starts this hand; round-end rotation still uses roundStartDealerIndex
            game.syncDealerToHandStarter(nextIndex);

            // If elimination resulted in 2 active players, set the start index for the
            // 2-player phase
            List<Player> activeAfterElimination = game.getActivePlayers();
            if (activeAfterElimination.size() == 2 && game.getTwoPlayerRoundStartIndex() == null) {
                int startIndex;
                int eliminatedIndex = -1;
                for (int i = 0; i < game.getPlayers().size(); i++) {
                    if (game.getPlayers().get(i).getId().equals(spotOnPlayerId)) {
                        eliminatedIndex = i;
                        break;
                    }
                }
                if (eliminatedIndex == game.getRoundStartDealerIndex()) {
                    // Find next non-eliminated player after the eliminated round-start dealer
                    int idx = (eliminatedIndex + 1) % game.getPlayers().size();
                    int attempts2 = 0;
                    while (game.getEliminatedPlayers().contains(game.getPlayers().get(idx).getId())
                            && attempts2 < game.getPlayers().size()) {
                        idx = (idx + 1) % game.getPlayers().size();
                        attempts2++;
                    }
                    startIndex = idx;
                } else {
                    // Otherwise, keep the current player as the one to start the 2-player phase
                    startIndex = game.getCurrentPlayerIndex();
                }
                game.setTwoPlayerRoundStartIndex(startIndex);
            }

            // If one player left, they win the round; finish round and schedule next. Otherwise enable continue.
            if (activeAfterElimination.size() == 1) {
                Player roundWinner = activeAfterElimination.get(0);
                finishRoundWithOneWinner(game, gameId, roundWinner);
            } else {
                scheduleEnableContinue(gameId);
            }
        }

        // Record authoritative results after gameWinner/round state is final.
        game.recordRevealStats();

        // Re-broadcast so clients see updated dealer / turn after spot-on resolution
        broadcastGameUpdate(gameId);

        // Dice will be hidden when continue is pressed, not automatically

        return new GameResult(game, spotOnPlayerId, actualCount, currentBid.getQuantity());
    }

    public GameResult processBid(String gameId, String playerId, int quantity, int faceValue) {
        recordActivity(gameId, playerId);
        Game game = getGame(gameId);

        // Validate dice face value and quantity bounds
        if (faceValue < 1 || faceValue > 6) {
            throw new IllegalArgumentException("Face value must be between 1 and 6");
        }
        int maxPossibleDice = game.getActivePlayers().stream()
                .mapToInt(Player::getDiceCount)
                .sum();
        if (quantity < 1 || quantity > maxPossibleDice) {
            throw new IllegalArgumentException("Quantity must be between 1 and " + maxPossibleDice);
        }

        if (game.getState() != GameState.IN_PROGRESS) {
            throw new IllegalStateException("Game is not in progress. Current state: " + game.getState());
        }

        Player currentPlayer = game.getCurrentPlayer();
        if (currentPlayer == null) {
            throw new IllegalArgumentException("No current player found");
        }

        if (!currentPlayer.getId().equals(playerId)) {
            throw new IllegalArgumentException("It's not this player's turn. Current player: " + currentPlayer.getId()
                    + ", Requested player: " + playerId);
        }

        if (game.getEliminatedPlayers().contains(playerId)) {
            throw new IllegalArgumentException("Player is eliminated");
        }

        Bid newBid = new Bid(playerId, quantity, faceValue, BidType.RAISE);

        if (!com.example.backend.model.GameRules.isBidValid(newBid, game.getCurrentBid())) {
            String currentBidStr = game.getCurrentBid() != null
                    ? game.getCurrentBid().getQuantity() + " of " + game.getCurrentBid().getFaceValue()
                    : "none";
            throw new IllegalArgumentException("Invalid bid. Current bid: " + currentBidStr +
                    ", New bid: " + quantity + " of " + faceValue + ". Must increase quantity or face value");
        }

        // Store the current bid as previous before setting the new one
        Bid previousBid = game.getCurrentBid();
        game.setPreviousBid(previousBid);
        game.setCurrentBid(newBid);

        // Add the bid to the current hand history
        game.addBidToCurrentHand(newBid);
        System.out.println("📝 Added RAISE action to history. Current hand history size: "
                + game.getCurrentHandBidHistory().size());

        hardAIService.onBidPlaced(game, currentPlayer, quantity, faceValue, previousBid);

        // Move to next player
        int oldPlayerIndex = game.getCurrentPlayerIndex();
        game.setCurrentPlayerIndex((game.getCurrentPlayerIndex() + 1) % game.getPlayers().size());

        // Skip eliminated players - ensure we don't get stuck in infinite loop
        int attempts = 0;
        while (game.getEliminatedPlayers().contains(game.getCurrentPlayer().getId())
                && attempts < game.getPlayers().size()) {
            game.setCurrentPlayerIndex((game.getCurrentPlayerIndex() + 1) % game.getPlayers().size());
            attempts++;
        }

        System.out.println("TURN CHANGE: Player " + playerId + " made bid, moved from index " + oldPlayerIndex + " to "
                + game.getCurrentPlayerIndex() + ", current player: " + game.getCurrentPlayer().getId());

        return new GameResult(game, null, 0, 0);
    }

    public static class GameResult {
        private final Game game;
        private final String eliminatedPlayerId;
        private final int actualCount;
        private final int bidQuantity;

        public GameResult(Game game, String eliminatedPlayerId, int actualCount, int bidQuantity) {
            this.game = game;
            this.eliminatedPlayerId = eliminatedPlayerId;
            this.actualCount = actualCount;
            this.bidQuantity = bidQuantity;
        }

        public Game getGame() { return game; }
        public String getEliminatedPlayerId() { return eliminatedPlayerId; }
        public int getActualCount() { return actualCount; }
        public int getBidQuantity() { return bidQuantity; }
    }

    // Multiplayer methods
    public Game createMultiplayerGame(boolean isPrivate) {
        return createMultiplayerGame(isPrivate, GameMode.CLASSIC, GameRules.DEFAULT_DICE_PER_PLAYER);
    }

    public Game createMultiplayerGame(boolean isPrivate, GameMode gameMode, int startingDiceCount) {
        Game game = new Game();
        game.setMultiplayer(true);
        game.setPrivate(isPrivate);
        game.setMaxPlayers(4);
        game.setGameMode(gameMode);
        game.setStartingDiceCount(startingDiceCount);
        game.setWaitingForPlayers(true);
        game.setState(GameState.WAITING_FOR_PLAYERS);
        game.setLastHostLobbyPresenceAt(System.currentTimeMillis());
        games.put(game.getId(), game);
        return game;
    }

    /**
     * Host-only: change game mode / starting dice while the lobby is waiting.
     * Guests see the new settings on the next broadcast.
     */
    public Game updateGameSettings(String gameId, String requestingPlayerId,
            GameMode gameMode, int startingDiceCount) {
        return updateGameSettings(gameId, requestingPlayerId, gameMode, startingDiceCount, null, null);
    }

    /**
     * Partial lobby settings update: any null argument leaves that setting
     * unchanged (mode/dice sent together by the mode selector, bot-game
     * fields sent on their own by the bot-game toggle).
     */
    public Game updateGameSettings(String gameId, String requestingPlayerId,
            GameMode gameMode, Integer startingDiceCount, Boolean botGame, Integer botGameDelayMs) {
        return updateGameSettings(gameId, requestingPlayerId, gameMode, startingDiceCount,
                botGame, botGameDelayMs, null, null);
    }

    public Game updateGameSettings(String gameId, String requestingPlayerId,
            GameMode gameMode, Integer startingDiceCount, Boolean botGame, Integer botGameDelayMs,
            Boolean simulate, Integer simulateMsPerMove) {
        return updateGameSettings(gameId, requestingPlayerId, gameMode, startingDiceCount,
                botGame, botGameDelayMs, simulate, null, simulateMsPerMove, null);
    }

    public Game updateGameSettings(String gameId, String requestingPlayerId,
            GameMode gameMode, Integer startingDiceCount, Boolean botGame, Integer botGameDelayMs,
            Boolean simulate, Integer simulateMsPerMove, Integer simulateGameCount) {
        return updateGameSettings(gameId, requestingPlayerId, gameMode, startingDiceCount,
                botGame, botGameDelayMs, simulate, null, simulateMsPerMove, simulateGameCount);
    }

    public Game updateGameSettings(String gameId, String requestingPlayerId,
            GameMode gameMode, Integer startingDiceCount, Boolean botGame, Integer botGameDelayMs,
            Boolean simulate, Boolean simulateHeadless, Integer simulateMsPerMove, Integer simulateGameCount) {
        return updateGameSettings(gameId, requestingPlayerId, gameMode, startingDiceCount,
                botGame, botGameDelayMs, simulate, simulateHeadless, simulateMsPerMove,
                simulateGameCount, null);
    }

    public Game updateGameSettings(String gameId, String requestingPlayerId,
            GameMode gameMode, Integer startingDiceCount, Boolean botGame, Integer botGameDelayMs,
            Boolean simulate, Boolean simulateHeadless, Integer simulateMsPerMove, Integer simulateGameCount,
            Boolean botGameStepMode) {
        Game game = getGame(gameId);
        if (game.getState() != GameState.WAITING_FOR_PLAYERS) {
            throw new IllegalArgumentException("Can only change game settings in the lobby");
        }
        if (!game.isHost(requestingPlayerId)) {
            throw new IllegalArgumentException("Only the host can change game settings");
        }
        GameMode newMode = gameMode != null ? gameMode : game.getGameMode();
        int newDice = startingDiceCount != null
                ? GameRules.normalizeDicePerPlayer(startingDiceCount)
                : game.getStartingDiceCount();
        // No OefaBot enforcement mid-lobby: mode/dice may change freely and
        // the 1v1 limit is only checked when the game starts.
        game.setGameMode(newMode);
        game.setStartingDiceCount(newDice);
        for (Player player : game.getPlayers()) {
            player.setDiceCount(newDice);
        }
        if (botGame != null) {
            game.setBotGame(botGame);
        }
        if (botGameDelayMs != null) {
            game.setBotGameDelayMs(botGameDelayMs);
        }
        if (botGameStepMode != null) {
            game.setBotGameStepMode(botGameStepMode);
        }
        if (simulate != null) {
            game.setSimulate(simulate);
        }
        if (simulateHeadless != null) {
            game.setSimulateHeadless(simulateHeadless);
        }
        if (simulateMsPerMove != null) {
            game.setSimulateMsPerMove(simulateMsPerMove);
        }
        if (simulateGameCount != null) {
            game.setSimulateGameCount(simulateGameCount);
        }
        broadcastGameUpdate(gameId);
        return game;
    }

    /**
     * Lobby spectating. Anyone seated may spectate themselves (and later
     * take a seat again, if one is free). The host may additionally spectate
     * other human players — that is imposed and cannot be undone by the
     * target. Spectators sit outside {@code players}, so they never count
     * towards the player count or the two-player start minimum.
     */
    public Game setSpectator(String gameId, String requestingPlayerId, String targetPlayerId, boolean spectator) {
        Game game = getGame(gameId);
        if (game.getState() != GameState.WAITING_FOR_PLAYERS) {
            throw new IllegalArgumentException("Can only change spectators in the lobby");
        }
        if (targetPlayerId == null || targetPlayerId.isBlank()) {
            throw new IllegalArgumentException("Missing target player");
        }
        boolean self = targetPlayerId.equals(requestingPlayerId);

        if (spectator) {
            Player target = game.getPlayers().stream()
                    .filter(p -> p.getId().equals(targetPlayerId))
                    .findFirst()
                    .orElseThrow(() -> new IllegalArgumentException("Player not found in game"));
            if (target.isAI()) {
                throw new IllegalArgumentException("Bots cannot spectate");
            }
            if (!self && !game.isHost(requestingPlayerId)) {
                throw new IllegalArgumentException("Only the host can make other players spectators");
            }
            game.moveToSpectators(target, !self);
        } else {
            if (!self) {
                throw new IllegalArgumentException("Only the spectator themselves can take a seat again");
            }
            Player target = game.getSpectator(targetPlayerId);
            if (target == null) {
                throw new IllegalArgumentException("Player is not a spectator");
            }
            if (target.isHostImposedSpectator()) {
                throw new IllegalArgumentException("The host made you a spectator — you cannot undo that");
            }
            if (game.getPlayers().size() >= game.getMaxPlayers()) {
                throw new IllegalArgumentException("Game is full");
            }
            game.seatSpectator(target);
        }

        broadcastGameUpdate(gameId);
        return game;
    }

    /**
     * Host calls this while the lobby UI is visible so the game stays on the public list.
     * Idle hosts (no ping within the configured TTL) are omitted from the list;
     * the game still exists and can be rejoined via link or code.
     */
    public void recordHostLobbyPresence(String gameId, String playerId) {
        Game game = getGame(gameId);
        if (game == null) {
            throw new IllegalArgumentException("Game not found");
        }
        if (!game.isMultiplayer() || game.getState() != GameState.WAITING_FOR_PLAYERS) {
            throw new IllegalArgumentException("Lobby presence only applies while waiting for players");
        }
        if (!game.isHost(playerId)) {
            throw new IllegalArgumentException("Only the host can refresh lobby presence");
        }
        game.setLastHostLobbyPresenceAt(System.currentTimeMillis());
    }

    public List<Game> listMultiplayerLobbyGames() {
        long now = System.currentTimeMillis();
        List<Game> all = new ArrayList<>(games.values());
        return all.stream()
                .filter(g -> g.isMultiplayer())
                .filter(g -> g.getState() == GameState.WAITING_FOR_PLAYERS)
                .filter(g -> !g.isPrivate())
                .filter(g -> {
                    Long last = g.getLastHostLobbyPresenceAt();
                    if (last == null) {
                        return false;
                    }
                    return now - last <= PUBLIC_LOBBY_HOST_PRESENCE_TTL_MS;
                })
                .toList();
    }

    private static final String[] COLOR_ORDER = { "blue", "red", "green", "yellow", "brown", "cyan" };

    private String getNextColor(Game game) {
        int currentPlayerCount = game.getPlayers().size();
        return COLOR_ORDER[currentPlayerCount % COLOR_ORDER.length];
    }

    public Game joinGame(String gameId, String playerName) {
        System.out.println("JOIN ATTEMPT: GameId=" + gameId + ", PlayerName=" + playerName + ", Timestamp="
                + System.currentTimeMillis());

        Game game = getGame(gameId);
        if (game == null) {
            System.out.println("JOIN FAILED: Game not found for ID=" + gameId);
            throw new IllegalArgumentException("Game not found");
        }
        // Bot games may seat up to 4 bots even though humans still occupy
        // lobby seats pre-start (they spectate once the game starts).
        boolean botGameBotSlot = game.isBotGame() && game.isMultiplayer() && game.isWaitingForPlayers()
                && isAiPlayerName(playerName)
                && game.getPlayers().stream().filter(Player::isAI).count() < 4;
        if (!game.canJoin() && !botGameBotSlot) {
            System.out.println("JOIN FAILED: Cannot join game, current players=" + game.getPlayers().size() + ", max="
                    + game.getMaxPlayers());
            throw new IllegalArgumentException("Cannot join game");
        }

        // Validate human player name: letters and numbers only, max 12 characters
        if (playerName == null || playerName.isEmpty()) {
            throw new IllegalArgumentException("Username cannot be empty");
        }
        boolean isAiPlayer = isAiPlayerName(playerName);
        if (!isAiPlayer && !playerName.matches("[a-zA-Z0-9]{1,12}")) {
            throw new IllegalArgumentException("Username must be letters or numbers only, max 12 characters");
        }

        // Check if player with this name already exists
        boolean playerExists = game.getPlayers().stream()
                .anyMatch(p -> p.getName().equals(playerName));

        if (playerExists) {
            System.out.println("JOIN FAILED: Player already exists with name=" + playerName);
            throw new IllegalArgumentException("Player with name '" + playerName + "' already exists in this game");
        }

        String color = getNextColor(game);
        String aiType = resolveAiTypeFromName(playerName);
        // No OefaBot 1v1 enforcement when adding/joining — that is checked
        // at game start instead (see prepareStart).
        System.out.println("Assigning color " + color + " to player " + playerName + " (AI: " + aiType + ")");

        Player player = new Player(playerName, color, aiType);
        player.setDiceCount(game.getStartingDiceCount());
        game.getPlayers().add(player);
        if (game.getPlayers().size() == 1) {
            game.setHostPlayerId(player.getId());
            game.setLastHostLobbyPresenceAt(System.currentTimeMillis());
        }

        System.out.println("JOIN SUCCESS: Added player=" + playerName + ", total players=" + game.getPlayers().size()
                + ", isAI=" + (aiType != null));

        // Don't auto-start the game - let the host control when to start
        // The game will remain in WAITING_FOR_PLAYERS state until manually started

        return game;
    }

    public void addPlayerToGame(String gameId, String playerName) {
        joinGame(gameId, playerName);
    }

    /** Result of joining: the game plus the credential that proves you are the joining player. */
    public record JoinResult(Game game, Player player) {
    }

    /**
     * Join a game and hand back the new player's session token.
     *
     * <p>The token is returned exactly once, to the client that just joined. Every later request
     * must present it, which is what stops a caller from guessing or copying a player id to act as
     * somebody else.
     */
    public JoinResult joinGameWithToken(String gameId, String playerName) {
        Game game = joinGame(gameId, playerName);
        Player joined = game.getPlayers().stream()
                .filter(p -> p.getName().equals(playerName))
                .reduce((first, second) -> second)
                .orElseThrow(() -> new IllegalArgumentException("Player not found in game after join"));
        return new JoinResult(game, joined);
    }

    /**
     * Remove a player from a game that has not started yet: an AI the host added, a human who is
     * kicked, or the caller leaving the lobby.
     *
     * @param requestingPlayerId the player making the request. They are authenticated by the
     *     controller; removing somebody else is a host privilege, so proving you are the host is
     *     what authorises it.
     * @param targetPlayerId the player to remove.
     */
    public Game removePlayer(String gameId, String targetPlayerId, String requestingPlayerId) {
        System.out.println("REMOVE ATTEMPT: GameId=" + gameId + ", Target=" + targetPlayerId + ", Requester="
                + requestingPlayerId + ", Timestamp=" + System.currentTimeMillis());

        Game game = getGame(gameId);
        if (game == null) {
            System.out.println("REMOVE FAILED: Game not found for ID=" + gameId);
            throw new IllegalArgumentException("Game not found");
        }

        // Only allow removing players before game starts
        if (game.getState() != GameState.WAITING_FOR_PLAYERS) {
            System.out.println("REMOVE FAILED: Game already started, state=" + game.getState());
            throw new IllegalArgumentException("Cannot remove player after game has started");
        }

        // Removing somebody else is a host privilege; removing yourself (leaving the lobby) is not.
        if (!Objects.equals(requestingPlayerId, targetPlayerId) && !game.isHost(requestingPlayerId)) {
            System.out.println("REMOVE FAILED: Requester " + requestingPlayerId + " is not the host");
            throw new IllegalArgumentException("Only the host can remove other players");
        }

        // Find and remove the player
        if (game.isHost(targetPlayerId)) {
            throw new IllegalArgumentException("Cannot remove the host");
        }
        boolean removed = game.getPlayers().removeIf(p -> p.getId().equals(targetPlayerId));

        if (!removed) {
            System.out.println("REMOVE FAILED: Player not found with ID=" + targetPlayerId);
            throw new IllegalArgumentException("Player not found");
        }

        System.out.println("REMOVE SUCCESS: Removed player with ID=" + targetPlayerId + ", remaining players="
                + game.getPlayers().size());

        return game;
    }

    /**
     * Host-only: set seating / turn order while waiting in the lobby.
     * {@code orderedPlayerIds} must be a permutation of the current player ids.
     */
    public Game reorderPlayers(String gameId, String requestingPlayerId, List<String> orderedPlayerIds) {
        Game game = getGame(gameId);
        if (game == null) {
            throw new IllegalArgumentException("Game not found");
        }
        if (game.getState() != GameState.WAITING_FOR_PLAYERS) {
            throw new IllegalArgumentException("Can only reorder players in the lobby");
        }
        if (!game.isHost(requestingPlayerId)) {
            throw new IllegalArgumentException("Only the host can reorder players");
        }
        if (orderedPlayerIds == null || orderedPlayerIds.isEmpty()) {
            throw new IllegalArgumentException("Player order is required");
        }
        List<Player> current = game.getPlayers();
        if (orderedPlayerIds.size() != current.size()) {
            throw new IllegalArgumentException("Player order must include every player exactly once");
        }
        Map<String, Player> byId = new HashMap<>();
        for (Player p : current) {
            byId.put(p.getId(), p);
        }
        List<Player> reordered = new ArrayList<>(current.size());
        for (String id : orderedPlayerIds) {
            Player p = byId.remove(id);
            if (p == null) {
                throw new IllegalArgumentException("Unknown or duplicate player id in order: " + id);
            }
            reordered.add(p);
        }
        if (!byId.isEmpty()) {
            throw new IllegalArgumentException("Player order must include every player exactly once");
        }
        game.setPlayers(reordered);
        broadcastGameUpdate(gameId);
        return game;
    }

    /** Host-only: shuffle seating order while waiting in the lobby. */
    public Game randomizePlayerOrder(String gameId, String requestingPlayerId) {
        Game game = getGame(gameId);
        if (game == null) {
            throw new IllegalArgumentException("Game not found");
        }
        if (game.getState() != GameState.WAITING_FOR_PLAYERS) {
            throw new IllegalArgumentException("Can only reorder players in the lobby");
        }
        if (!game.isHost(requestingPlayerId)) {
            throw new IllegalArgumentException("Only the host can reorder players");
        }
        List<Player> shuffled = new ArrayList<>(game.getPlayers());
        Collections.shuffle(shuffled);
        game.setPlayers(shuffled);
        broadcastGameUpdate(gameId);
        return game;
    }

    /**
     * Leave an in-progress multiplayer game. If the leaving player is the host,
     * the entire game is cancelled. If the leaving player is the current player and there is a bid,
     * they are treated as having called "spot on" (and lost), then removed. Otherwise the player is
     * simply removed. If one or zero players remain after removal, the game is cancelled.
     * Broadcasts PLAYER_LEFT (with player name) then either GAME_UPDATED or GAME_CANCELLED.
     */
    public void leaveGame(String gameId, String playerId) {
        Game game = getGame(gameId);
        if (game == null) {
            throw new IllegalArgumentException("Game not found");
        }
        // A spectator leaving just stops watching; the bot game goes on without them.
        if (game.isSpectator(playerId)) {
            game.getSpectators().removeIf(p -> p.getId().equals(playerId));
            broadcastGameUpdate(gameId);
            return;
        }
        if (game.getState() != GameState.IN_PROGRESS && game.getState() != GameState.ROUND_ENDED) {
            throw new IllegalArgumentException("Can only leave when game is in progress or round ended");
        }
        int leaveIndex = -1;
        String playerName = null;
        for (int i = 0; i < game.getPlayers().size(); i++) {
            if (game.getPlayers().get(i).getId().equals(playerId)) {
                leaveIndex = i;
                playerName = game.getPlayers().get(i).getName();
                break;
            }
        }
        if (leaveIndex < 0 || playerName == null) {
            throw new IllegalArgumentException("Player not found");
        }

        // If the host leaves, cancel the entire game
        if (game.isHost(playerId)) {
            removeGame(gameId);
            System.out.println("LEAVE GAME: Game " + gameId + " cancelled (host " + playerName + " left)");
            messagingTemplate.convertAndSend("/topic/game/" + gameId,
                    new WebSocketMessage("GAME_CANCELLED", null, gameId, null));
            return;
        }

        // If it's their turn and there's a bid, treat as spot on (they lose), then they leave before next round
        com.example.backend.model.Player currentPlayer = game.getCurrentPlayer();
        if (currentPlayer != null && currentPlayer.getId().equals(playerId) && game.getCurrentBid() != null) {
            try {
                processSpotOn(gameId, playerId);
            } catch (Exception e) {
                System.err.println("leaveGame: processSpotOn failed for " + playerId + ": " + e.getMessage());
            }
            // Re-resolve leaveIndex after processSpotOn (list unchanged)
            leaveIndex = -1;
            for (int i = 0; i < game.getPlayers().size(); i++) {
                if (game.getPlayers().get(i).getId().equals(playerId)) {
                    leaveIndex = i;
                    break;
                }
            }
        }

        game.getPlayers().remove(leaveIndex);
        game.getEliminatedPlayers().removeIf(id -> id.equals(playerId));
        int newSize = game.getPlayers().size();

        // Fix currentPlayerIndex after removal
        int cp = game.getCurrentPlayerIndex();
        if (cp == leaveIndex) {
            game.setCurrentPlayerIndex(newSize > 0 ? (leaveIndex % newSize) : 0);
        } else if (cp > leaveIndex) {
            game.setCurrentPlayerIndex(cp - 1);
        }
        if (game.getCurrentPlayerIndex() >= newSize && newSize > 0) {
            game.setCurrentPlayerIndex(0);
        }

        // Fix dealerIndex after removal
        int di = game.getDealerIndex();
        if (di == leaveIndex) {
            game.setDealerIndex(newSize > 0 ? 0 : 0);
        } else if (di > leaveIndex) {
            game.setDealerIndex(di - 1);
        }
        if (game.getDealerIndex() >= newSize && newSize > 0) {
            game.setDealerIndex(0);
        }

        // Keep round-start dealer seat aligned with the same removal
        int rs = game.getRoundStartDealerIndex();
        if (rs == leaveIndex) {
            game.setRoundStartDealerIndex(newSize > 0 ? 0 : 0);
        } else if (rs > leaveIndex) {
            game.setRoundStartDealerIndex(rs - 1);
        }
        if (game.getRoundStartDealerIndex() >= newSize && newSize > 0) {
            game.setRoundStartDealerIndex(0);
        }

        // Clear current bid if it was from the leaving player
        if (game.getCurrentBid() != null && game.getCurrentBid().getPlayerId().equals(playerId)) {
            game.setCurrentBid(null);
        }

        // Notify all clients that this player left (before game update or cancel)
        messagingTemplate.convertAndSend("/topic/game/" + gameId,
                new WebSocketMessage("PLAYER_LEFT", java.util.Map.of("playerName", playerName), gameId, playerId));

        if (newSize < 2) {
            removeGame(gameId);
            System.out.println("LEAVE GAME: Game " + gameId + " cancelled (only " + newSize + " player(s) left)");
            messagingTemplate.convertAndSend("/topic/game/" + gameId,
                    new WebSocketMessage("GAME_CANCELLED", null, gameId, null));
        } else {
            broadcastGameUpdate(gameId);
        }
    }

    /**
     * Record that a player was active (heartbeat or game action). Used to give the current player
     * limited time to reconnect before being treated as having left.
     */
    public void recordActivity(String gameId, String playerId) {
        if (gameId == null || playerId == null) return;
        lastActivityByGameAndPlayer.put(gameId + ":" + playerId, System.currentTimeMillis());
    }

    /**
     * If the current player has had no activity (heartbeat or action) for RECONNECT_TIMEOUT_MS,
     * treat them as having left the game (calls leaveGame).
     */
    @Scheduled(fixedRate = 15_000) // every 15 seconds
    public void checkDisconnectedCurrentPlayers() {
        long now = System.currentTimeMillis();
        List<String> gameIds = new ArrayList<>(games.keySet());
        for (String gameId : gameIds) {
            Game game = games.get(gameId);
            if (game == null) continue;
            if (game.getState() != GameState.IN_PROGRESS && game.getState() != GameState.ROUND_ENDED) continue;
            com.example.backend.model.Player current = game.getCurrentPlayer();
            if (current == null) continue;
            String currentPlayerId = current.getId();
            String key = gameId + ":" + currentPlayerId;
            boolean isHost = game.isHost(currentPlayerId);
            long timeout = isHost ? HOST_INACTIVITY_TIMEOUT_MS : RECONNECT_TIMEOUT_MS;
            Long last = lastActivityByGameAndPlayer.get(key);
            if (last != null && (now - last) > timeout) {
                System.out.println("RECONNECT TIMEOUT: Current player " + currentPlayerId + " in game " + gameId + " had no activity for " + ((now - last) / 1000) + "s, treating as left");
                lastActivityByGameAndPlayer.remove(key);
                try {
                    leaveGame(gameId, currentPlayerId);
                } catch (Exception ex) {
                    System.err.println("checkDisconnectedCurrentPlayers leaveGame failed: " + ex.getMessage());
                }
            }
        }
    }

    /**
     * Cancel (delete) a multiplayer game. Only the host (first player) may cancel.
     * When the game is removed, other players will see the game as gone when they poll.
     */
    public void cancelMultiplayerGame(String gameId, String playerId) {
        Game game = getGame(gameId);
        if (game == null) {
            throw new IllegalArgumentException("Game not found");
        }
        if (game.getState() != GameState.WAITING_FOR_PLAYERS) {
            throw new IllegalArgumentException("Cannot cancel game after it has started");
        }
        if (game.getPlayers().isEmpty()) {
            throw new IllegalArgumentException("Game has no players");
        }
        if (!game.isHost(playerId)) {
            throw new IllegalArgumentException("Only the host can cancel the game");
        }
        removeGame(gameId);
        System.out.println("CANCEL GAME: Removed game " + gameId + " (host cancelled)");
    }

    /**
     * End an in-progress game immediately. Only the host may call this.
     * Broadcasts GAME_CANCELLED so all clients return to the lobby.
     */
    public void endGameAsHost(String gameId, String playerId) {
        Game game = getGame(gameId);
        if (game == null) {
            throw new IllegalArgumentException("Game not found");
        }
        if (game.getPlayers().isEmpty()) {
            throw new IllegalArgumentException("Game has no players");
        }
        if (!game.isHost(playerId)) {
            throw new IllegalArgumentException("Only the host can end the game");
        }
        // Broadcast cancellation before removing the game so clients receive it
        messagingTemplate.convertAndSend("/topic/game/" + gameId,
                new WebSocketMessage("GAME_CANCELLED", null, gameId, null));
        removeGame(gameId);
        System.out.println("END GAME: Removed game " + gameId + " (host ended)");
    }

    /**
     * Send a chat message from a player. The message is appended to the game's
     * chat history and broadcast to all players via WebSocket.
     * The player's display name is looked up from the game state to prevent
     * impersonation via a crafted request body.
     */
    public void sendChatMessage(String gameId, String playerId, String text) {
        Game game = getGame(gameId);
        if (game == null) {
            throw new IllegalArgumentException("Game not found");
        }
        // Resolve the player name from game state — never trust the client-supplied name.
        // Bot-game spectators may chat too.
        Player sender = game.getPlayers().stream()
                .filter(p -> p.getId().equals(playerId))
                .findFirst()
                .orElseGet(() -> game.getSpectator(playerId));
        if (sender == null) {
            throw new IllegalArgumentException("Player not found in game");
        }
        String resolvedName = sender.getName();
        String sanitized = text != null ? text.trim() : "";
        if (sanitized.isEmpty() || sanitized.length() > 200) {
            throw new IllegalArgumentException("Invalid message");
        }
        com.example.backend.model.ChatMessage msg =
                new com.example.backend.model.ChatMessage(playerId, resolvedName, sanitized);
        // Appends and trims to Game.MAX_CHAT_MESSAGES on a thread-safe list
        game.addChatMessage(msg);
        broadcastGameUpdate(gameId);
        System.out.println("CHAT: " + resolvedName + " in game " + gameId + ": " + sanitized);
    }

    /**
     * Record that a player has clicked "Continue" on the game-over screen.
     * AI players are automatically counted as continued.
     * When all human players have continued, the game resets to WAITING_FOR_PLAYERS.
     */
    public GameResponse playerContinue(String gameId, String playerId) {
        Game game = games.get(gameId);
        if (game == null) {
            throw new IllegalArgumentException("Game not found: " + gameId);
        }
        if (game.getState() != GameState.GAME_ENDED) {
            throw new IllegalArgumentException("Game is not in GAME_ENDED state");
        }

        // Add the clicking player to continued list (idempotent)
        if (!game.getPlayersContinued().contains(playerId)) {
            game.getPlayersContinued().add(playerId);
            System.out.println("CONTINUE: Player " + playerId + " continued in game " + gameId);
        }

        // Auto-continue all AI players
        for (com.example.backend.model.Player p : game.getPlayers()) {
            if (p.isAI() && !game.getPlayersContinued().contains(p.getId())) {
                game.getPlayersContinued().add(p.getId());
                System.out.println("CONTINUE: Auto-continuing AI player " + p.getName() + " in game " + gameId);
            }
        }

        // Check if all human players have now continued
        List<String> humanIds = game.getPlayers().stream()
                .filter(p -> !p.isAI())
                .map(com.example.backend.model.Player::getId)
                .collect(java.util.stream.Collectors.toList());

        boolean allHumansContinued = !humanIds.isEmpty() &&
                humanIds.stream().allMatch(id -> game.getPlayersContinued().contains(id));

        if (allHumansContinued) {
            System.out.println("CONTINUE: All human players continued in game " + gameId + " – resetting for new game");
            game.resetForNewGame();
        }

        broadcastGameUpdate(gameId);
        return getGameResponse(gameId);
    }

    /**
     * Restart an ended (bot) game with everything unchanged: same mode,
     * dice, bot-game delay, seated players and spectators. Any seated
     * player or spectator may trigger it; the countdown restarts play.
     */
    public GameResponse restartEndedGame(String gameId, String playerId) {
        Game game = games.get(gameId);
        if (game == null) {
            throw new IllegalArgumentException("Game not found: " + gameId);
        }
        if (game.getState() != GameState.GAME_ENDED) {
            throw new IllegalArgumentException("Game is not finished yet");
        }
        game.setWinner(null);
        game.setGameWinner(null);
        game.setPlayersContinued(new ArrayList<>());
        game.setSimulationPaused(false);
        game.setSimulationPausedAtMs(0);
        long countdownMs = game.isSimulate() ? simulateRevealPauseMs(game) : 3000L;
        game.setState(GameState.COUNTDOWN);
        game.setCountdownEndTime(System.currentTimeMillis() + countdownMs);
        broadcastGameUpdate(gameId);
        scheduleForGame(gameId, countdownMs, () -> doActualStart(gameId));
        return getGameResponse(gameId);
    }

    /**
     * Pause/resume a running simulation. Pausing holds bot turns (the
     * round clock is adjusted on resume so the pause doesn't eat the
     * per-round budget); resuming an ended game that stopped only because
     * it was paused schedules the next auto-restart if games remain.
     */
    public GameResponse setSimulationPaused(String gameId, String playerId, boolean paused) {
        Game game = games.get(gameId);
        if (game == null) {
            throw new IllegalArgumentException("Game not found: " + gameId);
        }
        if (!game.isBotGame() || !game.isSimulate()) {
            throw new IllegalArgumentException("Simulation is not running in this game");
        }
        long now = System.currentTimeMillis();
        if (paused && !game.isSimulationPaused()) {
            game.setSimulationPaused(true);
            game.setSimulationPausedAtMs(now);
        } else if (!paused && game.isSimulationPaused()) {
            long pausedFor = game.getSimulationPausedAtMs() > 0 ? now - game.getSimulationPausedAtMs() : 0;
            if (game.getSimulationStartedAtMs() > 0 && pausedFor > 0) {
                game.setSimulationStartedAtMs(game.getSimulationStartedAtMs() + pausedFor);
            }
            game.setSimulationPaused(false);
            game.setSimulationPausedAtMs(0);
            if (game.getState() == GameState.GAME_ENDED && !isHeadlessSimulation(game)
                    && !simulationLoopsRunning.contains(gameId)) {
                scheduleSimulatedRestart(game, gameId);
            }
        }
        if (isHeadlessSimulation(game)) {
            broadcastGameUpdateNow(gameId);
        } else {
            broadcastGameUpdate(gameId);
        }
        return getGameResponse(gameId);
    }


    /** Manual forward/back step for bot games in step mode. */
    public GameResponse stepBotGame(String gameId, String playerId, int direction) {
        Game game = getGame(gameId);
        if (!game.isBotGame() || !game.isBotGameStepMode()) {
            throw new IllegalArgumentException("Game is not in bot step mode");
        }
        if (direction != -1 && direction != 1) {
            throw new IllegalArgumentException("Direction must be -1 or 1");
        }
        synchronized (game) {
            if (direction < 0) {
                if (!game.stepBack()) {
                    throw new IllegalArgumentException("Already at the first step");
                }
                broadcastGameUpdate(gameId);
                return getGameResponse(gameId);
            }
            if (game.stepForwardInHistory()) {
                broadcastGameUpdate(gameId);
                return getGameResponse(gameId);
            }
            if (game.getState() == GameState.GAME_ENDED) {
                return getGameResponse(gameId);
            }
            if (game.getState() == GameState.ROUND_ENDED) {
                startNewRound(gameId);
                return getGameResponse(gameId);
            }
            if (game.getState() != GameState.IN_PROGRESS) {
                throw new IllegalArgumentException("Game is not in progress");
            }
            if (game.isShowAllDice()) {
                game.setCanContinue(true);
                continueGame(gameId);
                return getGameResponse(gameId);
            }
            Player current = game.getCurrentPlayer();
            if (current == null || !current.isAI()) {
                throw new IllegalArgumentException("No bot turn to step");
            }
            String aiType = effectiveAiType(game, current);
            PendingBotDecision pending = game.getPendingBotDecision();
            AIActionChoice choice;
            if (pending != null && current.getId().equals(pending.getPlayerId())) {
                choice = new AIActionChoice(pending.getAction(), pending.getQuantity(),
                        pending.getFaceValue(), null, List.of());
            } else {
                choice = chooseAIAction(game, current, aiType);
                recordAiDecisionInfo(game, current, aiType, choice);
            }
            applyHeadlessAction(game, gameId, current, choice);
            prepareNextStepDecision(game, gameId);
            game.recordStepSnapshot();
            broadcastGameUpdate(gameId);
        }
        return getGameResponse(gameId);
    }

    /**
     * Return an ended game to the lobby WAITING state preserving its
     * settings (mode, dice, bot game + delay) and its people: spectators
     * take their seats again so the host can retune bots/settings and
     * start whenever ready. Clients already handle GAME_ENDED -> WAITING
     * by reopening the lobby.
     */
    public GameResponse returnEndedGameToLobby(String gameId, String playerId) {
        Game game = games.get(gameId);
        if (game == null) {
            throw new IllegalArgumentException("Game not found: " + gameId);
        }
        if (game.getState() != GameState.GAME_ENDED) {
            throw new IllegalArgumentException("Game is not finished yet");
        }
        List<Player> formerSpectators = new ArrayList<>(game.getSpectators());
        game.resetForNewGame();
        for (Player spectator : formerSpectators) {
            spectator.setHostImposedSpectator(false);
            spectator.setEliminated(false);
            spectator.setWinTokens(0);
            spectator.setDiceCount(game.getStartingDiceCount());
            spectator.getDice().clear();
            if (game.getPlayers().stream().noneMatch(p -> p.getId().equals(spectator.getId()))) {
                game.getPlayers().add(spectator);
            }
        }
        broadcastGameUpdate(gameId);
        return getGameResponse(gameId);
    }

    /**
     * Returns the dice values for a specific player in a game.
     * Used by the personal /my-dice endpoint so each player can retrieve their
     * own hidden dice without exposing opponents' values.
     */
    public List<Integer> getPlayerDice(String gameId, String playerId) {
        Game game = getGame(gameId);
        if (game.isSpectator(playerId)) {
            return List.of(); // Spectators hold no dice.
        }
        return game.getPlayers().stream()
                .filter(p -> p.getId().equals(playerId))
                .findFirst()
                .map(Player::getDice)
                .map(dice -> new ArrayList<>(dice))
                .orElseThrow(() -> new IllegalArgumentException("Player not found: " + playerId));
    }

    public void startMultiplayerGame(String gameId, String requestingPlayerId) {
        Game game = getGame(gameId);
        if (game == null) {
            throw new IllegalArgumentException("Game not found");
        }
        if (game.getPlayers().isEmpty()) {
            throw new IllegalArgumentException("Game has no players");
        }
        // Only the host may start the game
        if (!game.isHost(requestingPlayerId)) {
            throw new IllegalArgumentException("Only the host can start the game");
        }
        prepareStart(game);

        if (isHeadlessSimulation(game)) {
            startHeadlessSimulation(game, gameId);
            return;
        }
        game.setState(GameState.COUNTDOWN);
        game.setCountdownEndTime(System.currentTimeMillis() + 3000L);
        broadcastGameUpdate(gameId);

        scheduleForGame(gameId, 3000, () -> doActualStart(gameId));
    }

    /**
     * Bot-game start prep: humans become spectators and only bots remain
     * seated. Needs at least 2 bots — checked before anyone is moved, so a
     * rejected start leaves the lobby untouched.
     */
    private void prepareStart(Game game) {
        if (!game.isBotGame()) {
            if (game.getPlayers().size() < 2) {
                throw new IllegalArgumentException("Not enough players to start game. Minimum 2 players required");
            }
            assertOefaStartEligible(game, game.getPlayers());
            return;
        }
        long botCount = game.getPlayers().stream().filter(Player::isAI).count();
        if (botCount < 2) {
            throw new IllegalArgumentException("Bot game needs at least 2 bot players — add bots first");
        }
        // OefaBot's 1v1 limit counts the players who will actually play:
        // in a bot game that is the bots (humans will be spectators).
        assertOefaStartEligible(game, game.getPlayers().stream().filter(Player::isAI).toList());
        // A fresh simulation run: reset the completed-games counter, results and pause state.
        game.setSimulateGamesCompleted(0);
        if (game.isSimulate()) {
            game.resetPlayerStats();
        }
        game.setSimulationPaused(false);
        game.setSimulationPausedAtMs(0);
        game.moveHumanPlayersToSpectators();
        System.out.println("BOT GAME: humans moved to spectators: "
                + game.getSpectators().stream().map(Player::getName).toList());
    }

    /** Internal overload used by the WebSocket join flow (host not yet determined). */
    public void startMultiplayerGame(String gameId) {
        Game game = getGame(gameId);
        if (game == null) {
            throw new IllegalArgumentException("Game not found");
        }
        prepareStart(game);

        if (isHeadlessSimulation(game)) {
            startHeadlessSimulation(game, gameId);
            return;
        }
        game.setState(GameState.COUNTDOWN);
        game.setCountdownEndTime(System.currentTimeMillis() + 3000L);
        broadcastGameUpdate(gameId);

        scheduleForGame(gameId, 3000, () -> doActualStart(gameId));
    }

    private void initializeGameForStart(Game game, String gameId) {
        synchronized (game) {
            for (Player player : game.getPlayers()) {
                player.setWinTokens(0);
                player.resetForRound(game.getStartingDiceCount());
                player.rollDice(game.getStartingDiceCount());
            }
            game.setWinner(null);
            game.setGameWinner(null);
            game.setDealerIndex(0);
            game.setRoundStartDealerIndex(0);
            game.setCurrentPlayerIndex(0);
            game.setState(GameState.IN_PROGRESS);
            game.setWaitingForPlayers(false);
            game.setCurrentBid(null);
            game.setPreviousBid(null);
            // Clear the previous game's reveal state: without this a restarted
            // game stays frozen on showAllDice (AI turns skip while revealed).
            game.setShowAllDice(false);
            game.setCanContinue(false);
            game.setPlayersContinued(new ArrayList<>());
            game.clearCurrentHandBidHistory();
            game.setPreviousRoundPlayers(new ArrayList<>());
            game.setLastActualCount(null);
            game.setLastBidQuantity(null);
            game.setLastBidFaceValue(null);
            game.setLastBidPlayerId(null);
            game.setLastEliminatedPlayerId(null);
            game.setLastActionPlayerId(null);
            game.setLastActionType(null);
            game.setEliminatedPlayers(new ArrayList<>());
            game.setRoundNumber(1);
            game.incrementEpoch();
            game.setSimulationStartedAtMs(System.currentTimeMillis());
            game.setSimulationMoveCount(0);
            game.setMultiplayer(true);
            game.setMaxPlayers(4);
            game.setCountdownEndTime(null);
            if (game.isBotGameStepMode()) {
                game.clearStepHistory();
            }
            Player initialCurrent = game.getCurrentPlayer();
            if (initialCurrent != null) recordActivity(gameId, initialCurrent.getId());
        }
    }

    private void doActualStart(String gameId) {
        Game game = getGame(gameId);
        if (game == null || game.getState() != GameState.COUNTDOWN) {
            return;
        }
        initializeGameForStart(game, gameId);
        if (game.isBotGameStepMode()) {
            prepareNextStepDecision(game, gameId);
            game.resetStepHistory();
        }
        boolean paced = shouldStartPacedSimulation(game);
        if (paced && processingAITurns.add(gameId)) {
            simulationLoopsRunning.add(gameId);
            System.out.println(
                    "START GAME COMPLETE: Game state=" + game.getState() + ", Players=" + game.getPlayers().size());
            broadcastGameUpdate(gameId);
            submitPacedSimulation(gameId, game);
            return;
        }
        System.out.println(
                "START GAME COMPLETE: Game state=" + game.getState() + ", Players=" + game.getPlayers().size());
        broadcastGameUpdate(gameId);
    }

    public GameResponse getGameResponse(String gameId) {
        Game game = getGame(gameId);
        if (game == null) {
            throw new IllegalArgumentException("Game not found");
        }
        return new GameResponse(game);
    }

    // Broadcast updates for multiplayer
    public void broadcastGameUpdate(String gameId) {
        // Results-only simulations suppress per-move broadcasts entirely; the
        // final snapshot is sent explicitly when the run finishes.
        if (headlessSimulationsRunning.contains(gameId)) {
            return;
        }
        broadcastGameUpdateNow(gameId);
    }

    private void broadcastGameUpdateNow(String gameId) {
        try {
            GameResponse gameResponse = getGameResponse(gameId);
            messagingTemplate.convertAndSend("/topic/game/" + gameId,
                    new WebSocketMessage("GAME_UPDATED", gameResponse, gameId, null));
        } catch (Exception e) {
            System.err.println("Error broadcasting game update: " + e.getMessage());
        }
    }

    // Override existing methods to broadcast updates
    public GameResult processBidWithBroadcast(String gameId, String playerId, int quantity, int faceValue) {
        GameResult result = processBid(gameId, playerId, quantity, faceValue);
        recordActivityForCurrentPlayer(gameId);
        return result;
    }

    public GameResult processDoubtWithBroadcast(String gameId, String playerId) {
        GameResult result = processDoubt(gameId, playerId);
        recordActivityForCurrentPlayer(gameId);
        return result;
    }

    public GameResult processSpotOnWithBroadcast(String gameId, String playerId) {
        GameResult result = processSpotOn(gameId, playerId);
        recordActivityForCurrentPlayer(gameId);
        return result;
    }

    private void recordActivityForCurrentPlayer(String gameId) {
        Game game = getGame(gameId);
        if (game != null) {
            Player current = game.getCurrentPlayer();
            if (current != null) recordActivity(gameId, current.getId());
        }
    }

    /**
     * When exactly one player remains in the round, that player wins the round.
     * Sets winner, ROUND_ENDED state, adds win token, and either ends the game or schedules the next round.
     */
    private void finishRoundWithOneWinner(Game game, String gameId, Player roundWinner) {
        // Liar's Dice: one game only — the last player with dice wins it all, no token.
        if (game.getGameMode() == GameMode.LIARS_DICE) {
            game.finishStandaloneGame(roundWinner.getId());
            System.out.println("Liar's Dice game ended! Winner: " + roundWinner.getName());
            hardAIService.onGameEnded(game);
            if (game.isSimulate()) game.incrementSimulateGamesCompleted();
            scheduleSimulatedRestart(game, gameId);
            return;
        }
        game.setWinner(roundWinner.getId());
        game.setState(GameState.ROUND_ENDED);
        boolean gameEnded = game.addRoundWinner(roundWinner.getId());
        if (gameEnded) {
            System.out.println("Game ended! Winner: " + roundWinner.getName() + " with "
                    + roundWinner.getWinTokens() + " tokens");
            hardAIService.onGameEnded(game);
            if (game.isSimulate()) game.incrementSimulateGamesCompleted();
            scheduleSimulatedRestart(game, gameId);
        } else {
            game.passDealerToNextPlayer();
            if (game.isBotGameStepMode()) {
                // Step mode advances the next round only on manual forward steps.
                return;
            }
            if (isHeadlessSimulation(game) || simulationLoopsRunning.contains(gameId)) {
                // Simulation loops drive the next round themselves without timers.
                return;
            }
            long nextRoundDelay = game.isSimulate() ? simulateRevealPauseMs(game) : 8000L;
            System.out.println("Dealer button passed to next player: " + (game.getDealer() != null ? game.getDealer().getName() : "unknown"));
            System.out.println("Round won by: " + roundWinner.getName() + " with "
                    + roundWinner.getWinTokens() + " tokens. Starting new round in " + nextRoundDelay + "ms.");
            scheduleForGame(gameId, nextRoundDelay, () -> startNewRound(gameId));
        }
    }

    private void scheduleEnableContinue(String gameId) {
        // Normal games: enable after 7s, auto-continue after 8s. Simulated
        // bot games scale these pauses down to a slice of the per-round target.
        Game scheduledGame = games.get(gameId);
        if (scheduledGame != null && scheduledGame.isBotGameStepMode()) {
            // Step mode reveals/continues only on manual step requests.
            return;
        }
        if (isHeadlessSimulation(scheduledGame) || simulationLoopsRunning.contains(gameId)) {
            // A simulation loop advances hands itself without timers.
            return;
        }
        boolean simulating = scheduledGame != null && scheduledGame.isSimulate();
        long enableDelay = simulating ? simulateRevealPauseMs(scheduledGame) : 7000L;
        long autoDelay = simulating ? enableDelay + 25L : 8000L;
        System.out.println("⏰ SCHEDULE: Scheduling enableContinue for game " + gameId + " in " + enableDelay + "ms at "
                + System.currentTimeMillis());
        scheduleForGame(gameId, enableDelay, () -> {
            Game game = games.get(gameId);
            System.out.println(
                    "⏰ TIMER: EnableContinue timer fired for game " + gameId + " at " + System.currentTimeMillis()
                            + ", showAllDice=" + (game != null ? game.isShowAllDice() : "null"));
            if (game != null && game.isShowAllDice()) {
                game.setCanContinue(true);
                broadcastGameUpdate(gameId);
                System.out.println("⏰ TIMER: Set canContinue=true and broadcasted for game " + gameId);
            }
        });

        System.out.println("⏰ SCHEDULE: Scheduling auto-continue for game " + gameId + " in " + autoDelay + "ms at "
                + System.currentTimeMillis());
        scheduleForGame(gameId, autoDelay, () -> {
            Game game = games.get(gameId);
            System.out.println(
                    "⏰ TIMER: Auto-continue timer fired for game " + gameId + " at " + System.currentTimeMillis()
                            + ", showAllDice=" + (game != null ? game.isShowAllDice() : "null"));
            if (game != null && game.isShowAllDice()) {
                System.out.println("⏰ TIMER: Auto-continuing game " + gameId);
                continueGame(gameId);
            }
        });
    }

    public void continueGame(String gameId) {
        Game game = games.get(gameId);
        System.out.println("🔄 CONTINUE: continueGame called for game " + gameId + " at " + System.currentTimeMillis()
                + ", showAllDice=" + (game != null ? game.isShowAllDice() : "null") + ", canContinue="
                + (game != null ? game.isCanContinue() : "null"));
        if (game != null && game.isShowAllDice() && game.isCanContinue()) {
            // Clear the bid history for the new hand
            game.clearCurrentHandBidHistory();
            System.out.println("🔄 CONTINUE: Cleared current hand bid history for new hand");

            // Reroll dice for all remaining active players. rollDice() uses each
            // player's current pool, so dice-loss modes reroll the reduced count
            // while Classic always rerolls the full starting set.
            for (Player player : game.getActivePlayers()) {
                player.rollDice();
            }

            // Hide dice and reset continue state
            System.out.println(
                    "🔄 CONTINUE: Setting showAllDice=false for game " + gameId + " at " + System.currentTimeMillis());
            game.setShowAllDice(false);
            game.setCanContinue(false);
            if (game.isBotGameStepMode()) {
                prepareNextStepDecision(game, gameId);
                game.recordStepSnapshot();
            }
            broadcastGameUpdate(gameId);
            System.out.println("🔄 CONTINUE: Broadcasted game update with showAllDice=false for game " + gameId);
        } else {
            System.out.println("🔄 CONTINUE: Cannot continue game " + gameId + " - conditions not met");
        }
    }

    /**
     * Scheduled task to process AI turns
     * Runs every 50ms to check if any AI player needs to make a move.
     * Simulated bot games also bypass the per-player 1s act guard and the
     * round-end delay below — their pacing is handled explicitly instead.
     */
    @Scheduled(fixedDelay = 50)
    public void processAITurns() {
        if (games.isEmpty()) {
            return; // No games to process
        }

        for (Game game : games.values()) {
            // Skip if game is not in progress
            if (game.getState() != GameState.IN_PROGRESS) {
                continue;
            }

            // Skip if showing all dice (round ended)
            if (game.isShowAllDice()) {
                continue;
            }

            // Paused simulations hold their turn until resumed.
            if (game.isSimulationPaused()) {
                continue;
            }

            // Step-mode bot games only advance when a spectator steps manually.
            if (game.isBotGameStepMode()) {
                continue;
            }

            // Skip if already processing this game's AI turn
            String gameId = game.getId();
            if (processingAITurns.contains(gameId)) {
                continue;
            }

            // Check if current player is AI
            Player currentPlayer = game.getCurrentPlayer();
            if (currentPlayer == null) {
                continue;
            }

            if (!currentPlayer.isAI()) {
                continue;
            }

            System.out.println("🤖 AI DETECTION: Found AI player " + currentPlayer.getName() +
                    " (ID: " + currentPlayer.getId() + ", aiType: " + currentPlayer.getAiType() +
                    ") in game " + gameId);

            // Check if AI can act (use appropriate service based on AI type)
            String aiType = effectiveAiType(game, currentPlayer);
            boolean simulating = game.isBotGame() && game.isSimulate();
            boolean canAct = simulating || switch (aiType != null ? aiType : "") {
                case "HARD_AI" -> hardAIService.canAIAct(gameId, game.getRoundNumber(), currentPlayer.getId());
                case "MEDIUM_AI" -> mediumAIService.canAIAct(gameId, game.getRoundNumber(), currentPlayer.getId());
                case "OEFA_BOT" -> oefaBotService.canAIAct(gameId, game.getRoundNumber(), currentPlayer.getId());
                case "SPHINX_BOT" -> sphinxBotService.canAIAct(gameId, game.getRoundNumber(), currentPlayer.getId());
                default -> easyAIService.canAIAct(gameId, game.getRoundNumber(), currentPlayer.getId());
            };

            if (!canAct) {
                System.out.println("🤖 AI SKIP: AI " + currentPlayer.getName() + " already acted this turn");
                continue;
            }

            // Check if delay after round end has passed (skipped while simulating:
            // the scaled reveal pauses already gate the next hand)
            boolean canActAfterRound = simulating || switch (aiType != null ? aiType : "") {
                case "HARD_AI" -> hardAIService.canActAfterRoundEnd(gameId, game.isShowAllDice());
                case "MEDIUM_AI" -> mediumAIService.canActAfterRoundEnd(gameId, game.isShowAllDice());
                case "OEFA_BOT" -> oefaBotService.canActAfterRoundEnd(gameId, game.isShowAllDice());
                case "SPHINX_BOT" -> sphinxBotService.canActAfterRoundEnd(gameId, game.isShowAllDice());
                default -> easyAIService.canActAfterRoundEnd(gameId, game.isShowAllDice());
            };

            if (!canActAfterRound) {
                System.out.println("🤖 AI SKIP: AI " + currentPlayer.getName() + " waiting for round end delay");
                continue;
            }

            // Mark as processing to prevent concurrent execution
            processingAITurns.add(gameId);

            System.out.println("🤖 AI START: Starting AI turn for " + currentPlayer.getName());

            // Process AI turn on the shared bounded executor. Previously this was a bare
            // `new Thread(...)`, which started an unmanaged thread per AI move and could never be
            // shut down or bounded.
            try {
                aiTurnExecutor.execute(() -> {
                    try {
                        executeAITurn(game, currentPlayer);
                    } catch (Exception e) {
                        System.err.println("Error processing AI turn for game " + gameId + ": " + e.getMessage());
                        e.printStackTrace();
                    } finally {
                        processingAITurns.remove(gameId);
                    }
                });
            } catch (RejectedExecutionException e) {
                // Executor saturated - drop this turn rather than blocking the scheduler thread.
                processingAITurns.remove(gameId);
                System.err.println("AI turn executor saturated, skipping turn for game " + gameId);
            }
        }
    }

    /** Easy: "AI ", Medium: "🧠AI ", Hard: "🎯AI ", OefaBot: "OefaBot", SphinxBot: "SphinxBot". */
    static boolean isAiPlayerName(String name) {
        return name != null && (name.startsWith("AI ") || name.startsWith("🧠AI ") || name.startsWith("🎯AI ")
                || name.startsWith("OefaBot") || name.startsWith(SphinxBotService.NAME));
    }

    /** Resolve AI type from name prefix. Hard checked before Easy since both could match poorly. */
    static String resolveAiTypeFromName(String name) {
        if (name == null) {
            return null;
        }
        if (name.startsWith("OefaBot")) {
            return OefaBotService.AI_TYPE;
        }
        if (name.startsWith(SphinxBotService.NAME)) {
            return SphinxBotService.AI_TYPE;
        }
        if (name.startsWith("🎯AI ")) {
            return "HARD_AI";
        }
        if (name.startsWith("🧠AI ")) {
            return "MEDIUM_AI";
        }
        if (name.startsWith("AI ")) {
            return "EASY_AI";
        }
        return null;
    }

    private static String aiTypeLabel(String aiType) {
        if (OefaBotService.AI_TYPE.equals(aiType)) {
            return "OefaBot";
        }
        if (SphinxBotService.AI_TYPE.equals(aiType)) {
            return "SphinxBot";
        }
        if ("HARD_AI".equals(aiType)) {
            return "Hard";
        }
        if ("MEDIUM_AI".equals(aiType)) {
            return "Medium";
        }
        return "Easy";
    }

    /**
     * OefaBot only plays in its home configuration (Classic, 3 dice); if a
     * game somehow holds one elsewhere (e.g. settings changed around it),
     * it falls back to the Medium brain rather than the 3×3 table.
     */
    private static String effectiveAiType(Game game, Player player) {
        String aiType = player.getAiType();
        if (OefaBotService.AI_TYPE.equals(aiType) && !OefaBotService.isEligible(game)) {
            return "MEDIUM_AI";
        }
        if (SphinxBotService.AI_TYPE.equals(aiType) && !SphinxBotService.isEligible(game)) {
            return "HARD_AI";
        }
        return aiType;
    }

    // ── Simulate pacing (seconds per move) ──────────────────────────────

    private static boolean isHeadlessSimulation(Game game) {
        // Simulation and results-only are one combined mode: simulating always
        // runs headless (instant, no per-move broadcasts or pacing).
        return game != null && game.isBotGame() && game.isSimulate();
    }

    /** Reveal/next-round pause while simulating: half a move, capped. */
    private static long simulateRevealPauseMs(Game game) {
        return Math.max(1L, Math.min(300L, game.getSimulateMsPerMove() / 2L));
    }

    /** Pause between a finished simulated game and its auto-restart: one move's worth. */
    private static long simulateRestartPauseMs(Game game) {
        return Math.max(1L, Math.min(1000L, (long) game.getSimulateMsPerMove()));
    }

    private record AIActionChoice(String action, Integer quantity, Integer faceValue,
                                  String summary, List<String> details) {
        AIActionChoice(String action, Integer quantity, Integer faceValue) {
            this(action, quantity, faceValue, null, List.of());
        }
    }

    private AIActionChoice chooseAIAction(Game game, Player aiPlayer, String aiType) {
        if ("OEFA_BOT".equals(aiType)) {
            OefaBotService.AIAction action = oefaBotService.generateAction(game, aiPlayer);
            return new AIActionChoice(action.getAction(), action.getQuantity(), action.getFaceValue(),
                    action.getSummary(), action.getDetails());
        }
        if ("SPHINX_BOT".equals(aiType)) {
            SphinxBotService.AIAction action = sphinxBotService.generateAction(game, aiPlayer);
            return new AIActionChoice(action.getAction(), action.getQuantity(), action.getFaceValue(),
                    action.getSummary(), action.getDetails());
        }
        if ("HARD_AI".equals(aiType)) {
            HardAIService.AIAction action = hardAIService.generateOptimalAction(game, aiPlayer);
            return new AIActionChoice(action.getAction(), action.getQuantity(), action.getFaceValue(),
                    action.getSummary(), action.getDetails());
        }
        if ("MEDIUM_AI".equals(aiType)) {
            MediumAIService.AIAction action = mediumAIService.generateEducatedAction(game, aiPlayer);
            return new AIActionChoice(action.getAction(), action.getQuantity(), action.getFaceValue());
        }
        EasyAIService.AIAction action = easyAIService.generateRandomAction(
                game.getCurrentBid(),
                game.getPlayers().size(),
                game.getRoundNumber(),
                game.totalActiveDiceCount());
        return new AIActionChoice(action.getAction(), action.getQuantity(), action.getFaceValue());
    }

    /** Save detailed decision info for the explainable bots (Hard, Sphinx, Oefa). */
    private static void recordAiDecisionInfo(Game game, Player player, String aiType, AIActionChoice choice) {
        AiDecisionInfo info = decisionInfoFor(player, aiType, choice, false);
        if (info != null) {
            game.setLastAiDecision(info);
        }
    }

    private static AiDecisionInfo decisionInfoFor(Player player, String aiType, AIActionChoice choice,
                                                  boolean fallbackSummary) {
        if (choice == null) return null;
        boolean explained = choice.summary() != null || !choice.details().isEmpty();
        if (!explained && !fallbackSummary) return null;
        String action = switch (choice.action() != null ? choice.action() : "") {
            case "bid" -> "BID";
            case "doubt" -> "DOUBT";
            case "spotOn" -> "SPOT_ON";
            default -> String.valueOf(choice.action()).toUpperCase();
        };
        String summary = choice.summary();
        if (summary == null || summary.isBlank()) {
            String actionText = action;
            if ("BID".equals(action) && choice.quantity() != null && choice.faceValue() != null) {
                actionText = "BID " + choice.quantity() + "×" + choice.faceValue();
            }
            summary = player.getName() + ": " + actionText;
        }
        return new AiDecisionInfo(
                player.getId(), player.getName(), aiType, action,
                choice.quantity(), choice.faceValue(), summary, choice.details());
    }

    /**
     * Step mode: compute and cache the current bot's next decision so the UI
     * can dump its values before the user advances, and so pressing Step
     * executes exactly the previewed move.
     */
    private AIActionChoice prepareNextStepDecision(Game game, String gameId) {
        if (!game.isBotGameStepMode()) return null;
        if (game.getState() != GameState.IN_PROGRESS || game.isShowAllDice()) {
            game.setPendingBotDecision(null);
            return null;
        }
        Player current = game.getCurrentPlayer();
        if (current == null || !current.isAI()) {
            game.setPendingBotDecision(null);
            return null;
        }
        String aiType = effectiveAiType(game, current);
        AIActionChoice choice = chooseAIAction(game, current, aiType);
        game.setPendingBotDecision(new PendingBotDecision(
                current.getId(), current.getName(), aiType,
                choice.action(), choice.quantity(), choice.faceValue()));
        AiDecisionInfo info = decisionInfoFor(current, aiType, choice, true);
        if (info != null) {
            game.setLastAiDecision(info);
        }
        return choice;
    }

    /**
     * Run a results-only (headless) simulation: no countdown, no per-move
     * broadcasts, no pacing sleeps, and no UI timers. Games are played
     * back-to-back on the AI executor until exactly the configured number
     * have finished. Only the final snapshot is broadcast.
     */
    private void startHeadlessSimulation(Game game, String gameId) {
        if (!processingAITurns.add(gameId)) {
            return;
        }
        headlessSimulationsRunning.add(gameId);
        simulationLoopsRunning.add(gameId);
        // Initialize synchronously so the start response already carries
        // IN_PROGRESS (allowing the lobby to transition immediately).
        initializeGameForStart(game, gameId);
        try {
            aiTurnExecutor.execute(() -> {
                try {
                    runHeadlessSimulation(gameId, game);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    System.err.println("Headless simulation interrupted for " + gameId);
                } catch (Exception e) {
                    System.err.println("Headless simulation failed for " + gameId + ": " + e.getMessage());
                    e.printStackTrace();
                } finally {
                    headlessSimulationsRunning.remove(gameId);
                    simulationLoopsRunning.remove(gameId);
                    processingAITurns.remove(gameId);
                    broadcastGameUpdateNow(gameId);
                }
            });
        } catch (RejectedExecutionException e) {
            // Executor saturated: clean up and leave the game in the lobby-safe ended state.
            headlessSimulationsRunning.remove(gameId);
            simulationLoopsRunning.remove(gameId);
            processingAITurns.remove(gameId);
            if (games.get(gameId) == game) {
                game.setSimulationPaused(true);
            }
            broadcastGameUpdateNow(gameId);
            System.err.println("Headless simulation executor saturated for " + gameId);
        }
    }

    private boolean shouldStartPacedSimulation(Game game) {
        // Simulations are always results-only and driven by the headless loop.
        return false;
    }

    private void submitPacedSimulation(String gameId, Game game) {
        try {
            aiTurnExecutor.execute(() -> {
                try {
                    runPacedSimulation(gameId, game);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    System.err.println("Paced simulation interrupted for " + gameId);
                } catch (Exception e) {
                    System.err.println("Paced simulation failed for " + gameId + ": " + e.getMessage());
                    e.printStackTrace();
                } finally {
                    simulationLoopsRunning.remove(gameId);
                    processingAITurns.remove(gameId);
                    broadcastGameUpdateNow(gameId);
                }
            });
        } catch (RejectedExecutionException e) {
            simulationLoopsRunning.remove(gameId);
            processingAITurns.remove(gameId);
            System.err.println("Paced simulation executor saturated for " + gameId);
        }
    }

    private void runPacedSimulation(String gameId, Game game) throws InterruptedException {
        while (games.get(gameId) == game && game.isBotGame() && game.isSimulate()
                && !game.isSimulateHeadless()) {
            while (game.isSimulationPaused() && games.get(gameId) == game) {
                Thread.sleep(20);
            }
            if (games.get(gameId) != game) {
                return;
            }
            if (game.getSimulateGamesCompleted() >= game.getSimulateGameCount()) {
                return;
            }
            if (game.getState() == GameState.ROUND_ENDED) {
                synchronized (game) {
                    if (game.getState() == GameState.ROUND_ENDED) {
                        startNewRound(gameId);
                    }
                }
                broadcastGameUpdate(gameId);
                continue;
            }
            if (game.getState() == GameState.GAME_ENDED) {
                long restartPause = simulateRestartPauseMs(game);
                if (restartPause > 0) {
                    Thread.sleep(restartPause);
                }
                if (games.get(gameId) != game) {
                    return;
                }
                if (game.isSimulationPaused()) {
                    continue;
                }
                game.setState(GameState.COUNTDOWN);
                game.setCountdownEndTime(System.currentTimeMillis() + simulateRevealPauseMs(game));
                broadcastGameUpdate(gameId);
                long countdownPause = simulateRevealPauseMs(game);
                if (countdownPause > 0) {
                    Thread.sleep(countdownPause);
                }
                if (games.get(gameId) != game) {
                    return;
                }
                if (game.isSimulationPaused()) {
                    continue;
                }
            }
            if (game.getState() != GameState.IN_PROGRESS) {
                initializeGameForStart(game, gameId);
                broadcastGameUpdate(gameId);
            }
            playPacedGame(gameId, game);
        }
    }

    private void playPacedGame(String gameId, Game game) throws InterruptedException {
        int movesThisGame = 0;
        int maxMovesPerGame = 250_000;
        while (games.get(gameId) == game && game.getState() == GameState.IN_PROGRESS) {
            if (game.isSimulationPaused()) {
                return;
            }
            if (++movesThisGame > maxMovesPerGame) {
                throw new IllegalStateException("Paced simulation exceeded move limit for " + gameId);
            }
            if (game.isShowAllDice()) {
                long revealPause = simulateRevealPauseMs(game);
                if (revealPause > 0) {
                    Thread.sleep(revealPause);
                }
                if (games.get(gameId) != game || game.isSimulationPaused()) {
                    return;
                }
                synchronized (game) {
                    if (game.getState() == GameState.IN_PROGRESS && game.isShowAllDice()) {
                        game.setCanContinue(true);
                    }
                }
                broadcastGameUpdate(gameId);
                long autoDelay = Math.min(25L, Math.max(1L, game.getSimulateMsPerMove() / 2L));
                Thread.sleep(autoDelay);
                if (games.get(gameId) != game || game.isSimulationPaused()) {
                    return;
                }
                synchronized (game) {
                    if (game.getState() == GameState.IN_PROGRESS && game.isShowAllDice()
                            && game.isCanContinue()) {
                        continueGame(gameId);
                    }
                }
                broadcastGameUpdate(gameId);
                continue;
            }
            Player current;
            String aiType;
            synchronized (game) {
                if (game.getState() != GameState.IN_PROGRESS || game.isSimulationPaused()) {
                    return;
                }
                current = game.getCurrentPlayer();
                if (current == null || !current.isAI()) {
                    throw new IllegalStateException("Paced simulation has no AI current player for " + gameId);
                }
                aiType = effectiveAiType(game, current);
            }
            AIActionChoice choice = chooseAIAction(game, current, aiType);
            synchronized (game) {
                if (game.getState() != GameState.IN_PROGRESS || game.isSimulationPaused()) {
                    return;
                }
                recordAiDecisionInfo(game, current, aiType, choice);
                applyHeadlessAction(game, gameId, current, choice);
            }
            broadcastGameUpdate(gameId);
            if (game.isBotGame()) {
                if (game.isSimulate()) {
                    game.incrementSimulationMoveCount();
                }
                int pacingDelay = game.isSimulate()
                        ? computeSimulateDelayMs(game)
                        : game.getBotGameDelayMs();
                if (pacingDelay > 0) {
                    Thread.sleep(pacingDelay);
                }
            }
            if (game.getState() == GameState.ROUND_ENDED) {
                long revealPause = simulateRevealPauseMs(game);
                if (revealPause > 0) {
                    Thread.sleep(revealPause);
                }
                if (games.get(gameId) != game || game.isSimulationPaused()) {
                    return;
                }
                synchronized (game) {
                    if (game.getState() == GameState.ROUND_ENDED) {
                        startNewRound(gameId);
                    }
                }
                broadcastGameUpdate(gameId);
            } else if (game.getState() == GameState.GAME_ENDED) {
                return;
            }
        }
    }

    private void runHeadlessSimulation(String gameId, Game game) throws InterruptedException {
        while (games.get(gameId) == game && game.isBotGame() && game.isSimulate()) {
            // Cooperative pause support (also lets removal end the loop).
            while (game.isSimulationPaused() && games.get(gameId) == game) {
                Thread.sleep(20);
            }
            if (games.get(gameId) != game) {
                return;
            }
            if (game.getSimulateGamesCompleted() >= game.getSimulateGameCount()) {
                return;
            }
            if (game.getState() != GameState.IN_PROGRESS) {
                initializeGameForStart(game, gameId);
            }
            playHeadlessGame(gameId, game);
        }
    }

    private void playHeadlessGame(String gameId, Game game) {
        int movesThisGame = 0;
        int maxMovesPerGame = 250_000;
        while (games.get(gameId) == game && game.getState() == GameState.IN_PROGRESS) {
            if (game.isSimulationPaused()) {
                return;
            }
            if (++movesThisGame > maxMovesPerGame) {
                throw new IllegalStateException("Headless simulation exceeded move limit for " + gameId);
            }
            AIActionChoice choice;
            String aiType;
            Player current;
            synchronized (game) {
                if (game.getState() != GameState.IN_PROGRESS || game.isSimulationPaused()) {
                    return;
                }
                if (game.isShowAllDice()) {
                    game.setCanContinue(true);
                    continueGame(gameId);
                    if (game.getState() == GameState.ROUND_ENDED) {
                        startNewRound(gameId);
                    }
                    continue;
                }
                current = game.getCurrentPlayer();
                if (current == null || !current.isAI()) {
                    throw new IllegalStateException("Headless simulation has no AI current player for " + gameId);
                }
                aiType = effectiveAiType(game, current);
            }
            choice = chooseAIAction(game, current, aiType);
            synchronized (game) {
                if (game.getState() != GameState.IN_PROGRESS || game.isSimulationPaused()) {
                    return;
                }
                applyHeadlessAction(game, gameId, current, choice);
                if (game.getState() == GameState.ROUND_ENDED) {
                    startNewRound(gameId);
                }
            }
        }
    }

    private void applyHeadlessAction(Game game, String gameId, Player player, AIActionChoice choice) {
        try {
            switch (choice.action()) {
                case "bid" -> processBid(gameId, player.getId(), choice.quantity(), choice.faceValue());
                case "doubt" -> processDoubt(gameId, player.getId());
                case "spotOn" -> processSpotOn(gameId, player.getId());
                default -> throw new IllegalArgumentException("Unknown AI action: " + choice.action());
            }
        } catch (RuntimeException e) {
            // Defensive fallback: a bot must never stall a headless run on an invalid move.
            fallbackHeadlessAction(game, gameId, player, e);
        }
    }

    private void fallbackHeadlessAction(Game game, String gameId, Player player, RuntimeException cause) {
        Bid currentBid = game.getCurrentBid();
        try {
            if (currentBid == null) {
                int face = (int) (Math.random() * 6) + 1;
                processBid(gameId, player.getId(), 1, face);
            } else if (!player.getId().equals(currentBid.getPlayerId())) {
                processDoubt(gameId, player.getId());
            } else {
                processSpotOn(gameId, player.getId());
            }
        } catch (RuntimeException fallbackFailure) {
            throw new IllegalStateException("Headless AI action failed for " + player.getName()
                    + " in " + gameId + ": " + cause.getMessage(), fallbackFailure);
        }
    }

    private void scheduleSimulatedRestart(Game game, String gameId) {
        if (!game.isBotGame() || !game.isSimulate()
                || isHeadlessSimulation(game) || simulationLoopsRunning.contains(gameId)
                || game.isSimulationPaused()
                || game.getSimulateGamesCompleted() >= game.getSimulateGameCount()) {
            return;
        }
        int expectedEpoch = game.getEpoch();
        scheduleForGame(gameId, simulateRestartPauseMs(game), () -> {
            Game current = games.get(gameId);
            if (current == null || current.getState() != GameState.GAME_ENDED) {
                return;
            }
            if (current.isSimulationPaused() || isHeadlessSimulation(current)
                    || simulationLoopsRunning.contains(gameId)
                    || current.getEpoch() != expectedEpoch
                    || !current.isSimulate() || !current.isBotGame()
                    || current.getSimulateGamesCompleted() >= current.getSimulateGameCount()) {
                return;
            }
            try {
                restartEndedGame(gameId, current.getHostPlayerId());
            } catch (Exception e) {
                System.err.println("Simulate auto-restart failed for " + gameId + ": " + e.getMessage());
            }
        });
    }

    /** After-move pause in simulate mode: exactly the selected seconds per move. */
    private int computeSimulateDelayMs(Game game) {
        return game.getSimulateMsPerMove();
    }

    /** Execute an AI player's turn. */
    private void executeAITurn(Game game, Player aiPlayer) {
        String gameId = game.getId();
        String aiType = effectiveAiType(game, aiPlayer);
        String label = aiTypeLabel(aiType);

        System.out.println("🤖 " + label + " AI " + aiPlayer.getName() + " is thinking...");

        // Mark that AI is acting (use appropriate service)
        switch (aiType != null ? aiType : "") {
            case "HARD_AI" -> hardAIService.markAIAction(gameId, game.getRoundNumber(), aiPlayer.getId());
            case "MEDIUM_AI" -> mediumAIService.markAIAction(gameId, game.getRoundNumber(), aiPlayer.getId());
            case "OEFA_BOT" -> oefaBotService.markAIAction(gameId, game.getRoundNumber(), aiPlayer.getId());
            case "SPHINX_BOT" -> sphinxBotService.markAIAction(gameId, game.getRoundNumber(), aiPlayer.getId());
            default -> easyAIService.markAIAction(gameId, game.getRoundNumber(), aiPlayer.getId());
        }

        try {
            // Check if this is the first turn (no current bid)
            boolean isFirstTurn = (game.getCurrentBid() == null);

            // Simulate thinking delay (Hard AI capped at 10s)
            long thinkingDelay = switch (aiType != null ? aiType : "") {
                case "HARD_AI" -> hardAIService.getThinkingDelay(isFirstTurn);
                case "MEDIUM_AI" -> mediumAIService.getThinkingDelay(isFirstTurn);
                case "OEFA_BOT" -> oefaBotService.getThinkingDelay(isFirstTurn);
                case "SPHINX_BOT" -> sphinxBotService.getThinkingDelay(isFirstTurn);
                default -> easyAIService.getThinkingDelay(isFirstTurn);
            };

            if (isFirstTurn) {
                System.out.println("🤖 First turn detected - AI will think for " + (thinkingDelay / 1000.0) + "s");
            }

            Thread.sleep(thinkingDelay);

            // Generate AI action
            AIActionChoice choice = chooseAIAction(game, aiPlayer, aiType);
            String actionType = choice.action();
            Integer quantity = choice.quantity();
            Integer faceValue = choice.faceValue();
            recordAiDecisionInfo(game, aiPlayer, aiType, choice);

            System.out.println("🤖 " + label + " AI " + aiPlayer.getName() + " chooses: " + actionType);

            // Execute the action
            switch (actionType) {
                case "bid":
                    processBid(gameId, aiPlayer.getId(), quantity, faceValue);
                    broadcastGameUpdate(gameId);
                    break;
                case "doubt":
                    processDoubt(gameId, aiPlayer.getId());
                    broadcastGameUpdate(gameId);
                    break;
                case "spotOn":
                    processSpotOn(gameId, aiPlayer.getId());
                    broadcastGameUpdate(gameId);
                    break;
                default:
                    System.err.println("Unknown AI action: " + actionType);
            }

            // Bot-game pacing after each move (turn lock held during the pause):
            // simulate mode spreads the per-round target over the round's
            // estimated moves; otherwise the fixed selected delay applies.
            if (game.isBotGame()) {
                int pacingDelay;
                if (game.isSimulate()) {
                    game.incrementSimulationMoveCount();
                    pacingDelay = computeSimulateDelayMs(game);
                } else {
                    pacingDelay = game.getBotGameDelayMs();
                }
                if (pacingDelay > 0) {
                    Thread.sleep(pacingDelay);
                }
            }

            System.out.println("🤖 AI DONE: " + aiPlayer.getName() + " completed " + actionType);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            System.err.println("AI turn interrupted for " + aiPlayer.getName());
        } catch (Exception e) {
            System.err.println("Error executing AI turn: " + e.getMessage());
            e.printStackTrace();
        }
    }
}
