/* =========================================================================
 * JUST EUCHRE TUTOR
 * Watches the human player's decisions over many hands and reports playing
 * style and repeated mistakes. Pure logic: no DOM, no storage.
 *
 * It judges decisions, not results. For each decision it uses what the player
 * could know at the time, imagines hundreds of deals that fit, and compares
 * the points each choice is worth. A choice counts as a mistake only when it
 * costs real points, clearly more than chance, and is not a standard play.
 * ========================================================================= */
'use strict';
(function () {
const E = typeof window !== 'undefined' && window.Euchre ? window.Euchre : require('./engine.js');

const FIRST_REPORT = 20;   // hands before the first report
const NEXT_REPORT = 15;    // hands between reports after that
const KEEP = 200;          // hands remembered
const DEALS = 400;         // imagined deals per decision
const REAL_COST = 0.1;     // points a choice must cost to count as a mistake
const CLOSE = 0.06;        // choices nearer than this don't count toward your style
const SURE = 2.5;          // and by this many standard errors

/* Each habit: what it's called, what good players do, and praise for avoiding it. */
const HABITS = {
  overcall: ['Calling trump on thin hands', 'Count on about three tricks between your own trump and side aces before you call. Your partner is good for about one more.', 'You don\'t call trump on thin hands'],
  undercall: ['Passing hands you should call', 'With three good trump, or two and a side ace or two, call it. Passing lets the other side pick the suit.', 'You call your good hands instead of passing them'],
  wrongsuit: ['Calling the wrong suit', 'Before you name a suit, count both jacks of that color. The left bower is the second-best trump, even though its suit says otherwise.', 'You pick the right suit when you call'],
  boldloner: ['Going alone too often', 'Go alone when at most one of your five cards figures to lose. Otherwise your partner is worth more than the chance at 4 points.', 'You don\'t go alone on weak hands'],
  shyloner: ['Not going alone when you should', 'With the top trump and side aces, go alone. Sweeping gets 4 points instead of 2, and you still score 1 if you miss.', 'You go alone when the hand is there'],
  discard: ['Burying the wrong card', 'As dealer, bury a lone low card from a side suit. That leaves you out of the suit, so you can trump it.', 'You bury the right card as dealer'],
  nodraw: ['Not leading trump after your side calls', 'When your side calls trump and you have the high ones, lead them. It pulls trump from the other side, so your aces hold up.', 'You lead trump when your side called it'],
  leadtrump: ['Leading trump on defense', 'When the other side called trump, leading it helps them. Lead an ace or a lone side card instead.', 'You don\'t lead trump on defense'],
  acelead: ['Holding back a good ace', 'Lead your side aces early. The longer you wait, the likelier someone can trump them.', 'You lead your aces while they\'re good'],
  otherlead: ['Leading the wrong side card', 'With no sure winner, a lone low card is usually best. You may get to trump that suit later.', 'You pick good side cards to lead'],
  trumppartner: ['Taking tricks away from your partner', 'If your partner is already winning, play your worst card and save the good one for a trick you need.', 'You let your partner\'s winners stand'],
  notrump: ['Not trumping in when you could', 'When you\'re out of the suit led and the other side is winning, trump it with your smallest trump that wins.', 'You trump in when you should'],
  overspend: ['Winning with a bigger card than you need', 'Win with the cheapest card that does the job, above all when you play last.', 'You win tricks cheaply'],
  nowin: ['Letting the other side win tricks you could take', 'If you can beat the other side by following suit, usually do it.', 'You take the tricks you can'],
  memory: ['Losing track of what\'s been played', 'Keep count of the bowers and aces as they fall. Once the cards above yours are gone, yours is the winner, and the right play changes.', 'You keep track of what\'s been played'],
  waste: ['Throwing away good cards on lost tricks', 'When you can\'t win, or your partner already is, give up your lowest side card. Keep aces, kings and trump.', 'You don\'t waste good cards'],
};

/* ---------------- watching ---------------- */

/* Take what the player can see right now, before the choice is made. */
function look(game) {
  const p = game.pendingHuman;
  if (!p) return null;
  const seat = p.seat, pub = game.buildPublic(seat, 4), forgetful = game.buildPublic(seat, 2);
  return { type: p.type, seat, hand: game.hands[seat].slice(), pub, forgetful, trump: game.trump, round: game.calledRound,
    plays: game.trickPlays.slice(), handNo: game.handNo, trickNo: game.trickNo };
}

/* How many points did `chosen` give up? Zero unless the loss is clear. */
function loss(w, chosen) {
  let best = chosen;
  w.total.forEach((v, j) => { if (v > w.total[best]) best = j; });
  if (best === chosen || !w.n) return { best, cost: 0, raw: 0 };
  const d = (w.total[best] - w.total[chosen]) / w.n;
  const se = Math.sqrt(Math.max(0, w.sq[best] / w.n - d * d) / w.n);
  return { best, cost: d > REAL_COST && d > SURE * se ? d : 0, raw: d };
}

const same = (a, b) => E.cardId(a) === E.cardId(b);
const label = E.cardLabel;

/* Judge one decision. Returns { chances: [habit...], habit, cost, text } where
 * `chances` are the mistakes that were possible here. */
function judge(v, choice, deals = DEALS) {
  if (v.type === 'bid1' || v.type === 'bid2') return judgeBid(v, choice, deals);
  if (v.type === 'alone') return judgeAlone(v, choice, deals);
  if (v.type === 'discard') return judgeDiscard(v, choice, deals);
  return judgePlay(v, choice, deals);
}

function judgeBid(v, choice, deals) {
  const round = v.type === 'bid1' ? 1 : 2, up = v.pub.upCard;
  const suit = round === 1 ? (choice === 'order' ? up.s : null) : (choice || null);
  const w = E.weighBids(v.seat, v.hand, round, v.pub, deals, 0, suit, o => (suit ? !!o && o.suit === suit && !o.alone : !o));
  if (w.choices.length < 2) return { chances: [], bid: { called: !!suit, would: !!suit }, cost: 0 };
  // Whether to go alone is judged separately, so score each suit by its better half.
  const { best, cost, raw } = loss(w, w.ref);
  const o = w.choices[best], would = raw < CLOSE ? !!suit : !!o;   // too close to call: no opinion
  const r = { chances: [], cost: 0, bid: { called: !!suit, would } };
  const avg = w.total.map(t => t / w.n), pass = w.choices.findIndex(c => !c);
  const calls = avg.filter((a, j) => w.choices[j]);
  const top = calls.length ? Math.max(...calls) : -9;
  if (pass >= 0) {
    if (top > avg[pass] + REAL_COST) r.chances.push('undercall');
    if (top < avg[pass]) r.chances.push('overcall');
  }
  const std = w.std ? w.std.suit : null;
  if (suit && w.choices.filter(c => c && !c.alone).length > 1) r.chances.push('wrongsuit');
  if (!cost || std === suit || (suit && o && o.suit === suit)) return r;
  r.cost = cost;
  r.habit = !suit ? 'undercall' : !o ? 'overcall' : 'wrongsuit';
  const cards = v.hand.map(label).join(' ');
  const who = v.pub.dealer === v.seat ? 'you dealing' : v.pub.teamOf(v.pub.dealer) === v.pub.teamOf(v.seat) ? 'your partner dealing' : 'the other side dealing';
  const say = c => (c ? `${E.SUIT_NAME[c.suit]}` : 'passing');
  r.text = `With ${cards}, the ${label(up)} turned ${round === 1 ? 'up' : 'down'} and ${who}, you ${suit ? 'called ' + E.SUIT_NAME[suit] : 'passed'}. Better: ${o ? 'call ' + say(o) : 'pass'}.`;
  return r;
}

function judgeAlone(v, choice, deals) {
  const w = E.weighBids(v.seat, v.hand, v.round, v.pub, deals, 0, v.trump, o => !!o && o.suit === v.trump && o.alone === (choice === 'alone'));
  const other = w.choices.findIndex(o => o && o.suit === v.trump && o.alone !== (choice === 'alone'));
  if (other < 0 || w.ref < 0) return { chances: [], cost: 0 };
  const two = { n: w.n, total: [w.total[w.ref], w.total[other]], sq: [0, w.sq[other]] };
  const { cost } = loss(two, 0);
  const gain = (two.total[1] - two.total[0]) / w.n * (choice === 'alone' ? -1 : 1);   // alone minus partner
  const r = { chances: [gain > REAL_COST ? 'shyloner' : gain < -REAL_COST ? 'boldloner' : null].filter(Boolean), cost: 0,
    alone: { went: choice === 'alone', would: Math.abs(gain) < CLOSE ? choice === 'alone' : gain > 0 } };
  const held = v.round === 1 && v.seat === v.pub.dealer ? E.handAfterPickup(v.hand, v.pub.upCard) : v.hand;
  if (!cost || E.decideAlone(v.seat, held, v.trump, v.pub).acceptable.includes(choice)) return r;
  r.cost = cost;
  r.habit = choice === 'alone' ? 'boldloner' : 'shyloner';
  r.text = `With ${held.map(label).join(' ')} and ${E.SUIT_NAME[v.trump]} trump, you ${choice === 'alone' ? 'went alone. Better: keep your partner in' : 'kept your partner in. Better: go alone'}.`;
  return r;
}

function judgeDiscard(v, choice, deals) {
  const i = v.hand.findIndex(c => E.cardId(c) === choice);
  const w = E.weighDiscards(v.seat, v.hand, v.trump, v.pub, deals, i);
  const { best, cost } = loss(w, i);
  const r = { chances: ['discard'], cost: 0 };
  if (!cost || E.decideDiscard(v.seat, v.hand, v.trump, v.pub).acceptable.includes(choice)) return r;
  r.cost = cost; r.habit = 'discard';
  r.text = `With ${v.hand.map(label).join(' ')} and ${E.SUIT_NAME[v.trump]} trump, you buried the ${label(v.hand[i])}. Better: the ${label(v.hand[best])}.`;
  return r;
}

function judgePlay(v, choice, deals) {
  const { seat, hand, trump, plays, pub } = v;
  const led = plays.length ? E.effSuit(plays[0].card, trump) : null;
  const legal = E.legalCards(hand, led, trump);
  if (legal.length < 2) return { chances: [], cost: 0 };
  const i = legal.findIndex(c => E.cardId(c) === choice), card = legal[i];
  const w = E.weighPlays(seat, hand, trump, led, plays, pub, deals, 0, i);
  const { best, cost } = loss(w, i), better = legal[best];
  const isT = c => E.effSuit(c, trump) === 'T';
  const making = pub.teamOf(seat) === pub.makers;
  const advise = p => (led ? E.decideFollow(seat, hand, trump, led, plays, p) : E.decideLead(seat, hand, trump, p));
  // The same standard play, with and without remembering the earlier tricks.
  const advice = advise(pub), blind = advise(v.forgetful);
  const r = { chances: [], cost: 0 };
  let habit;
  if (!led) {
    const unseen = E.unseenCards(hand, pub), boss = c => E.isBoss(c, trump, unseen);
    const trumps = legal.filter(isT), side = legal.filter(c => !isT(c));
    if (making && isT(better) && side.length) r.chances.push('nodraw');
    if (!making && trumps.length && side.length) r.chances.push('leadtrump');
    if (!isT(better) && boss(better)) r.chances.push('acelead');
    if (!isT(better) && !boss(better) && side.length > 1) r.chances.push('otherlead');
    habit = isT(card) && !making && !isT(better) ? 'leadtrump' : isT(better) && !isT(card) && making ? 'nodraw'
      : !isT(better) && boss(better) ? 'acelead' : !isT(better) && !isT(card) ? 'otherlead' : null;
  } else {
    const top = E.currentBest(plays, trump), partner = pub.teamOf(top.seat) === pub.teamOf(seat);
    const wins = c => E.winsNow(c, top, led, trump);
    const winners = legal.filter(wins), losers = legal.filter(c => !wins(c));
    const good = c => isT(c) || c.r >= 13;
    if (partner) {
      if (winners.length && losers.length && !wins(better)) r.chances.push('trumppartner');
      if (!wins(better) && losers.some(good) && losers.some(c => !good(c))) r.chances.push('waste');
      habit = wins(card) && !wins(better) ? 'trumppartner' : !wins(card) && good(card) && !good(better) ? 'waste' : null;
    } else {
      const ruff = led !== 'T' && winners.length && isT(winners[0]) && !legal.some(c => E.effSuit(c, trump) === led);
      if (wins(better) && losers.length) r.chances.push(ruff ? 'notrump' : 'nowin');
      if (wins(better) && winners.length > 1) r.chances.push('overspend');
      if (!wins(better) && losers.some(good) && losers.some(c => !good(c))) r.chances.push('waste');
      const rank = c => E.effRank(c, trump);
      habit = wins(better) && !wins(card) ? (ruff ? 'notrump' : 'nowin')
        : wins(better) && wins(card) && rank(card) > rank(better) ? 'overspend'
          : !wins(better) && !wins(card) && good(card) && !good(better) ? 'waste' : null;
    }
  }
  if (!advice.acceptable.includes(E.cardId(blind.action))) r.chances.push('memory');
  if (!cost || advice.acceptable.includes(choice)) return r;
  r.cost = cost;
  if (blind.acceptable.includes(choice)) habit = 'memory';   // right, if you forgot the earlier tricks
  if (habit) {
    r.habit = habit;
    if (!r.chances.includes(habit)) r.chances.push(habit);
    const table = plays.map(p => label(p.card)).join(' ');
    r.text = `${E.SUIT_NAME[trump]} were trump and ${making ? 'your side' : 'the other side'} called it. Holding ${hand.map(label).join(' ')}, ${led ? `with ${table} on the table, you played` : 'you led'} the ${label(card)}. Better: the ${label(better)}.`;
  }
  return r;
}

/* ---------------- the record ---------------- */

const blank = () => ({ v: 1, total: 0, reported: 0, hands: [], last: {} });

/* Boil one finished hand down to a small entry and add it. */
function addHand(rec, judged) {
  const h = { c: 0, o: {}, m: {}, b: [0, 0, 0, 0], a: [0, 0, 0, 0] };
  for (const j of judged) {
    h.c += j.cost || 0;
    for (const k of j.chances) h.o[k] = (h.o[k] || 0) + 1;
    if (j.habit) {
      const m = h.m[j.habit] || (h.m[j.habit] = [0, 0]);
      m[0]++; m[1] = +(m[1] + j.cost).toFixed(3);
      rec.last[j.habit] = j.text;
    }
    // [decisions, called, would call, called when it wouldn't]
    if (j.bid) { h.b[0]++; if (j.bid.called) h.b[1]++; if (j.bid.would) h.b[2]++; if (j.bid.called && !j.bid.would) h.b[3]++; }
    if (j.alone) { h.a[0]++; if (j.alone.went) h.a[1]++; if (j.alone.would) h.a[2]++; if (j.alone.went && !j.alone.would) h.a[3]++; }
  }
  h.c = +h.c.toFixed(3);
  rec.hands.push(h);
  if (rec.hands.length > KEEP) rec.hands = rec.hands.slice(-KEEP);
  rec.total++;
  return rec;
}

/* Has enough been seen for a first or a new report? */
function ready(rec) { return rec.total >= FIRST_REPORT; }
function due(rec) { return ready(rec) && (rec.reported === 0 || rec.total - rec.reported >= NEXT_REPORT); }

const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);

/* What each level gives up per hand by this same yardstick (measured by simulation). */
const YARDSTICK = { easy: 0.14, medium: 0.02 };

function report(rec) {
  const H = rec.hands, n = H.length;
  const out = { hands: n, perHand: n ? sum(H, h => h.c) / n : 0 };

  /* Bidding style: your calls against Expert's on the same cards. */
  const bids = sum(H, h => h.b[0]), called = sum(H, h => h.b[1]), would = sum(H, h => h.b[2]), extra = sum(H, h => h.b[3]);
  const missed = would - (called - extra), net = extra - missed, swing = Math.sqrt(extra + missed);
  const strong = extra + missed >= 4 && Math.abs(net) > 1.6 * swing && Math.abs(net) >= 0.15 * Math.max(would, 1);
  out.bidding = { bids, called, would, extra, missed, style: !strong ? 'balanced' : net > 0 ? 'aggressive' : 'cautious' };
  const al = [0, 1, 2, 3].map(i => sum(H, h => h.a[i]));
  const aMissed = al[2] - (al[1] - al[3]), aNet = al[3] - aMissed;
  out.loner = { chances: al[0], went: al[1], would: al[2], extra: al[3], missed: aMissed,
    style: al[0] < 8 ? 'unknown' : al[3] + aMissed >= 4 && Math.abs(aNet) > 1.5 * Math.sqrt(al[3] + aMissed) ? (aNet > 0 ? 'bold' : 'shy') : 'balanced' };

  /* Habits: a mistake made at least 3 times and a fair share of the chances. */
  out.habits = []; out.strengths = [];
  for (const k of Object.keys(HABITS)) {
    const chances = sum(H, h => h.o[k] || 0), times = sum(H, h => (h.m[k] ? h.m[k][0] : 0)), cost = sum(H, h => (h.m[k] ? h.m[k][1] : 0));
    const [title, tip, praise] = HABITS[k];
    const rate = chances ? times / chances : 0;
    if (times >= 3 && rate >= 0.12) out.habits.push({ key: k, title, tip, chances, times, cost, rate, example: rec.last[k] });
    else if (chances >= 10 && rate <= 0.04) out.strengths.push({ key: k, title: praise, chances, times });
  }
  out.habits.sort((a, b) => b.cost - a.cost);
  out.strengths.sort((a, b) => b.chances - a.chances);

  /* Getting better? Compare the older and newer halves. */
  if (n >= 40) {
    const half = Math.floor(n / 2), a = H.slice(0, n - half).map(h => h.c), b = H.slice(-half).map(h => h.c);
    const mean = x => sum(x, y => y) / x.length, vr = (x, m) => sum(x, y => (y - m) ** 2) / x.length;
    const ma = mean(a), mb = mean(b), se = Math.sqrt(vr(a, ma) / a.length + vr(b, mb) / b.length);
    out.trend = Math.abs(ma - mb) < 1.6 * se || se === 0 ? 'steady' : mb < ma ? 'better' : 'worse';
    out.before = ma; out.after = mb;
  }
  return out;
}

const Tutor = { look, judge, blank, addHand, ready, due, report, HABITS, YARDSTICK, FIRST_REPORT, NEXT_REPORT, KEEP };
if (typeof window !== 'undefined') window.EuchreTutor = Tutor;
if (typeof module !== 'undefined' && module.exports) module.exports = Tutor;
}());
