/* Rules tests for the euchre engine. Run: node test_engine.js
 * The simulation checks every deal, bid, play, trick winner and score with its
 * own copy of the rules, so an engine mistake cannot hide behind itself. */
'use strict';
const E = require('./engine.js');

let failures = 0, checks = 0;
function check(name, cond, extra) {
  checks++;
  if (!cond) { failures++; if (failures < 30) console.error('FAIL:', name, extra != null ? JSON.stringify(extra) : ''); }
}
const C = x => ({ s: x[0], r: +x.slice(1) });
const H = str => str.split(' ').map(C);
const id = E.cardId;

/* ---------------- independent rules ---------------- */
const PARTNER_SUIT = { S: 'C', C: 'S', H: 'D', D: 'H' };
const suitOf = (c, t) => (c.r === 11 && c.s === PARTNER_SUIT[t] ? t : c.s);
function power(c, led, t) {
  if (suitOf(c, t) === t) return 100 + (c.r === 11 ? (c.s === t ? 50 : 40) : c.r);
  return suitOf(c, t) === led ? c.r : -1;
}
function rulesScore(makerTricks, alone) {
  if (makerTricks < 3) return { made: false, pts: 2 };
  if (makerTricks < 5) return { made: true, pts: 1 };
  return { made: true, pts: alone ? 4 : 2 };
}

/* ---------------- play hands and check everything ---------------- */
function simulate(nGames, human, levels) {
  const st = { hands: 0, thrown: 0, loners: 0, euchres: 0, sweeps: 0, plays: 0, hints: 0, aside: 0 };
  for (let g = 0; g < nGames; g++) {
    let hand = null, lastScores = [0, 0], prevDealer = null;
    const onEvent = e => {
      const d = e.data || {}, G = e.game;
      if (e.type === 'deal') {
        const all = G.hands.flat().concat([G.upCard]).map(id);
        check('21 different cards dealt', new Set(all).size === 21);
        check('five cards each', G.hands.every(h => h.length === 5));
        if (prevDealer != null) check('deal passes left', d.dealer === (prevDealer + 1) % 4);
        prevDealer = d.dealer;
        hand = { dealer: d.dealer, up: d.upCard, bids: [], hands: G.hands.map(h => h.slice()), trick: [], tricks: [0, 0], n: 0, loner: null, lead: null };
      }
      if (e.type === 'bid') {
        check('bidding order', d.seat === (hand.dealer + 1 + hand.bids.length) % 4);
        hand.bids.push(d.action);
        if (d.action === 'order') { check('order only in round 1', hand.bids.length <= 4 && d.suit === hand.up.s); }
        if (d.action === 'name') { check('name only in round 2', hand.bids.length > 4); check('cannot name turned-down suit', d.suit !== hand.up.s); }
        if (d.action !== 'pass') { hand.maker = d.seat; hand.trump = d.suit; hand.how = d.action; }
      }
      if (e.type === 'alone') { check('only the maker goes alone', d.seat === hand.maker); hand.loner = d.seat; }
      if (e.type === 'takeup') { check('dealer takes the turn-up', d.seat === hand.dealer && hand.how === 'order'); hand.took = true; hand.hands[d.seat].push(hand.up); }
      if (e.type === 'discard') {
        check('the discard is not revealed', d.card === undefined);
        const left = new Set(G.hands[d.seat].map(id));
        hand.hands[d.seat] = hand.hands[d.seat].filter(c => left.has(id(c)));
        check('dealer back to five cards', hand.hands[d.seat].length === 5);
      }
      if (e.type === 'playBegin') {
        const out = hand.loner == null ? null : (hand.loner + 2) % 4;
        if (hand.how === 'order') check('an ordered turn-up is always taken', !!hand.took || out === hand.dealer);
        else check('turned-down card stays out', !hand.took);
        if (out === hand.dealer && hand.how === 'order') st.aside++;
        hand.out = out;
        hand.next = (hand.dealer + 1) % 4;
        if (hand.next === out) hand.next = (hand.next + 1) % 4;
        check('opening leader', d.leader === hand.next);
      }
      if (e.type === 'play') {
        st.plays++;
        const h = hand.hands[d.seat], t = hand.trump;
        check('right player in turn', d.seat === hand.next, [d.seat, hand.next]);
        check('card was in hand', h.some(c => id(c) === id(d.card)));
        if (hand.trick.length) {
          const led = suitOf(hand.trick[0].card, t);
          check('follows suit', suitOf(d.card, t) === led || !h.some(c => suitOf(c, t) === led));
        }
        hand.hands[d.seat] = h.filter(c => id(c) !== id(d.card));
        hand.trick.push({ seat: d.seat, card: d.card });
        do { hand.next = (hand.next + 1) % 4; } while (hand.next === hand.out);
      }
      if (e.type === 'trickEnd') {
        check('cards in trick', hand.trick.length === (hand.loner == null ? 4 : 3));
        const led = suitOf(hand.trick[0].card, hand.trump);
        const w = hand.trick.reduce((a, b) => (power(b.card, led, hand.trump) > power(a.card, led, hand.trump) ? b : a));
        check('trick winner', w.seat === d.winner);
        hand.tricks[w.seat % 2]++; hand.n++; hand.trick = []; hand.next = w.seat;
      }
      if (e.type === 'handOver') {
        st.hands++;
        check('five tricks played', hand.n === 5);
        const mt = hand.maker % 2, r = rulesScore(hand.tricks[mt], hand.loner != null);
        const team = r.made ? mt : 1 - mt;
        check('score', d.scoringTeam === team && d.points === r.pts, { d, r });
        check('running score', G.scores[team] === lastScores[team] + r.pts && G.scores[1 - team] === lastScores[1 - team]);
        check('game ends at 10, not before', d.gameOver === (G.scores[team] >= 10));
        lastScores = G.scores.slice();
        if (hand.loner != null) st.loners++;
        if (!r.made) st.euchres++;
        if (hand.tricks[mt] === 5) st.sweeps++;
        st.hints += d.hints.length;
      }
      if (e.type === 'throwin') { st.thrown++; check('thrown in only after eight passes', hand.bids.length === 8 && hand.bids.every(b => b === 'pass')); }
    };
    const game = E.createGame({ autoMode: !human, humanSeat: 0, onEvent, seatLevels: levels });
    let guard = 0;
    while (game.phase !== 'gameOver' && guard++ < 20000) {
      const p = game.pendingHuman;
      if (p) randomHuman(game, p);
      else if (game.phase === 'handOver' || game.phase === 'throwin') game.nextHand();
      else game.runAI();
    }
    check('game finishes', game.phase === 'gameOver', game.phase);
  }
  return st;
}
const pick = a => a[Math.floor(Math.random() * a.length)];
function randomHuman(game, p) {
  const hand = game.hands[0];
  if (p.type === 'bid1') game.humanBid(Math.random() < 0.4 ? 'order' : 'pass');
  else if (p.type === 'bid2') game.humanName(Math.random() < 0.4 ? pick(E.SUITS.filter(s => s !== game.upCard.s)) : null);
  else if (p.type === 'alone') { check('human asked about alone only as maker', game.maker === 0); game.humanAlone(Math.random() < 0.4 ? 'alone' : 'pass'); }
  else if (p.type === 'discard') game.humanDiscard(id(pick(hand)));
  else if (p.type === 'play') {
    const led = game.trickPlays.length ? E.effSuit(game.trickPlays[0].card, game.trump) : null;
    const legal = E.legalCards(hand, led, game.trump);
    const bad = hand.find(c => !legal.includes(c));
    if (bad) { let threw = false; try { game.humanPlay(id(bad)); } catch (err) { threw = true; } check('illegal card refused', threw && game.pendingHuman); }
    game.humanPlay(id(pick(legal)));
  } else check('unknown decision', false, p);
}

/* ---------------- deck and shuffle ---------------- */
check('24-card deck', E.makeDeck().length === 24 && new Set(E.makeDeck().map(id)).size === 24);
{
  const counts = Array(24).fill(0);
  for (let i = 0; i < 24000; i++) counts[E.shuffleDeck(E.makeDeck()).findIndex(c => id(c) === 'S14')]++;
  check('shuffle is even', counts.every(c => Math.abs(c - 1000) < 160), counts);
}

/* ---------------- sensible play ---------------- */
const pub = { teamOf: s => s % 2, scores: [0, 0], target: 10, dealer: 1, makers: 1, maker: 1, trickNo: 0, playersInTrick: 4, playedIds: new Set(), deadIds: new Set() };
const follow = (hand, plays, t, p) => id(E.decideFollow(0, H(hand), t, E.effSuit(plays[0].card, t), plays, { ...pub, ...p }).action);
const at = (seat, c) => ({ seat, card: C(c) });
check('trumps in instead of throwing a high off-suit card', follow('D10 S12', [at(3, 'H9')], 'S') === 'S12');
check('does not overtake partner', follow('H13 H9', [at(1, 'H10'), at(2, 'H12'), at(3, 'H9')], 'S') === 'H9');
check('does not trump partner', follow('S9 D9', [at(1, 'H10'), at(2, 'H14'), at(3, 'H9')], 'S') === 'D9');
check('last seat wins cheaply', follow('H14 H12', [at(1, 'H10'), at(2, 'H9'), at(3, 'H11')], 'S') === 'H12');
check('discard makes a void', id(E.decideDiscard(0, H('S11 S14 D9 H9 H10 H12'), 'S', pub).action) === 'D9');
check('keeps a lone ace', id(E.decideDiscard(0, H('S11 S14 D14 H9 H10 S12'), 'S', pub).action) !== 'D14');
check('makers draw trump', id(E.decideLead(0, H('S14 S13 S12 D12 C13'), 'S', { ...pub, makers: 0, maker: 0 }).action)[0] === 'S');
check('defenders lead an ace', id(E.decideLead(0, H('S9 S10 D14 H9 C10'), 'S', pub).action) === 'D14');
check('no lone hand on small trump', E.decideAlone(0, H('S9 S10 S12 S13 H9'), 'S', pub).action === 'pass');
check('lone hand with the top trump', E.decideAlone(0, H('S11 C11 S14 S13 H14'), 'S', pub).action === 'alone');
const thin = H('S14 S13 S12 H9 D10');
check('orders to partner', E.decideBid1(0, thin, C('S11'), { ...pub, dealer: 2 }).action === 'order');
check('does not hand an opponent the right bower', E.decideBid1(0, thin, C('S11'), { ...pub, dealer: 1 }).action === 'pass');
check('dealer counts the turn-up', E.decideBid1(0, H('S14 S13 D14 H9 C9'), C('S11'), { ...pub, dealer: 0 }).action === 'order');

/* ---------------- memory by level ---------------- */
{
  const t = 'S';
  check('Easy and Medium remember nothing', ['S11', 'H14', 'H13'].every(c => !E.remembers(1, C(c), t) && !E.remembers(2, C(c), t)));
  check('Hard remembers bowers and aces only', ['S11', 'C11', 'H14'].every(c => E.remembers(3, C(c), t)) && !E.remembers(3, C('H13'), t));
  check('Expert remembers every face card, ace and trump', ['H11', 'H12', 'H13', 'H14', 'S9'].every(c => E.remembers(4, C(c), t)) && !E.remembers(4, C('H9'), t));
  // The ace of hearts is gone, so an Expert knows the king is good.
  const p = { ...pub, playedIds: new Set(['H14']) };
  check('a remembered ace makes the king a winner', E.isBoss(C('H13'), t, E.unseenCards(H('H13'), p)) && !E.isBoss(C('H13'), t, E.unseenCards(H('H13'), pub)));
}
/* The information handed to a computer player holds no hidden cards. */
{
  let same = true;
  for (let i = 0; i < 300; i++) {
    const g = E.createGame({ autoMode: true, level: 3 });
    const view = g.buildPublic(i % 4, 4);
    if ('hands' in view || 'deck' in view || 'buried' in view) same = false;
  }
  check('players are given no hidden cards', same);
}
/* Same deals both ways round: the better level must score more. */
function match(a, b, deals) {
  const proto = Object.getPrototypeOf(E.createGame({ autoMode: true })), run = proto.runAI;
  proto.runAI = function () {};
  const g = E.createGame({ autoMode: true });
  let net = 0;
  for (let i = 0; i < deals; i++) {
    const deck = E.shuffleDeck(E.makeDeck());
    for (const side of [0, 1]) {
      g.seatLevels = [0, 1, 2, 3].map(s => (s % 2 === side ? a : b));
      g.dealer = i % 4; g.scores = [0, 0]; g._shuffle = () => deck;
      g.startHand();
      let k = 0;
      while (!['handOver', 'gameOver', 'throwin'].includes(g.phase) && k++ < 80) g.step();
      net += g.scores[side] - g.scores[1 - side];
    }
  }
  proto.runAI = run;
  return net / deals / 2;
}
const m21 = match(2, 1, 3000), m32 = match(3, 2, 20000), m42 = match(4, 2, 600);
console.log(`points per hand: Medium over Easy ${m21.toFixed(3)}, Hard over Medium ${m32.toFixed(3)}, Expert over Medium ${m42.toFixed(3)}`);
check('Medium beats Easy', m21 > 0.2);
check('Hard beats Medium', m32 > 0);

/* ---------------- beginner help ---------------- */
/* Follow the help's advice for many hands. It must cover every legal card, say
 * nothing false about who can win, never look at hidden cards, and never be
 * marked down by the coach. */
function followHelp(nGames) {
  let shown = 0, hints = 0;
  const lines = new Set();
  for (let n = 0; n < nGames; n++) {
    const g = E.createGame({ humanSeat: 0, onEvent: e => { if (e.type === 'handOver') hints += e.data.hints.length; } });
    let guard = 0;
    while (g.phase !== 'gameOver' && guard++ < 5000) {
      const p = g.pendingHuman;
      if (!p) { if (g.phase === 'handOver' || g.phase === 'throwin') g.nextHand(); else g.runAI(); continue; }
      const h = g.explain(); shown++;
      const mine = g.hands[0], real = g.hands, text = JSON.stringify(h);
      check('help has a suggestion and a reason', h.suggest && h.reason && !/undefined|null of|NaN/.test(h.suggest + h.reason + (h.note || '')), h);
      // Swap the other players' cards: the advice must not change.
      g.hands = real.map((x, i) => (i === 0 ? x : x.slice().reverse().map(() => ({ s: 'S', r: 9 }))));
      check('help does not depend on hidden cards', JSON.stringify(g.explain()) === text);
      g.hands = real;
      h.options.forEach(o => lines.add(o.why.replace(/[\dJQKA]+[♠♥♦♣]/g, 'X')));
      if (p.type === 'bid1') g.humanBid(h.suggest === 'Pass' ? 'pass' : 'order');
      else if (p.type === 'bid2') g.humanName(h.suggest === 'Pass' ? null : E.SUITS.find(s => h.suggest.endsWith(E.SUIT_NAME[s])));
      else if (p.type === 'alone') g.humanAlone(h.suggest === 'Play alone' ? 'alone' : 'pass');
      else {
        const pick = mine.find(c => h.suggest.endsWith(E.cardName(c)));
        const led = p.type === 'play' && g.trickPlays.length ? E.effSuit(g.trickPlays[0].card, g.trump) : null;
        const legal = p.type === 'play' ? E.legalCards(mine, led, g.trump) : mine;
        const listed = h.options.flatMap(o => o.cards).map(id).concat(id(pick)).sort().join();
        check('help covers each legal card once', listed === legal.map(id).sort().join(), [listed, h]);
        if (led) {
          const best = E.currentBest(g.trickPlays, g.trump), ls = suitOf(g.trickPlays[0].card, g.trump);
          for (const o of h.options) for (const c of o.cards) {
            const wins = power(c, ls, g.trump) > power(best.card, ls, g.trump);
            if (/Can't/.test(o.why)) check('"can\'t win" is true', !wins, o);
            if (/beats the|Beats the|Takes the trick|Trumps your/.test(o.why)) check('"beats" is true', wins, o);
          }
        }
        if (p.type === 'play') g.humanPlay(id(pick)); else g.humanDiscard(id(pick));
      }
    }
  }
  check('the coach never faults the help', hints === 0, hints);
  return { shown, lines };
}
const help = followHelp(400);
console.log(`beginner help: ${help.shown} decisions explained, ${help.lines.size} different explanations`);
if (process.argv.includes('--lines')) console.log([...help.lines].sort().join('\n'));

/* ---------------- tutor ---------------- */
/* A player with one known bad habit: the tutor must name it, and must find
 * nothing wrong with standard play. */
{
  const T = require('./tutor.js');
  const student = (hands, habit) => {
    const rec = T.blank();
    let cur = [];
    const g = E.createGame({ humanSeat: 0, onEvent: e => {
      if (e.type === 'deal') cur = [];
      if (e.type === 'handOver') { T.addHand(rec, cur); cur = []; }
    } });
    while (rec.total < hands) {
      const p = g.pendingHuman;
      if (!p) { if (g.phase === 'gameOver') g.newGame(); else if (g.phase === 'handOver' || g.phase === 'throwin') g.nextHand(); else g.runAI(); continue; }
      const v = T.look(g), h = g.hands[0], pub = g.buildPublic(0, 4);
      let c;
      if (p.type === 'bid1') c = E.decideBid1(0, h, g.upCard, pub).action;
      else if (p.type === 'bid2') c = E.decideBid2(0, h, g.upCard, pub).suit;
      else if (p.type === 'alone') c = E.decideAlone(0, g._makerHand(), g.trump, pub).action;
      else if (p.type === 'discard') c = id(E.decideDiscard(0, h, g.trump, pub).action);
      else {
        const led = g.trickPlays.length ? E.effSuit(g.trickPlays[0].card, g.trump) : null;
        c = id((led ? E.decideFollow(0, h, g.trump, led, g.trickPlays, pub) : E.decideLead(0, h, g.trump, pub)).action);
      }
      const mine = habit && habit(p.type, g, h);
      if (mine) c = mine;
      if (!(p.type === 'play' && h.length === 1)) cur.push(T.judge(v, c, 250));
      if (p.type === 'bid1') g.humanBid(c); else if (p.type === 'bid2') g.humanName(c); else if (p.type === 'alone') g.humanAlone(c);
      else if (p.type === 'discard') g.humanDiscard(c); else g.humanPlay(c);
    }
    return T.report(rec);
  };
  check('tutor finds no habits in standard play', student(60).habits.length === 0);
  const bold = student(60, (t, g, h) => (t === 'bid1' && E.trumpCards(h, g.upCard.s).length >= 2 ? 'order' : null));
  check('tutor spots a player who calls on anything', bold.bidding.style === 'aggressive' && bold.habits.some(h => h.key === 'overcall'), bold.bidding);
  const alone = student(80, t => (t === 'alone' ? 'alone' : null));
  check('tutor spots a player who always goes alone', alone.habits.some(h => h.key === 'boldloner'), alone.loner);
  const lead = student(80, (t, g, h) => {
    const mine = E.trumpCards(h, g.trump);
    return t === 'play' && !g.trickPlays.length && g.makers === 1 && mine.length ? id(mine[0]) : null;
  });
  check('tutor spots leading trump on defense', lead.habits.some(h => h.key === 'leadtrump'), lead.habits);
  check('no report before 20 hands', !T.ready({ ...T.blank(), total: 19 }) && T.due({ ...T.blank(), total: 20 }));
}

/* ---------------- run ---------------- */
console.log('computer players:', simulate(1500, false));
console.log('random human:    ', simulate(500, true));
console.log('mixed levels:    ', simulate(12, true, [2, 1, 4, 3]));
console.log('all Easy:        ', simulate(300, false, [1, 1, 1, 1]));
console.log(failures ? `\n${failures} FAILURES` : `\nALL ${checks} CHECKS PASSED`);
process.exit(failures ? 1 : 0);
