package com.example.backend.model;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicLong;

public class Game {

    /** Upper bound on retained chat history so a game cannot grow its message list without limit. */
    public static final int MAX_CHAT_MESSAGES = 200;
    // Eliminate a player by ID
    public void eliminatePlayer(String playerId) {
        if (!eliminatedPlayers.contains(playerId)) {
            eliminatedPlayers.add(playerId);
            players.stream()
                .filter(p -> p.getId().equals(playerId))
                .findFirst()
                .ifPresent(Player::eliminate);
        }
    }

    // Start a new round, resetting state but keeping win tokens
    public void startNewRound() {
        for (Player player : players) {
            player.resetForRound(startingDiceCount);
            player.rollDice(startingDiceCount);
        }
        eliminatedPlayers.clear();
        if (dealerIndex < players.size()) {
            currentPlayerIndex = dealerIndex;
        }
        roundStartDealerIndex = dealerIndex;
        currentBid = null;
        previousBid = null;
        winner = null;
        state = GameState.IN_PROGRESS;
        roundNumber++;
        twoPlayerRoundStartIndex = null;
        clearCurrentHandBidHistory();
    }

    // Pass dealer button to winner
    public void passDealerToWinner(String winnerId) {
        int idx = -1;
        for (int i = 0; i < players.size(); i++) {
            if (players.get(i).getId().equals(winnerId)) {
                idx = i;
                break;
            }
        }
        if (idx != -1) {
            dealerIndex = idx;
            roundStartDealerIndex = idx;
        }
    }

    /**
     * Pass dealer button to the next seat after whoever held it at the start of this round.
     * Uses the full seating order (including players eliminated mid-round) so a temporary
     * mid-round move of the chip onto the hand starter does not skip a seat for next round.
     */
    public void passDealerToNextPlayer() {
        if (!players.isEmpty()) {
            dealerIndex = (roundStartDealerIndex + 1) % players.size();
            roundStartDealerIndex = dealerIndex;
        }
    }

    /** Remember who holds the dealer button at the start of the current round. */
    public void markRoundStartDealer() {
        roundStartDealerIndex = dealerIndex;
    }

    /**
     * Move the dealer chip to the player who starts the next hand (e.g. after an
     * elimination when the previous dealer is out). Does not change roundStartDealerIndex.
     */
    public void syncDealerToHandStarter(int starterIndex) {
        if (starterIndex >= 0 && starterIndex < players.size()) {
            dealerIndex = starterIndex;
        }
    }

    /**
     * Apply a lost hand to {@code loserId} according to the game mode.
     * Classic: the loser is eliminated from the round. Dice-loss modes
     * (Liar's Dice / Mixed): the loser drops one die and only leaves play
     * when that was their last die.
     *
     * @return true when the loser is now eliminated (out of the round/game)
     */
    public boolean applyHandLoss(String loserId) {
        Player loser = players.stream()
                .filter(p -> p.getId().equals(loserId))
                .findFirst()
                .orElse(null);
        if (loser == null) {
            return false;
        }
        if (gameMode != null && gameMode.losesDice()) {
            boolean out = loser.loseOneDie();
            if (out && !eliminatedPlayers.contains(loserId)) {
                eliminatedPlayers.add(loserId);
            }
            return out;
        }
        eliminatePlayer(loserId);
        return true;
    }

    /** End a Liar's Dice game (single game, no tokens) with {@code winnerId} as winner. */
    public void finishStandaloneGame(String winnerId) {
        this.winner = winnerId;
        this.gameWinner = winnerId;
        this.state = GameState.GAME_ENDED;
    }

    // Add win token to round winner and check for game winner
    public boolean addRoundWinner(String winnerId) {
        // Liar's Dice has no tokens or rounds: the survivor simply wins the game.
        if (gameMode == GameMode.LIARS_DICE) {
            finishStandaloneGame(winnerId);
            return true;
        }
        Player winnerPlayer = players.stream()
            .filter(p -> p.getId().equals(winnerId))
            .findFirst()
            .orElse(null);
        if (winnerPlayer != null) {
            winnerPlayer.addWinToken();
            Player gameWinnerPlayer = GameRules.findGameWinner(players);
            if (gameWinnerPlayer != null) {
                gameWinner = gameWinnerPlayer.getId();
                state = GameState.GAME_ENDED;
                return true;
            }
        }
        return false;
    }
    private String id;
    private List<Player> players;
    private GameState state;
    private int currentPlayerIndex;
    private Bid currentBid;
    private Bid previousBid;
    private List<String> eliminatedPlayers;
    private int roundNumber;
    private String winner;
    private String gameWinner;
    private int dealerIndex;
    /** Stable host identity (creator). Seat order can change without moving host. */
    private String hostPlayerId;
    /**
     * Dealer seat at the beginning of the current round. Mid-round the visible
     * dealerIndex may move to the hand starter when the original dealer is
     * eliminated; round-end rotation still advances from this index among all seats.
     */
    private int roundStartDealerIndex;
    private boolean isMultiplayer;
    private boolean isPrivate;
    private int maxPlayers;
    /** How this game is played; legacy games default to {@link GameMode#CLASSIC}. */
    private GameMode gameMode = GameMode.CLASSIC;
    /** Dice each player starts with (3–6, default {@link GameRules#DEFAULT_DICE_PER_PLAYER}). */
    private int startingDiceCount = GameRules.DEFAULT_DICE_PER_PLAYER;
    /**
     * Bot game: at start, every human player is moved to {@link #spectators}
     * and only bots play, so everyone can watch. Off by default.
     */
    private boolean botGame;
    /** Extra pause after each bot move in a bot game (ms, clamped 0–10000). Defaults to the longest 5s option. */
    private int botGameDelayMs = 5000;
    /** Step mode: bots only move when a spectator presses Step, with full step-back support. */
    private boolean botGameStepMode;
    /** Cursor into the step timeline (-1 when step mode was never initialized). */
    private int stepIndex = -1;
    /** Snapshots of every step state for step back/forward review. */
    private final List<StepSnapshot> stepHistory = new ArrayList<>();
    /** Explanation of the latest / upcoming Hard/Sphinx/Oefa decision. */
    private AiDecisionInfo lastAiDecision;
    /** Cached next bot move in step mode, so preview and execution use the same action. */
    private PendingBotDecision pendingBotDecision;
    /**
     * Simulate mode (bot games only): runs the configured number of games
     * instantly on the server, results-only, with no table rendering or
     * per-move broadcasts. Overrides the fixed after-move delay while on.
     */
    private boolean simulate;
    /**
     * Legacy compatibility flag: simulation is always results-only/headless
     * now, so this mirrors {@link #simulate} and is no longer a separate mode.
     */
    private boolean simulateHeadless;
    /** Legacy seconds-per-move options, kept only for API compatibility. */
    public static final int[] SIMULATE_MS_OPTIONS = { 1, 10, 100, 1_000, 4_000, 8_000 };
    /** Legacy pacing value (unused: simulations always finish instantly). */
    private int simulateMsPerMove = 1000;
    /** When the current (simulated) game started; 0 when not simulating. */
    private long simulationStartedAtMs;
    /** Bot moves made so far in the current simulated game. */
    private int simulationMoveCount;
    /** How many games to simulate in total before stopping (clamped 1–10000). */
    private int simulateGameCount = 10;
    /** Simulated games finished so far in this run. */
    private int simulateGamesCompleted;
    /** Simulation paused by a spectator; bot turns are held while true. */
    private boolean simulationPaused;
    /** When the simulation was paused (for pacing-clock adjustment on resume). */
    private long simulationPausedAtMs;
    /**
     * Monotonic start counter: incremented on every actual start/restart so
     * clients can tell apart identical-looking hands across restarts.
     */
    private int epoch;
    /** Monotonic reveal counter: incremented on every doubt/spot-on resolution. */
    private int handSequence;
    /** Former human players watching a bot game; not seated, cannot act. */
    private List<Player> spectators = new ArrayList<>();
    /** Authoritative per-player results, accumulated on the server. */
    private Map<String, PlayerStats> playerStats = new LinkedHashMap<>();
    /** Guard so a reveal is counted once per handSequence. */
    private int lastStatsHandSequence = -1;
    private boolean isWaitingForPlayers;
    private boolean showAllDice;
    private boolean canContinue;
    private List<Player> previousRoundPlayers; // Store players' dice from previous round
    private Integer lastActualCount; // Store actual count from last doubt/spot-on
    private Integer lastBidQuantity; // Store bid quantity from last doubt/spot-on
    private Integer lastBidFaceValue; // Store bid face value from last doubt/spot-on
    private String lastBidPlayerId; // Store bidder from last doubt/spot-on
    private String lastEliminatedPlayerId; // Store eliminated player from last action
    // Track the last action performer and type to display in UI
    private String lastActionPlayerId;
    private BidType lastActionType;
    // Track the starting player index when the round transitions to 2 active
    // players
    private Integer twoPlayerRoundStartIndex;
    // Track all bids made in the current hand
    private List<Bid> currentHandBidHistory;
    /** When state is COUNTDOWN, timestamp (ms) when the game will start */
    private Long countdownEndTime;
    /** Players who have clicked "continue" after the game ended (to trigger a rematch) */
    private List<String> playersContinued;
    /**
     * Last time the host was actively present on the public lobby browser (epoch ms).
     * Used to hide idle lobbies from the public list while the game still exists (direct link still works).
     */
    private Long lastHostLobbyPresenceAt;
    /** Chat messages sent by players in this game/lobby */
    private List<ChatMessage> chatMessages;

    /** Monotonic snapshot revision used by clients to discard out-of-order updates. */
    private final AtomicLong revisionCounter = new AtomicLong(0);

    public long nextRevision() {
        return revisionCounter.incrementAndGet();
    }

    public Game() {
        this.id = generateShortGameId();
        this.players = new ArrayList<>();
        this.state = GameState.WAITING_FOR_PLAYERS;
        this.currentPlayerIndex = 0;
        this.eliminatedPlayers = new ArrayList<>();
        this.roundNumber = 1;
        this.dealerIndex = 0;
        this.roundStartDealerIndex = 0;
        this.isMultiplayer = false;
        this.isPrivate = false;
        this.maxPlayers = 4;
        this.isWaitingForPlayers = true;
        this.showAllDice = false;
        this.canContinue = false;
        this.previousRoundPlayers = new ArrayList<>();
        this.lastActualCount = null;
        this.lastBidQuantity = null;
        this.lastBidFaceValue = null;
        this.lastBidPlayerId = null;
        this.lastEliminatedPlayerId = null;
        this.lastActionPlayerId = null;
        this.lastActionType = null;
        this.twoPlayerRoundStartIndex = null;
        this.currentHandBidHistory = new ArrayList<>();
        this.playersContinued = new ArrayList<>();
        this.lastHostLobbyPresenceAt = null;
        this.chatMessages = new CopyOnWriteArrayList<>();
        this.lastAiDecision = null;
        this.pendingBotDecision = null;
    }

    /** Reset this game back to WAITING_FOR_PLAYERS so all players can start a new game. */
    public void resetForNewGame() {
        for (Player player : players) {
            player.setWinTokens(0);
            player.setEliminated(false);
            player.setDiceCount(startingDiceCount);
            player.getDice().clear();
        }
        eliminatedPlayers.clear();
        spectators = new ArrayList<>();
        currentBid = null;
        previousBid = null;
        winner = null;
        gameWinner = null;
        state = GameState.WAITING_FOR_PLAYERS;
        isWaitingForPlayers = true;
        roundNumber = 1;
        showAllDice = false;
        canContinue = false;
        playersContinued = new ArrayList<>();
        currentHandBidHistory = new ArrayList<>();
        previousRoundPlayers = new ArrayList<>();
        countdownEndTime = null;
        twoPlayerRoundStartIndex = null;
        lastActualCount = null;
        lastBidQuantity = null;
        lastBidFaceValue = null;
        lastBidPlayerId = null;
        lastEliminatedPlayerId = null;
        lastActionPlayerId = null;
        lastActionType = null;
        dealerIndex = 0;
        roundStartDealerIndex = 0;
        currentPlayerIndex = 0;
        lastHostLobbyPresenceAt = System.currentTimeMillis();
        stepHistory.clear();
        stepIndex = -1;
        lastAiDecision = null;
        pendingBotDecision = null;
    }

    private String generateShortGameId() {
        String chars = "abcdefghijklmnopqrstuvwxyz";
        Random random = new Random();
        StringBuilder result = new StringBuilder();
        for (int i = 0; i < 3; i++) {
            result.append(chars.charAt(random.nextInt(chars.length())));
        }
        return result.toString();
    }

    public Game(List<Player> players) {
        this();
        this.players = new ArrayList<>(players);
        this.state = GameState.IN_PROGRESS;
        this.isWaitingForPlayers = false;
    // Randomize dealer, and always start with dealer as current player
    this.dealerIndex = (int) (Math.random() * players.size());
    this.roundStartDealerIndex = this.dealerIndex;
    this.currentPlayerIndex = this.dealerIndex;
    }

    // Getters and Setters
    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public List<Player> getPlayers() { return players; }
    public void setPlayers(List<Player> players) { this.players = players; }

    public GameState getState() { return state; }
    public void setState(GameState state) { this.state = state; }

    public int getCurrentPlayerIndex() { return currentPlayerIndex; }
    public void setCurrentPlayerIndex(int currentPlayerIndex) { this.currentPlayerIndex = currentPlayerIndex; }

    public Bid getCurrentBid() { return currentBid; }
    public void setCurrentBid(Bid currentBid) { this.currentBid = currentBid; }

    public Bid getPreviousBid() {
        return previousBid;
    }

    public void setPreviousBid(Bid previousBid) {
        this.previousBid = previousBid;
    }

    public List<String> getEliminatedPlayers() { return eliminatedPlayers; }
    public void setEliminatedPlayers(List<String> eliminatedPlayers) { this.eliminatedPlayers = eliminatedPlayers; }

    public int getRoundNumber() { return roundNumber; }
    public void setRoundNumber(int roundNumber) { this.roundNumber = roundNumber; }

    public String getWinner() { return winner; }
    public void setWinner(String winner) { this.winner = winner; }

    public String getGameWinner() {
        return gameWinner;
    }

    public void setGameWinner(String gameWinner) {
        this.gameWinner = gameWinner;
    }

    public Player getCurrentPlayer() {
        if (players.isEmpty() || currentPlayerIndex >= players.size()) {
            return null;
        }
        return players.get(currentPlayerIndex);
    }

    public List<Player> getActivePlayers() {
        return players.stream()
                .filter(player -> !eliminatedPlayers.contains(player.getId()))
                .toList();
    }

    public GameMode getGameMode() {
        return gameMode != null ? gameMode : GameMode.CLASSIC;
    }

    public void setGameMode(GameMode gameMode) {
        this.gameMode = gameMode != null ? gameMode : GameMode.CLASSIC;
    }

    public int getStartingDiceCount() {
        return startingDiceCount > 0 ? startingDiceCount : GameRules.DEFAULT_DICE_PER_PLAYER;
    }

    public void setStartingDiceCount(int startingDiceCount) {
        this.startingDiceCount = GameRules.normalizeDicePerPlayer(startingDiceCount);
    }

    public boolean isBotGame() { return botGame; }
    public void setBotGame(boolean botGame) { this.botGame = botGame; }

    public int getBotGameDelayMs() { return botGameDelayMs; }
    public void setBotGameDelayMs(int botGameDelayMs) {
        this.botGameDelayMs = Math.max(0, Math.min(10_000, botGameDelayMs));
    }

    public boolean isBotGameStepMode() { return botGameStepMode; }
    public void setBotGameStepMode(boolean botGameStepMode) {
        this.botGameStepMode = botGameStepMode;
        if (!botGameStepMode) {
            stepHistory.clear();
            stepIndex = -1;
            pendingBotDecision = null;
        }
    }

    public int getStepIndex() { return stepIndex; }
    public int getStepCount() { return stepHistory.size(); }
    public boolean canStepBack() { return botGameStepMode && stepIndex > 0; }
    public boolean canStepForward() {
        if (!botGameStepMode || stepIndex < 0) return false;
        if (stepIndex < stepHistory.size() - 1) return true;
        return state == GameState.IN_PROGRESS || state == GameState.ROUND_ENDED;
    }

    public void clearStepHistory() {
        stepHistory.clear();
        stepIndex = -1;
        pendingBotDecision = null;
    }

    public void resetStepHistory() {
        stepHistory.clear();
        stepIndex = -1;
        if (botGameStepMode) {
            recordStepSnapshot();
        }
    }

    /** Append the current state to the step timeline unless a future branch exists. */
    public void recordStepSnapshot() {
        if (!botGameStepMode) return;
        if (stepIndex >= 0 && stepIndex < stepHistory.size() - 1) {
            stepHistory.subList(stepIndex + 1, stepHistory.size()).clear();
        }
        stepHistory.add(new StepSnapshot(this));
        stepIndex = stepHistory.size() - 1;
        // Keep memory bounded for very long games while retaining recent history.
        if (stepHistory.size() > 2000) {
            stepHistory.remove(0);
            stepIndex--;
        }
    }

    /** Restore the previous snapshot, if any. */
    public boolean stepBack() {
        if (!botGameStepMode || stepIndex <= 0) return false;
        stepIndex--;
        stepHistory.get(stepIndex).restore(this);
        return true;
    }

    /** Restore the next already-recorded snapshot, if any. */
    public boolean stepForwardInHistory() {
        if (!botGameStepMode || stepIndex < 0 || stepIndex >= stepHistory.size() - 1) return false;
        stepIndex++;
        stepHistory.get(stepIndex).restore(this);
        return true;
    }

    public AiDecisionInfo getLastAiDecision() { return lastAiDecision; }
    public void setLastAiDecision(AiDecisionInfo lastAiDecision) {
        this.lastAiDecision = lastAiDecision != null ? lastAiDecision.copy() : null;
    }

    public PendingBotDecision getPendingBotDecision() { return pendingBotDecision; }
    public void setPendingBotDecision(PendingBotDecision pendingBotDecision) {
        this.pendingBotDecision = pendingBotDecision != null ? pendingBotDecision.copy() : null;
    }

    public boolean isSimulate() { return simulate; }
    public void setSimulate(boolean simulate) {
        this.simulate = simulate;
        // Combined behavior: simulation is always results-only/headless.
        this.simulateHeadless = simulate;
        if (simulate) {
            setBotGameStepMode(false);
        }
    }

    /** Simulation is always results-only; kept for response/API compatibility. */
    public boolean isSimulateHeadless() { return simulate; }
    /** Ignored: simulation can no longer be toggled out of results-only mode. */
    public void setSimulateHeadless(boolean ignored) {
        this.simulateHeadless = simulate;
    }

    public int getSimulateMsPerMove() { return simulateMsPerMove; }
    public void setSimulateMsPerMove(int simulateMsPerMove) {
        this.simulateMsPerMove = normalizeSimulateMsPerMove(simulateMsPerMove);
    }

    /** Snap a requested delay to the nearest allowed seconds-per-move option. */
    public static int normalizeSimulateMsPerMove(int requested) {
        int best = SIMULATE_MS_OPTIONS[0];
        int bestDistance = Math.abs(requested - best);
        for (int option : SIMULATE_MS_OPTIONS) {
            int distance = Math.abs(requested - option);
            if (distance < bestDistance) {
                best = option;
                bestDistance = distance;
            }
        }
        return best;
    }

    public long getSimulationStartedAtMs() { return simulationStartedAtMs; }
    public void setSimulationStartedAtMs(long simulationStartedAtMs) {
        this.simulationStartedAtMs = simulationStartedAtMs;
    }

    public int getSimulationMoveCount() { return simulationMoveCount; }
    public void setSimulationMoveCount(int simulationMoveCount) {
        this.simulationMoveCount = Math.max(0, simulationMoveCount);
    }
    public int incrementSimulationMoveCount() { return ++simulationMoveCount; }

    public int getSimulateGameCount() { return simulateGameCount; }
    public void setSimulateGameCount(int simulateGameCount) {
        this.simulateGameCount = Math.max(1, Math.min(10_000, simulateGameCount));
    }

    public int getSimulateGamesCompleted() { return simulateGamesCompleted; }
    public void setSimulateGamesCompleted(int simulateGamesCompleted) {
        this.simulateGamesCompleted = Math.max(0, simulateGamesCompleted);
    }
    public int incrementSimulateGamesCompleted() {
        if (simulateGamesCompleted < simulateGameCount) {
            simulateGamesCompleted++;
        }
        return simulateGamesCompleted;
    }

    public boolean isSimulationPaused() { return simulationPaused; }
    public void setSimulationPaused(boolean simulationPaused) { this.simulationPaused = simulationPaused; }

    public long getSimulationPausedAtMs() { return simulationPausedAtMs; }
    public void setSimulationPausedAtMs(long simulationPausedAtMs) { this.simulationPausedAtMs = simulationPausedAtMs; }

    public Map<String, PlayerStats> getPlayerStats() {
        if (playerStats == null) {
            playerStats = new LinkedHashMap<>();
        }
        return playerStats;
    }

    public void setPlayerStats(Map<String, PlayerStats> playerStats) {
        this.playerStats = playerStats != null ? playerStats : new LinkedHashMap<>();
    }

    public void resetPlayerStats() {
        playerStats = new LinkedHashMap<>();
        lastStatsHandSequence = -1;
    }

    private PlayerStats ensurePlayerStats(String playerId, String playerName) {
        Map<String, PlayerStats> stats = getPlayerStats();
        PlayerStats existing = stats.get(playerId);
        if (existing == null) {
            existing = new PlayerStats(playerId, playerName != null ? playerName : "Unknown");
            stats.put(playerId, existing);
        } else if (playerName != null && !playerName.isBlank()) {
            existing.setPlayerName(playerName);
        }
        return existing;
    }

    private String resolveStatsName(String playerId) {
        if (playerId == null) return "Unknown";
        for (Player p : players) {
            if (p.getId().equals(playerId)) return p.getName();
        }
        if (previousRoundPlayers != null) {
            for (Player p : previousRoundPlayers) {
                if (p.getId().equals(playerId)) return p.getName();
            }
        }
        PlayerStats known = getPlayerStats().get(playerId);
        return known != null ? known.getPlayerName() : "Unknown";
    }

    /** Classify a rolled hand by its multiplicity pattern (mirrors frontend classifyHand). */
    static String classifyHand(List<Integer> dice) {
        if (dice == null || dice.size() < 2) return null;
        int n = dice.size();
        int[] counts = new int[7];
        for (Integer die : dice) {
            if (die == null || die < 1 || die > 6) return null;
            counts[die]++;
        }
        List<Integer> multiplicities = new ArrayList<>();
        for (int face = 1; face <= 6; face++) {
            if (counts[face] > 0) multiplicities.add(counts[face]);
        }
        multiplicities.sort(Comparator.reverseOrder());
        boolean allDifferent = multiplicities.stream().allMatch(m -> m == 1);
        if (allDifferent) return "canis";
        if (multiplicities.size() == 1) {
            if (n == 2) return "pair";
            if (n == 3) return "threeOfAKind";
            if (n == 4) return "fourOfAKind";
            return "yahtzee";
        }
        if (multiplicities.get(0) == 5) return "fiveOfAKind";
        long groupsOfAtLeastTwo = multiplicities.stream().filter(m -> m >= 2).count();
        if (groupsOfAtLeastTwo >= 2) {
            return multiplicities.get(0) == 2 ? "twoPair" : "fullHouse";
        }
        return switch (multiplicities.get(0)) {
            case 2 -> "pair";
            case 3 -> "threeOfAKind";
            case 4 -> "fourOfAKind";
            default -> "yahtzee";
        };
    }

    /**
     * Record authoritative stats for the reveal that just resolved. Must be
     * called after finishRoundWithOneWinner so gameWinner is final, and is
     * idempotent for a given handSequence.
     */
    public void recordRevealStats() {
        if (lastActionType == null || lastActionPlayerId == null
                || lastActualCount == null || lastBidQuantity == null
                || lastBidFaceValue == null) {
            return;
        }
        if (lastStatsHandSequence == handSequence) {
            return;
        }
        lastStatsHandSequence = handSequence;

        String actorId = lastActionPlayerId;
        String bidderId = lastBidPlayerId;
        String eliminatedId = lastEliminatedPlayerId;
        int actual = lastActualCount;
        int quantity = lastBidQuantity;

        List<Player> playersAtReveal;
        if (previousRoundPlayers != null && !previousRoundPlayers.isEmpty()) {
            playersAtReveal = previousRoundPlayers;
        } else if (showAllDice) {
            playersAtReveal = players.stream()
                    .filter(p -> p.getDice() != null && !p.getDice().isEmpty())
                    .toList();
        } else {
            playersAtReveal = List.of();
        }

        PlayerStats actor = ensurePlayerStats(actorId, resolveStatsName(actorId));
        PlayerStats bidder = bidderId != null
                ? ensurePlayerStats(bidderId, resolveStatsName(bidderId))
                : null;

        if (lastActionType == BidType.DOUBT) {
            boolean doubtCorrect = actual < quantity;
            if (doubtCorrect) {
                actor.setCorrectDoubts(actor.getCorrectDoubts() + 1);
                if (bidder != null && !bidderId.equals(actorId)) {
                    bidder.setBluffsCaught(bidder.getBluffsCaught() + 1);
                }
            } else {
                actor.setWrongDoubts(actor.getWrongDoubts() + 1);
                if (bidder != null && !bidderId.equals(actorId)) {
                    bidder.setBluffsHeld(bidder.getBluffsHeld() + 1);
                }
            }
        } else if (lastActionType == BidType.SPOT_ON) {
            boolean spotOnCorrect = actual == quantity;
            if (spotOnCorrect) {
                actor.setCorrectSpotOns(actor.getCorrectSpotOns() + 1);
            } else {
                actor.setWrongSpotOns(actor.getWrongSpotOns() + 1);
            }
            if (bidder != null && !bidderId.equals(actorId)) {
                bidder.setSpotOnsFaced(bidder.getSpotOnsFaced() + 1);
            }
        }

        boolean diceLossMode = getGameMode() == GameMode.LIARS_DICE
                || getGameMode() == GameMode.MIXED;
        int loserPoolAtReveal = 0;
        if (eliminatedId != null) {
            for (Player p : playersAtReveal) {
                if (p.getId().equals(eliminatedId)) {
                    loserPoolAtReveal = p.getDiceCount() > 0
                            ? p.getDiceCount()
                            : (p.getDice() != null ? p.getDice().size() : 0);
                    break;
                }
            }
        }
        boolean isActualElimination = eliminatedId != null
                && (!diceLossMode || loserPoolAtReveal <= 1);

        if (isActualElimination) {
            PlayerStats eliminated = ensurePlayerStats(eliminatedId, resolveStatsName(eliminatedId));
            eliminated.setEliminations(eliminated.getEliminations() + 1);
        }

        // Hand tallies from the dice that were just revealed.
        for (Player player : playersAtReveal) {
            String hand = classifyHand(player.getDice());
            if (hand == null) continue;
            PlayerStats stats = ensurePlayerStats(player.getId(),
                    player.getName() != null ? player.getName() : resolveStatsName(player.getId()));
            stats.incrementHand(hand);
        }

        // Finals: first time this round drops from 3+ active to exactly 2.
        if (isActualElimination && playersAtReveal.size() == 3) {
            for (Player player : playersAtReveal) {
                if (player.getId().equals(eliminatedId)) continue;
                PlayerStats survivor = ensurePlayerStats(player.getId(),
                        player.getName() != null ? player.getName() : resolveStatsName(player.getId()));
                survivor.setFinalsReached(survivor.getFinalsReached() + 1);
            }
        }

        // Round won: this elimination left exactly one player standing.
        if (isActualElimination && playersAtReveal.size() == 2) {
            Player survivorPlayer = null;
            for (Player p : playersAtReveal) {
                if (!p.getId().equals(eliminatedId)) {
                    survivorPlayer = p;
                    break;
                }
            }
            if (survivorPlayer != null) {
                PlayerStats survivor = ensurePlayerStats(survivorPlayer.getId(),
                        survivorPlayer.getName() != null
                                ? survivorPlayer.getName()
                                : resolveStatsName(survivorPlayer.getId()));
                survivor.setRoundsWon(survivor.getRoundsWon() + 1);
                if (gameWinner != null && gameWinner.equals(survivorPlayer.getId())) {
                    survivor.setGamesWon(survivor.getGamesWon() + 1);
                }
            }
        }
    }

    public int getEpoch() { return epoch; }
    public void setEpoch(int epoch) { this.epoch = Math.max(0, epoch); }
    public int incrementEpoch() { return ++epoch; }

    public int getHandSequence() { return handSequence; }
    public int incrementHandSequence() { return ++handSequence; }

    public List<Player> getSpectators() {
        if (spectators == null) {
            spectators = new ArrayList<>();
        }
        return spectators;
    }

    public void setSpectators(List<Player> spectators) {
        this.spectators = spectators != null ? spectators : new ArrayList<>();
    }

    public boolean isSpectator(String playerId) {
        return playerId != null && getSpectators().stream().anyMatch(p -> p.getId().equals(playerId));
    }

    public Player getSpectator(String playerId) {
        return getSpectators().stream()
                .filter(p -> p.getId().equals(playerId))
                .findFirst()
                .orElse(null);
    }

    /**
     * Bot-game start: every human leaves the seats and spectates instead.
     * Their dice are cleared — spectators never see a hand but their own
     * (there is none), and broadcasts hide bot dice until reveals anyway.
     */
    public void moveHumanPlayersToSpectators() {
        List<Player> humans = players.stream().filter(p -> !p.isAI()).toList();
        for (Player human : humans) {
            moveToSpectators(human, true);
        }
    }

    /** Move one seated player to the spectators (clears their hand). */
    public void moveToSpectators(Player player, boolean imposedByHost) {
        player.setDiceCount(0);
        player.getDice().clear();
        player.setEliminated(false);
        player.setHostImposedSpectator(imposedByHost);
        players.remove(player);
        if (getSpectators().stream().noneMatch(p -> p.getId().equals(player.getId()))) {
            getSpectators().add(player);
        }
    }

    /** Seat a spectator back as a player (order: appended at the end). */
    public void seatSpectator(Player player) {
        player.setHostImposedSpectator(false);
        player.setDiceCount(startingDiceCount);
        getSpectators().remove(player);
        if (players.stream().noneMatch(p -> p.getId().equals(player.getId()))) {
            players.add(player);
        }
    }

    /** Total dice held by players still in play (their current pools, not starting counts). */
    public int totalActiveDiceCount() {
        return players.stream()
                .filter(p -> !eliminatedPlayers.contains(p.getId()) && !p.isEliminated())
                .mapToInt(Player::getDiceCount)
                .sum();
    }

    public boolean hasGameWinner() {
        if (getGameMode() == GameMode.LIARS_DICE) {
            return gameWinner != null;
        }
        return GameRules.findGameWinner(players) != null;
    }

    public Player getGameWinnerPlayer() {
        return GameRules.findGameWinner(players);
    }

    public String getHostPlayerId() {
        if (hostPlayerId != null) {
            return hostPlayerId;
        }
        // Legacy games: first seat was always the host
        return players.isEmpty() ? null : players.get(0).getId();
    }

    public void setHostPlayerId(String hostPlayerId) {
        this.hostPlayerId = hostPlayerId;
    }

    public boolean isHost(String playerId) {
        if (playerId == null) {
            return false;
        }
        String hostId = getHostPlayerId();
        return hostId != null && hostId.equals(playerId);
    }

    public int getDealerIndex() {
        return dealerIndex;
    }

    public void setDealerIndex(int dealerIndex) {
        this.dealerIndex = dealerIndex;
    }

    public int getRoundStartDealerIndex() {
        return roundStartDealerIndex;
    }

    public void setRoundStartDealerIndex(int roundStartDealerIndex) {
        this.roundStartDealerIndex = roundStartDealerIndex;
    }

    public Player getDealer() {
        if (players.isEmpty() || dealerIndex >= players.size()) {
            return null;
        }
        return players.get(dealerIndex);
    }

    public boolean isMultiplayer() {
        return isMultiplayer;
    }

    public void setMultiplayer(boolean multiplayer) {
        this.isMultiplayer = multiplayer;
    }

    public boolean isPrivate() {
        return isPrivate;
    }

    public void setPrivate(boolean aPrivate) {
        isPrivate = aPrivate;
    }

    public int getMaxPlayers() {
        return maxPlayers;
    }

    public void setMaxPlayers(int maxPlayers) {
        this.maxPlayers = maxPlayers;
    }

    public boolean isWaitingForPlayers() {
        return isWaitingForPlayers;
    }

    public void setWaitingForPlayers(boolean waitingForPlayers) {
        this.isWaitingForPlayers = waitingForPlayers;
    }

    public boolean isShowAllDice() {
        return showAllDice;
    }

    public void setShowAllDice(boolean showAllDice) {
        this.showAllDice = showAllDice;
    }

    public boolean isCanContinue() {
        return canContinue;
    }

    public void setCanContinue(boolean canContinue) {
        this.canContinue = canContinue;
    }

    public boolean canJoin() {
        return isMultiplayer && isWaitingForPlayers && players.size() < maxPlayers;
    }

    public List<Player> getPreviousRoundPlayers() {
        return previousRoundPlayers;
    }

    public void setPreviousRoundPlayers(List<Player> previousRoundPlayers) {
        this.previousRoundPlayers = previousRoundPlayers;
    }

    public Integer getLastActualCount() {
        return lastActualCount;
    }

    public void setLastActualCount(Integer lastActualCount) {
        this.lastActualCount = lastActualCount;
    }

    public Integer getLastBidQuantity() {
        return lastBidQuantity;
    }

    public void setLastBidQuantity(Integer lastBidQuantity) {
        this.lastBidQuantity = lastBidQuantity;
    }

    public Integer getLastBidFaceValue() {
        return lastBidFaceValue;
    }

    public void setLastBidFaceValue(Integer lastBidFaceValue) {
        this.lastBidFaceValue = lastBidFaceValue;
    }

    public String getLastBidPlayerId() {
        return lastBidPlayerId;
    }

    public void setLastBidPlayerId(String lastBidPlayerId) {
        this.lastBidPlayerId = lastBidPlayerId;
    }

    public String getLastEliminatedPlayerId() {
        return lastEliminatedPlayerId;
    }

    public void setLastEliminatedPlayerId(String lastEliminatedPlayerId) {
        this.lastEliminatedPlayerId = lastEliminatedPlayerId;
    }

    public String getLastActionPlayerId() {
        return lastActionPlayerId;
    }

    public void setLastActionPlayerId(String lastActionPlayerId) {
        this.lastActionPlayerId = lastActionPlayerId;
    }

    public BidType getLastActionType() {
        return lastActionType;
    }

    public void setLastActionType(BidType lastActionType) {
        this.lastActionType = lastActionType;
    }

    public Integer getTwoPlayerRoundStartIndex() {
        return twoPlayerRoundStartIndex;
    }

    public void setTwoPlayerRoundStartIndex(Integer twoPlayerRoundStartIndex) {
        this.twoPlayerRoundStartIndex = twoPlayerRoundStartIndex;
    }

    public List<Bid> getCurrentHandBidHistory() {
        if (currentHandBidHistory == null) {
            System.out.println("⚠️ WARNING: getCurrentHandBidHistory() returning null!");
            return new ArrayList<>();
        }
        System.out.println("📊 getCurrentHandBidHistory() called. Size: " + currentHandBidHistory.size());
        return currentHandBidHistory;
    }

    public void setCurrentHandBidHistory(List<Bid> currentHandBidHistory) {
        this.currentHandBidHistory = currentHandBidHistory;
    }

    public Long getCountdownEndTime() {
        return countdownEndTime;
    }

    public void setCountdownEndTime(Long countdownEndTime) {
        this.countdownEndTime = countdownEndTime;
    }

    public List<String> getPlayersContinued() {
        if (playersContinued == null) {
            playersContinued = new ArrayList<>();
        }
        return playersContinued;
    }

    public void setPlayersContinued(List<String> playersContinued) {
        this.playersContinued = playersContinued;
    }

    public Long getLastHostLobbyPresenceAt() {
        return lastHostLobbyPresenceAt;
    }

    public void setLastHostLobbyPresenceAt(Long lastHostLobbyPresenceAt) {
        this.lastHostLobbyPresenceAt = lastHostLobbyPresenceAt;
    }

    /**
     * Chat history. Replaced by a {@link CopyOnWriteArrayList} because chat messages arrive on
     * request threads while the scheduler/AI threads serialise the game for broadcast - a plain
     * ArrayList there races and can throw ConcurrentModificationException mid-serialisation.
     * Chat volume is low and bounded (see {@link #MAX_CHAT_MESSAGES}), so copy-on-write is cheap.
     */
    public List<ChatMessage> getChatMessages() {
        if (chatMessages == null) {
            chatMessages = new CopyOnWriteArrayList<>();
        }
        return chatMessages;
    }

    /** Append a chat message and trim the history back to {@link #MAX_CHAT_MESSAGES}. */
    public void addChatMessage(ChatMessage message) {
        List<ChatMessage> msgs = getChatMessages();
        msgs.add(message);
        if (msgs.size() > MAX_CHAT_MESSAGES) {
            msgs.subList(0, msgs.size() - MAX_CHAT_MESSAGES).clear();
        }
    }

    public int getMaxChatMessages() {
        return MAX_CHAT_MESSAGES;
    }

    public void setChatMessages(List<ChatMessage> chatMessages) {
        this.chatMessages = chatMessages;
    }

    public void addBidToCurrentHand(Bid bid) {
        if (this.currentHandBidHistory == null) {
            this.currentHandBidHistory = new ArrayList<>();
            System.out.println("⚠️ WARNING: currentHandBidHistory was null, created new ArrayList");
        }
        this.currentHandBidHistory.add(bid);
        System.out.println("✅ Added bid to history. Type: " + (bid.getType() != null ? bid.getType() : "null") + 
                          ", PlayerId: " + bid.getPlayerId() + ", Total history size: " + this.currentHandBidHistory.size());
    }

    public void clearCurrentHandBidHistory() {
        if (this.currentHandBidHistory == null) {
            this.currentHandBidHistory = new ArrayList<>();
        } else {
            this.currentHandBidHistory.clear();
        }
    }

    /** Deep copy of mutable gameplay state for step back/forward. */
    private static final class StepSnapshot {
        private final List<Player> players = new ArrayList<>();
        private final GameState state;
        private final int currentPlayerIndex;
        private final Bid currentBid;
        private final Bid previousBid;
        private final List<String> eliminatedPlayers;
        private final int roundNumber;
        private final String winner;
        private final String gameWinner;
        private final int dealerIndex;
        private final int roundStartDealerIndex;
        private final boolean isWaitingForPlayers;
        private final boolean showAllDice;
        private final boolean canContinue;
        private final List<Player> previousRoundPlayers;
        private final Integer lastActualCount;
        private final Integer lastBidQuantity;
        private final Integer lastBidFaceValue;
        private final String lastBidPlayerId;
        private final String lastEliminatedPlayerId;
        private final String lastActionPlayerId;
        private final BidType lastActionType;
        private final Integer twoPlayerRoundStartIndex;
        private final List<Bid> currentHandBidHistory;
        private final Long countdownEndTime;
        private final int epoch;
        private final int handSequence;
        private final Map<String, PlayerStats> playerStats;
        private final int lastStatsHandSequence;
        private final AiDecisionInfo lastAiDecision;
        private final PendingBotDecision pendingBotDecision;

        StepSnapshot(Game g) {
            for (Player p : g.players) {
                players.add(copyPlayer(p));
            }
            state = g.state;
            currentPlayerIndex = g.currentPlayerIndex;
            currentBid = copyBid(g.currentBid);
            previousBid = copyBid(g.previousBid);
            eliminatedPlayers = new ArrayList<>(g.eliminatedPlayers);
            roundNumber = g.roundNumber;
            winner = g.winner;
            gameWinner = g.gameWinner;
            dealerIndex = g.dealerIndex;
            roundStartDealerIndex = g.roundStartDealerIndex;
            isWaitingForPlayers = g.isWaitingForPlayers;
            showAllDice = g.showAllDice;
            canContinue = g.canContinue;
            previousRoundPlayers = new ArrayList<>();
            if (g.previousRoundPlayers != null) {
                for (Player p : g.previousRoundPlayers) previousRoundPlayers.add(copyPlayer(p));
            }
            lastActualCount = g.lastActualCount;
            lastBidQuantity = g.lastBidQuantity;
            lastBidFaceValue = g.lastBidFaceValue;
            lastBidPlayerId = g.lastBidPlayerId;
            lastEliminatedPlayerId = g.lastEliminatedPlayerId;
            lastActionPlayerId = g.lastActionPlayerId;
            lastActionType = g.lastActionType;
            twoPlayerRoundStartIndex = g.twoPlayerRoundStartIndex;
            currentHandBidHistory = new ArrayList<>();
            if (g.currentHandBidHistory != null) {
                for (Bid b : g.currentHandBidHistory) currentHandBidHistory.add(copyBid(b));
            }
            countdownEndTime = g.countdownEndTime;
            epoch = g.epoch;
            handSequence = g.handSequence;
            playerStats = new LinkedHashMap<>();
            for (Map.Entry<String, PlayerStats> e : g.getPlayerStats().entrySet()) {
                playerStats.put(e.getKey(), e.getValue().copy());
            }
            lastStatsHandSequence = g.lastStatsHandSequence;
            lastAiDecision = g.lastAiDecision != null ? g.lastAiDecision.copy() : null;
            pendingBotDecision = g.pendingBotDecision != null ? g.pendingBotDecision.copy() : null;
        }

        void restore(Game g) {
            Map<String, Player> existing = new LinkedHashMap<>();
            for (Player p : g.players) existing.put(p.getId(), p);
            List<Player> restored = new ArrayList<>();
            for (Player snap : players) {
                Player target = existing.get(snap.getId());
                if (target == null) {
                    target = copyPlayer(snap);
                } else {
                    applyPlayer(target, snap);
                }
                restored.add(target);
            }
            g.players = restored;
            g.state = state;
            g.currentPlayerIndex = currentPlayerIndex;
            g.currentBid = copyBid(currentBid);
            g.previousBid = copyBid(previousBid);
            g.eliminatedPlayers = new ArrayList<>(eliminatedPlayers);
            g.roundNumber = roundNumber;
            g.winner = winner;
            g.gameWinner = gameWinner;
            g.dealerIndex = dealerIndex;
            g.roundStartDealerIndex = roundStartDealerIndex;
            g.isWaitingForPlayers = isWaitingForPlayers;
            g.showAllDice = showAllDice;
            g.canContinue = canContinue;
            g.previousRoundPlayers = new ArrayList<>();
            for (Player p : previousRoundPlayers) g.previousRoundPlayers.add(copyPlayer(p));
            g.lastActualCount = lastActualCount;
            g.lastBidQuantity = lastBidQuantity;
            g.lastBidFaceValue = lastBidFaceValue;
            g.lastBidPlayerId = lastBidPlayerId;
            g.lastEliminatedPlayerId = lastEliminatedPlayerId;
            g.lastActionPlayerId = lastActionPlayerId;
            g.lastActionType = lastActionType;
            g.twoPlayerRoundStartIndex = twoPlayerRoundStartIndex;
            g.currentHandBidHistory = new ArrayList<>();
            for (Bid b : currentHandBidHistory) g.currentHandBidHistory.add(copyBid(b));
            g.countdownEndTime = countdownEndTime;
            g.epoch = epoch;
            g.handSequence = handSequence;
            g.playerStats = new LinkedHashMap<>();
            for (Map.Entry<String, PlayerStats> e : playerStats.entrySet()) {
                g.playerStats.put(e.getKey(), e.getValue().copy());
            }
            g.lastStatsHandSequence = lastStatsHandSequence;
            g.lastAiDecision = lastAiDecision != null ? lastAiDecision.copy() : null;
            g.pendingBotDecision = pendingBotDecision != null ? pendingBotDecision.copy() : null;
        }

        private static Bid copyBid(Bid b) {
            return b == null ? null : new Bid(b.getPlayerId(), b.getQuantity(), b.getFaceValue(), b.getType());
        }

        private static Player copyPlayer(Player p) {
            Player c = new Player(p.getName(), p.getColor(), p.getAiType());
            c.setId(p.getId());
            c.setDice(new ArrayList<>(p.getDice() != null ? p.getDice() : List.of()));
            c.setDiceCount(p.getDiceCount());
            c.setEliminated(p.isEliminated());
            c.setWinTokens(p.getWinTokens());
            c.setHostImposedSpectator(p.isHostImposedSpectator());
            return c;
        }

        private static void applyPlayer(Player target, Player src) {
            target.setName(src.getName());
            target.setColor(src.getColor());
            target.setAiType(src.getAiType());
            target.setDice(new ArrayList<>(src.getDice() != null ? src.getDice() : List.of()));
            target.setDiceCount(src.getDiceCount());
            target.setEliminated(src.isEliminated());
            target.setWinTokens(src.getWinTokens());
            target.setHostImposedSpectator(src.isHostImposedSpectator());
        }
    }
}
