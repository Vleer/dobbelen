package com.example.backend.service;

import com.example.backend.model.Bid;
import com.example.backend.model.Player;
import com.example.backend.model.Game;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class MediumAIService {
    
    // Track AI actions to prevent double-acting
    private final Map<String, AIActionRecord> aiActionTracker = new ConcurrentHashMap<>();
    
    // Track round end times for delay enforcement
    private final Map<String, Long> roundEndTimes = new ConcurrentHashMap<>();
    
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
        
        public AIAction(String action) {
            this.action = action;
        }
        
        public AIAction(String action, int quantity, int faceValue) {
            this.action = action;
            this.quantity = quantity;
            this.faceValue = faceValue;
        }
        
        public String getAction() { return action; }
        public Integer getQuantity() { return quantity; }
        public Integer getFaceValue() { return faceValue; }
    }
    
    /**
     * Check if AI can act (hasn't already acted in this turn)
     */
    public boolean canAIAct(String gameId, int roundNumber, String currentPlayerId) {
        String key = currentPlayerId;
        AIActionRecord lastAction = aiActionTracker.get(key);
        
        if (lastAction == null) {
            return true;
        }
        
        if (!lastAction.gameId.equals(gameId) || 
            lastAction.roundNumber != roundNumber || 
            !lastAction.currentPlayerId.equals(currentPlayerId)) {
            return true;
        }
        
        // Check if enough time has passed (at least 1 second to prevent spam)
        long timeSinceLastAction = System.currentTimeMillis() - lastAction.timestamp;
        return timeSinceLastAction > 1000;
    }
    
    /**
     * Mark that an AI has acted
     */
    public void markAIAction(String gameId, int roundNumber, String currentPlayerId) {
        String key = currentPlayerId;
        aiActionTracker.put(key, new AIActionRecord(gameId, roundNumber, currentPlayerId, System.currentTimeMillis()));
    }
    
    /**
     * Check if the delay after round end has passed
     */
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
        
        long timeSinceEnd = System.currentTimeMillis() - endTime;
        return timeSinceEnd >= 8000;
    }
    
    /**
     * Clear tracking for a new round
     */
    public void clearRoundTracking(String gameId) {
        roundEndTimes.remove(gameId);
    }

    /**
     * Drop all per-game state for a game that no longer exists.
     * Without this the trackers kept one entry per game for the lifetime of the process.
     */
    public void clearGame(String gameId) {
        aiActionTracker.remove(gameId);
        roundEndTimes.remove(gameId);
    }
    
    /**
     * Generate an AI action based on mathematical principles and the AI's own hand
     */
    /** Probability one unknown die counts towards {@code face} (ones are wild in Liar's Dice). */
    private static double pForFace(int face, boolean wildOnes) {
        return wildOnes && face != 1 ? 2.0 / 6.0 : 1.0 / 6.0;
    }

    /** Dice of ours counting towards {@code face} (wild ones included in Liar's Dice). */
    private static int countEffective(List<Integer> dice, int face, boolean wildOnes) {
        int count = 0;
        for (int die : dice) {
            if (die == face || (wildOnes && face != 1 && die == 1)) {
                count++;
            }
        }
        return count;
    }

    /** Effective per-face counts (wild ones added to every non-one face in Liar's Dice). */
    private static int[] effectiveCounts(List<Integer> dice, boolean wildOnes) {
        int[] counts = new int[7];
        for (int die : dice) {
            if (die >= 1 && die <= 6) counts[die]++;
        }
        if (wildOnes) {
            for (int face = 2; face <= 6; face++) counts[face] += counts[1];
        }
        return counts;
    }

    public AIAction generateEducatedAction(Game game, Player aiPlayer) {
        Bid currentBid = game.getCurrentBid();
        List<Integer> myDice = aiPlayer.getDice();
        int activePlayers = (int) game.getPlayers().stream().filter(p -> !p.isEliminated()).count();
        // Dice actually in play now: selected starting count, shrunk by dice loss in Liar's/Mixed.
        int totalDice = game.getPlayers().stream()
                .filter(p -> !p.isEliminated())
                .mapToInt(Player::getDiceCount)
                .sum();
        boolean wildOnes = game.getGameMode().wildOnes();

        System.out.println("🧠 MediumAI analyzing: myDice=" + myDice + ", activePlayers=" + activePlayers
                + ", totalDice=" + totalDice + ", wildOnes=" + wildOnes);

        // If no current bid, make an educated first bid based on our hand
        if (currentBid == null) {
            return makeEducatedFirstBid(myDice, activePlayers);
        }

        // Analyze the current bid using mathematical principles
        BidAnalysis analysis = analyzeBid(currentBid, myDice, totalDice, wildOnes);
        
        System.out.println(String.format("🧠 Bid analysis: expected=%.2f, probability=%.2f%%, confidence=%.2f%%, inMyHand=%d",
            analysis.expectedCount, analysis.probabilityTrue * 100, analysis.confidence * 100, analysis.diceInMyHand));
        
        // More critical decision logic - be skeptical of unlikely bids
        if (analysis.confidence < 0.30) {
            // Very unlikely based on statistics - always doubt
            System.out.println("🧠 Bid is statistically very unlikely - DOUBTING");
            return new AIAction("doubt");
        } else if (analysis.confidence > 0.90 && Math.random() < 0.03) {
            // Extremely confident it's true - rare spot on attempt
            System.out.println("🧠 Extremely high confidence - attempting SPOT ON");
            return new AIAction("spotOn");
        } else if (analysis.confidence < 0.55) {
            // Moderately unlikely - doubt with higher probability
            double doubtChance = (0.55 - analysis.confidence) * 2.2; // More aggressive doubting
            if (Math.random() < doubtChance) {
                System.out.println("🧠 Bid unlikely (confidence " + String.format("%.0f%%", analysis.confidence * 100) + ") - DOUBTING");
                return new AIAction("doubt");
            }
        }
        
        // Consider if we should switch to a better alternative or raise
        AIAction alternativeAction = considerAlternative(currentBid, myDice, analysis, totalDice, wildOnes);
        if (alternativeAction != null) {
            return alternativeAction;
        }
        
        // Bluffing: chance to play a subtle deceptive bid. The chance decreases when
        // our confidence in the current bid being true is higher. We bias bluffs toward
        // small, believable raises (quantity +1, small face bump, or lower face with +1 qty).
        double baseBluff = 0.35; // slightly more often than before
        double bluffChance = baseBluff * (1.0 - analysis.confidence);
        if (Math.random() < bluffChance) {
            System.out.println(String.format("🧠 Attempting a BLUFF (chance %.2f) - confidence %.2f", bluffChance, analysis.confidence));

            int currentQuantity = currentBid.getQuantity();
            int currentFace = currentBid.getFaceValue();

            int newQuantity = currentQuantity;
            int newFace = currentFace;

            double r = Math.random();
            if (r < 0.45) {
                // Most common bluff: increase quantity by 1, keep same face
                newQuantity = Math.min(currentQuantity + 1, totalDice);
                newFace = currentFace;
            } else if (r < 0.75) {
                // Second: keep quantity same but bump face slightly (by 1 or 2), if possible
                int bump = 1 + (int) (Math.random() * 2); // 1 or 2
                newFace = Math.min(6, currentFace + bump);
                // ensure the bid is strictly higher
                if (!(newQuantity > currentQuantity || (newQuantity == currentQuantity && newFace > currentFace))) {
                    newQuantity = currentQuantity + 1;
                }
            } else {
                // Third: switch to a lower face (more believable) but increase quantity by 1
                int decrease = 1 + (int) (Math.random() * Math.min(2, Math.max(1, currentFace - 1)) );
                newFace = Math.max(1, currentFace - decrease);
                newQuantity = Math.min(currentQuantity + 1, totalDice);
            }

            // Defensive: ensure the proposed bid is a legal raise
            if (!(newQuantity > currentQuantity || (newQuantity == currentQuantity && newFace > currentFace))) {
                newQuantity = Math.min(currentQuantity + 1, totalDice);
                if (newQuantity == currentQuantity + 1) newFace = currentFace;
            }

            // Final cap
            if (newQuantity > totalDice) newQuantity = totalDice;

            System.out.println(String.format("🧠 Bluff bid chosen: %d of %ds (was %d of %ds)", newQuantity, newFace, currentQuantity, currentFace));
            return new AIAction("bid", newQuantity, newFace);
        }
        
        // Default: raise the bid conservatively
        return makeEducatedRaise(currentBid, myDice, analysis, totalDice, wildOnes);
    }
    
    /**
     * Make an educated first bid based on our hand
     */
    private AIAction makeEducatedFirstBid(List<Integer> myDice, int activePlayers) {
        // Per new rule: if Medium AI starts the round (no current bid), it should
        // open with quantity = 1 and a random face value between 1 and 6.
        int randomFace = (int) (Math.random() * 6) + 1; // 1-6
        System.out.println(String.format("🧠 First bid (opening): bidding 1 of %ds", randomFace));
        return new AIAction("bid", 1, randomFace);
    }
    
    /**
     * Consider switching to a lower face value with higher quantity
     * This is strategic when the current bid is on a high value (especially 6)
     */
    private AIAction considerAlternative(Bid currentBid, List<Integer> myDice, BidAnalysis analysis, int totalDice, boolean wildOnes) {
        int currentQuantity = currentBid.getQuantity();
        int currentFaceValue = currentBid.getFaceValue();

        // Count what we have in our hand (ones wild in Liar's Dice)
        int[] myCounts = effectiveCounts(myDice, wildOnes);
        
        // Find our best alternative face value
        int bestFace = 0;
        int bestCount = 0;
        for (int face = 1; face <= 6; face++) {
            if (myCounts[face] > bestCount) {
                bestCount = myCounts[face];
                bestFace = face;
            }
        }
        
        // Strategy: If current bid is high value (5-6) and we have 0 of it but 3+ of something else
        // Consider switching to that lower value with quantity+1
        if (currentFaceValue >= 5 && analysis.diceInMyHand == 0 && bestCount >= 3) {
            int newQuantity = currentQuantity + 1;

            // Calculate expected count for our alternative
            double expectedAlternative = bestCount + (totalDice - myDice.size()) * pForFace(bestFace, wildOnes);
            
            // If our alternative is more realistic, switch to it
            if (expectedAlternative >= newQuantity - 0.5) {
                System.out.println(String.format("🧠 Strategic switch: from %d %ds to %d %ds (have %d, expected %.2f)",
                    currentQuantity, currentFaceValue, newQuantity, bestFace, bestCount, expectedAlternative));
                return new AIAction("bid", newQuantity, bestFace);
            }
        }
        
        // Strategy: For 6s specifically, strongly consider switching down (only raise by 1)
        if (currentFaceValue == 6 && bestFace < 6 && bestCount >= 2) {
            int newQuantity = currentQuantity + 1;
            System.out.println(String.format("🧠 Switching from 6s: %d of %ds (have %d)",
                newQuantity, bestFace, bestCount));
            return new AIAction("bid", newQuantity, bestFace);
        }
        
        return null; // No good alternative found
    }
    
    /**
     * Make an educated raise based on bid analysis
     */
    private AIAction makeEducatedRaise(Bid currentBid, List<Integer> myDice, BidAnalysis analysis, int totalDice, boolean wildOnes) {
        int currentQuantity = currentBid.getQuantity();
        int currentFaceValue = currentBid.getFaceValue();
        int unknownDice = Math.max(0, totalDice - myDice.size());

        // Count how many of the current bid's face value we have (wild ones in Liar's Dice)
        int myCountOfCurrentFace = countEffective(myDice, currentFaceValue, wildOnes);

        // Check if we have a lot of some other face value
        int[] myCounts = effectiveCounts(myDice, wildOnes);
        
        int bestAlternateFace = currentFaceValue;
        int bestAlternateCount = myCountOfCurrentFace;
        for (int face = 1; face <= 6; face++) {
            if (myCounts[face] > bestAlternateCount) {
                bestAlternateCount = myCounts[face];
                bestAlternateFace = face;
            }
        }
        
        // Strategy 1: If we have many of a higher face value, switch to that (only if realistic)
        if (bestAlternateFace > currentFaceValue && bestAlternateCount >= 3) {
            // Check if this is statistically sound
            double expectedTotal = bestAlternateCount + unknownDice * pForFace(bestAlternateFace, wildOnes);
            if (currentQuantity <= expectedTotal) {
                System.out.println(String.format("🧠 Switching to better hand: %d of %ds (have %d, expected %.1f)", 
                    currentQuantity, bestAlternateFace, bestAlternateCount, expectedTotal));
                return new AIAction("bid", currentQuantity, bestAlternateFace);
            }
        }
        
        // Strategy 2: If we have many of a lower face value, increase quantity by only 1
        if (bestAlternateCount >= 4 && bestAlternateFace < currentFaceValue) {
            int newQuantity = currentQuantity + 1;
            double expectedTotal = bestAlternateCount + unknownDice * pForFace(bestAlternateFace, wildOnes);
            // Only bid if statistically sound
            if (newQuantity <= expectedTotal + 1) {
                System.out.println(String.format("🧠 Increasing quantity by 1 for lower face: %d of %ds (have %d, expected %.1f)", 
                    newQuantity, bestAlternateFace, bestAlternateCount, expectedTotal));
                return new AIAction("bid", newQuantity, bestAlternateFace);
            }
        }
        
        // Strategy 3: Conservative raise - increase face value only if we have at least 2 and it's statistically sound
        if (currentFaceValue < 6) {
            int myCountOfNextFace = myCounts[currentFaceValue + 1];
            double expectedTotal = myCountOfNextFace + unknownDice * pForFace(currentFaceValue + 1, wildOnes);
            // Be more demanding: need at least 2 in hand AND statistical support
            if (myCountOfNextFace >= 2 && currentQuantity <= expectedTotal) {
                System.out.println(String.format("🧠 Conservative raise: %d of %ds (have %d, expected %.1f)", 
                    currentQuantity, currentFaceValue + 1, myCountOfNextFace, expectedTotal));
                return new AIAction("bid", currentQuantity, currentFaceValue + 1);
            }
        }
        
        // Strategy 4: Increase quantity by 1 only if statistically reasonable
        int myCountOfCurrentFaceForCheck = myCounts[currentFaceValue];
        double expectedTotal = myCountOfCurrentFaceForCheck + unknownDice * pForFace(currentFaceValue, wildOnes);
        int newQuantity = currentQuantity + 1;
        
        // If the new quantity is way beyond expected, be very reluctant
        if (newQuantity > expectedTotal + 2) {
            System.out.println(String.format("🧠 Bid too high (want %d but expected %.1f) - DOUBTING instead", 
                newQuantity, expectedTotal));
            return new AIAction("doubt");
        }
        
        System.out.println(String.format("🧠 Safe raise by 1: %d of %ds (have %d, expected %.1f)", 
            newQuantity, currentFaceValue, myCountOfCurrentFaceForCheck, expectedTotal));
        return new AIAction("bid", newQuantity, currentFaceValue);
    }
    
    /**
     * Analyze a bid using probability theory
     */
    private BidAnalysis analyzeBid(Bid bid, List<Integer> myDice, int totalDiceInGame, boolean wildOnes) {
        BidAnalysis analysis = new BidAnalysis();

        int targetFace = bid.getFaceValue();
        int targetQuantity = bid.getQuantity();

        // Count how many of this face we effectively have (wild ones in Liar's Dice)
        analysis.diceInMyHand = countEffective(myDice, targetFace, wildOnes);

        // Calculate remaining dice (other players' dice) from the actual pools in play
        int myTotalDice = myDice.size();
        int otherPlayersDice = Math.max(0, totalDiceInGame - myTotalDice);
        
        // Calculate how many more dice we need from others
        int neededFromOthers = targetQuantity - analysis.diceInMyHand;
        
        if (neededFromOthers <= 0) {
            // We already have enough! Very high confidence
            analysis.confidence = 0.95;
            analysis.probabilityTrue = 0.95;
            analysis.expectedCount = analysis.diceInMyHand;
            return analysis;
        }
        
        // Probability of rolling the target face per die: 1/6, or 2/6 in
        // Liar's Dice where ones are wild towards any non-one face.
        double p = pForFace(targetFace, wildOnes);
        analysis.expectedCount = analysis.diceInMyHand + otherPlayersDice * p;

        // Calculate probability using binomial distribution approximation
        // P(X >= neededFromOthers) where X ~ Binomial(otherPlayersDice, p)
        double expectedFromOthers = otherPlayersDice * p;
        double variance = otherPlayersDice * p * (1 - p);
        double stdDev = Math.sqrt(variance);
        
        // Use normal approximation for binomial (good for large n)
        // Z-score tells us how many standard deviations away from expected
        double zScore = (neededFromOthers - expectedFromOthers) / stdDev;
        
        // Convert Z-score to probability (approximate)
        // Negative Z = above expected (more likely), Positive Z = below expected (less likely)
        analysis.probabilityTrue = Math.max(0.05, Math.min(0.95, 0.5 - (zScore * 0.15)));
        
        // More critical confidence calculation - heavily penalize unrealistic bids
        double deviation = Math.abs(targetQuantity - analysis.expectedCount);
        double baseConfidence = 1.0 - (deviation / (analysis.expectedCount + 1));
        
        // Extra penalty for high face values (5, 6) when we have few or none
        if (targetFace >= 5) {
            if (analysis.diceInMyHand == 0) {
                baseConfidence *= 0.7; // 30% penalty for high values with none in hand
            } else if (analysis.diceInMyHand == 1) {
                baseConfidence *= 0.85; // 15% penalty for high values with only 1
            }
        }
        
        // Strong penalty when quantity is higher than expected
        if (targetQuantity > analysis.expectedCount * 1.3) {
            baseConfidence *= 0.6; // 40% penalty for quantity significantly above expected
        } else if (targetQuantity > analysis.expectedCount * 1.5) {
            baseConfidence *= 0.4; // 60% penalty for quantity way above expected
        }
        
        // Critical check: if someone bids way more than what we have + reasonable expectation
        // Example: we have 2 of a value, bid is 7+ of that value
        double maxReasonable = analysis.diceInMyHand + (otherPlayersDice * pForFace(targetFace, wildOnes) * 1.5);
        if (targetQuantity > maxReasonable) {
            baseConfidence *= 0.5; // 50% penalty for statistically improbable bids
            System.out.println(String.format("🧠 Bid exceeds reasonable max (bid=%d, maxReasonable=%.1f)", 
                targetQuantity, maxReasonable));
        }
        
        analysis.confidence = Math.max(0.05, Math.min(0.95, baseConfidence));
        
        return analysis;
    }
    
    /**
     * Data class for bid analysis results
     */
    private static class BidAnalysis {
        int diceInMyHand;
        double expectedCount;
        double probabilityTrue;
        double confidence;
    }
    
    /**
     * Simulate AI thinking delay
     * @param isFirstTurn true if this is the first move of the round (no current bid)
     * @return delay in milliseconds - around 6 seconds for first turn, 0.5-1.5 seconds otherwise
     */
    public long getThinkingDelay(boolean isFirstTurn) {
        if (isFirstTurn) {
            return (long) (Math.random() * 1000) + 5500; // 5.5-6.5 seconds
        }
        return (long) (Math.random() * 1000) + 500; // 0.5-1.5 seconds
    }
}
