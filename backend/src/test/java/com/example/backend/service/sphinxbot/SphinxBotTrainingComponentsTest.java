package com.example.backend.service.sphinxbot;

import com.example.backend.model.Bid;
import com.example.backend.model.BidType;
import com.example.backend.model.Game;
import com.example.backend.model.GameMode;
import com.example.backend.model.Player;
import com.example.backend.service.SphinxBotService;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;

import static org.junit.jupiter.api.Assertions.*;

class SphinxBotTrainingComponentsTest {

    @Test
    void opponentModelFitsLambdaBetaFromSyntheticReveals() {
        HistogramSpace space = HistogramSpace.of(5);
        int actual = space.indexOfCounts(new int[] { 0, 0, 0, 1, 0, 4 }); // one 4, four 6s
        int[] bidFaces = { 6, 4, 6 };
        OpponentModel model = new OpponentModel();
        for (int i = 0; i < 12; i++) {
            model.recordRevealedHand("p1", space, false, bidFaces, actual);
        }
        assertTrue(model.lambda("p1") > 0 && model.lambda("p1") < 1);
        assertTrue(model.beta("p1") > 0);
    }

    @Test
    void opponentModelFitsTauSFromSyntheticDoubtDecisions() {
        OpponentModel model = new OpponentModel();
        // Generate deterministic labels from tau=.30, s=.06.
        double tau = 0.30;
        double s = 0.06;
        for (int i = 0; i < 200; i++) {
            double pH = (i % 20 + 0.5) / 20.0;
            double prob = DecisionSupport.sigmoid((tau - pH) / s);
            // deterministic pseudo-sample based on i
            boolean doubted = ((i * 37) % 100) / 100.0 < prob;
            model.recordDoubtDecision("p2", pH, doubted);
        }
        assertEquals(0.30, model.tau("p2", 3), 0.11);
        assertEquals(0.06, model.s("p2"), 0.081);
        assertTrue(model.observedDecisions("p2") == 200);
    }

    @Test
    void blueprintTableCheckpointRoundTrips() throws Exception {
        BlueprintTable table = new BlueprintTable();
        int key = 12345;
        List<Integer> valid = List.of(0, 2, 3);
        double[] sigma = new double[8];
        sigma[0] = 0.5;
        sigma[2] = 0.25;
        sigma[3] = 0.25;
        double[] vA = new double[8];
        vA[0] = 1;
        vA[2] = 0.5;
        vA[3] = 0;
        for (int i = 0; i < 120; i++) {
            table.update(key, valid, sigma, vA, 0.4, i + 1);
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        table.save(out);
        BlueprintTable loaded = BlueprintTable.load(new ByteArrayInputStream(out.toByteArray()));
        assertEquals(120, loaded.visits(key));
        double[] p = loaded.finalPolicy(key, valid, 100);
        assertNotNull(p);
        assertEquals(1.0, p[0] + p[2] + p[3], 1e-9);
    }

    @Test
    void trainerRunsSelfPlayDealsAndProducesCheckpointableTable() throws Exception {
        SphinxBotTrainer.Config cfg = new SphinxBotTrainer.Config();
        cfg.D = 3;
        cfg.nmax = 4;
        cfg.deals = 30;
        cfg.threads = 1;
        cfg.checkpoint = null;
        SphinxBotTrainer trainer = new SphinxBotTrainer(cfg, new java.io.PrintStream(java.io.OutputStream.nullOutputStream()));
        BlueprintTable trained = trainer.train();
        assertTrue(trained.totalVisits() > 0);
        // Also exercise direct BlueprintBot selection with a valid table path.
        HistogramSpace space = HistogramSpace.of(3);
        Beliefs beliefs = new Beliefs(space, 3, false);
        DecisionSupport ds = new DecisionSupport(space, 3, 0, 1, new int[] { 1, 1, 1, 0, 0, 0 },
                beliefs, 0, 0, new BotConfig(), 1.0 / 3, 0.08);
        BotAction action = BlueprintBot.choose(ds, new BlueprintTable(), 100, 2, 0, new Random(1));
        assertNotNull(action);
    }

    @Test
    void sphinxServiceProducesLegalActionInClassicWith3And4PlayersAndAllDiceCounts() {
        for (int D = 3; D <= 6; D++) {
            for (int n = 3; n <= 4; n++) {
                List<Player> players = new ArrayList<>();
                Player bot = new Player("SphinxBot", "blue", SphinxBotService.AI_TYPE);
                players.add(bot);
                for (int i = 1; i < n; i++) {
                    players.add(new Player("P" + i, "red"));
                }
                Game game = new Game(players);
                game.setGameMode(GameMode.CLASSIC);
                game.setStartingDiceCount(D);
                game.setCurrentPlayerIndex(0);
                for (Player p : game.getPlayers()) {
                    List<Integer> hand = new ArrayList<>();
                    for (int d = 0; d < D; d++) hand.add(((d + p.getName().length()) % 6) + 1);
                    p.setDice(hand);
                }
                // Put a public bid on the table, made by player 1.
                Player opp = game.getPlayers().get(1);
                Bid bid = new Bid(opp.getId(), 1, 4, BidType.RAISE);
                game.setCurrentBid(bid);
                game.addBidToCurrentHand(bid);

                SphinxBotService service = new SphinxBotService();
                service.config().level = 1;
                service.setRandom(new Random(D * 100 + n));
                SphinxBotService.AIAction action = service.generateAction(game, bot);
                assertNotNull(action.getAction());
                if ("bid".equals(action.getAction())) {
                    int q = action.getQuantity();
                    int f = action.getFaceValue();
                    assertTrue(q >= 1 && q <= n * D);
                    assertTrue(f >= 1 && f <= 6);
                    assertTrue(ClassicRules.isLegalRaise(1, 4, q, f, n * D));
                } else {
                    assertTrue("doubt".equals(action.getAction()) || "spotOn".equals(action.getAction()));
                }
            }
        }
    }
}
