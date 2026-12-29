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

const EUCHRE_VERSION = '1.2.0';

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
    if (sa !== sb) return sa - sb; // trump last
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
  sideAce: 1.3, sideKing: 0.3, voidSuit: 0.6,       // help outside trump
  orderPartner: 6.2, orderOpp: 8.7, dealer: 7, name: 6.2, nameDealer: 6, // hand value needed to call
  close: 0.6,                                       // "either choice is fine" band
  aloneLosers: 1.5,                                 // most likely losers allowed on a lone hand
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
  const need = isDealer ? AI.dealer : partnerDeals ? AI.orderPartner : AI.orderOpp;
  // What the turn-up is worth to whoever picks it up.
  const worth = upCard.r === 11 ? 1 : upCard.r === 14 ? 0.5 : 0.25;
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
  const need = seat === pub.dealer ? AI.nameDealer : AI.name;
  const opts = SUITS.filter(s => s !== upCard.s)
    .map(suit => ({ suit, v: handValue(hand, suit) })).sort((a, b) => b.v - a.v);
  const best = opts[0];
  const nameIt = best.v >= need;
  const what = `${SUIT_NAME[best.suit]} (${describeTrumpStrength(hand, best.suit)})`;
  const reason = nameIt
    ? `Your best suit is ${what}. That is enough to expect three tricks.`
    : `Your best suit is only ${what}. Passing is safer than getting euchred.`;
  const acceptable = opts.filter(o => o.v >= need - AI.close && o.v >= best.v - AI.close).map(o => o.suit);
  if (best.v < need + AI.close) acceptable.push('pass');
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
 * 4 Expert  remembers every face card, ace and trump played, compares them with
 *           its own hand, and thinks the hand through before each play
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

/* Expert: deal the cards it has not seen at random to the other players many
 * times, play each deal out, and keep the card that scores best on average.
 * The deals are guesses built from memory; the real hands are never consulted. */
const EXPERT_DEALS = 40;
function thinkAhead(seat, hand, trump, led, plays, pub, base, rand) {
  const legal = legalCards(hand, led, trump);
  if (legal.length === 1) return base.action;
  const pool = unseenCards(hand, pub).filter(c => !plays.some(p => cardId(p.card) === cardId(c)));
  const others = pub.active.filter(s => s !== seat);
  const taken = pub.upTaken && seat !== pub.dealer && others.includes(pub.dealer) ? pool.find(c => cardId(c) === cardId(pub.upCard)) : null;
  const total = legal.map(() => 0);
  for (let n = 0; n < EXPERT_DEALS; n++) {
    let deal = null, bestV = -1;
    // Whoever called trump usually holds some: take the likelier of two guesses.
    for (let k = 0; k < (others.includes(pub.maker) ? 2 : 1); k++) {
      const cards = shuffleDeck(taken ? pool.filter(c => c !== taken) : pool, rand);
      const h = {}; let i = 0;
      for (const s of others) {
        const want = pub.handSizes[s];
        h[s] = taken && s === pub.dealer && want > 0 ? [taken] : [];
        while (h[s].length < want && i < cards.length) h[s].push(cards[i++]);
      }
      const v = others.includes(pub.maker) ? trumpCards(h[pub.maker], trump).reduce((a, c) => a + effRank(c, trump), 0) : 0;
      if (v > bestV) { bestV = v; deal = h; }
    }
    for (let j = 0; j < legal.length; j++) {
      const hands = {};
      for (const s of others) hands[s] = deal[s].slice();
      hands[seat] = hand.slice();
      total[j] += playOut(seat, legal[j], hands, trump, plays, pub);
    }
  }
  // Prefer the standard play unless another card is clearly better.
  let pick = legal.findIndex(c => cardId(c) === cardId(base.action));
  const edge = EXPERT_DEALS * 0.03;
  let bar = total[pick] + edge;
  total.forEach((v, j) => { if (v > bar) { bar = v; pick = j; } });
  return legal[pick];
}

/* Finish one imagined hand with standard play; returns net points for `me`. */
function playOut(me, first, hands, trump, plays, pub) {
  const tricks = pub.tricks.slice();
  let trick = plays.slice(), seat = me, trickNo = pub.trickNo, card = first;
  const none = new Set();
  const view = { ...pub, playedIds: none, deadIds: none };
  while (trickNo < 5) {
    if (!card) {
      const h = hands[seat];
      if (!h.length) break;
      view.trickNo = trickNo;
      card = h.length === 1 ? h[0] : trick.length
        ? decideFollow(seat, h, trump, effSuit(trick[0].card, trump), trick, view).action
        : decideLead(seat, h, trump, view).action;
    }
    const h = hands[seat];
    h.splice(h.indexOf(card), 1);
    trick.push({ seat, card });
    card = null;
    if (trick.length >= pub.active.length) {
      seat = trickWinner(trick, trump);
      tricks[pub.teamOf(seat)]++;
      trickNo++;
      trick = [];
    } else {
      seat = pub.active[(pub.active.indexOf(seat) + 1) % pub.active.length];
    }
  }
  const took = tricks[pub.makers];
  const pts = took < 3 ? -2 : took < 5 ? 1 : pub.loner != null ? 4 : 2;
  // A small nudge for tricks keeps it playing properly when the points are settled.
  return (pub.teamOf(me) === pub.makers ? 1 : -1) * (pts + 0.02 * took);
}

/* What a computer player at `level` does with a decision. */
function playAtLevel(level, base, seat, hand, trump, led, plays, pub, rand) {
  if (level === 1 && rand(100) < EASY.wrongCard) {
    const legal = legalCards(hand, led, trump);
    return legal[rand(legal.length)];
  }
  if (level >= 4) return thinkAhead(seat, hand, trump, led, plays, pub, base, rand);
  return base.action;
}
/* Easy's mistakes, in percent. */
const EASY = { wrongCard: 45, wrongBid: 20, wrongDiscard: 60 };

/* ------------------------------ game engine ------------------------------ */

class EuchreGame {
  constructor(opts = {}) {
    this.target = opts.target || TARGET_SCORE;
    this.humanSeat = opts.humanSeat != null ? opts.humanSeat : 0;
    this.level = opts.level || 2;              // 1 Easy .. 4 Expert (see LEVELS)
    this.seatLevels = opts.seatLevels || null; // optional level per seat (testing)
    this.autoMode = !!opts.autoMode;           // AI drives every seat (testing)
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

  teamOf(seat) { return seat % 2; }            // 0 = You & North, 1 = West & East

  startHand() {
    this.handNo++;
    this.hints = [];
    this.pendingHuman = null;
    this.allPlays = [];
    const deck = this._shuffle(makeDeck(), this._randInt);
    this.hands = [deck.slice(0, 5), deck.slice(5, 10), deck.slice(10, 15), deck.slice(15, 20)];
    this.upCard = deck[20];
    this.trump = null;
    this.makers = null;                        // team index that fixed trump
    this.maker = null;                         // seat that fixed trump
    this.calledRound = 0;                      // 1 = ordered up, 2 = named
    this.upState = 'up';                       // up | down | taken | aside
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
      teamOf: s => g.teamOf(s),
      seatNames: SEAT_NAMES,
    };
  }

  /* Cards played face up this hand that this level remembers. The trick on the
   * table is in plain sight, so everyone knows it. */
  playedIds(level) {
    const now = this.trickPlays.map(p => p.card);
    return new Set(this.allPlays.map(p => p.card)
      .filter(c => now.includes(c) || remembers(level, c, this.trump)).map(cardId));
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
    const rec = decideBid2(seat, this.hands[seat], this.upCard, this.buildPublic(seat));
    this._resolveBid2(seat, rec.action === 'name' && !this._easyBid(seat) ? rec.suit : null);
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
  LEVELS, EASY, remembers, AI, handValue, handAfterPickup, loserCount, unseenCards, isBoss, winsNow, trumpCards,
  bowerInfo, sortHand, leftBowerSuit,
  decideBid1, decideBid2, decideAlone, decideDiscard, decideLead, decideFollow,
};

if (typeof window !== 'undefined') window.Euchre = Euchre;
if (typeof module !== 'undefined' && module.exports) module.exports = Euchre;