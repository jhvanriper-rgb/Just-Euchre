# Euchre

A four-player Euchre game that runs in a web browser. You play South with a computer partner (North) against West and East. First side to 10 points wins.

## Play

Download `euchre.html` and `engine.js` into the same folder and open `euchre.html`. Nothing to install.

## Rules

The game follows the [Bicycle rules for Euchre](https://bicyclecards.com/rules/euchre).

- 24 cards, 9 through ace, five to each player, one turned up.
- The jack of trump (right bower) is the highest card. The other jack of the same color (left bower) is second and counts as trump.
- Round one: order up the turn-up or pass. If it is ordered up, the dealer must take it and discard one card face down.
- Round two: name any other suit or pass. If everyone passes again, the deal moves left.
- Only the player who made trump may go alone.
- You must follow suit if you can.

| Result | Points |
| --- | --- |
| Makers take 3 or 4 tricks | 1 |
| Makers take all 5 | 2 |
| Lone player takes 3 or 4 | 1 |
| Lone player takes all 5 | 4 |
| Makers or lone player take fewer than 3 (euchred) | 2 to the defenders |

## Skill levels

Set one level for all three computer players or a different one for each.

| Level | How it plays |
| --- | --- |
| Easy | Knows the rules but bids loosely and often plays the wrong card. |
| Medium | Best standard play for its hand and the trick on the table. Remembers no earlier cards. |
| Hard | Medium, plus it remembers the bowers and aces that have been played. |
| Expert | Remembers every face card, ace and trump played, and thinks the hand through before each play. |

The computer players never see hidden cards. Cards are shuffled with the browser's secure random generator.

The log does not list the cards played, so remembering them is up to you. After each hand, the coach points out plays you could improve.

## Tests

```
node test_engine.js
```

The tests play thousands of hands and check every deal, bid, play, trick and score against a separate copy of the rules.
