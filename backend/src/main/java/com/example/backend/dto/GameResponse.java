package com.example.backend.dto;

import com.example.backend.model.AiDecisionInfo;
import com.example.backend.model.Game;
import com.example.backend.model.Player;
import com.example.backend.model.PlayerStats;
import com.fasterxml.jackson.annotation.JsonProperty;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public class GameResponse {
    private String id;
    private List<PlayerInfo> players;
    private String state;
    private String currentPlayerId;
    private BidInfo currentBid;
    private BidInfo previousBid;
    private List<String> eliminatedPlayers;
    private int roundNumber;
    private String winner;
    private String gameWinner;
    private String dealerId;
    private String hostPlayerId;
    @JsonProperty("isMultiplayer")
    private boolean isMultiplayer;
    @JsonProperty("isPrivate")
    private boolean isPrivate;
    private int maxPlayers;
    /** "CLASSIC", "LIARS_DICE" or "MIXED". */
    private String gameMode;
    private int startingDiceCount;
    private boolean botGame;
    private int botGameDelayMs;
    private boolean simulate;
    private boolean simulateHeadless;
    private boolean botGameStepMode;
    private int stepIndex;
    private int stepCount;
    private boolean canStepBack;
    private boolean canStepForward;
    private AiDecisionInfo lastAiDecision;
    private int simulateMsPerMove;
    private int simulateGameCount;
    private int simulateGamesCompleted;
    private boolean simulationPaused;
    /** Authoritative per-player results, accumulated on the server. */
    private Map<String, PlayerStats> playerStats;
    private int epoch;
    private int handSequence;
    private List<PlayerInfo> spectators;
    @JsonProperty("isWaitingForPlayers")
    private boolean isWaitingForPlayers;
    private boolean showAllDice;
    private List<PlayerInfo> previousRoundPlayers;
    private Integer lastActualCount;
    private Integer lastBidQuantity;
    private Integer lastBidFaceValue;
    private String lastBidPlayerId;
    private String lastEliminatedPlayerId;
    private boolean canContinue;
    private String lastActionPlayerId;
    private String lastActionType;
    private List<BidInfo> currentHandBidHistory;
    private Long countdownEndTime;
    private List<String> playersContinued;
    private List<ChatMessageInfo> chatMessages;
    /** Increases for every serialized snapshot so clients can ignore stale updates. */
    private long revision;

    /**
     * The caller's own session token. Only ever populated on the response to a join/create call,
     * never in a broadcast - broadcasts use the {@link #GameResponse(Game)} constructor and leave
     * this null, so the credential cannot leak to other players.
     */
    private String sessionToken;

    public GameResponse() {}

    /**
     * Build a response that is safe to broadcast to ALL players.
     * In multiplayer games the dice values of each player are hidden (set to an
     * empty list) unless the round-reveal flag {@code showAllDice} is active.
     * Use {@link #GameResponse(Game, String)} to build a personalised response
     * that includes the requesting player's own dice.
     */
    public GameResponse(Game game) {
        this(game, null);
    }

    /**
     * Build a personalised response.  When {@code viewerPlayerId} is supplied
     * and the game is multiplayer the response includes full dice values only
     * for the player whose id matches {@code viewerPlayerId}; all other players'
     * dice are hidden.  Pass {@code null} to produce a broadcast-safe response
     * (all dice hidden in multiplayer unless {@code showAllDice} is set).
     */
    public GameResponse(Game game, String viewerPlayerId) {
        synchronized (game) {
        // Simulated and step-mode bot games are spectated by design: every
        // hand stays face-up in broadcasts so viewers can follow along.
        boolean hideDice = game.isMultiplayer() && !game.isShowAllDice()
                && !(game.isBotGame() && (game.isSimulate() || game.isBotGameStepMode()));
        this.id = game.getId();
        this.players = game.getPlayers().stream()
                .map(p -> {
                    PlayerInfo info = new PlayerInfo(p);
                    if (hideDice && !p.getId().equals(viewerPlayerId)) {
                        info.setDice(new ArrayList<>());
                    }
                    return info;
                })
                .toList();
        this.state = game.getState().name();
        this.currentPlayerId = game.getCurrentPlayer() != null ? game.getCurrentPlayer().getId() : null;
        this.currentBid = game.getCurrentBid() != null ? new BidInfo(game.getCurrentBid()) : null;
        this.previousBid = game.getPreviousBid() != null ? new BidInfo(game.getPreviousBid()) : null;
        this.eliminatedPlayers = new ArrayList<>(game.getEliminatedPlayers());
        this.roundNumber = game.getRoundNumber();
        this.winner = game.getWinner();
        this.gameWinner = game.getGameWinner();
        this.dealerId = game.getDealer() != null ? game.getDealer().getId() : null;
        this.hostPlayerId = game.getHostPlayerId();
        this.isMultiplayer = game.isMultiplayer();
        this.isPrivate = game.isPrivate();
        this.maxPlayers = game.getMaxPlayers();
        this.gameMode = game.getGameMode().name();
        this.startingDiceCount = game.getStartingDiceCount();
        this.botGame = game.isBotGame();
        this.botGameDelayMs = game.getBotGameDelayMs();
        this.simulate = game.isSimulate();
        this.simulateHeadless = game.isSimulateHeadless();
        this.botGameStepMode = game.isBotGameStepMode();
        this.stepIndex = game.getStepIndex();
        this.stepCount = game.getStepCount();
        this.canStepBack = game.canStepBack();
        this.canStepForward = game.canStepForward();
        this.lastAiDecision = game.getLastAiDecision() != null ? game.getLastAiDecision().copy() : null;
        this.simulateMsPerMove = game.getSimulateMsPerMove();
        this.simulateGameCount = game.getSimulateGameCount();
        this.simulateGamesCompleted = game.getSimulateGamesCompleted();
        this.simulationPaused = game.isSimulationPaused();
        this.playerStats = new LinkedHashMap<>();
        game.getPlayerStats().forEach((id, stats) -> this.playerStats.put(id, stats.copy()));
        this.epoch = game.getEpoch();
        this.handSequence = game.getHandSequence();
        this.spectators = game.getSpectators().stream().map(PlayerInfo::new).toList();
        this.isWaitingForPlayers = game.isWaitingForPlayers();
        this.showAllDice = game.isShowAllDice();
        this.previousRoundPlayers = game.getPreviousRoundPlayers().stream()
                .map(PlayerInfo::new)
                .toList();
        this.lastActualCount = game.getLastActualCount();
        this.lastBidQuantity = game.getLastBidQuantity();
        this.lastBidFaceValue = game.getLastBidFaceValue();
        this.lastBidPlayerId = game.getLastBidPlayerId();
        this.lastEliminatedPlayerId = game.getLastEliminatedPlayerId();
        this.canContinue = game.isCanContinue();
    this.lastActionPlayerId = game.getLastActionPlayerId();
    this.lastActionType = game.getLastActionType() != null ? game.getLastActionType().name() : null;
        this.currentHandBidHistory = game.getCurrentHandBidHistory() != null 
            ? game.getCurrentHandBidHistory().stream().map(BidInfo::new).toList()
            : new ArrayList<>();
        this.countdownEndTime = game.getCountdownEndTime();
        this.playersContinued = game.getPlayersContinued() != null
            ? new ArrayList<>(game.getPlayersContinued())
            : new ArrayList<>();
        this.chatMessages = game.getChatMessages() != null
            ? game.getChatMessages().stream().map(ChatMessageInfo::new).toList()
            : new ArrayList<>();
        this.revision = game.nextRevision();
        }
    }

    /**
     * Build a response that additionally carries the caller's session token. Used only by the
     * join endpoint; broadcast paths must not use this.
     */
    public GameResponse(Game game, String viewerPlayerId, String viewerToken) {
        this(game, viewerPlayerId);
        this.sessionToken = viewerToken;
    }

    // Getters and Setters
    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public List<PlayerInfo> getPlayers() { return players; }
    public void setPlayers(List<PlayerInfo> players) { this.players = players; }

    public String getState() { return state; }
    public void setState(String state) { this.state = state; }

    public String getCurrentPlayerId() { return currentPlayerId; }
    public void setCurrentPlayerId(String currentPlayerId) { this.currentPlayerId = currentPlayerId; }

    public BidInfo getCurrentBid() { return currentBid; }
    public void setCurrentBid(BidInfo currentBid) { this.currentBid = currentBid; }

    public BidInfo getPreviousBid() {
        return previousBid;
    }

    public void setPreviousBid(BidInfo previousBid) {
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

    public String getDealerId() {
        return dealerId;
    }

    public void setDealerId(String dealerId) {
        this.dealerId = dealerId;
    }

    public String getHostPlayerId() {
        return hostPlayerId;
    }

    public void setHostPlayerId(String hostPlayerId) {
        this.hostPlayerId = hostPlayerId;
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

    public String getGameMode() { return gameMode; }
    public void setGameMode(String gameMode) { this.gameMode = gameMode; }

    public int getStartingDiceCount() { return startingDiceCount; }
    public void setStartingDiceCount(int startingDiceCount) { this.startingDiceCount = startingDiceCount; }

    public boolean isBotGame() { return botGame; }
    public void setBotGame(boolean botGame) { this.botGame = botGame; }

    public int getBotGameDelayMs() { return botGameDelayMs; }
    public void setBotGameDelayMs(int botGameDelayMs) { this.botGameDelayMs = botGameDelayMs; }

    public boolean isSimulate() { return simulate; }
    public void setSimulate(boolean simulate) { this.simulate = simulate; }

    public boolean isBotGameStepMode() { return botGameStepMode; }
    public void setBotGameStepMode(boolean botGameStepMode) { this.botGameStepMode = botGameStepMode; }

    public int getStepIndex() { return stepIndex; }
    public void setStepIndex(int stepIndex) { this.stepIndex = stepIndex; }

    public int getStepCount() { return stepCount; }
    public void setStepCount(int stepCount) { this.stepCount = stepCount; }

    public boolean isCanStepBack() { return canStepBack; }
    public void setCanStepBack(boolean canStepBack) { this.canStepBack = canStepBack; }

    public boolean isCanStepForward() { return canStepForward; }
    public void setCanStepForward(boolean canStepForward) { this.canStepForward = canStepForward; }

    public AiDecisionInfo getLastAiDecision() { return lastAiDecision; }
    public void setLastAiDecision(AiDecisionInfo lastAiDecision) { this.lastAiDecision = lastAiDecision; }

    public boolean isSimulateHeadless() { return simulateHeadless; }
    public void setSimulateHeadless(boolean simulateHeadless) { this.simulateHeadless = simulateHeadless; }

    public int getSimulateMsPerMove() { return simulateMsPerMove; }
    public void setSimulateMsPerMove(int simulateMsPerMove) { this.simulateMsPerMove = simulateMsPerMove; }

    public int getSimulateGameCount() { return simulateGameCount; }
    public void setSimulateGameCount(int simulateGameCount) { this.simulateGameCount = simulateGameCount; }

    public int getSimulateGamesCompleted() { return simulateGamesCompleted; }
    public void setSimulateGamesCompleted(int simulateGamesCompleted) { this.simulateGamesCompleted = simulateGamesCompleted; }

    public boolean isSimulationPaused() { return simulationPaused; }
    public void setSimulationPaused(boolean simulationPaused) { this.simulationPaused = simulationPaused; }

    public Map<String, PlayerStats> getPlayerStats() { return playerStats; }
    public void setPlayerStats(Map<String, PlayerStats> playerStats) { this.playerStats = playerStats; }

    public int getEpoch() { return epoch; }
    public void setEpoch(int epoch) { this.epoch = epoch; }

    public int getHandSequence() { return handSequence; }
    public void setHandSequence(int handSequence) { this.handSequence = handSequence; }

    public List<PlayerInfo> getSpectators() { return spectators; }
    public void setSpectators(List<PlayerInfo> spectators) { this.spectators = spectators; }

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

    public List<PlayerInfo> getPreviousRoundPlayers() {
        return previousRoundPlayers;
    }

    public void setPreviousRoundPlayers(List<PlayerInfo> previousRoundPlayers) {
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

    public boolean isCanContinue() {
        return canContinue;
    }

    public void setCanContinue(boolean canContinue) {
        this.canContinue = canContinue;
    }

    public String getLastActionPlayerId() {
        return lastActionPlayerId;
    }

    public void setLastActionPlayerId(String lastActionPlayerId) {
        this.lastActionPlayerId = lastActionPlayerId;
    }

    public String getLastActionType() {
        return lastActionType;
    }

    public void setLastActionType(String lastActionType) {
        this.lastActionType = lastActionType;
    }

    public List<BidInfo> getCurrentHandBidHistory() {
        return currentHandBidHistory;
    }

    public void setCurrentHandBidHistory(List<BidInfo> currentHandBidHistory) {
        this.currentHandBidHistory = currentHandBidHistory;
    }

    public Long getCountdownEndTime() {
        return countdownEndTime;
    }

    public void setCountdownEndTime(Long countdownEndTime) {
        this.countdownEndTime = countdownEndTime;
    }

    public List<String> getPlayersContinued() {
        return playersContinued;
    }

    public void setPlayersContinued(List<String> playersContinued) {
        this.playersContinued = playersContinued;
    }

    public List<ChatMessageInfo> getChatMessages() {
        return chatMessages;
    }

    public void setChatMessages(List<ChatMessageInfo> chatMessages) {
        this.chatMessages = chatMessages;
    }

    public String getSessionToken() {
        return sessionToken;
    }

    public void setSessionToken(String sessionToken) {
        this.sessionToken = sessionToken;
    }

    public static class ChatMessageInfo {
        private String id;
        private String playerId;
        private String playerName;
        private String text;
        private long timestamp;

        public ChatMessageInfo(com.example.backend.model.ChatMessage msg) {
            this.id = msg.getId();
            this.playerId = msg.getPlayerId();
            this.playerName = msg.getPlayerName();
            this.text = msg.getText();
            this.timestamp = msg.getTimestamp();
        }

        public String getId() { return id; }
        public void setId(String id) { this.id = id; }
        public String getPlayerId() { return playerId; }
        public void setPlayerId(String playerId) { this.playerId = playerId; }
        public String getPlayerName() { return playerName; }
        public void setPlayerName(String playerName) { this.playerName = playerName; }
        public String getText() { return text; }
        public void setText(String text) { this.text = text; }
        public long getTimestamp() { return timestamp; }
        public void setTimestamp(long timestamp) { this.timestamp = timestamp; }
    }

    public static class PlayerInfo {
    private String id;
    private String name;
    private int diceCount;
    private boolean isEliminated;
    private List<Integer> dice;
    private int winTokens;
    private String color;
    /** Spectators only: the host put this person here, so they cannot re-seat themselves. */
    private boolean imposedByHost;

        public PlayerInfo(Player player) {
            this.id = player.getId();
            this.name = player.getName();
            // Authoritative pool size (dice-loss modes shrink it while the
            // revealed dice list still shows the hand that was just played).
            this.diceCount = player.getDiceCount();
            this.isEliminated = player.isEliminated();
            this.dice = new ArrayList<>(player.getDice());
            this.winTokens = player.getWinTokens();
            this.color = player.getColor();
            this.imposedByHost = player.isHostImposedSpectator();
        }

        // Getters and Setters
        public String getId() { return id; }
        public void setId(String id) { this.id = id; }

        public String getName() { return name; }
        public void setName(String name) { this.name = name; }

    public String getColor() { return color; }
    public void setColor(String color) { this.color = color; }

    public boolean isImposedByHost() { return imposedByHost; }
    public void setImposedByHost(boolean imposedByHost) { this.imposedByHost = imposedByHost; }

        public int getDiceCount() { return diceCount; }
        public void setDiceCount(int diceCount) { this.diceCount = diceCount; }

        public boolean isEliminated() { return isEliminated; }
        public void setEliminated(boolean eliminated) { isEliminated = eliminated; }

        public List<Integer> getDice() {
            return dice;
        }

        public void setDice(List<Integer> dice) {
            this.dice = dice;
        }

        public int getWinTokens() {
            return winTokens;
        }

        public void setWinTokens(int winTokens) {
            this.winTokens = winTokens;
        }
    }

    public static class BidInfo {
        private String playerId;
        private int quantity;
        private int faceValue;
        private String type;

        public BidInfo(com.example.backend.model.Bid bid) {
            this.playerId = bid.getPlayerId();
            this.quantity = bid.getQuantity();
            this.faceValue = bid.getFaceValue();
            this.type = bid.getType().name();
        }

        // Getters and Setters
        public String getPlayerId() { return playerId; }
        public void setPlayerId(String playerId) { this.playerId = playerId; }

        public int getQuantity() { return quantity; }
        public void setQuantity(int quantity) { this.quantity = quantity; }

        public int getFaceValue() { return faceValue; }
        public void setFaceValue(int faceValue) { this.faceValue = faceValue; }

        public String getType() { return type; }
        public void setType(String type) { this.type = type; }
    }

    public long getRevision() {
        return revision;
    }

    public void setRevision(long revision) {
        this.revision = revision;
    }
}
