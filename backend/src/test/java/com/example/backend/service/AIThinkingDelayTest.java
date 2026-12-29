package com.example.backend.service;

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
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class AIThinkingDelayTest {

    private HardAIService createHardAI() {
        OpponentProfiler profiler = new OpponentProfiler();
        HardAIHistoryStore history = new HardAIHistoryStore();
        PerformanceMonitor monitor = new PerformanceMonitor();
        SimpleMLModel ml = new SimpleMLModel();
        StrategySelector selector = new StrategySelector();
        AdaptiveDecisionEngine engine = new AdaptiveDecisionEngine(
                profiler, new OpponentClusterer(), new ThresholdAdapter(), new MixedStrategy(),
                new PatternBreaker(), ml, selector, new PatternRecognizer(history), monitor);
        return new HardAIService(engine, profiler, history, monitor, ml, selector);
    }

    @Test
    void botsHaveNoBuiltInThinkingDelay() {
        // Bots act immediately; pacing in bot games comes only from the
        // selected delay-after-move setting handled by GameService.
        assertEquals(0, new EasyAIService().getThinkingDelay(true));
        assertEquals(0, new EasyAIService().getThinkingDelay(false));
        assertEquals(0, new MediumAIService().getThinkingDelay(true));
        assertEquals(0, new MediumAIService().getThinkingDelay(false));
        assertEquals(0, createHardAI().getThinkingDelay(true));
        assertEquals(0, createHardAI().getThinkingDelay(false));
        assertEquals(0, new OefaBotService().getThinkingDelay(true));
        assertEquals(0, new OefaBotService().getThinkingDelay(false));
        assertEquals(0, new SphinxBotService().getThinkingDelay(true));
        assertEquals(0, new SphinxBotService().getThinkingDelay(false));
    }
}
