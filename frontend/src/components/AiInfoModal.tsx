import React, { useEffect } from 'react';
import { useLanguage } from '../contexts/LanguageContext';

export type AiDifficulty = 'easy' | 'medium' | 'hard' | 'sphinx' | 'oefa';

interface AiInfoSection {
  heading: string;
  paragraphs: string[];
}

interface AiInfoContent {
  icon: string;
  title: string;
  summary: string;
  sections: AiInfoSection[];
  formula: string;
}

const AI_INFO: Record<AiDifficulty, AiInfoContent> = {
  easy: {
    icon: '🎲',
    title: 'Easy AI',
    summary: 'Plays completely by chance — it never looks at its own dice.',
    sections: [
      {
        heading: 'How it thinks',
        paragraphs: [
          'Easy AI does not use its own dice and does not remember anything about you. It only sees the current bid, how many dice are still in play and how many players are left.',
          'Every move is a dice roll. It always makes a legal move, but it is not trying to out-think anyone.',
        ],
      },
      {
        heading: 'Opening a round',
        paragraphs: [
          'When there is no bid yet, it picks 1 or 2 dice with a 50/50 coin flip (capped at the total dice in play) and a completely random face from 1 to 6.',
        ],
      },
      {
        heading: 'Doubting or calling spot-on',
        paragraphs: [
          'It rolls a hidden random number to decide whether to doubt. The more dice the current bid claims, and the more players are at the table, the more likely it is to doubt.',
          'It only tries Spot On in a small 1% window after it has decided not to doubt, which makes Spot On very rare and completely random.',
        ],
      },
      {
        heading: 'Raising',
        paragraphs: [
          'Half the time it keeps the same quantity and moves the face up by one (or adds one die if the face is already 6). The other half of the time it adds one die and keeps the same face.',
          'It never bids more dice than are actually in play. If it reaches that cap, it doubts instead.',
        ],
      },
      {
        heading: 'What to expect',
        paragraphs: [
          'An unpredictable beginner: easy to beat, easy to bluff, and occasionally lucky with a wild bluff or a random Spot On. It can also talk itself into a corner and doubt its own high bid.',
        ],
      },
    ],
    formula: `# Easy AI — complete single-turn script
# q, f = current bid quantity and face; D = total dice in play; P = active players

if there is no current bid:
    q' = 1 if D == 1 else (1 if rand() < 0.5 else 2)
    f' = randint(1, 6)
    return BID(q', f')

p_doubt  = (1 / P) * 0.3 * q^1.5
p_spoton = 0.01
r = rand()

if r < p_doubt:                    return DOUBT
if r < p_doubt + p_spoton:         return SPOT_ON

if rand() < 0.5:
    if f < 6:                      (q', f') = (q, f + 1)
    else:                          (q', f') = (q + 1, f)
else:
    (q', f') = (q + 1, f)

if q' > D:                         return DOUBT
if not (q' > q or (q' == q and f' > f)):
    if q < D:                      (q', f') = (q + 1, f)
    else:                          return DOUBT
return BID(q', f')`,
  },
  medium: {
    icon: '🧠',
    title: 'Medium AI',
    summary: 'Uses its own dice and probability to judge whether a bid is believable.',
    sections: [
      {
        heading: 'What it counts',
        paragraphs: [
          'Medium AI looks at its own dice, the number of active players and the total dice still in play. In Liar\'s Dice, ones are wild: they count towards every non-one face, so a non-one face has a 2-in-6 chance per unknown die instead of 1-in-6.',
          'It does not remember previous rounds or build a profile of you. Each turn is a fresh calculation from the current hand and the current bid.',
        ],
      },
      {
        heading: 'Opening a round',
        paragraphs: [
          'If it starts the round, it always opens with 1 die of a random face from 1 to 6.',
        ],
      },
      {
        heading: 'How it rates a bid',
        paragraphs: [
          'It counts how many matching dice it already holds. Any remaining dice needed must come from the unknown dice of the other players. It estimates the expected number of matching dice from those unknown dice and approximates the binomial probability with a normal curve.',
          'A confidence score starts at 1 minus the relative gap between the bid and the expected count. It is then punished for high faces (5 or 6) when it holds few of them, for bids far above expectation, and for bids above a reasonable ceiling. The final confidence is clamped between 5% and 95%.',
        ],
      },
      {
        heading: 'Doubting, bluffing and raising',
        paragraphs: [
          'Below 30% confidence it always doubts. Above 90% confidence it has a 3% chance to call Spot On. Between 30% and 55% confidence it doubts with a probability that rises as confidence falls.',
          'It may switch to a face it holds many of, especially to escape a high 5s or 6s bid. Otherwise it bluffs with a probability of 0.35 × (1 − confidence), choosing a believable raise, or falls back to a conservative raise backed by its own dice. If even the smallest safe raise looks too unrealistic, it doubts instead.',
        ],
      },
      {
        heading: 'What to expect',
        paragraphs: [
          'A solid, sensible opponent with occasional calculated bluffs. It is much harder than Easy, but it only trusts its own hand and basic odds: repeated believable high bids or clever face switches can still fool it.',
        ],
      },
    ],
    formula: `# Medium AI — complete single-turn script
# m = own effective matching dice; U = total dice - own dice
# p = 1/6, or 2/6 for a non-one face in Liar's Dice (wild ones)
# q, f = current bid quantity and face

if there is no current bid:
    return BID(1, randint(1, 6))

k = max(0, q - m)
if k == 0:
    C = 0.95
else:
    E = m + U * p
    z = (k - U * p) / sqrt(U * p * (1 - p))
    P_true = clamp(0.5 - 0.15 * z, 0.05, 0.95)
    C = 1 - abs(q - E) / (E + 1)
    if f >= 5 and m == 0:                 C *= 0.70
    if f >= 5 and m == 1:                 C *= 0.85
    if q > 1.3 * E:                       C *= 0.60
    else if q > 1.5 * E:                  C *= 0.40
    if q > m + U * p * 1.5:               C *= 0.50
    C = clamp(C, 0.05, 0.95)

if C < 0.30:                              return DOUBT
if C > 0.90 and rand() < 0.03:            return SPOT_ON
if C < 0.55 and rand() < (0.55 - C) * 2.2: return DOUBT

choose best alternative face f* with the most effective dice m*:
    if f >= 5 and m == 0 and m* >= 3 and m* + U*p(f*) >= q + 1 - 0.5:
        return BID(q + 1, f*)
    if f == 6 and f* < 6 and m* >= 2:
        return BID(q + 1, f*)

if rand() < 0.35 * (1 - C):               # bluff branch
    r = rand()
    if r < 0.45:      raise to (q + 1, f)
    elif r < 0.75:    raise to (q, f + random(1, 2)) or (q + 1, f)
    else:             raise to (q + 1, f - random(1, 2))
    make sure the bid is legal and q <= total dice
    return BID(result)

# educated raise fallback
if a face f* > f has m* >= 3 and q <= m* + U*p(f*):
    return BID(q, f*)
if f* < f has m* >= 4 and q + 1 <= m* + U*p(f*) + 1:
    return BID(q + 1, f*)
if f < 6 and own count of f+1 >= 2 and q <= own(f+1) + U*p(f+1):
    return BID(q, f + 1)
if q + 1 > own(f) + U*p(f) + 2:
    return DOUBT
return BID(q + 1, f)`,
  },
  hard: {
    icon: '🎯',
    title: 'Hard AI',
    summary: 'Combines exact odds, opponent scouting and adaptive strategy.',
    sections: [
      {
        heading: 'Exact probability, not a guess',
        paragraphs: [
          'Hard AI computes the exact binomial probability that a bid is true, using the dice it sees in its own hand and the unknown dice of everyone else. It uses 1/6 per die, or 2/6 for non-one faces in Liar\'s Dice where ones are wild.',
          'It also considers the number of active players, the stage of the game (2, 3 or 4+ players) and whether it is ahead or behind on win tokens.',
        ],
      },
      {
        heading: 'Scoring every legal raise',
        paragraphs: [
          'Instead of picking one raise, it scores every legal bid. Very safe bids (over 90% achievable) score highest, followed by solid (over 75%) and reasonable (over 60%) bids. Riskier bids can still score points for being small raises, for matching dice it holds, for larger tables and for trap-bluff strategies.',
          'It keeps the best scoring raise as its main option and can choose between truthful and deceptive raises depending on the strategy it picked for this hand.',
        ],
      },
      {
        heading: 'When it doubts',
        paragraphs: [
          'It compares the estimated chance the bid is true against a doubt threshold that depends on table size, its opponent profile and whether it is behind. On top of that it has a hard rule: if it already holds enough dice of the bid face, or only needs one more from the other players, it never doubts — it raises instead.',
          'Hard AI also has a hard rule that it never calls Spot On. If its analysis suggests Spot On, it turns that into a raise or a doubt instead.',
        ],
      },
      {
        heading: 'Learning and adapting',
        paragraphs: [
          'Between reveals it records every bid, doubt and round result. It builds a profile for each opponent with aggression, bluff frequency, doubt frequency and accuracy, bid variance and win rate.',
          'That profile is sorted into an opponent type, which suggests a counter-style. An ε-greedy Q-learning selector explores different styles and learns which ones work, while a pattern breaker occasionally flips a predictable action so Hard AI does not become easy to read. Adjustments are weighted by how confident the profile is, so early on it leans on raw probability.',
        ],
      },
      {
        heading: 'What to expect',
        paragraphs: [
          'The strongest bot. It plays tight when it holds the bid, bluffs when the odds make it profitable, avoids Spot On entirely, and adapts to whether you bluff or doubt too much. It is still probabilistic, so a good player can beat it — but not by playing the same trick every round.',
        ],
      },
    ],
    formula: `# Hard AI — complete single-turn script
# own(f) = own effective matching dice; n = total dice - own dice
# p(f) = 1/6, or 2/6 for f != 1 in Liar's Dice (wild ones)
# q, f = current bid quantity and face; A = active players

P_ge(q, f) = sum(i = max(0, q - own(f)) .. n) of C(n, i) * p(f)^i * (1 - p(f))^(n - i)

# Opponent profile -> archetype -> counter strategy
profile = {aggression, bluff_freq, doubt_freq, doubt_acc, bid_var, bid_acc, win_rate, confidence}
cluster = NOVICE_RANDOM        if samples < 3
        = AGGRESSIVE_BLUFFER   if aggression > 65 and bluff_freq > 0.30
        = CONSERVATIVE_HONEST  if aggression < 35 and bluff_freq < 0.15
        = UNPREDICTABLE_MIXED  if bid_var > 0.50
        = ADAPTIVE_PRO         if (bid_acc > 0.60 and aggression > 50 and confidence > 0.70)
                                  or (doubt_freq > 0.35 and bid_acc > 0.55)
        = NOVICE_RANDOM otherwise

base_doubt(A) = 0.08 if A <= 2 else (0.15 if A == 3 else 0.20)
doubt_threshold = clamp(
    0.55 * base_doubt(A) + 0.45 * counter.doubtThreshold
    + confidence * ((bid_acc - 0.5) * 0.3 - bluff_freq * 0.2
      + (+0.05 if win_rate > 0.6 else -0.05 if win_rate < 0.4 else 0)), 0.05, 0.45)
if losing:  doubt_threshold *= 0.9
if winning: doubt_threshold *= 1.1

stage_base = 0.10 if A <= 2 else (0.20 if A == 3 else 0.25)
bluff_rate = clamp(0.5 * stage_base + 0.5 * counter.bluffFreq, 0.05, 0.50)
bluff_rate *= 1.5 if doubt_freq < 0.15 else 0.6 if doubt_freq > 0.40 else 1
bluff_rate *= 0.7 if doubt_acc > 0.60 else 1

# epsilon-greedy Q-learning over strategies (epsilon starts 0.30, decays to >= 0.10)
strategy = random strategy with probability epsilon
         else argmax Q(cluster, stage, recent_form, strategy)
Q(s, a) <- Q(s, a) + 0.1 * (reward - Q(s, a))       # on reveal; reward = +/-0.5 or +/-1

if there is no current bid:
    f* = face maximizing own(f), ties to higher face
    q* = 1 if own(f*) <= 1 else min(2, own(f*))
    if strategy is trap/aggressive and rand() < max(0.3, bluff_rate):
        f* = random face with own(f) <= 1;  q* = 1 or 2
    return BID(q*, f*)

must_not_doubt = (q <= own(f) + 1)
P = P_ge(q, f)
implausibility = 1 - P
doubt_score = 100 * ((1 - P) * winValue - P * loseValue
              + 0.5 * [P < doubt_threshold] + 0.5 * [P < doubt_threshold / 2])
winValue = (1.2 if A <= 2 else 1.0 if A == 3 else 0.8) * (1.1 if losing else 1)
loseValue = 1.5 if A <= 2 else 1.0

for every legal raise (q', f'):
    a = P_ge(q', f')
    score = 100 if a > 0.90 else 50 if a > 0.75 else 25 if a > 0.60 else
            a * 40 + (10 if q' <= q + 1 else 0) + (8 if A >= 4 else 0)
            + (28 or 12 if own(f') <= 1 else 15)
            + (10 or 4 if own(f') == 0 else 0)
            + (5 if q' == q and f' > f else 3 if q' == q + 1 else -5 * (q' - q) if q' - q > 2 else 0)
            + (8 * own(f') if own(f') > 1 else 0)
            * (1.09 if A >= 4 else 1)
    discard unless a > max(0.28, bluff_rate * 0.65) or a valid trap / 4-player exception
sort all remaining raises by score descending

if must_not_doubt:
    return BID(best raise)  or  BID(q + 1, f) if q < total dice  or  DOUBT
if P > 0.80 and best_raise.score > 0:                  return BID(best raise)
if P >= 0.40:
    return BID(best raise) if (best_raise.score >= doubt_score or winning) else DOUBT
if P >= 0.20:
    return BID(best raise) if best_raise.score > doubt_score + 20 else DOUBT
if best_raise.score > 80 and A >= 4:                   return BID(best raise)
return DOUBT

# apply the chosen strategy overlay and pattern-breaker flip, then:
return BID(...) or DOUBT        # Hard AI never returns SPOT_ON`,
  },
  sphinx: {
    icon: '🔮',
    title: 'SphinxBot',
    summary: 'A probability-first Classic Dobbelen bot with a separate self-play-trained blueprint for every dice count.',
    sections: [
      {
        heading: 'What kind of bot is it',
        paragraphs: [
          'SphinxBot is the most mathematically careful opponent. It only plays Classic Dobbelen with 3 to 6 dice per player, and it has its own trained brain (blueprint) for each dice count — one for 3 dice, one for 4, one for 5 and one for 6.',
          'It adapts to the number of opponents at the table. Its decisions distinguish 2 players, 3 players and 4+ players, and also track how many unknown dice are still out there.',
          'It never looks at anyone else\'s hidden dice. It only uses its own hand, the public bids and the public reveals from finished hands.',
        ],
      },
      {
        heading: 'How it reads the table',
        paragraphs: [
          'For every other player, SphinxBot keeps a probability table over all possible ways their dice could be arranged. With 5 dice there are 252 possible dice histograms (how many ones, twos, and so on), and it tracks a probability for each one, starting from normal fair-dice odds.',
          'When a player bids a face, it does not simply assume they have that face. It gently updates that player\'s table: bids on a face make owning more of that face somewhat more likely, controlled by the parameters λ = 0.3 and β = 0.8.',
          'By combining the probability tables of all opponents, it calculates the exact chance that the current bid is true and the exact chance that it is spot-on. Unlike a rough approximation, it adds up the whole probability distribution.',
        ],
      },
      {
        heading: 'The learned blueprint',
        paragraphs: [
          'Its main decision-making brain is a blueprint learned by playing millions of Classic deals against itself with regret matching. Every game situation is compressed into a key based on: number of players, number of unknown dice, how many of its own best face it has, whether it is opening, and probability features for the current bid and its candidate bids.',
          'For each key it learns how well different abstract actions did: Doubt, Spot On, Safe (most likely true bid), Own (lowest raise on its best face), Own2 (second best face), Same (lowest raise on the current face), Jump (one more than Own), and Bluff (lowest raise on its weakest non-1 face). On an opening bid it chooses between Low, Mid, High and Bluff quantities.',
          'The abstract actions are mapped to real legal bids. Duplicate bids are removed, and when two actions point to the same bid, the earlier one wins. Once the blueprint is trained, the bot samples from the learned action distribution instead of using a fixed rule.',
        ],
      },
      {
        heading: 'When it is unsure',
        paragraphs: [
          'If a blueprint key has been seen fewer than 100 times during training, SphinxBot does not guess from incomplete data. It falls back to its exact EV calculation: estimate the chance a bid is true, compare the value of doubting, Spot On and every legal raise, and pick the best one.',
          'For raising it also predicts how likely the next player is to doubt. It gives credit for raises that are likely to survive a doubt and avoids raising when the next player is likely to jump on it.',
          'It follows the same safety masks as the other bots: it will not doubt a bid it already covers with its own dice, and it will not make an impossible raise above its own matching dice plus all other unknown dice when another action exists.',
        ],
      },
      {
        heading: 'What to expect',
        paragraphs: [
          'A very strong, patient opponent that is especially good at 2, 3 and 4 player tables. It rarely makes wild emotional bluffs; most of its pressure comes from exact pot odds, reading your bids and choosing the best learned plan for the current table size.',
          'It is still a probabilistic bot and can lose to lucky rolls or good mixed play. The shipped version uses the level-2 blueprint. An experimental level-3 version can also fit λ, β, τ and s to individual opponents from public reveals, but it is not enabled by default because it did not beat the blueprint in testing.',
        ],
      },
    ],
    formula: `# SphinxBot — shipped level-2 blueprint (Classic Dobbelen, no wild ones)
# D = 3..6 dice per player; n = active players; U = (n - 1) * D
# m_f = number of face f in SphinxBot's own hand
# h = count histogram (c1..c6), sum(c) = D, H = C(D + 5, 5)

prior(h) = D! / (c1! * ... * c6!) * (1/6)^D

# Public belief about each player j:
w_j(h) <- prior(h)
when player j bids face f:
    w_j(h) <- w_j(h) * (0.3 + 0.7 * exp(0.8 * (c_f(h) - D/6)))
    normalize w_j so it sums to 1
X_j(f) = distribution of c_f(h) under w_j

# Given own matching dice m_f, convolve every opponent j != me:
PT(q, f) = P(sum_{j != me} X_j(f) >= q - m_f)
PE(q, f) = P(sum_{j != me} X_j(f) == q - m_f)

# Fallback EV action (level 1) when a blueprint key has < 100 visits:
V = 1 / (n - 1);  S = 1 / n;  R = 1 / n          # Classic spot-on = DEAL
Q(DOUBT) = (1 - PT(cur)) * V
Q(SPOT)  = PE(cur) * R
for each legal raise b=(q,f), with nx = next alive player after me:
    w'_me = w_me updated with bid face f
    P_h(h) = P(c_f(nx) + sum_{j != me,nx} X_j(f) + X'_me(f) >= q)
    d_h = sigmoid((1/n - P_h(h)) / 0.08)
    T_h = P(sum_{j != me,nx} X_j(f) >= q - m_f - c_f(nx))
    d = sum_h w_nx(h) * d_h
    A = (sum_h w_nx(h) * d_h * T_h) / d   (if d ~ 0: A = PT(q,f))
    Q(BID q,f) = d * A * V + (1 - d) * S
choose argmax Q; exact ties go to the lowest bid
masks: no DOUBT if q <= m_f; no bid with q > m_f + U if any other action exists

# Blueprint key — a separate table is trained for every D in {3,4,5,6}:
key = n_bucket(2, 3, 4+)
    x U_bucket(1-2, 3-5, 6-9, 10-14, 15-20, 21+)
    x m_best_bucket(0-1, 2, 3, 4+)
    x opening?
    [if not opening:
      x PT(cur) 10 bins x PE(cur) 4 bins
      x PT(OWN) 5 bins x PT(SAFE) 5 bins x (current face == 1)]

# Opening slots: LOW=.5E, MID=.8E, HIGH=E on best face; BLUFF=.8E on weakest non-1 face
#   E = m_best + U/6, round to nearest integer, min 1 and <= total dice, drop duplicates
# Non-opening slots (earlier slot wins duplicates):
#   DOUBT, SPOT, SAFE, OWN, OWN2, SAME, JUMP, BLUFF
#   SAFE = legal raise with highest PT
#   OWN/OWN2/SAME/BLUFF = lowest legal raise on that face
#   JUMP = OWN.quantity + 1 on OWN face

# Self-play regret matching (one Classic deal per iteration t):
sigma = positive part of R[key][slot], normalized; uniform if all <= 0
for every valid abstract action a:
    v_a = utility to mover after a, then all players sample sigma to deal end
v = sum_a sigma[a] * v_a
R[key][a] += v_a - v                   # keep negative regrets
Sum[key][a] += t * sigma[a]
advance deal with action ~ 0.9 * sigma + 0.1 * uniform

# Runtime policy:
if visits[key] < 100: use fallback EV action above
else: sample a legal concrete action from normalized Sum[key]
# Optional level 3 (not shipped by default):
# fit lambda,beta from revealed hands and tau,s from doubt decisions per opponent;
# mix (1-kappa)*blueprint + kappa*softmax(Q_level1 / 0.02), kappa = 0.5*k/(k+50)`,
  },
  oefa: {
    icon: '🤖',
    title: 'OefaBot',
    summary: 'Plays the optimal 1v1 Classic Dobbelen policy from a precomputed 3×3 strategy table.',
    sections: [
      {
        heading: 'What kind of bot is it',
        paragraphs: [
          'OefaBot is a lookup-table opponent for 1v1 Classic Dobbelen with 3 dice per player. It mirrors the computer opponent from the standalone 3×3 Dobbelen page.',
          'For every possible 3-dice hand, role, and set of bids already made in the hand, the table stores a probability distribution over all legal actions. OefaBot samples directly from that distribution every turn, so two games with the same state can still take different lines.',
        ],
      },
      {
        heading: 'How it chooses',
        paragraphs: [
          'It sorts its own 3 dice into one of 56 hand combinations, works out whether it is the opener (role A) or responder (role B) by counting raises in the current hand, and encodes the bids already made as a bit mask.',
          'It filters the table row to actions that are still legal under our wider raise rules, then draws one action in proportion to the stored probabilities. Doubt is encoded as LIAR and Spot On as a separate action.',
          'If the exact state is missing, it falls back to the table default opening (1×5) or default after-bid behavior, and if no table action is legal it doubts a standing bid or opens 1 on its best face.',
        ],
      },
      {
        heading: 'What to expect',
        paragraphs: [
          'Strong, balanced 1v1 play: it knows when to bluff and when to doubt from the solved policy instead of using hand-written heuristics. It is only legal in Classic with 3 dice and two players (1v1).',
        ],
      },
    ],
    formula: `# OefaBot — 1v1 Classic, 3 dice per player
# hand = sorted 3-dice hand (56 possibilities)
# role = count(RAISE bids in current hand) mod 2  (0=A opener, 1=B responder)
# mask = sum over raises of 2^((quantity-1)*6 + (face-1))
# LIAR = -2, SPOT_ON = -1, bid action = (q-1)*6 + (f-1)

row = policy[role][handIndex / mask]
legal = [entry in row if action is legal now]
if legal is empty:
    if currentBid exists: return DOUBT
    return BID(1, bestFace(ownDice))

sample one action from legal in proportion to its probability
if action == LIAR:     return DOUBT
if action == SPOT_ON:  return SPOT_ON
return BID(action / 6 + 1, action % 6 + 1)`,
  },
};

interface AiQuestionButtonProps {
  difficulty: AiDifficulty;
  onOpen: (difficulty: AiDifficulty) => void;
  className?: string;
  title?: string;
}

export const AiQuestionButton: React.FC<AiQuestionButtonProps> = ({
  difficulty,
  onOpen,
  className = 'w-6 h-6 text-xs',
  title,
}) => {
  const { t } = useLanguage();
  const label = title || `${t('aiInfo.whatDoesItDo')} ${AI_INFO[difficulty].title}`;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onOpen(difficulty);
      }}
      aria-label={label}
      title={label}
      className={`lobby-option interactive-press inline-flex items-center justify-center rounded-full min-h-0 p-0 font-black leading-none shrink-0 ${className}`}
    >
      ?
    </button>
  );
};

interface AiInfoModalProps {
  difficulty: AiDifficulty | null;
  onClose: () => void;
}

const AiInfoModal: React.FC<AiInfoModalProps> = ({ difficulty, onClose }) => {
  const { t } = useLanguage();

  useEffect(() => {
    if (!difficulty) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [difficulty, onClose]);

  if (!difficulty) return null;
  const info = AI_INFO[difficulty];

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center p-3"
      style={{
        background:
          'radial-gradient(circle at 50% 40%, color-mix(in srgb, var(--game-highlight) 12%, transparent) 0%, rgba(0,0,0,0.74) 62%)',
        backdropFilter: 'blur(4px)',
      }}
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={info.title}
        className="lobby-shell w-full max-w-lg max-h-[calc(100dvh-1.5rem)] overflow-y-auto chat-scrollbar p-4 md:p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-2">
          <div className="min-w-0">
            <h2 className="text-lg md:text-xl font-black leading-tight">
              {info.icon} {info.title}
            </h2>
            <p
              className="text-xs md:text-sm mt-0.5 leading-snug"
              style={{ color: 'var(--game-text-muted)' }}
            >
              {info.summary}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('aiInfo.close')}
            title={t('aiInfo.close')}
            className="lobby-btn lobby-btn-ghost interactive-press shrink-0 w-8 h-8 min-h-0 p-0 rounded-full text-base leading-none"
          >
            ×
          </button>
        </div>

        <div className="space-y-2.5">
          {info.sections.map((section) => (
            <section key={section.heading}>
              <h3 className="lobby-section-title mb-1">{section.heading}</h3>
              {section.paragraphs.map((paragraph, index) => (
                <p
                  key={index}
                  className="text-xs md:text-sm leading-relaxed mb-1.5"
                  style={{ color: 'var(--game-text)' }}
                >
                  {paragraph}
                </p>
              ))}
            </section>
          ))}
        </div>

        <section className="mt-3 pt-3 border-t" style={{ borderColor: 'var(--game-border)' }}>
          <h3 className="lobby-section-title mb-1.5">{t('aiInfo.formula')}</h3>
          <pre
            className="text-[10px] md:text-[11px] leading-relaxed rounded-xl p-2.5 overflow-x-auto chat-scrollbar"
            style={{
              color: 'var(--game-text)',
              backgroundColor: 'color-mix(in srgb, var(--game-surface-strong) 75%, #120b05 25%)',
              border: '1px solid var(--game-border)',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
              whiteSpace: 'pre',
            }}
          >
            {info.formula}
          </pre>
        </section>
      </div>
    </div>
  );
};

export default AiInfoModal;
