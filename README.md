# Just Euchre

A four-player Euchre game that runs in a web browser. You play South with a computer partner (North) against West and East. First side to 10 points wins.

![Just Euchre in play](screenshot.png)

## Install

You need a current web browser (Chrome, Edge, Firefox or Safari). There is nothing else to install, and the game works offline.

1. On this page, click the green **Code** button, then **Download ZIP**.
2. Extract the ZIP file. Don't run the game from inside the ZIP.
3. Open the extracted `Just-Euchre-main` folder and double-click `euchre.html`.

If it opens in a text editor, right-click `euchre.html`, choose **Open With**, and pick your browser.

Or, with Git:

```
git clone https://github.com/jhvanriper-rgb/Just-Euchre.git
```

Then open `euchre.html` in the `Just-Euchre` folder.

Keep `euchre.html`, `engine.js` and `tutor.js` in the same folder. The game won't start without `engine.js`, and the tutor needs `tutor.js`.

### Update

Download the ZIP again and replace the old folder, or run `git pull` in the `Just-Euchre` folder. Replace all the files together, because the page and the engine have to match.

### Uninstall

Delete the folder.

## Rules

The game follows the [Bicycle rules for Euchre](https://bicyclecards.com/rules/euchre).

- 24 cards, 9 through ace, five to each player, one turned up.
- The jack of trump (right bower) is the highest card. The other jack of the same color (left bower) is second and counts as trump.
- Round one: order up the turn-up or pass. If it is ordered up, the dealer must take it and discard one card face down.
- Round two: name any other suit or pass. If everyone passes again, the deal moves left.
- **Stick the dealer** (optional, off to start): the dealer can't pass in round two and must name trump. It takes effect on the next deal.
- Only the player who made trump may go alone.
- You must follow suit if you can.

| Result | Points |
| --- | --- |
| Makers take 3 or 4 tricks | 1 |
| Makers take all 5 | 2 |
| Lone player takes 3 or 4 | 1 |
| Lone player takes all 5 | 4 |
| Makers or lone player take fewer than 3 (euchred) | 2 to the defenders |

## At the table

- **Trump first:** your trump cards sort to the left side of your hand, right bower first, then left bower, then ace on down.
- **Who made trump:** a badge with the trump suit marks that player for the rest of the hand. It reads **ORDERED** (round one) or **CALLED** (round two). Small screens show only the suit.
- **Replay hand:** when a hand ends, or is thrown in, you can deal it again with the same cards and dealer. The score goes back to what it was before that hand. The computer players may not bid or play the same way again.

- **Speed:** Slow, Normal or Fast.
- **Saved game:** reload or close the tab and you pick up where you left off.
- **Record:** games won and lost, euchres and lone hands, by skill level. Replayed hands aren't counted, and a game counts the first time it ends.

## Skill levels

Set one level for all three computer players or a different one for each.

| Level | How it plays |
| --- | --- |
| Easy | Knows the rules but bids loosely and often plays the wrong card. |
| Medium | Best standard play for its hand and the trick on the table. Remembers no earlier cards. |
| Hard | Medium, plus it remembers the bowers and aces that have been played. |
| Expert | Remembers every face card, ace and trump played and who is out of each suit, and thinks the hand through before each bid and play. |

## Beginner help

Turn on **Beginner help** in the side panel. On each turn it suggests a play, then goes through your other choices and says why each one is fine or weaker. It covers bidding, going alone, discarding and every card you can play. It uses only your hand and cards already seen.

## Tutor

The tutor watches how you play and gives you a report after 20 hands, then a new one every 15. It covers:

- **Your style:** aggressive, cautious or balanced, compared with what Expert would call on the same cards
- **Mistakes you repeat:** how often, what they cost, how to fix them, and your latest example
- **What you do well,** and whether you're improving

It judges your decisions, not your results, so bad cards don't count against you. The record stays in your browser, and you can erase it. Hands played with Beginner help on aren't counted, and neither are replayed hands.

## Fair play

The computer players never see hidden cards. Cards are shuffled with the browser's secure random generator.

The log does not list the cards played, so remembering them is up to you. After each hand, the coach points out plays you could improve.

## Tests

You only need this if you change the code. It requires [Node.js](https://nodejs.org).

```
node test_engine.js
```

The tests play thousands of hands and check every deal, bid, play, trick and score against a separate copy of the rules.
