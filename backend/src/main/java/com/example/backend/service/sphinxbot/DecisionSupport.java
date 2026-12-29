package com.example.backend.service.sphinxbot;

import java.util.ArrayList;
import java.util.List;

/**
 * Shared probability helper for one decision. It only receives public beliefs plus
 * the bot's own dice; it never sees another player's actual dice.
 */
public final class DecisionSupport {

    public final HistogramSpace space;
    public final int D;
    public final int n;
    public final int me;
    public final int nx;
    public final int[] ownCounts; // length 6, face 1..6
    public final Beliefs beliefs;
    public final int curQ;
    public final int curF;
    public final BotConfig cfg;
    public final double tau;
    public final double s;
    public final int totalDice;
    public final int U;

    private final FaceContext[] faceCtx = new FaceContext[6];
    private double nextDoubtProbabilityOverride = -1.0;

    public record ScoredAction(BotAction action, double value) {}

    /** Test hook for the d = 0 EV comparison; production leaves this at -1. */
    void setNextDoubtProbabilityForTest(double d) {
        this.nextDoubtProbabilityOverride = d;
    }

    private static final class FaceContext {
        double[] oppDist;
        double[] oppTail;
        boolean raiseReady;
        double[] margMeUpdated;
        double[] margNx;
        double[] tailExclMeNx;
        double[] tailAllExclNx;
    }

    public DecisionSupport(HistogramSpace space, int n, int me, int nx, int[] ownCounts,
                           Beliefs beliefs, int curQ, int curF, BotConfig cfg,
                           double tau, double s) {
        this.space = space;
        this.D = space.D;
        this.n = n;
        this.me = me;
        this.nx = nx;
        this.ownCounts = ownCounts;
        this.beliefs = beliefs;
        this.curQ = curQ;
        this.curF = curF;
        this.cfg = cfg;
        this.tau = tau > 0 ? tau : 1.0 / n;
        this.s = s > 0 ? s : 0.08;
        this.totalDice = n * D;
        this.U = (n - 1) * D;
    }

    public boolean hasCurrentBid() {
        return curQ > 0 && curF >= 1;
    }

    /** Effective own count of face under the configured wild-one rule. */
    public int ownEffective(int face) {
        int direct = ownCounts[face - 1];
        if (cfg.wildOnes && face != 1) {
            return direct + ownCounts[0];
        }
        return direct;
    }

    public int maxPossible(int face) {
        return ownEffective(face) + U;
    }

    public double pt(int q, int face) {
        int need = q - ownEffective(face);
        if (need <= 0) return 1.0;
        FaceContext ctx = ctx(face);
        return Beliefs.atLeast(ctx.oppTail, need);
    }

    public double pe(int q, int face) {
        int need = q - ownEffective(face);
        if (need < 0) return 0.0;
        FaceContext ctx = ctx(face);
        return Beliefs.exact(ctx.oppDist, need);
    }

    private FaceContext ctx(int face) {
        int fi = face - 1;
        FaceContext c = faceCtx[fi];
        if (c != null) return c;
        c = new FaceContext();
        double[] oppDist = beliefs.convolveOthers(face, me, -1);
        c.oppDist = oppDist;
        c.oppTail = Beliefs.tail(oppDist);
        faceCtx[fi] = c;
        return c;
    }

    private FaceContext raiseCtx(int face) {
        FaceContext c = ctx(face);
        if (c.raiseReady) return c;
        c.margMeUpdated = beliefs.updatedMarginalForBid(me, face, cfg.lambda, cfg.beta);
        c.margNx = beliefs.marginal(nx, face);
        double[] exclMeNx = beliefs.convolveOthers(face, me, nx);
        c.tailExclMeNx = Beliefs.tail(exclMeNx);
        double[] allExceptNx = Beliefs.convolve(c.margMeUpdated, exclMeNx);
        c.tailAllExclNx = Beliefs.tail(allExceptNx);
        c.raiseReady = true;
        return c;
    }

    public static double sigmoid(double x) {
        if (x >= 0) {
            double z = Math.exp(-x);
            return 1.0 / (1.0 + z);
        }
        double z = Math.exp(x);
        return z / (1.0 + z);
    }

    /** Q(doubt) = (1 - PT(cur)) * V, V = 1/(n-1). */
    public double doubtQ() {
        if (!hasCurrentBid()) return Double.NEGATIVE_INFINITY;
        double v = 1.0 / (n - 1);
        return (1.0 - pt(curQ, curF)) * v;
    }

    /** Q(spot) = PE(cur) * R, R = 1/n (DEAL) or 1/N (ROUND). */
    public double spotQ() {
        if (!hasCurrentBid()) return Double.NEGATIVE_INFINITY;
        double r = cfg.roundMode && cfg.roundStartN > 0 ? 1.0 / cfg.roundStartN : 1.0 / n;
        return pe(curQ, curF) * r;
    }

    /**
     * EV of raising to (q, face), following the specification's next-player model.
     * Uses only marginal distributions over matching counts, which is exact because
     * every term depends on a player's hand only through c_f(h).
     */
    public double raiseQ(int q, int face) {
        FaceContext c = raiseCtx(face);
        int mF = ownEffective(face);
        double doubtProb = 0;
        double numerator = 0;
        if (nextDoubtProbabilityOverride >= 0) {
            doubtProb = nextDoubtProbabilityOverride;
        } else {
            for (int count = 0; count <= D; count++) {
                double w = c.margNx[count];
                if (w == 0) continue;
                double pH = Beliefs.atLeast(c.tailAllExclNx, q - count);
                double dH = sigmoid((tau - pH) / s);
                double tH = Beliefs.atLeast(c.tailExclMeNx, q - mF - count);
                doubtProb += w * dH;
                numerator += w * dH * tH;
            }
        }
        double a = doubtProb > 1e-12 ? numerator / doubtProb : pt(q, face);
        double v = 1.0 / (n - 1);
        double sVal = 1.0 / n;
        return doubtProb * a * v + (1.0 - doubtProb) * sVal;
    }

    public double valueOf(BotAction action) {
        return switch (action.type()) {
            case DOUBT -> doubtQ();
            case SPOT -> spotQ();
            case BID -> raiseQ(action.quantity(), action.face());
        };
    }

    /** All legal bids, ordered by lowest quantity then lowest face. */
    public List<BotAction> allLegalRaises(boolean applyImpossibleMask) {
        List<BotAction> out = new ArrayList<>();
        for (int q = 1; q <= totalDice; q++) {
            for (int f = 1; f <= 6; f++) {
                if (hasCurrentBid() && !ClassicRules.isLegalRaise(curQ, curF, q, f, totalDice)) {
                    continue;
                }
                if (applyImpossibleMask && q > maxPossible(f)) {
                    continue;
                }
                out.add(BotAction.bid(q, f));
            }
        }
        return out;
    }

    /**
     * Level-1 (and shared all-level) action list with masks applied:
     * no doubt if q <= m_f, no bid with q > m_f + U if another action exists.
     */
    public List<BotAction> maskedLegalActions() {
        List<BotAction> all = new ArrayList<>();
        if (hasCurrentBid()) {
            all.add(BotAction.doubt());
            if (cfg.allowSpot) {
                all.add(BotAction.spot());
            }
        }
        all.addAll(allLegalRaises(false));

        List<BotAction> masked = new ArrayList<>();
        for (BotAction a : all) {
            if (a.type() == BotAction.Type.DOUBT && hasCurrentBid() && curQ <= ownEffective(curF)) {
                continue;
            }
            if (a.isBid() && a.quantity() > maxPossible(a.face())) {
                continue;
            }
            masked.add(a);
        }
        return masked.isEmpty() ? all : masked;
    }

    /** Ordered list matching "ties -> lowest bid" (bids beat non-bids on exact ties). */
    public List<ScoredAction> scoredActions() {
        List<ScoredAction> out = new ArrayList<>();
        for (BotAction a : maskedLegalActions()) {
            out.add(new ScoredAction(a, valueOf(a)));
        }
        return out;
    }

    public static boolean tieBetter(ScoredAction candidate, ScoredAction incumbent) {
        if (incumbent == null) return true;
        BotAction a = candidate.action();
        BotAction b = incumbent.action();
        boolean aBid = a.isBid();
        boolean bBid = b.isBid();
        if (aBid != bBid) return aBid; // exact tie: prefer a bid ("lowest bid")
        if (aBid) {
            if (a.quantity() != b.quantity()) return a.quantity() < b.quantity();
            return a.face() < b.face();
        }
        // Doubt before spot on exact tie.
        return a.type() == BotAction.Type.DOUBT && b.type() != BotAction.Type.DOUBT;
    }
}
