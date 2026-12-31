/* =========================================================================
 * EUCHRE ENGINE — standard American rules (24-card pack)
 * Pure logic: no DOM. Exposes window.Euchre = {createGame, ...}.
 *
 * Rules implemented (bicyclecards.com/rules/euchre):
 *  - 24-card pack: A K Q J 10 9 of each suit.
 *  - Right Bower (J of trump) and Left Bower (J of same color as trump)
 *    rank as trump cards; when the trump suit is "led" via a bower, a bower
 *    must be followed if held (bower counts as a member of the trump suit).
 *  - Four-handed bidding, dealer's turn-up: the bid order rotates to the
 *    left — dealer's left, then dealer's partner, then dealer's right, then
 *    the dealer last. Any taker-up fixes trump and the dealer picks up the
 *    turned card and discards one. If all pass, a second round runs in the
 *    same leftward order; players may name any suit except the up-card suit
 *    (first namer's team is the makers; the turned card stays dead). If all
 *    pass again, the hand is thrown in.
 *  - If the turn-up is ordered up, the dealer must take it and discard one card
 *    face down.
 *  - Only the player who made trump may play alone, and says so when making
 *    trump. The partner sits out. If that partner is the dealer, the turn-up is
 *    left aside, because the dealer is not playing the hand.
 *  - Scoring to 10: makers take 3 or 4 tricks = 1 point, all 5 (march) = 2.
 *    A lone player takes 3 or 4 = 1 point, all 5 = 4. Makers (or a lone player)
 *    who take fewer than 3 are euchred and the defenders score 2.
 *  - Fair dealing: CSPRNG Fisher–Yates; AI policies receive ONLY their own
 *    hand plus public information — never the deck or other hands.
 * ========================================================================= */
'use strict';

const EUCHRE_VERSION = '1.5.0';

const SUITS = ['S', 'H', 'D', 'C'];
const SUIT_SYMBOL = { S: '♠', H: '♥', D: '♦', C: '♣' };
const SUIT_NAME = { S: 'Spades', H: 'Hearts', D: 'Diamonds', C: 'Clubs' };
const RANKS = [9, 10, 11, 12, 13, 14]; // 9 .. A (24-card pack). For the old 32-card pack, add 7 and 8.
const RANK_LABEL = { 7: '7', 8: '8', 9: '9', 10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
const TARGET_SCORE = 10;

const SEAT_NAMES = ['You (South)', 'West', 'North (partner)', 'East'];
const SEAT_SHORT = ['You', 'W', 'N', 'E'];

function isRedSuit(s) { return s === 'H' || s === 'D'; }
function suitColor(s) { return isRedSuit(s) ? 'red' : 'black'; }

function cardId(c) { return c.s + c.r; }
function cardLabel(c) { return RANK_LABEL[c.r] + SUIT_SYMBOL[c.s]; }
function cardName(c) { return RANK_LABEL[c.r] + ' of ' + SUIT_NAME[c.s]; }

function makeDeck() {
  const d = [];
  for (const s of SUITS) for (const r of RANKS) d.push({ s, r });
  return d; // 24 cards
}

/* ---- CSPRNG uniform integer with rejection sampling (no modulo bias) ---- */
function randInt(n) {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const lim = Math.floor(0x100000000 / n) * n;
    const buf = new Uint32Array(1);
    do { crypto.getRandomValues(buf); } while (buf[0] >= lim);
    return buf[0] % n;
  }
  return Math.floor(Math.random() * n);
}

function shuffleDeck(deck, rand) {
  const a = deck.slice();
  const rnd = rand || randInt;
  for (let i = a.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

/* ------------------------- trump / bower helpers ------------------------- */
function leftBowerSuit(trump) {
  if (trump === 'S') return 'C';
  if (trump === 'C') return 'S';
  if (trump === 'H') return 'D';
  if (trump === 'D') return 'H';
  return null;
}
function isRightBower(c, trump) { return c.r === 11 && c.s === trump; }
function isLeftBower(c, trump) { return c.r === 11 && c.s === leftBowerSuit(trump); }
function isBower(c, trump) { return isRightBower(c, trump) || isLeftBower(c, trump); }

/* Effective suit: bowers and trump-suit cards are 'T' (trump). */
function effSuit(c, trump) {
  if (!trump) return c.s;
  if (c.s === trump || isLeftBower(c, trump)) return 'T';
  return c.s;
}

/* Effective rank for comparing cards within a trick. */
function effRank(c, trump) {
  if (!trump) return c.r;
  if (isRightBower(c, trump)) return 100;
  if (isLeftBower(c, trump)) return 99;
  if (c.s === trump) return c.r;
  return c.r;
}

/* The set of cards in hand that count as trump. */
function trumpCards(hand, trump) {
  return hand.filter(c => effSuit(c, trump) === 'T');
}

/* ------------------------------ trick logic ------------------------------ */
/* Does card `a` beat card `b` in this trick? `led` is the effective suit led.
 * A trump (including bowers) beats any non-trump, whatever the ranks; among
 * trump cards the bower ranking (RB 100 > LB 99 > A..7) applies; among cards
 * of the led side suit, plain rank order applies. */
function beats(a, b, led, trump) {
  const aT = effSuit(a, trump) === 'T';
  const bT = effSuit(b, trump) === 'T';
  if (aT !== bT) return aT;               // any trump beats any non-trump
  if (led === 'T' || aT) return effRank(a, trump) > effRank(b, trump);
  return a.r > b.r;                        // both of the led side suit
}

/* plays: array of {seat, card} in playing order; first play sets the led
 * effective suit. Returns winning seat. */
function trickWinner(plays, trump) {
  const led = effSuit(plays[0].card, trump);
  let best = plays[0];
  for (let i = 1; i < plays.length; i++) {
    const p = plays[i];
    const e = effSuit(p.card, trump);
    if (e !== led && e !== 'T') continue; // off-suit and not trump: cannot win
    if (beats(p.card, best.card, led, trump)) best = p;
  }
  return best.seat;
}

/* Cards in hand that may legally be played given the led effective suit. */
function legalCards(hand, ledEffSuit, trump) {
  if (!ledEffSuit) return hand.slice();
  const follow = hand.filter(c => effSuit(c, trump) === ledEffSuit);
  return follow.length ? follow : hand.slice();
}

/* Current winning card within an in-progress trick (null if empty). */
function currentBest(plays, trump) {
  if (!plays.length) return null;
  const led = effSuit(plays[0].card, trump);
  let best = plays[0];
  for (let i = 1; i < plays.length; i++) {
    const p = plays[i];
    const e = effSuit(p.card, trump);
    if (e !== led && e !== 'T') continue;
    if (beats(p.card, best.card, led, trump)) best = p;
  }
  return best;
}

/* --------------------------- hand helpers --------------------------- */
/* Bower count for quick tests. */
function bowerInfo(hand, trump) {
  const rb = hand.some(c => isRightBower(c, trump));
  const lb = hand.some(c => isLeftBower(c, trump));
  const ta = hand.some(c => c.s === trump && c.r === 14);
  return { rb, lb, ta };
}

function sortHand(hand, trump) {
  return hand.slice().sort((a, b) => {
    const sa = effSuit(a, trump) === 'T' ? 1 : 0;
    const sb = effSuit(b, trump) === 'T' ? 1 : 0;
    if (sa !== sb) return sb - sa; // trump first
    if (sa) return effRank(b, trump) - effRank(a, trump); // right bower, left bower, then down
    if (a.s !== b.s) return SUITS.indexOf(a.s) - SUITS.indexOf(b.s);
    return b.r - a.r;
  });
}

/* ------------------------------ decision makers ------------------------------
 * Every function receives ONLY the seat's own hand and public information
 * (bids, the turn-up, cards already played face up). Never the deck, never
 * another player's hand, never what the dealer buried.
 * Each returns { action, reason, acceptable }; `acceptable` lists every choice
 * the coach accepts without comment.
 * ------------------------------------------------------------------------- */

/* Tunable numbers, set by playing many thousands of simulated hands. */
const AI = {
  RB: 4, LB: 3.3, A: 2.6, K: 2.2, Q: 1.9, low: 1.5, // trump cards
  sideAce: 1.1, sideKing: 0.3, voidSuit: 0.6,       // help outside trump
  dealer: 7, orderPartner: 6.2, orderFirst: 9.2, orderThird: 9,     // hand value needed in round one, by seat
  nameFirst: 6.2, namePartner: 6.2, nameThird: 6.2, nameDealer: 6,    // and in round two
  upBower: 1, upAce: 0.5, upLow: 0.25,              // what the turn-up is worth to the dealer's side
  nextFirst: 1.5, nextPartner: 0, nextThird: 0,       // round two: same color as the turned-down suit
  close: 0.6,                                       // "either choice is fine" band
  aloneLosers: 1.7,                                 // most likely losers allowed on a lone hand
  leadLow: 5,
};

function sideSuits(trump) { return SUITS.filter(s => s !== trump); }
function sideCards(hand, s, trump) { return hand.filter(c => effSuit(c, trump) === s); }

/* How good is this hand if `trump` is trump? */
function handValue(hand, trump) {
  let v = 0;
  const n = trumpCards(hand, trump).length;
  for (const c of hand) {
    if (isRightBower(c, trump)) v += AI.RB;
    else if (isLeftBower(c, trump)) v += AI.LB;
    else if (c.s === trump) v += c.r === 14 ? AI.A : c.r === 13 ? AI.K : c.r === 12 ? AI.Q : AI.low;
    else if (c.r === 14) v += AI.sideAce;
    else if (c.r === 13) v += AI.sideKing;
  }
  if (n >= 2) for (const s of sideSuits(trump)) if (!sideCards(hand, s, trump).length) v += AI.voidSuit;
  return v;
}

/* The dealer's hand after picking up the turn-up and burying the worst card. */
function handAfterPickup(hand, upCard) {
  const six = hand.concat([upCard]);
  const out = chooseDiscard(six, upCard.s);
  return six.filter(c => c !== out);
}

function describeTrumpStrength(hand, trump) {
  const { rb, lb, ta } = bowerInfo(hand, trump);
  const count = trumpCards(hand, trump).length;
  if (!count) return 'no trump at all';
  const parts = [];
  if (rb) parts.push('the right bower');
  if (lb) parts.push('the left bower');
  if (ta) parts.push('the ace of trump');
  const rest = count - parts.length;
  if (rest) parts.push(parts.length ? `${rest} more trump` : `${rest} trump with no bower or ace`);
  return parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : parts[0];
}

function decideBid1(seat, hand, upCard, pub) {
  const t = upCard.s;
  const isDealer = seat === pub.dealer;
  const partnerDeals = !isDealer && pub.teamOf(seat) === pub.teamOf(pub.dealer);
  const held = isDealer ? handAfterPickup(hand, upCard) : hand;
  const v = handValue(held, t);
  const first = seat === (pub.dealer + 1) % 4;
  const need = isDealer ? AI.dealer : partnerDeals ? AI.orderPartner : first ? AI.orderFirst : AI.orderThird;
  // What the turn-up is worth to whoever picks it up.
  const worth = upCard.r === 11 ? AI.upBower : upCard.r === 14 ? AI.upAce : AI.upLow;
  const score = v + (isDealer ? 0 : partnerDeals ? worth : -worth);
  const order = score >= need;
  const what = describeTrumpStrength(held, t);
  const who = isDealer ? 'counting the turn-up you would pick up' : partnerDeals ? 'and your partner gets the turn-up' : 'even though the turn-up goes to an opponent';
  const reason = order
    ? `You have ${what}, ${who}. That is enough to expect three tricks.`
    : `You have ${what}${isDealer ? ' even with the turn-up' : partnerDeals ? '' : ', and ordering would hand the turn-up to an opponent'}. That is too thin and risks a euchre.`;
  const acceptable = Math.abs(score - need) < AI.close ? ['order', 'pass'] : [order ? 'order' : 'pass'];
  return { action: order ? 'order' : 'pass', reason, acceptable };
}

function decideBid2(seat, hand, upCard, pub) {
  const pos = (seat - pub.dealer + 4) % 4;
  const need = [AI.nameDealer, AI.nameFirst, AI.namePartner, AI.nameThird][pos];
  const nextBonus = [0, AI.nextFirst, AI.nextPartner, AI.nextThird][pos];
  const opts = SUITS.filter(s => s !== upCard.s)
    .map(suit => ({ suit, v: handValue(hand, suit) + (suit === leftBowerSuit(upCard.s) ? nextBonus : 0) })).sort((a, b) => b.v - a.v);
  const best = opts[0];
  const mustCall = !!pub.stick && seat === pub.dealer;
  const nameIt = mustCall || best.v >= need;
  const what = `${SUIT_NAME[best.suit]} (${describeTrumpStrength(hand, best.suit)})`;
  const isNext = best.suit === leftBowerSuit(upCard.s) && nextBonus > 0;
  const reason = mustCall && best.v < need
    ? `You are the dealer and everyone passed, so you must name trump. Your best suit is ${what}.`
    : nameIt && isNext && handValue(hand, best.suit) < need
    ? `Your best suit is ${what}. The dealer's side passed on ${SUIT_NAME[upCard.s]}, so they are likely weak in this suit of the same color too.`
    : nameIt
    ? `Your best suit is ${what}. That is enough to expect three tricks.`
    : `Your best suit is only ${what}. Passing is safer than getting euchred.`;
  const acceptable = opts.filter(o => o.v >= need - AI.close && o.v >= best.v - AI.close).map(o => o.suit);
  if (mustCall && !acceptable.includes(best.suit)) acceptable.push(best.suit);
  if (!mustCall && best.v < need + AI.close) acceptable.push('pass');
  return { action: nameIt ? 'name' : 'pass', suit: nameIt ? best.suit : null, reason, acceptable };
}

/* Only the player who made trump is asked. `hand` is the five cards that
 * player will hold (the dealer's hand already improved by the pickup). */
function loserCount(hand, trump) {
  const tr = trumpCards(hand, trump);
  const { rb, lb, ta } = bowerInfo(hand, trump);
  let losers = 0;
  // Missing top trump: each one can cost a trick unless length covers it.
  if (!rb) losers += 1;
  if (!lb && tr.length < 4) losers += rb && ta ? 0.5 : 1;
  if (rb && lb && !ta && tr.length < 4) losers += 0.4;
  for (const s of sideSuits(trump)) {
    const cs = sideCards(hand, s, trump).map(c => c.r).sort((a, b) => b - a);
    let top = 14;
    for (const r of cs) { if (r === top) top--; else losers += r === 13 ? 0.7 : 1; }
  }
  return losers;
}

function decideAlone(seat, hand, trump, pub) {
  const n = trumpCards(hand, trump).length;
  const losers = loserCount(hand, trump);
  const limit = AI.aloneLosers;
  // At 9 points a plain make wins the game, so there is nothing to gamble for.
  const pointless = pub.scores[pub.teamOf(seat)] >= pub.target - 1;
  const alone = !pointless && n >= 3 && losers <= limit;
  const what = describeTrumpStrength(hand, trump);
  const reason = alone
    ? `You have ${what} and at most one card that figures to lose. All five tricks alone is worth 4 points instead of 2.`
    : pointless ? 'Your side needs only one point, so keep your partner in to help.'
      : `You have ${what}, with too many cards that could lose. Your partner is worth more than the chance at 4 points.`;
  const close = !pointless && Math.abs(losers - limit) <= 0.5 && n >= 3;
  return { action: alone ? 'alone' : 'pass', reason, acceptable: close ? ['alone', 'pass'] : [alone ? 'alone' : 'pass'] };
}

/* ---- dealer's discard: lower keep-value goes first ---- */
function keepValue(c, hand, trump) {
  if (effSuit(c, trump) === 'T') return 100 + effRank(c, trump);
  const mates = sideCards(hand, c.s, trump);
  let v = c.r;
  if (c.r === 14) v += 30;
  else if (mates.length === 1) v -= 12;                                    // burying it makes a void
  else if (c.r === 13 && mates.length === 2 && !mates.some(m => m.r === 14)) v += 4; // guarded king
  return v;
}
function chooseDiscard(hand, trump) {
  return hand.slice().sort((a, b) => keepValue(a, hand, trump) - keepValue(b, hand, trump))[0];
}
function decideDiscard(seat, hand, trump, pub) {
  const best = chooseDiscard(hand, trump);
  const bv = keepValue(best, hand, trump);
  const acceptable = hand.filter(c => keepValue(c, hand, trump) <= bv + 1.5).map(cardId);
  const single = effSuit(best, trump) !== 'T' && sideCards(hand, best.s, trump).length === 1;
  const reason = effSuit(best, trump) === 'T'
    ? `Your whole hand is trump, so bury the smallest one.`
    : single
      ? `The ${cardName(best)} is your only ${SUIT_NAME[best.s].slice(0, -1).toLowerCase()}. Burying it leaves you void there, so you can trump that suit.`
      : `The ${cardName(best)} is your least useful card. Keep trump, aces and guarded kings.`;
  return { action: best, reason, acceptable };
}

/* ---- card counting from public information ---- */
/* Cards this seat has not seen: not in hand, not played, not turned down. */
function unseenCards(hand, pub) {
  const gone = new Set(hand.map(cardId));
  for (const id of pub.playedIds || []) gone.add(id);
  for (const id of pub.deadIds || []) gone.add(id);
  return makeDeck().filter(c => !gone.has(cardId(c)));
}
/* Nothing unseen in its own suit outranks this card. */
function isBoss(c, trump, unseen) {
  const e = effSuit(c, trump);
  return !unseen.some(u => effSuit(u, trump) === e && effRank(u, trump) > effRank(c, trump));
}

function decideLead(seat, hand, trump, pub) {
  const unseen = unseenCards(hand, pub);
  const sc = c => leadCardScore(c, hand, trump, pub, unseen, seat);
  let best = hand[0];
  for (const c of hand) if (sc(c) > sc(best)) best = c;
  const bs = sc(best);
  const acceptable = hand.filter(c => sc(c) >= bs - 25).map(cardId);
  return { action: best, reason: leadReason(best, hand, trump, pub, unseen, seat), acceptable };
}

function leadCardScore(c, hand, trump, pub, unseen, seat) {
  const making = pub.teamOf(seat) === pub.makers;
  const out = unseen.filter(u => effSuit(u, trump) === 'T').length;
  const mine = trumpCards(hand, trump).length;
  const boss = isBoss(c, trump, unseen);
  if (effSuit(c, trump) === 'T') {
    const r = Math.min(effRank(c, trump), 20);
    if (!out) return 700;                                  // sure winner, but spend side winners first
    if (making) {
      if (boss) return 1000;
      if (mine >= 3 || (seat === pub.maker && mine >= 2 && pub.trickNo === 0)) return 800 + r; // draw trump
      return 150;
    }
    return boss && hand.length <= 2 ? 650 : 20 - r;        // defenders save trump
  }
  const len = sideCards(hand, c.s, trump).length;
  if (boss) return (out ? 600 : 900) - 10 * len;           // short-suit aces are safest
  let s = 300 - AI.leadLow * c.r;
  if (len === 1 && mine) s += 40;                          // lead a singleton to trump the next one
  return s;
}

function leadReason(c, hand, trump, pub, unseen, seat) {
  const making = pub.teamOf(seat) === pub.makers;
  const out = unseen.some(u => effSuit(u, trump) === 'T');
  const boss = isBoss(c, trump, unseen);
  const nm = cardName(c);
  if (effSuit(c, trump) === 'T') {
    if (!out) return `No other trump is left, so the ${nm} cannot lose.`;
    if (boss) return `The ${nm} is the highest trump left. It wins and pulls trump from the other side.`;
    if (making) return `Your side called trump and you hold several. Lead the ${nm} to pull the opponents' trump.`;
    return `The ${nm} is the best lead you have left.`;
  }
  if (boss) return `The ${nm} is the highest card left in its suit, so it wins unless someone trumps it.`;
  if (sideCards(hand, c.s, trump).length === 1 && trumpCards(hand, trump).length)
    return `The ${nm} is your only card in that suit. Lead it now and you can trump the suit later.`;
  return `You have no sure winner to lead, so give up a low card and save your high ones and your trump.`;
}

/* ---- following ---- */
/* Would this card take the lead in the trick right now? A card that neither
 * follows suit nor is trump never can. */
function winsNow(c, best, led, trump) {
  const e = effSuit(c, trump);
  return (e === led || e === 'T') && beats(c, best.card, led, trump);
}
/* Cheapest card to give up: low side cards first, a singleton if it opens a void. */
function throwCost(c, hand, trump) {
  if (effSuit(c, trump) === 'T') return 100 + effRank(c, trump);
  let v = c.r;
  if (c.r === 14) v += 20;
  else if (c.r === 13) v += 4;
  if (c.r < 13 && sideCards(hand, c.s, trump).length === 1 && trumpCards(hand, trump).length) v -= 3;
  return v;
}

function decideFollow(seat, hand, trump, led, plays, pub) {
  const legal = legalCards(hand, led, trump);
  if (!legal.length) throw new Error('no legal cards');
  const best = currentBest(plays, trump);
  const last = plays.length >= (pub.playersInTrick || 4) - 1;
  const partnerWinning = pub.teamOf(best.seat) === pub.teamOf(seat);
  const unseen = unseenCards(hand, pub);
  const cheap = legal.slice().sort((a, b) => throwCost(a, hand, trump) - throwCost(b, hand, trump));
  const winners = legal.filter(c => winsNow(c, best, led, trump))
    .sort((a, b) => effRank(a, trump) - effRank(b, trump));
  const same = c => legal.filter(x => effSuit(x, trump) === effSuit(c, trump)
    && Math.abs(throwCost(x, hand, trump) - throwCost(c, hand, trump)) <= 1.5).map(cardId);
  const pick = (c, reason, extra) => ({ action: c, reason, acceptable: [...new Set([cardId(c), ...same(c), ...(extra || [])])] });
  const top = cardLabel(best.card);

  if (legal.length === 1) return pick(legal[0], `The ${cardName(legal[0])} is your only legal card.`);

  if (partnerWinning) {
    // Take over only with a sure side-suit winner when an opponent still plays
    // and partner's card can be beaten.
    const sure = winners.filter(c => effSuit(c, trump) === led && led !== 'T' && isBoss(c, trump, unseen));
    if (!last && sure.length && !isBoss(best.card, trump, unseen.concat(hand)) ) {
      return pick(sure[0], `Your partner's ${top} can still be beaten. The ${cardName(sure[0])} is the highest left in the suit and protects the trick.`, [cardId(cheap[0])]);
    }
    return pick(cheap[0], `Your partner is already winning with the ${top}. Play your least useful card and save the rest.`);
  }
  if (winners.length) {
    let c = winners[0];
    const following = effSuit(c, trump) === led;
    if (!last && following && led !== 'T') c = winners[winners.length - 1];
    const acc = winners.filter(w => effRank(w, trump) <= effRank(winners[0], trump) + 1
      || (!last && isBoss(w, trump, unseen))).map(cardId);
    const reason = effSuit(c, trump) === 'T' && led !== 'T'
      ? `You are out of the suit led, so trump the opponents' ${top}. The ${cardName(c)} is the smallest trump that does it.`
      : last || c === winners[0]
        ? `The ${cardName(c)} is the cheapest card that beats the opponents' ${top}.`
        : `Beat the ${top} with the ${cardName(c)}. Players after you could still top a smaller card.`;
    return pick(c, reason, acc);
  }
  return pick(cheap[0], `Nothing you hold can beat the ${top}. Give up the ${cardName(cheap[0])} and keep your better cards.`);
}

/* ------------------------------ beginner help ------------------------------
 * Talks through the player's choices: the suggested play, and why each other
 * legal card is fine or weak. Uses only the player's own hand and cards already
 * seen. Each result: { suggest, reason, also, note, options }, where options is
 * a list of { cards, verdict: 'best' | 'fine' | 'weak', why }.
 * ------------------------------------------------------------------------- */
function suitWord(e, trump) { return e === 'T' ? SUIT_NAME[trump] : SUIT_NAME[e]; }

function whyFollow(c, pickCard, ok, legal, best, led, trump, partnerWinning) {
  const wins = winsNow(c, best, led, trump);
  const isT = effSuit(c, trump) === 'T';
  const top = cardLabel(best.card);
  if (partnerWinning) {
    if (wins) return isT && led !== 'T'
      ? `Trumps your partner's ${top}. Your partner is already winning, so that wastes a trump.`
      : `Takes the trick away from your partner, who is already winning with the ${top}.`;
    if (ok) return 'Also a good card to give up. Your partner is winning either way.';
    return isT ? 'Your partner is already winning, so save this trump.' : 'Your partner is already winning, so save this for a trick it could win.';
  }
  if (wins) {
    if (ok) return `Also beats the ${top}, and is a reasonable choice.`;
    return effRank(c, trump) > effRank(pickCard, trump)
      ? `Also beats the ${top}, but spends a stronger card than you need.`
      : `Beats the ${top} for now, but someone after you could play higher.`;
  }
  const off = effSuit(c, trump) !== led && !isT;
  const cant = off ? `Can't win: it is neither ${suitWord(led, trump)} nor trump.` : `Can't beat the ${top}.`;
  if (legal.some(x => winsNow(x, best, led, trump))) return `${cant} You have a card that can win this trick.`;
  if (ok) return `${cant} It is also a fine card to give up.`;
  return isT ? `${cant} Don't waste a trump on a lost trick.` : `${cant} It is worth more in a later trick.`;
}

function whyLead(c, ok, hand, trump, pub, unseen, seat) {
  const making = pub.teamOf(seat) === pub.makers;
  const boss = isBoss(c, trump, unseen);
  const out = unseen.some(u => effSuit(u, trump) === 'T');
  if (effSuit(c, trump) === 'T') {
    if (!out) return 'No other trump is left, so it wins. You can save it for later.';
    if (making) return boss ? 'The highest trump left. It wins and pulls trump from the others.'
      : ok ? 'Also pulls trump from the opponents, though a higher trump can beat it.'
        : 'Pulls trump, but a higher trump can beat it.';
    return boss ? 'It would win, but the other side called trump. Save it to beat one of their good cards.'
      : 'Leading trump helps the side that called it. Save it to trump in when you are out of a suit.';
  }
  const single = sideCards(hand, c.s, trump).length === 1;
  if (boss) return out ? 'The highest card left in its suit. It wins unless someone trumps it.' : 'The highest card left in its suit, and no trump is left to beat it.';
  if (ok) return single && trumpCards(hand, trump).length
    ? `Also reasonable. It is your only ${SUIT_NAME[c.s].slice(0, -1).toLowerCase()}, so you could trump that suit later.`
    : 'Also reasonable. A low card gives up little if it loses.';
  if (c.r >= 12) return `Loses to a higher ${SUIT_NAME[c.s].slice(0, -1).toLowerCase()} if someone holds one. Better to wait for a trick it can win.`;
  return 'Not likely to win, and you have a better lead.';
}

function whyDiscard(c, ok, hand, trump) {
  if (isBower(c, trump)) return `${isRightBower(c, trump) ? 'The right bower' : 'The left bower, which counts as trump'}. Never bury it.`;
  if (effSuit(c, trump) === 'T') return 'Trump wins tricks. Keep it.';
  if (c.r === 14) return 'An ace often wins a trick. Keep it.';
  const single = sideCards(hand, c.s, trump).length === 1;
  if (ok) return single ? 'Also fine. It leaves you with none of that suit, so you can trump it.' : 'Also a low card you can spare.';
  if (single) return 'Burying it would leave you void in that suit, but you have a better card to bury.';
  return 'Burying it does not empty a suit, so it helps you less.';
}

/* Put cards that share a reason on one line, best first. */
function groupOptions(list) {
  const out = [];
  for (const o of list) {
    const same = out.find(x => x.verdict === o.verdict && x.why === o.why);
    if (same) same.cards.push(o.card); else out.push({ cards: [o.card], verdict: o.verdict, why: o.why });
  }
  const order = { best: 0, fine: 1, weak: 2 };
  return out.sort((a, b) => order[a.verdict] - order[b.verdict]);
}

/* ------------------------------ play levels ------------------------------
 * 1 Easy    knows the rules but bids loosely and often plays the wrong card
 * 2 Medium  the best standard play for the hand and the trick on the table;
 *           remembers nothing from earlier tricks
 * 3 Hard    Medium, plus it remembers the bowers and aces that have been played
 * 4 Expert  remembers every face card, ace and trump played and who has shown out
 *           of a suit, and thinks the hand through before each bid and play
 * No level ever looks at a card it could not have seen.
 * ------------------------------------------------------------------------- */
const LEVELS = [
  { id: 1, name: 'Easy' }, { id: 2, name: 'Medium' }, { id: 3, name: 'Hard' }, { id: 4, name: 'Expert' },
];

/* Does a player at this level remember that this card is gone? */
function remembers(level, c, trump) {
  if (level >= 4) return c.r >= 11 || effSuit(c, trump) === 'T';
  if (level === 3) return c.r === 14 || isBower(c, trump);
  return false;
}

/* ------------------------------ Expert's thinking ------------------------------
 * Expert deals the cards it has not seen at random to the other players many
 * times, finishes each imagined hand with standard play, and keeps the choice
 * that scores best on average. The deals are guesses that fit what everyone at
 * the table has seen: suits a player has shown out of, who called trump, and who
 * passed. The real hands are never looked at.
 *
 * For speed a hand is a set of bits. For a given trump, each card has a bit in
 * one of four groups of eight: three side suits, then trump (group 3), low to
 * high, with the bowers on top of trump.
 * ------------------------------------------------------------------------- */
const FAST = {};
for (const t of SUITS) {
  const sides = SUITS.filter(s => s !== t), bit = {};
  for (const c of makeDeck()) {
    const g = effSuit(c, t) === 'T' ? 3 : sides.indexOf(c.s);
    const rank = isRightBower(c, t) ? 7 : isLeftBower(c, t) ? 6 : [9, 10, 11, 12, 13, 14].indexOf(c.r);
    bit[cardId(c)] = 1 << (g * 8 + rank);
  }
  FAST[t] = bit;
}
const GROUP = [0xff, 0xff00, 0xff0000, 0xff000000 | 0];
const topBit = x => 31 - Math.clz32(x);
const lowBit = x => 31 - Math.clz32(x & -x);
const toBits = (cards, t) => { let m = 0; for (const c of cards) m |= FAST[t][cardId(c)]; return m; };
/* Imagined deals don't need the secure generator the real shuffle uses. */
const quickRand = n => Math.floor(Math.random() * n);

/* Least useful card to give up (same order as throwCost). */
function fastThrow(legal, hand) {
  const side = legal & 0xffffff;
  if (!side) return lowBit(legal);
  const trump = hand & GROUP[3];
  let best = -1, bv = 99;
  for (let g = 0; g < 3; g++) {
    const x = side & GROUP[g];
    if (!x) continue;
    const b = lowBit(x), r = b & 7;
    const v = r + (r === 5 ? 20 : r === 4 ? 4 : 0) - (trump && r < 4 && !(x & (x - 1)) ? 3 : 0);
    if (v < bv) { bv = v; best = b; }
  }
  return best;
}
function fastLead(hand, gone, making, isMaker, trickNo) {
  const trump = hand & GROUP[3], out = ALLBITS.now & ~gone & ~hand;
  const outT = out & GROUP[3];
  if (outT && trump && making) {
    const t = topBit(trump);
    if (t > topBit(outT)) return t;
    const n = popcount(trump);
    if (n >= 3 || (isMaker && n >= 2 && trickNo === 0)) return t;
  }
  let best = -1, bv = -999;
  for (let g = 0; g < 3; g++) {
    const x = hand & GROUP[g];
    if (!x) continue;
    const n = popcount(x), t = topBit(x), l = lowBit(x);
    if (t > topBit(out & GROUP[g])) { const v = (outT ? 600 : 900) - 10 * n; if (v > bv) { bv = v; best = t; } }
    const v = 300 - 5 * (l & 7) + (n === 1 && trump ? 40 : 0);
    if (v > bv) { bv = v; best = l; }
  }
  if (trump) {
    const t = topBit(trump), boss = t > topBit(outT);
    const v = !outT ? 700 : making ? 150 : boss && popcount(hand) <= 2 ? 650 : -1;
    if (v > bv) best = making || boss ? t : lowBit(trump);
  }
  return best;
}
function popcount(x) { let n = 0; while (x) { x &= x - 1; n++; } return n; }
const ALLBITS = { now: 0 };
for (const t of SUITS) ALLBITS[t] = toBits(makeDeck(), t);

function fastFollow(hand, led, bestCard, partnerWinning, last, gone) {
  const own = hand & GROUP[led], legal = own || hand;
  if (!(legal & (legal - 1))) return topBit(legal);
  const bestG = bestCard >> 3;
  if (partnerWinning) {
    if (!last && led !== 3 && own && bestG === led) {
      const t = topBit(own), out = ALLBITS.now & ~gone & ~hand & GROUP[led];
      if (t > bestCard && t > topBit(out) && topBit(out) > bestCard) return t;
    }
    return fastThrow(legal, hand);
  }
  if (own) {
    const win = bestG === led ? own & ~((2 << bestCard) - 1) : 0;
    if (win) return !last && led !== 3 ? topBit(win) : lowBit(win);
    return lowBit(own);
  }
  const trump = hand & GROUP[3];
  const win = bestG === 3 ? (bestCard === 31 ? 0 : trump & ~((2 << bestCard) - 1)) : trump;
  return win ? lowBit(win) : fastThrow(legal, hand);
}

/* Finish an imagined hand. x: { hands, active (true/false by seat), n, maker,
 * loner, trickNo, took (makers' tricks), gone }; trick so far in led, best, bestSeat,
 * count. Returns the makers' points (negative when euchred). */
function fastFinish(x, seat, first) {
  const h = x.hands, n = x.n, team = x.maker & 1;
  let { led, best, bestSeat, count, trickNo, took, gone } = x, card = first;
  while (trickNo < 5) {
    if (card < 0) {
      card = count === 0 ? fastLead(h[seat], gone, (seat & 1) === team, seat === x.maker, trickNo)
        : fastFollow(h[seat], led, best, ((bestSeat ^ seat) & 1) === 0, count === n - 1, gone);
    }
    h[seat] &= ~(1 << card);
    gone |= 1 << card;
    const g = card >> 3;
    if (count === 0) { led = g; best = card; bestSeat = seat; }
    else if (g === (best >> 3) ? card > best : g === 3) { best = card; bestSeat = seat; }
    count++;
    card = -1;
    if (count === n) {
      if ((bestSeat & 1) === team) took++;
      trickNo++; count = 0; seat = bestSeat;
      if (took >= 3 && took + (5 - trickNo) < 5) return 1; // nothing left to settle
      if (took + (5 - trickNo) < 3) return -2;
    } else do { seat = (seat + 1) & 3; } while (seat === x.out);
  }
  return took < 3 ? -2 : took < 5 ? 1 : x.loner ? 4 : 2;
}

/* Worth of a hand for making trump, on bits (same scale as handValue). */
function fastValue(h) {
  const t = h & GROUP[3], n = popcount(t);
  let v = 0;
  if (t & (1 << 31)) v += AI.RB;
  if (t & (1 << 30)) v += AI.LB;
  if (t & (1 << 29)) v += AI.A;
  if (t & (1 << 28)) v += AI.K;
  if (t & (1 << 27)) v += AI.Q;
  v += AI.low * popcount(t & 0x07000000);
  for (let g = 0; g < 3; g++) {
    const x = h & GROUP[g];
    if (x & (32 << (g * 8))) v += AI.sideAce;
    if (x & (16 << (g * 8))) v += AI.sideKing;
    if (!x && n >= 2) v += AI.voidSuit;
  }
  return v;
}
function fastDiscard(h) {
  const side = h & 0xffffff;
  if (!side) return h & (h - 1);
  let best = -1, bv = 99;
  for (let g = 0; g < 3; g++) {
    let x = side & GROUP[g];
    const n = popcount(x), ace = x & (32 << (g * 8));
    while (x) {
      const b = lowBit(x), r = b & 7;
      const v = r + (r === 5 ? 30 : n === 1 ? -12 : r === 4 && n === 2 && !ace ? 4 : 0);
      if (v < bv) { bv = v; best = b; }
      x &= x - 1;
    }
  }
  return h & ~(1 << best);
}

/* Random hands for the other players that respect suits they have shown out of.
 * Returns lists of cards by seat, plus `rest` (the cards nobody holds). */
function guessDeal(pool, others, sizes, trump, voids, fixed) {
  const cards = shuffleDeck(pool, quickRand), h = [[], [], [], []];
  const free = s => sizes[s] - h[s].length;
  if (fixed) h[fixed.seat].push(fixed.card);
  let list = fixed ? cards.filter(c => c !== fixed.card) : cards;
  const can = (s, c) => !voids || !voids[s].size || !voids[s].has(effSuit(c, trump));
  if (voids && others.some(s => voids[s].size)) { // place the hardest cards first
    const room = c => others.reduce((n, s) => n + (can(s, c) ? 1 : 0), 0);
    list = [1, 2, 3, 0].flatMap(n => list.filter(c => room(c) === n));
  }
  let spare = list.length - others.reduce((n, s) => n + free(s), 0);
  const rest = [];
  for (const c of list) {
    let slots = 0;
    for (const s of others) if (can(s, c)) slots += free(s);
    let k = quickRand(Math.max(1, slots + Math.max(0, spare)));
    if (k >= slots) { rest.push(c); spare--; continue; }
    for (const s of others) if (can(s, c)) { k -= free(s); if (k < 0) { h[s].push(c); break; } }
  }
  for (const s of others) while (free(s) > 0 && rest.length) h[s].push(rest.pop()); // voids left a gap
  return { h, rest };
}

const XP = {
  deals: 120, edge: 0.02,        // imagined deals per card, and the lead needed to overrule the standard play
  bidDeals: 150, bidEdge: 0.05,  // the same for bids
  tries: 4, makerMin: 5.5,       // redeal up to 4 times until the maker's hand looks worth calling
};

/* Average points each choice is worth over many imagined deals. With `ref` (the
 * index of one choice) it also returns how sure each comparison with it is. */
function tally(count) { return { n: 0, total: Array(count).fill(0), sq: Array(count).fill(0) }; }
function addDeal(t, v, ref) {
  t.n++;
  v.forEach((x, j) => { t.total[j] += x; if (ref != null) t.sq[j] += (x - v[ref]) ** 2; });
}

function weighPlays(seat, hand, trump, led, plays, pub, deals, deadline, ref) {
  const legal = legalCards(hand, led, trump);
  const F = FAST[trump], pool = unseenCards(hand, pub);
  const others = pub.active.filter(s => s !== seat);
  const fixed = pub.upTaken && seat !== pub.dealer && others.includes(pub.dealer) && pub.handSizes[pub.dealer] > 0
    && pool.some(c => cardId(c) === cardId(pub.upCard)) ? { seat: pub.dealer, card: pool.find(c => cardId(c) === cardId(pub.upCard)) } : null;
  const hidden = others.includes(pub.maker), mine = toBits(hand, trump);
  const makerPlayed = hidden && pub.makerPlayed ? toBits(pub.makerPlayed, trump) : 0;
  ALLBITS.now = ALLBITS[trump];
  const gone = ALLBITS.now & ~toBits(pool, trump) & ~mine;
  const x0 = { n: pub.active.length, out: pub.loner == null ? -1 : (pub.loner + 2) % 4, maker: pub.maker, loner: pub.loner != null,
    trickNo: pub.trickNo, took: pub.tricks[pub.makers], gone, led: -1, best: -1, bestSeat: -1, count: plays.length };
  if (plays.length) {
    const b = currentBest(plays, trump);
    x0.led = F[cardId(plays[0].card)]; x0.led = topBit(x0.led) >> 3;
    x0.best = topBit(F[cardId(b.card)]); x0.bestSeat = b.seat;
  }
  const cards = legal.map(c => topBit(F[cardId(c)])), t = tally(legal.length);
  const sign = pub.teamOf(seat) === pub.makers ? 1 : -1;
  while (t.n < deals) {
    if (deadline && t.n >= 10 && Date.now() >= deadline) break; // out of time: use the deals so far
    let bits = null;
    for (let k = 0; k < XP.tries; k++) {
      const d = guessDeal(pool, others, pub.handSizes, trump, pub.voids, fixed).h;
      bits = d.map(cs => toBits(cs, trump));
      // The maker had a hand worth calling.
      if (!hidden || fastValue(bits[pub.maker] | makerPlayed) >= XP.makerMin) break;
    }
    bits[seat] = mine;
    addDeal(t, cards.map(c => sign * fastFinish({ ...x0, hands: bits.slice() }, seat, c)), ref);
  }
  return { choices: legal, ...t };
}

function thinkAhead(seat, hand, trump, led, plays, pub, base, deadline) {
  if (legalCards(hand, led, trump).length === 1) return base.action;
  const { choices: legal, total, n } = weighPlays(seat, hand, trump, led, plays, pub, XP.deals, deadline);
  // Prefer the standard play unless another card is clearly better.
  let pick = legal.findIndex(c => cardId(c) === cardId(base.action)), bar = total[pick] + n * XP.edge;
  total.forEach((v, j) => { if (v > bar) { bar = v; pick = j; } });
  return legal[pick];
}

/* Play out a call from the bidding. hands: card lists by seat (five each). */
function tryCall(hands, trump, maker, alone, dealer, upCard, round) {
  const h = hands.map(cs => toBits(cs, trump)), out = alone ? (maker + 2) % 4 : -1;
  if (round === 1 && out !== dealer) h[dealer] = fastDiscard(h[dealer] | FAST[trump][cardId(upCard)]);
  let lead = (dealer + 1) % 4;
  if (lead === out) lead = (lead + 1) % 4;
  ALLBITS.now = ALLBITS[trump];
  const gone = round === 2 ? FAST[trump][cardId(upCard)] : 0;
  return fastFinish({ hands: h, n: alone ? 3 : 4, out, maker, loner: alone, trickNo: 0, took: 0, gone, led: -1, best: -1, bestSeat: -1, count: 0 }, lead, -1);
}

/* Losers on a lone hand, on bits (same as loserCount). */
function fastLosers(h) {
  const t = h & GROUP[3], n = popcount(t);
  const rb = !!(t & (1 << 31)), lb = !!(t & (1 << 30)), ta = !!(t & (1 << 29));
  let losers = rb ? 0 : 1;
  if (!lb && n < 4) losers += rb && ta ? 0.5 : 1;
  if (rb && lb && !ta && n < 4) losers += 0.4;
  for (let g = 0; g < 3; g++) {
    let x = h & GROUP[g], top = 5;
    while (x) { const b = topBit(x), r = b & 7; if (r === top) top--; else losers += r === 4 ? 0.7 : 1; x &= ~(1 << b); }
  }
  return losers;
}
/* Would a standard player with these cards call? Returns { suit, alone } or null.
 * Same rules as decideBid1, decideBid2 and decideAlone, without the wording. */
function standardBid(cards, seat, round, pub, force) {
  const up = pub.upCard, pos = (seat - pub.dealer + 4) % 4;
  let suit = null, held = 0;
  if (round === 1) {
    held = toBits(cards, up.s);
    if (pos === 0) held = fastDiscard(held | FAST[up.s][cardId(up)]);
    const worth = up.r === 11 ? AI.upBower : up.r === 14 ? AI.upAce : AI.upLow;
    const score = fastValue(held) + (pos === 0 ? 0 : pos === 2 ? worth : -worth);
    if (score >= [AI.dealer, AI.orderFirst, AI.orderPartner, AI.orderThird][pos]) suit = up.s;
  } else {
    let bv = -1;
    const next = [0, AI.nextFirst, AI.nextPartner, AI.nextThird][pos];
    for (const s of SUITS) {
      if (s === up.s) continue;
      const b = toBits(cards, s), v = fastValue(b) + (s === leftBowerSuit(up.s) ? next : 0);
      if (v > bv) { bv = v; suit = s; held = b; }
    }
    if (!force && bv < [AI.nameDealer, AI.nameFirst, AI.namePartner, AI.nameThird][pos]) suit = null;
  }
  if (!suit) return null;
  const alone = pub.scores[pub.teamOf(seat)] < pub.target - 1 && popcount(held & GROUP[3]) >= 3 && fastLosers(held) <= AI.aloneLosers;
  return { suit, alone };
}

/* Compare passing with every sensible call. `also` adds a suit that must be weighed. */
function weighBids(seat, hand, round, pub, deals, deadline, also, refOf) {
  const std = standardBid(hand, seat, round, pub, round === 2 && pub.stick && seat === pub.dealer);
  const v = s => handValue(round === 1 && seat === pub.dealer ? handAfterPickup(hand, pub.upCard) : hand, s);
  const suits = (round === 1 ? [pub.upCard.s] : SUITS.filter(s => s !== pub.upCard.s)).filter(s => v(s) >= 4 || (std && std.suit === s) || s === also);
  const mustCall = round === 2 && pub.stick && seat === pub.dealer;
  const opts = suits.flatMap(s => [{ suit: s, alone: false }, { suit: s, alone: true }]);
  if (!mustCall) opts.push(null);
  const t = tally(opts.length), ref = refOf ? opts.findIndex(refOf) : null, pool = unseenCards(hand, pub).filter(c => cardId(c) !== cardId(pub.upCard));
  const others = [0, 1, 2, 3].filter(s => s !== seat), sizes = [5, 5, 5, 5];
  const pos = (seat - pub.dealer + 3) % 4;                 // how many bid before me this round
  const order = [1, 2, 3, 4].map(i => (pub.dealer + i) % 4);
  while (opts.length > 1 && t.n < deals) {
    if (deadline && t.n >= 10 && Date.now() >= deadline) break;
    let hands = null;
    for (let k = 0; k < XP.tries; k++) {                   // fit the passes already heard
      hands = guessDeal(pool, others, sizes, null, null, null).h;
      hands[seat] = hand;
      const passed = round === 1 ? order.slice(0, pos).map(s => [s, 1])
        : order.filter(s => s !== seat).map(s => [s, 1]).concat(order.slice(0, pos).map(s => [s, 2]));
      if (!passed.some(([s, r]) => standardBid(hands[s], s, r, pub, false))) break;
    }
    addDeal(t, opts.map(o => {
      let r = round, i = pos, who = seat, call = o;
      while (!call) {                                      // I pass: let the others bid
        i++;
        if (i > 3) { i = 0; r++; if (r > 2) break; }
        who = order[i];
        call = standardBid(hands[who], who, r, pub, r === 2 && i === 3 && pub.stick);
      }
      return call ? tryCall(hands, call.suit, who, call.alone, pub.dealer, pub.upCard, r) * ((who ^ seat) & 1 ? -1 : 1) : 0;
    }), ref);
  }
  return { choices: opts, std, ref, ...t };
}

/* Expert bidding: the best of those, or the standard bid when it is close. */
function thinkBid(seat, hand, round, pub, deadline) {
  const { choices: opts, std, total, n } = weighBids(seat, hand, round, pub, XP.bidDeals, deadline);
  let pick = std ? opts.findIndex(o => o && o.suit === std.suit && o.alone === std.alone) : opts.length - 1;
  let bar = total[pick] + n * XP.bidEdge;
  total.forEach((t, j) => { if (t > bar) { bar = t; pick = j; } });
  return opts[pick];
}

/* Compare every card the dealer could bury. `hand` is the six cards held. */
function weighDiscards(seat, hand, trump, pub, deals, ref) {
  const t = tally(hand.length), F = FAST[trump], six = toBits(hand, trump);
  const pool = unseenCards(hand, pub), others = [0, 1, 2, 3].filter(s => s !== seat);
  const out = pub.loner == null ? -1 : (pub.loner + 2) % 4, sign = pub.teamOf(seat) === pub.makers ? 1 : -1;
  let lead = (pub.dealer + 1) % 4;
  if (lead === out) lead = (lead + 1) % 4;
  ALLBITS.now = ALLBITS[trump];
  while (t.n < deals) {
    let bits = null;
    for (let k = 0; k < XP.tries; k++) {
      bits = guessDeal(pool, others, [5, 5, 5, 5], trump, null, null).h.map(cs => toBits(cs, trump));
      if (pub.maker === seat || fastValue(bits[pub.maker]) >= XP.makerMin) break;
    }
    addDeal(t, hand.map(c => {
      const h = bits.slice(), b = F[cardId(c)];
      h[seat] = six & ~b;
      return sign * fastFinish({ hands: h, n: out < 0 ? 4 : 3, out, maker: pub.maker, loner: pub.loner != null, trickNo: 0, took: 0,
        gone: b, led: -1, best: -1, bestSeat: -1, count: 0 }, lead, -1);
    }), ref);
  }
  return { choices: hand, ...t };
}

/* What a computer player at `level` does with a decision. */
function playAtLevel(level, base, seat, hand, trump, led, plays, pub, rand) {
  if (level === 1 && rand(100) < EASY.wrongCard) {
    const legal = legalCards(hand, led, trump);
    return legal[rand(legal.length)];
  }
  if (level >= 4) return thinkAhead(seat, hand, trump, led, plays, pub, base);
  return base.action;
}
/* Easy's mistakes, in percent. */
const EASY = { wrongCard: 45, wrongBid: 20, wrongDiscard: 60 };

/* ------------------------------ game engine ------------------------------ */

const SAVED = ['scores', 'startScores', 'handNo', 'dealer', 'hints', 'pendingHuman', 'phase', 'stick', 'deck', 'hands',
  'allPlays', 'upCard', 'upState', 'trump', 'makers', 'maker', 'calledRound', 'plansAlone', 'buried', 'loner', 'tricks',
  'trickNo', 'trickPlays', 'leader', 'curSeat', 'activeSeats', 'bidQueue', 'bidIdx'];

class EuchreGame {
  constructor(opts = {}) {
    this.target = opts.target || TARGET_SCORE;
    this.humanSeat = opts.humanSeat != null ? opts.humanSeat : 0;
    this.level = opts.level || 2;              // 1 Easy .. 4 Expert (see LEVELS)
    this.seatLevels = opts.seatLevels || null; // optional level per seat (testing)
    this.autoMode = !!opts.autoMode;           // AI drives every seat (testing)
    this.stickDealer = !!opts.stickDealer;     // house rule, applied from the next deal
    this._shuffle = opts.shuffle || shuffleDeck;
    this._randInt = opts.randInt || randInt;
    this.onEvent = opts.onEvent || (() => {});
    this.scores = [0, 0];
    this.handNo = 0;
    this.dealer = this._randInt(4);
    this.hints = [];                            // hints for current hand
    this.pendingHuman = null;
    this.phase = 'idle';
    this.startHand();
  }

  emit(type, data) { this.onEvent({ type, data, game: this }); }

  /* The game in progress as plain data, and back again. */
  snapshot() {
    const out = {};
    for (const k of SAVED) if (this[k] !== undefined) out[k] = this[k];
    return JSON.parse(JSON.stringify(out));
  }

  restore(data) {
    for (const k of SAVED) if (data[k] !== undefined) this[k] = data[k];
  }

  teamOf(seat) { return seat % 2; }            // 0 = You & North, 1 = West & East

  startHand(sameDeck) {
    this.handNo++;
    this.hints = [];
    this.pendingHuman = null;
    this.allPlays = [];
    const deck = sameDeck || this._shuffle(makeDeck(), this._randInt);
    this.deck = deck;                          // kept so the hand can be replayed
    this.startScores = this.scores.slice();
    this.stick = this.stickDealer;
    this.hands = [deck.slice(0, 5), deck.slice(5, 10), deck.slice(10, 15), deck.slice(15, 20)];
    this.upCard = deck[20];
    this.trump = null;
    this.makers = null;                        // team index that fixed trump
    this.maker = null;                         // seat that fixed trump
    this.calledRound = 0;                      // 1 = ordered up, 2 = named
    this.upState = 'up';                       // up | down | taken | aside
    this.plansAlone = null;                    // an Expert's lone-hand plan, made with the bid
    this.buried = null;                        // dealer's discard (dealer's eyes only)
    this.loner = null;
    this.tricks = [0, 0];
    this.trickNo = 0;
    this.trickPlays = [];
    this.leader = (this.dealer + 1) % 4;       // dealer's left leads (eldest hand)
    this.phase = 'bid1';
    this.bidQueue = [ (this.dealer + 1) % 4, (this.dealer + 2) % 4, (this.dealer + 3) % 4, this.dealer ];
    this.bidIdx = 0;
    this.emit('deal', { dealer: this.dealer, upCard: this.upCard, handNo: this.handNo });
    this.runAI();
  }

  nextHand() {
    if (this.phase === 'gameOver') return;
    this.dealer = (this.dealer + 1) % 4;
    this.startHand();
  }

  /* Deal the current hand again: same cards, same dealer, and the score as it
   * stood before the hand. */
  replayHand() {
    this.scores = this.startScores.slice();
    this.handNo--;
    this.startHand(this.deck);
  }

  newGame() {
    this.scores = [0, 0];
    this.handNo = 0;
    this.dealer = this._randInt(4);
    this.startHand();
  }

  levelOf(seat) { return this.seatLevels ? this.seatLevels[seat] : this.level; }
  setLevel(level) { if (LEVELS.some(l => l.id === level)) this.level = level; }

  /* Public information bundle handed to every AI decision (no hidden info).
   * Earlier cards are filtered by what this level remembers. */
  buildPublic(seat, level = this.levelOf(seat)) {
    const g = this;
    return {
      trump: this.trump,
      upCard: this.upCard,
      makers: this.makers,
      maker: this.maker,
      trickNo: this.trickNo,
      playersInTrick: this.activeSeats ? this.activeSeats.length : 4,
      dealer: this.dealer,
      scores: this.scores.slice(),
      target: this.target,
      handNo: this.handNo,
      loner: this.loner,
      tricks: this.tricks.slice(),
      trickPlays: this.trickPlays.map(p => ({ seat: p.seat, card: p.card })),
      playedIds: this.playedIds(level),
      deadIds: this.deadIds(seat, level),
      active: this.activeSeats || [0, 1, 2, 3],
      handSizes: this.hands.map(h => h.length),
      upTaken: this.upState === 'taken',
      makerPlayed: this.maker == null ? [] : this.allPlays.filter(p => p.seat === this.maker).map(p => p.card),
      stick: !!this.stick,                     // the dealer must call in round two
      voids: level >= 4 ? this.shownVoids() : null,
      teamOf: s => g.teamOf(s),
      seatNames: SEAT_NAMES,
    };
  }

  /* Cards played face up this hand that this level remembers. The trick on the
   * table is in plain sight, so everyone knows it. */
  playedIds(level) {
    const now = this.trickPlays.map(p => cardId(p.card));
    return new Set(this.allPlays.map(p => p.card)
      .filter(c => now.includes(cardId(c)) || remembers(level, c, this.trump)).map(cardId));
  }

  /* Suits each player has shown out of, by failing to follow. */
  shownVoids() {
    const out = [new Set(), new Set(), new Set(), new Set()];
    if (!this.trump || !this.activeSeats) return out;
    const n = this.activeSeats.length;
    let led = null;
    this.allPlays.forEach((p, i) => {
      const e = effSuit(p.card, this.trump);
      if (i % n === 0) led = e; else if (e !== led) out[p.seat].add(led);
    });
    return out;
  }

  /* Cards this seat knows are out of play: a turned-down card (everyone saw
   * it) and, for the dealer only, the card the dealer buried. */
  deadIds(seat, level) {
    const ids = new Set();
    if (level < 3) return ids;
    if (this.upState === 'down' || this.upState === 'aside') ids.add(cardId(this.upCard));
    if (this.buried && seat === this.dealer) ids.add(cardId(this.buried));
    return ids;
  }

  recordPlay(seat, card) {
    this.allPlays.push({ seat, card });
  }

  /* ------------------------------ bidding ------------------------------ */

  runAI() {
    // Advance the state machine while the next actor is the AI (or autoMode).
    let guard = 0;
    while (guard++ < 200) {
      if (this.phase === 'gameOver' || this.phase === 'handOver' || this.phase === 'throwin') return;
      if (this.pendingHuman) return;
      if (!this.step()) return; // step returns false when it set pendingHuman
    }
  }

  step() {
    switch (this.phase) {
      case 'bid1': return this.stepBid1();
      case 'bid2': return this.stepBid2();
      case 'discard': return this.stepDiscard();
      case 'alone': return this.stepAlone();
      case 'play': return this.stepPlay();
      default: return false;
    }
  }

  /* Expert decides the call and whether to go alone in one step. */
  _expertBid(seat, round) {
    this.plansAlone = null;
    if (this.levelOf(seat) < 4) return false;
    const call = thinkBid(seat, this.hands[seat], round, this.buildPublic(seat));
    if (call) this.plansAlone = { seat, alone: call.alone };
    if (round === 1) this._resolveBid1(seat, call ? 'order' : 'pass');
    else this._resolveBid2(seat, call ? call.suit : null);
    this.bidIdx++;
    return true;
  }

  /* Easy players misjudge some hands: they pass good ones and call thin ones. */
  _easyBid(seat) { return this.levelOf(seat) === 1 && this._randInt(100) < EASY.wrongBid; }
  _easyLikes(seat, suit) { return trumpCards(this.hands[seat], suit).length >= 2; }

  /* Whose turn is it in a bid queue, and is it the human's? */
  _bidActor(seat) {
    if (this.autoMode || seat !== this.humanSeat) return null; // null => AI decides
    this.pendingHuman = { type: this.phase, seat };
    return 'human';
  }

  stepBid1() {
    if (this.bidIdx >= this.bidQueue.length) {
      // All passed the first round -> second round, same leftward order.
      this.phase = 'bid2';
      this.upState = 'down';
      this.bidQueue = [ (this.dealer + 1) % 4, (this.dealer + 2) % 4, (this.dealer + 3) % 4, this.dealer ];
      this.bidIdx = 0;
      this.emit('round2');
      return true;
    }
    const seat = this.bidQueue[this.bidIdx];
    const actor = this._bidActor(seat);
    if (actor === 'human') return false;
    if (this._expertBid(seat, 1)) return true;
    const rec = decideBid1(seat, this.hands[seat], this.upCard, this.buildPublic(seat));
    this._resolveBid1(seat, this._easyBid(seat) ? (rec.action === 'order' ? 'pass' : this._easyLikes(seat, this.upCard.s) ? 'order' : 'pass') : rec.action);
    this.bidIdx++;
    return true;
  }

  stepBid2() {
    if (this.bidIdx >= this.bidQueue.length) {
      this.phase = 'throwin';
      this.emit('throwin', {});
      return false;
    }
    const seat = this.bidQueue[this.bidIdx];
    const actor = this._bidActor(seat);
    if (actor === 'human') return false;
    if (this._expertBid(seat, 2)) return true;
    const rec = decideBid2(seat, this.hands[seat], this.upCard, this.buildPublic(seat));
    const stuck = this.stick && seat === this.dealer;
    this._resolveBid2(seat, rec.action === 'name' && (stuck || !this._easyBid(seat)) ? rec.suit : null);
    this.bidIdx++;
    return true;
  }

  _resolveBid1(seat, action) {
    if (action === 'order') this._makeTrump(seat, this.upCard.s, 1);
    else this.emit('bid', { seat, action: 'pass' });
  }

  _resolveBid2(seat, suit) {
    if (suit) this._makeTrump(seat, suit, 2);
    else this.emit('bid', { seat, action: 'pass' });
  }

  _makeTrump(seat, suit, round) {
    this.trump = suit;
    this.maker = seat;
    this.makers = this.teamOf(seat);
    this.calledRound = round;
    this.emit('bid', { seat, action: round === 1 ? 'order' : 'name', suit });
    this.phase = 'alone';
  }

  /* After trump is made and the lone-hand question is settled. */
  _afterAlone() {
    if (this.calledRound !== 1) { this._beginPlay(); return; }
    if (this.loner != null && this.loner === (this.dealer + 2) % 4) {
      this.upState = 'aside';                  // the dealer sits this hand out
      this._beginPlay();
      return;
    }
    this.hands[this.dealer] = this.hands[this.dealer].concat([this.upCard]);
    this.upState = 'taken';
    this.emit('takeup', { seat: this.dealer, card: this.upCard });
    this.phase = 'discard';
  }

  stepDiscard() {
    const seat = this.dealer;
    const actor = this._bidActor(seat);
    if (actor === 'human') return false;
    const rec = decideDiscard(seat, this.hands[seat], this.trump, this.buildPublic(seat));
    const hand = this.hands[seat];
    const slip = this.levelOf(seat) === 1 && this._randInt(100) < EASY.wrongDiscard;
    const side = hand.filter(c => effSuit(c, this.trump) !== 'T');
    this._resolveDiscard(seat, slip && side.length ? side[this._randInt(side.length)] : rec.action, rec);
    return true;
  }

  _resolveDiscard(seat, card, rec) {
    const hand = this.hands[seat];
    const idx = hand.findIndex(c => cardId(c) === cardId(card));
    const discarded = hand.splice(idx, 1)[0];
    this.buried = discarded;
    this.emit('discard', { seat });            // face down: the card is not announced
    this._beginPlay();
  }

  /* The five cards the maker will actually play with. */
  _makerHand() {
    const h = this.hands[this.maker];
    return this.calledRound === 1 && this.maker === this.dealer ? handAfterPickup(h, this.upCard) : h;
  }

  stepAlone() {
    const seat = this.maker;
    if (this._bidActor(seat) === 'human') return false;
    if (this.plansAlone && this.plansAlone.seat === seat) {
      this._resolveAlone(seat, this.plansAlone.alone ? 'alone' : 'pass');
      return true;
    }
    const rec = decideAlone(seat, this._makerHand(), this.trump, this.buildPublic(seat));
    this._resolveAlone(seat, rec.action);
    return true;
  }

  _resolveAlone(seat, action) {
    if (action === 'alone') {
      this.loner = seat;
      this.emit('alone', { seat });
    }
    this._afterAlone();
  }

  _beginPlay() {
    this.phase = 'play';
    this.curSeat = this.leader;
    this.trickPlays = [];
    this.activeSeats = this.loner == null
      ? [0, 1, 2, 3]
      : [0, 1, 2, 3].filter(s => s !== (this.loner + 2) % 4); // loner's partner sits out
    // Dealer's left leads; if that player is sitting out, the next player leads.
    if (!this.activeSeats.includes(this.curSeat)) this.curSeat = (this.curSeat + 1) % 4;
    this.leader = this.curSeat;
    this.emit('playBegin', { leader: this.curSeat, loner: this.loner });
  }

  stepPlay() {
    const seat = this.curSeat;
    const ledEffSuit = this.trickPlays.length ? effSuit(this.trickPlays[0].card, this.trump) : null;
    const actor = this._bidActor(seat);
    if (actor === 'human') return false;
    const pub = this.buildPublic(seat);
    const rec = this.trickPlays.length
      ? decideFollow(seat, this.hands[seat], this.trump, ledEffSuit, this.trickPlays, pub)
      : decideLead(seat, this.hands[seat], this.trump, pub);
    const card = playAtLevel(this.levelOf(seat), rec, seat, this.hands[seat], this.trump,
      ledEffSuit, this.trickPlays, pub, this._randInt);
    this._resolvePlay(seat, card, rec);
    return true;
  }

  _resolvePlay(seat, card, rec) {
    const hand = this.hands[seat];
    const idx = hand.findIndex(c => cardId(c) === cardId(card));
    if (idx < 0) throw new Error('illegal play');
    const played = hand.splice(idx, 1)[0];
    this.trickPlays.push({ seat, card: played });
    this.recordPlay(seat, played);
    this.emit('play', { seat, card: played });
    // next active seat clockwise
    const pos = this.activeSeats.indexOf(seat);
    const next = this.activeSeats[(pos + 1) % this.activeSeats.length];
    if (this.trickPlays.length >= this.activeSeats.length) {
      this._endTrick();
    } else {
      this.curSeat = next;
    }
  }

  _endTrick() {
    const winner = trickWinner(this.trickPlays, this.trump);
    const wTeam = this.teamOf(winner);
    this.tricks[wTeam]++;
    this.trickNo++;
    this.emit('trickEnd', { winner, tricks: this.tricks.slice(), trickNo: this.trickNo });
    if (this.trickNo >= 5) {
      this._scoreHand();
    } else {
      this.leader = winner;
      this.curSeat = winner;
      this.trickPlays = [];
    }
  }

  /* Makers: 3-4 tricks = 1, all 5 = 2 (4 if alone). Fewer than 3 is a euchre:
   * 2 for the defenders. */
  _scoreHand() {
    this.phase = 'handOver';
    const took = this.tricks[this.makers];
    const alone = this.loner != null;
    const made = took >= 3;
    const scoringTeam = made ? this.makers : 1 - this.makers;
    const points = !made ? 2 : took < 5 ? 1 : alone ? 4 : 2;
    const pts = `${points} point${points === 1 ? '' : 's'}`;
    const tr = `${took} trick${took === 1 ? '' : 's'}`;
    const who = alone ? `${SEAT_NAMES[this.loner]} played alone in ${SUIT_NAME[this.trump]}`
      : `${teamName(this.makers)} called ${SUIT_NAME[this.trump]}`;
    const summary = !made ? `${who} but took only ${tr}. Euchred! ${pts} for ${teamName(scoringTeam)}.`
      : took === 5 ? `${who} and took all 5 tricks. ${pts} for ${teamName(scoringTeam)}.`
        : `${who} and took ${tr}. ${pts} for ${teamName(scoringTeam)}.`;
    this.scores[scoringTeam] += points;
    const gameOver = this.scores[scoringTeam] >= this.target;
    const payload = {
      summary, scoringTeam, points, gameOver,
      scores: this.scores.slice(),
      tricks: this.tricks.slice(),
      makers: this.makers, loner: this.loner, trump: this.trump,
      hints: this.hints.slice(),
    };
    if (gameOver) this.phase = 'gameOver';
    this.emit('handOver', payload);
  }

  /* --------------------------- human interfaces --------------------------- */

  _pushHintIfBad(type, detail, chosen, rec) {
    const ok = rec.acceptable.includes(chosen);
    if (!ok) {
      this.hints.push({ type, detail, chosen, action: rec.action, suit: rec.suit || null, reason: rec.reason });
    }
  }

  humanBid(action) { // 'pass' | 'order' (bid1)
    if (this.pendingHuman && this.pendingHuman.type === 'bid1') {
      const seat = this.pendingHuman.seat;
      const rec = decideBid1(seat, this.hands[seat], this.upCard, this.buildPublic(seat, 2));
      this._pushHintIfBad('bid1', `Bidding on the ${cardName(this.upCard)}`, action, rec);
      this.pendingHuman = null;
      this._resolveBid1(seat, action, { reason: rec.reason });
      this.bidIdx++;
      this.runAI();
    }
  }

  humanName(suit) { // bid2: name a suit (or null to pass)
    if (this.pendingHuman && this.pendingHuman.type === 'bid2') {
      if (suit && (suit === this.upCard.s || !SUITS.includes(suit))) throw new Error('illegal suit');
      const seat = this.pendingHuman.seat;
      if (!suit && this.stick && seat === this.dealer) throw new Error('the dealer must call');
      const rec = decideBid2(seat, this.hands[seat], this.upCard, this.buildPublic(seat));
      this._pushHintIfBad('bid2', 'Bidding, round 2', suit || 'pass', rec);
      this.pendingHuman = null;
      this._resolveBid2(seat, suit, { reason: rec.reason });
      this.bidIdx++;
      this.runAI();
    }
  }

  humanDiscard(cardIdStr) {
    if (this.pendingHuman && this.pendingHuman.type === 'discard') {
      const seat = this.dealer;
      if (!this.hands[seat].some(c => cardId(c) === cardIdStr)) throw new Error('illegal card');
      const rec = decideDiscard(seat, this.hands[seat], this.trump, this.buildPublic(seat));
      this._pushHintIfBad('discard', 'Your discard', cardIdStr, rec);
      this.pendingHuman = null;
      this._resolveDiscard(seat, this.hands[seat].find(c => cardId(c) === cardIdStr), rec);
      this.runAI();
    }
  }

  humanAlone(action) { // 'alone' | 'pass'
    if (this.pendingHuman && this.pendingHuman.type === 'alone') {
      const seat = this.pendingHuman.seat;
      const rec = decideAlone(seat, this._makerHand(), this.trump, this.buildPublic(seat));
      this._pushHintIfBad('alone', 'Going alone', action, rec);
      this.pendingHuman = null;
      this._resolveAlone(seat, action);
      this.runAI();
    }
  }

  humanPlay(cardIdStr) {
    if (this.pendingHuman && this.pendingHuman.type === 'play') {
      const seat = this.curSeat;
      const plays = this.trickPlays;
      const led = plays.length ? effSuit(plays[0].card, this.trump) : null;
      const hand = this.hands[seat];
      if (!legalCards(hand, led, this.trump).some(c => cardId(c) === cardIdStr)) throw new Error('illegal card');
      // The coach works from standard play, and also accepts the play that
      // remembering the cards would suggest.
      const advise = level => {
        const pub = this.buildPublic(seat, level);
        return plays.length ? decideFollow(seat, hand, this.trump, led, plays, pub) : decideLead(seat, hand, this.trump, pub);
      };
      const rec = advise(2);
      rec.acceptable = rec.acceptable.concat(advise(4).acceptable);
      this._pushHintIfBad(plays.length ? 'follow' : 'lead',
        plays.length ? `Trick ${this.trickNo + 1}` : `Leading trick ${this.trickNo + 1}`, cardIdStr, rec);
      this.pendingHuman = null;
      this._resolvePlay(seat, hand.find(c => cardId(c) === cardIdStr), rec);
      this.runAI();
    }
  }

  /* Beginner help for the decision the human faces now (null if none). */
  explain() {
    const p = this.pendingHuman;
    if (!p) return null;
    const seat = p.seat, hand = this.hands[seat], t = this.trump;
    const pub = this.buildPublic(seat, 4);
    const verdictOf = (c, rec) => (cardId(c) === cardId(rec.action) ? 'best' : rec.acceptable.includes(cardId(c)) ? 'fine' : 'weak');
    let note = null;
    const lb = t && hand.find(c => isLeftBower(c, t));
    if (lb) note = `Your ${cardLabel(lb)} is the left bower. It counts as ${SUIT_NAME[t]}, not ${SUIT_NAME[lb.s]}.`;

    if (p.type === 'bid1') {
      const rec = decideBid1(seat, hand, this.upCard, pub);
      const yes = this.dealer === seat ? 'Pick it up' : 'Order it up';
      return { suggest: rec.action === 'order' ? yes : 'Pass', reason: rec.reason, note, options: [],
        also: rec.acceptable.length > 1 ? `It is close, so ${rec.action === 'order' ? 'passing' : yes === 'Pick it up' ? 'picking it up' : 'ordering it up'} is reasonable too.` : null };
    }
    if (p.type === 'bid2') {
      const rec = decideBid2(seat, hand, this.upCard, pub);
      const others = rec.acceptable.filter(a => a !== (rec.suit || 'pass')).map(a => (a === 'pass' ? 'passing' : `naming ${SUIT_NAME[a]}`));
      return { suggest: rec.suit ? `Name ${SUIT_NAME[rec.suit]}` : 'Pass', reason: rec.reason, note, options: [],
        also: others.length ? `It is close, so ${others.join(' or ')} is reasonable too.` : null };
    }
    if (p.type === 'alone') {
      const rec = decideAlone(seat, this._makerHand(), t, pub);
      return { suggest: rec.action === 'alone' ? 'Play alone' : 'Play with partner', reason: rec.reason, note, options: [],
        also: rec.acceptable.length > 1 ? 'It is close, so the other choice is reasonable too.' : null };
    }
    if (p.type === 'discard') {
      const rec = decideDiscard(seat, hand, t, pub);
      return { suggest: `Discard the ${cardName(rec.action)}`, reason: rec.reason, also: null, note,
        options: groupOptions(hand.filter(c => c !== rec.action).map(c => {
          const verdict = verdictOf(c, rec);
          return { card: c, verdict, why: whyDiscard(c, verdict === 'fine', hand, t) };
        })) };
    }
    const plays = this.trickPlays;
    if (!plays.length) {
      const rec = decideLead(seat, hand, t, pub);
      const unseen = unseenCards(hand, pub);
      return { suggest: `Lead the ${cardName(rec.action)}`, reason: rec.reason, also: null, note,
        options: groupOptions(hand.filter(c => c !== rec.action).map(c => {
          const verdict = verdictOf(c, rec);
          return { card: c, verdict, why: whyLead(c, verdict === 'fine', hand, t, pub, unseen, seat) };
        })) };
    }
    const led = effSuit(plays[0].card, t);
    const legal = legalCards(hand, led, t);
    const rec = decideFollow(seat, hand, t, led, plays, pub);
    const best = currentBest(plays, t);
    const partner = this.teamOf(best.seat) === this.teamOf(seat);
    if (legal.length < hand.length) {
      const rule = `${suitWord(led, t)}${led === 'T' ? ' (trump)' : ''} was led and you have ${legal.length === 1 ? 'one' : 'some'}, so you must follow suit.`;
      note = note ? `${rule} ${note}` : rule;
    }
    return { suggest: `Play the ${cardName(rec.action)}`, reason: rec.reason, also: null, note,
      options: groupOptions(legal.filter(c => c !== rec.action).map(c => {
        const verdict = verdictOf(c, rec);
        return { card: c, verdict, why: whyFollow(c, rec.action, verdict === 'fine', legal, best, led, t, partner) };
      })) };
  }
}

function teamName(t) { return t === 0 ? 'You & North' : 'West & East'; }

const Euchre = {
  version: EUCHRE_VERSION,
  createGame: (opts) => new EuchreGame(opts),
  // exported for tests / UI helpers
  makeDeck, shuffleDeck, randInt, cardId, cardLabel, cardName,
  SUITS, SUIT_SYMBOL, SUIT_NAME, RANKS, RANK_LABEL, TARGET_SCORE,
  SEAT_NAMES, SEAT_SHORT, teamName,
  isRedSuit, suitColor, isRightBower, isLeftBower, isBower,
  effSuit, effRank, trickWinner, legalCards, currentBest,
  XP, weighPlays, weighBids, weighDiscards, thinkBid, standardBid, tryCall, fastFinish, LEVELS, EASY, remembers, thinkAhead, AI, handValue, handAfterPickup, loserCount, unseenCards, isBoss, winsNow, trumpCards,
  bowerInfo, sortHand, leftBowerSuit,
  decideBid1, decideBid2, decideAlone, decideDiscard, decideLead, decideFollow,
};

if (typeof window !== 'undefined') window.Euchre = Euchre;
if (typeof module !== 'undefined' && module.exports) module.exports = Euchre;