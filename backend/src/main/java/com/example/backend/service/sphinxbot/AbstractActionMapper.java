package com.example.backend.service.sphinxbot;

import java.util.ArrayList;
import java.util.List;

/**
 * Maps the blueprint's abstract action set to concrete legal actions and builds
 * the tabular state key from public/belief features.
 */
public final class AbstractActionMapper {

    public static final int SLOT_DOUBT = 0;
    public static final int SLOT_SPOT = 1;
    public static final int SLOT_SAFE = 2;
    public static final int SLOT_OWN = 3;
    public static final int SLOT_OWN2 = 4;
    public static final int SLOT_SAME = 5;
    public static final int SLOT_JUMP = 6;
    public static final int SLOT_BLUFF = 7;

    public static final int OPEN_LOW = 0;
    public static final int OPEN_MID = 1;
    public static final int OPEN_HIGH = 2;
    public static final int OPEN_BLUFF = 3;

    public static final int ACTION_SLOTS = 8;
    public static final int OPENING_KEYS = 3 * 6 * 4; // 72
    public static final int NON_OPENING_KEYS = OPENING_KEYS * 10 * 4 * 5 * 5 * 2;
    public static final int KEY_COUNT = OPENING_KEYS + NON_OPENING_KEYS; // 144072

    private AbstractActionMapper() {}

    public record MappedDecision(int key, BotAction[] actions, boolean opening) {
        public List<Integer> validSlots() {
            List<Integer> out = new ArrayList<>(ACTION_SLOTS);
            for (int i = 0; i < actions.length; i++) {
                if (actions[i] != null) out.add(i);
            }
            return out;
        }

        public int actionCount() {
            return opening ? 4 : ACTION_SLOTS;
        }
    }

    public static MappedDecision map(DecisionSupport ds) {
        boolean opening = !ds.hasCurrentBid();
        int[] own = ownEffectiveCounts(ds);
        int bestFace = bestFace(own);
        int weakestNonOne = weakestNonOne(own);
        BotAction[] actions = new BotAction[ACTION_SLOTS];

        if (opening) {
            double pBest = ds.cfg.wildOnes && bestFace != 1 ? 2.0 / 6.0 : 1.0 / 6.0;
            double e = own[bestFace - 1] + ds.U * pBest;
            actions[OPEN_LOW] = BotAction.bid(roundQuantity(0.5 * e, ds.totalDice), bestFace);
            actions[OPEN_MID] = BotAction.bid(roundQuantity(0.8 * e, ds.totalDice), bestFace);
            actions[OPEN_HIGH] = BotAction.bid(roundQuantity(e, ds.totalDice), bestFace);
            actions[OPEN_BLUFF] = BotAction.bid(roundQuantity(0.8 * e, ds.totalDice), weakestNonOne);
        } else {
            actions[SLOT_DOUBT] = BotAction.doubt();
            actions[SLOT_SPOT] = ds.cfg.allowSpot ? BotAction.spot() : null;
            actions[SLOT_SAFE] = safeAction(ds, own);
            actions[SLOT_OWN] = lowestRaise(ds, bestFace);
            int secondBest = secondBestFace(own);
            actions[SLOT_OWN2] = lowestRaise(ds, secondBest);
            actions[SLOT_SAME] = lowestRaise(ds, ds.curF);
            BotAction ownAction = actions[SLOT_OWN];
            if (ownAction != null && ownAction.quantity() + 1 <= ds.totalDice) {
                actions[SLOT_JUMP] = BotAction.bid(ownAction.quantity() + 1, ownAction.face());
            }
            actions[SLOT_BLUFF] = lowestRaise(ds, weakestNonOne);
        }

        // Drop duplicate concrete actions; earlier slots win.
        List<BotAction> seen = new ArrayList<>();
        for (int i = 0; i < actions.length; i++) {
            BotAction a = actions[i];
            if (a == null) continue;
            boolean dup = false;
            for (BotAction b : seen) {
                if (a.sameConcrete(b)) {
                    dup = true;
                    break;
                }
            }
            if (dup) {
                actions[i] = null;
            } else {
                seen.add(a);
            }
        }

        // Apply all-level masks, but never leave a state with no legal action.
        boolean[] keep = new boolean[ACTIONS_SLOT_COUNT()];
        boolean anyMapped = false;
        for (int i = 0; i < actions.length; i++) {
            if (actions[i] != null) anyMapped = true;
            keep[i] = actions[i] != null;
        }
        if (!opening && anyMapped) {
            boolean[] filtered = new boolean[actions.length];
            boolean anyFiltered = false;
            for (int i = 0; i < actions.length; i++) {
                BotAction a = actions[i];
                if (a == null) continue;
                boolean drop = false;
                if (a.type() == BotAction.Type.DOUBT && ds.hasCurrentBid()
                        && ds.curQ <= ds.ownEffective(ds.curF)) {
                    drop = true;
                }
                if (a.isBid() && a.quantity() > ds.maxPossible(a.face())) {
                    drop = true;
                }
                filtered[i] = !drop;
                if (!drop) anyFiltered = true;
            }
            if (anyFiltered) {
                keep = filtered;
            }
        } else if (opening) {
            // Opening LOW/MID/HIGH/BLUFF should still respect the impossible-bid mask
            // when another mapped opening exists.
            boolean[] filtered = new boolean[actions.length];
            boolean anyFiltered = false;
            for (int i = 0; i < actions.length; i++) {
                BotAction a = actions[i];
                if (a == null) continue;
                boolean drop = a.isBid() && a.quantity() > ds.maxPossible(a.face());
                filtered[i] = !drop;
                if (!drop) anyFiltered = true;
            }
            if (anyFiltered) keep = filtered;
        }
        for (int i = 0; i < actions.length; i++) {
            if (!keep[i]) actions[i] = null;
        }

        int key = key(ds, opening, own[bestFace - 1], bestFace, actions);
        return new MappedDecision(key, actions, opening);
    }

    private static int ACTIONS_SLOT_COUNT() {
        return ACTION_SLOTS;
    }

    private static int[] ownEffectiveCounts(DecisionSupport ds) {
        int[] own = new int[6];
        for (int f = 1; f <= 6; f++) {
            own[f - 1] = ds.ownEffective(f);
        }
        return own;
    }

    private static int bestFace(int[] own) {
        int best = 1;
        for (int f = 2; f <= 6; f++) {
            if (own[f - 1] > own[best - 1]
                    || (own[f - 1] == own[best - 1] && f > best)) {
                best = f;
            }
        }
        return best;
    }

    private static int secondBestFace(int[] own) {
        int best = bestFace(own);
        int second = -1;
        for (int f = 1; f <= 6; f++) {
            if (f == best) continue;
            if (second == -1 || own[f - 1] > own[second - 1]
                    || (own[f - 1] == own[second - 1] && f > second)) {
                second = f;
            }
        }
        return second;
    }

    private static int weakestNonOne(int[] own) {
        int weak = 2;
        for (int f = 3; f <= 6; f++) {
            if (own[f - 1] < own[weak - 1]) {
                weak = f;
            }
        }
        return weak;
    }

    private static int roundQuantity(double x, int totalDice) {
        int q = (int) Math.round(x);
        return Math.max(1, Math.min(totalDice, q));
    }

    private static BotAction lowestRaise(DecisionSupport ds, int face) {
        int q;
        if (!ds.hasCurrentBid()) {
            q = 1;
        } else {
            q = face > ds.curF ? ds.curQ : ds.curQ + 1;
        }
        if (q > ds.totalDice) return null;
        if (!ClassicRules.isLegalRaise(ds.curQ, ds.curF, q, face, ds.totalDice)) return null;
        return BotAction.bid(q, face);
    }

    private static BotAction safeAction(DecisionSupport ds, int[] own) {
        // For a fixed face, PT is non-increasing in quantity, so the lowest legal
        // raise on each face is its highest-PT candidate.
        BotAction best = null;
        double bestPt = -1;
        for (int face = 1; face <= 6; face++) {
            BotAction a = lowestRaise(ds, face);
            if (a == null) continue;
            double pt = ds.pt(a.quantity(), a.face());
            if (best == null || pt > bestPt + 1e-12
                    || (Math.abs(pt - bestPt) <= 1e-12
                        && (a.quantity() < best.quantity()
                            || (a.quantity() == best.quantity() && a.face() < best.face())))) {
                best = a;
                bestPt = pt;
            }
        }
        return best;
    }

    private static int key(DecisionSupport ds, boolean opening, int mBest, int bestFace,
                           BotAction[] actions) {
        int nBin = ds.n <= 2 ? 0 : (ds.n == 3 ? 1 : 2);
        int uBin = uBin(ds.U);
        int mBin = mBest <= 1 ? 0 : (mBest == 2 ? 1 : (mBest == 3 ? 2 : 3));
        int base = (nBin * 6 + uBin) * 4 + mBin;
        if (opening) {
            return base; // 0..71
        }
        double ptCur = ds.pt(ds.curQ, ds.curF);
        double peCur = ds.pe(ds.curQ, ds.curF);
        double ptOwn = 0;
        if (actions[SLOT_OWN] != null) {
            ptOwn = ds.pt(actions[SLOT_OWN].quantity(), actions[SLOT_OWN].face());
        }
        double ptSafe = 0;
        if (actions[SLOT_SAFE] != null) {
            ptSafe = ds.pt(actions[SLOT_SAFE].quantity(), actions[SLOT_SAFE].face());
        }
        int ptCurBin = bin10(ptCur);
        int peCurBin = peBin(peCur);
        int ptOwnBin = bin5(ptOwn);
        int ptSafeBin = bin5(ptSafe);
        int faceOne = ds.curF == 1 ? 1 : 0;
        int idx = base;
        idx = idx * 10 + ptCurBin;
        idx = idx * 4 + peCurBin;
        idx = idx * 5 + ptOwnBin;
        idx = idx * 5 + ptSafeBin;
        idx = idx * 2 + faceOne;
        return OPENING_KEYS + idx;
    }

    private static int uBin(int u) {
        if (u <= 2) return 0;
        if (u <= 5) return 1;
        if (u <= 9) return 2;
        if (u <= 14) return 3;
        if (u <= 20) return 4;
        return 5;
    }

    private static int bin10(double p) {
        double v = Math.max(0.0, Math.min(1.0, p));
        int b = (int) Math.floor(v * 10.0);
        return Math.min(9, Math.max(0, b));
    }

    private static int peBin(double p) {
        if (p < 0.1) return 0;
        if (p < 0.2) return 1;
        if (p < 0.3) return 2;
        return 3;
    }

    private static int bin5(double p) {
        double v = Math.max(0.0, Math.min(1.0, p));
        int b = (int) Math.floor(v * 5.0);
        return Math.min(4, Math.max(0, b));
    }
}
