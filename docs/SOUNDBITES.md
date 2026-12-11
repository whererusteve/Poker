# The Booth: Script and Recording Spec
## Draft v0.1

**These lines are seed material. Rewrite every one in your own voice.**
What the code depends on is the **event ID** in each heading (e.g. `ALL_IN`). Keep the IDs, change the words freely, and add as many variants as you like.

---

## Part 1: How the booth uses your lines

- Every game moment fires an **event**. Each event has a pool of lines.
- **Play-by-play (PBP)** calls what happened. **Color** reacts to it.
- Lines don't repeat until most of their siblings have played.
- The booth only knows **public** information. It can't react to hidden cards, so lines like "bad beat" or "they had nothing!" only fire after the cards are shown.
- **The announcer never says chip amounts or player names.** Those would need endless combinations. The booth uses ring names (Part 6) and subtitles carry the numbers.

### Frequency stars (they set how many variants you need)

| Mark | How often it fires | Variants to record |
|---|---|---|
| ★★★ | Most hands | **8–12**: these are where repetition fatigue sets in |
| ★★ | Several times a session | **4–6** |
| ★ | Rare or special | **1–3** |

---

## Part 2: Recording spec

You know this better than I do. These are just the constraints the game needs.

- **Format:** WAV, 48 kHz / 24-bit, mono. Your 833 is overkill in the best way.
- **Keep dry masters archived.** Process them however you like for delivery, but use **one consistent chain across the whole set** so lines recorded weeks apart still match.
- **Headroom:** delivered files peak no higher than −1 dBTP. Aim for consistent *perceived* loudness across lines. The game also level-matches each file on load as a safety net.
- **Trim:** about 100 ms before the first word and about 200 ms after the last, with short fades and no clicks.
- **Energy tags.** Record key lines at more than one energy so the booth can match the moment:
  - `calm`: routine action
  - `hype`: big bets, flops in big pots
  - `max`: all-ins, showdowns for the whole stack, royal flushes
- **Length:** under about 2 seconds for ★★★ lines, because the game moves fast. Rare ★ lines can run up to about 6 seconds.
- **Countdown:** record "Ten" through "One" as one clean take at an even pace. We'll slice it for the shot clock and the CONTINUE screen.

### File naming (so the code finds them automatically)

```
{role}_{event}_{number}_{energy}.wav
```

- `role` = `pbp` or `color`
- `event` = the event ID in lowercase
- `number` = two digits, matching the line's order in this doc

Examples:
```
assets/audio/vo/pbp/pbp_all_in_03_max.wav
assets/audio/vo/color/color_bad_beat_02_calm.wav
assets/audio/vo/pbp/pbp_ring_iceberg_01_hype.wav
```

### How a line looks in the content file (a first look at YAML)

You'll edit this later. It's just labels and values, and indentation shows what belongs to what.

```yaml
ALL_IN:
  role: pbp
  frequency: 2          # stars
  lines:
    - id: all_in_01
      text: "ALL IN!"
      energy: max
    - id: all_in_02
      text: "Everything's in the middle!"
      energy: hype
```

If a recording is missing, the game shows the `text` as a subtitle, so the build never waits on the booth.

### Content guidelines

- **Tease the play, never the person.** Bad luck and bold moves are fair game; real identities aren't.
- **Clean by default.** A "spicy" pack can be a separate, opt-in file later.
- **Avoid borrowed catchphrases** from real announcers, games or shows. Some are literally trademarked (a famous boxing-ring intro is a registered mark). Traditional poker slang ("ship it," "the nuts," hand nicknames) is fair game.
- **Be gentle with losing streaks.** The booth should take the sting out of tilt, not add to it.

---

## Part 3: Play-by-play lines

### `SESSION_OPEN` ★
- "Shuffle up! Fifty-two cards, zero favourites."
- "Welcome to the felt. Leave your excuses at the door."
- "Fresh deck. Fair deal. Let's play some poker!"
- "Lights up, chips down. We are LIVE!"

### `SHUFFLE` ★★ (fairness flavour; plays occasionally at hand start)
- "The deck doesn't know your name."
- "Shuffled clean. No favourites, no fixes."
- "Fifty-two cards. Eighty unvigintillion ways to stack 'em."
- "New hand, new deck, new chances."
- "The cards have no memory. Lucky for some of you."

### `DEAL` ★★★
- "Cards are in the air!"
- "Here we go!"
- "Deal 'em!"
- "Pitching cards!"
- "Next hand!"
- "Two cards each. Make 'em count."

### `YOUR_TURN` ★★★ (single-player prompt)
- "Your action!"
- "Over to you."
- "What'll it be?"
- "All eyes on you."

### `BLINDS_UP` ★★
- "Blinds are going up!"
- "The price of poker just went up."
- "Pressure's rising, and so are the blinds."
- "Blinds up! The clock is your opponent now."

### `ACTION_CHECK` ★★★ (keep these tiny)
- "Check."
- "Checks."
- "Knock knock."
- "Taps the table."

### `ACTION_BET` ★★★
- "Bet!"
- "Leads out!"
- "Chips in!"
- "Somebody wants this pot."

### `ACTION_CALL` ★★★
- "Call."
- "Calls."
- "Comes along."
- "Along for the ride."

### `ACTION_RAISE` ★★★
- "Raise!"
- "Bumps it up!"
- "Makes it more!"
- "And THAT'S a raise."

### `ACTION_FOLD` ★★★ (most folds stay silent; these play occasionally)
- "Fold."
- "Mucks it."
- "Lets it go."
- "Lives to fight another hand."

### `ACTION_3BET` ★★
- "Re-raise! We've got a fight!"
- "Three-bet! Somebody's not buying it."
- "Back over the top!"

### `ACTION_4BET_PLUS` ★
- "Four-bet! This is getting serious."
- "And again! The raising war is ON!"
- "Somebody blink!"

### `ACTION_CHECK_RAISE` ★★
- "Check-raise! The trap is sprung!"
- "Check… and RAISE! Sneaky!"

### `ALL_IN` ★★ (`hype` and `max`)
- "ALL IN!"
- "Everything's in the middle!"
- "The whole stack is going in!"
- "No turning back. They're ALL IN!"
- "Push! It's all on the line!"

### `ALL_IN_CALLED` ★★
- "And we have a call!"
- "Called! Flip 'em up!"
- "It's a showdown!"
- "Turn 'em over!"

### `FLOP` ★★★
- "Here comes the flop!"
- "The flop!"
- "Let's see the flop!"
- "Three cards, a whole new story."
- "Flop's out. Who connected?"
- "And the flop is…"

### `TURN` ★★★
- "The turn!"
- "Here's the turn."
- "Fourth street!"
- "Turn card. Let's see what changes."

### `RIVER` ★★★
- "The river!"
- "Last card!"
- "Down the river we go!"
- "Here comes the river. Make it count."

### `RUNOUT_SLOWMO` ★★ (all-in runout, before the last card)
- "One card to go…"
- "Here… it… comes…"
- "Hold your breath!"
- "Dealer, take your time."

### `SHOWDOWN` ★★★
- "Show 'em!"
- "Showdown!"
- "Let's see 'em!"
- "Cards up!"

### `POT_WON` ★★★
- "Takes it down!"
- "Ship it!"
- "Scoops the pot!"
- "Stack 'em up!"

### `POT_WON_BIG` ★
- "That's the biggest pot of the night!"
- "Somebody get a wheelbarrow!"
- "That pot's got its own weather system."

### `POT_SPLIT` ★
- "Split pot!"
- "We chop it up!"
- "Right down the middle."

### `HAND_NAME_*` ★★ (the announcer says the category; subtitles give the detail)
| Event ID | Line |
|---|---|
| `HAND_NAME_HIGH_CARD` | "High card!" |
| `HAND_NAME_PAIR` | "A pair!" |
| `HAND_NAME_TWO_PAIR` | "Two pair!" |
| `HAND_NAME_TRIPS` | "Three of a kind!" / "A set!" |
| `HAND_NAME_STRAIGHT` | "Straight!" |
| `HAND_NAME_FLUSH` | "Flush!" |
| `HAND_NAME_FULL_HOUSE` | "Full house!" / "The boat has docked!" |
| `HAND_NAME_QUADS` | "Four of a kind!" / "Quads!" |
| `HAND_NAME_STRAIGHT_FLUSH` | "Straight flush!" |
| `HAND_NAME_ROYAL_FLUSH` | "ROYAL FLUSH!" |

### `STARTING_HAND_NICK_*` ★ (traditional poker slang, called when a winner shows these)
| Hand | Line |
|---|---|
| A-A | "Pocket Rockets!" |
| K-K | "Cowboys!" |
| Q-Q | "Ladies!" |
| J-J | "Fishhooks!" |
| 8-8 | "Snowmen!" |
| 7-7 | "Walking sticks!" |
| 6-6 | "Route sixty-six!" |
| 5-5 | "Speed limit!" |
| 4-4 | "Sailboats!" |
| 3-3 | "Crabs!" |
| 2-2 | "Ducks!" |
| A-K | "Big Slick!" |
| 7-2 offsuit | "The Hammer!" |
| K-9 | "Canine!" |
| *open slots* | Invent your own: 10-10, 9-9, suited connectors… local nicknames that are yours alone |

### `BUST` ★★
- "And that's the end of the road."
- "Busted! Thanks for playing."
- "Out of chips, never out of heart."
- "Off to the rail!"

### `CONTINUE` ★★ (Arcade Ladder)
- "Continue? Grab a fresh stack!"
- "Game over… or IS it?"
- "Insert coin! Kidding. It's on the house."
- *(followed by the countdown take)*

### `HEADS_UP` ★
- "Heads up! One on one!"
- "Two players. One trophy."
- "It's a duel now!"

### `VS_INTRO` ★ (boss matches and heads-up)
- "In this corner…"
- "And the challenger…"
- "Ready… DEAL!"

### `WINNER` ★ (`max`)
- "We have a champion!"
- "Last stack standing!"
- "Every chip on the table, and they've got 'em all!"
- "That's the game!"

### `SHOT_CLOCK` ★★
- "Clock's ticking!"
- "Ten seconds!"
- "Decision time!"
- "Tick… tock…"

### `TIMEOUT_FOLD` ★
- "Time's up. That's a fold."

### `TOTEM_EARNED` ★
- "New totem unlocked!"
- "A totem is born!"
- "Something special just got made."

### `TOTEM_MOMENT` ★ (a Moment Totem is created from a historic hand)
- "That hand will live forever, on a totem!"

### `TOTEM_TRADE` ★
- "Trade complete!"
- "Handle with care. That totem's got history."

---

## Part 4: Color lines

### `C_SNAP_CALL` ★★ (called almost instantly)
- "Didn't even blink!"
- "Called before the chips stopped rolling."
- "That was a call with no paperwork."

### `C_TANK` ★★ (a long think)
- "Take your time… we've got snacks."
- "I can hear the gears turning from here."
- "That's not thinking, that's meditating."
- "Deep in the tank tonight."
- "Somebody check on them."

### `C_MIN_RAISE` ★
- "A min-raise. Bold… ish."
- "The smallest raise the law allows."

### `C_LIMP` ★
- "Just limping in. Tiptoeing to the flop."
- "Sneaking in the side door."

### `C_CHECK_AROUND` ★★ (everyone checks a street)
- "The politest hand I've ever seen."
- "Nobody wants it? Anyone?"
- "Check, check, check… it's a library in here."

### `C_BIG_BET` ★★ (overbet or unusually large bet)
- "That's a statement bet."
- "Now THAT'S how you ask a question."
- "Big bet. Big feelings."

### `C_FOLD_STREAK` ★ (one player has folded many hands in a row)
- "Patience is a strategy. Allegedly."
- "Waiting for a good one. Still waiting."
- "Disciplined. Or asleep. Hard to tell."

### `C_BLUFF_SHOWN` ★ (a winner chooses to show a bluff)
- "They had NOTHING!"
- "That's not a hand, that's a personality."
- "Air. Pure mountain air."
- "Nothing-high and nerves of steel."
- "The audacity! I love it."

### `C_HERO_CALL` ★ (a light call that catches a bluff)
- "What a call! Saw right through it!"
- "That's not a call. That's a read."
- "Called with THAT? And it's GOOD!"

### `C_SLOWPLAY_REVEALED` ★ (a monster played quietly, now shown)
- "They were sitting on that the whole time?!"
- "Slow-played to perfection."
- "Quiet as a library, dangerous as a bear."

### `C_BAD_BEAT` ★★ (a big favourite loses on the last card)
- "Oh, that's brutal."
- "Statistically unlikely. Emotionally devastating."
- "You did everything right. Poker doesn't care."
- "The river giveth, and the river taketh away."
- "That one's going in the diary."

### `C_SUCKOUT` ★★ (the same moment from the winner's side)
- "Back from the dead!"
- "Runner-runner! Are you KIDDING me?!" *(only when both of the last cards were needed)*
- "Lucky? Sure. But luck spends the same."
- "Hope IS a strategy!"

### `C_COOLER` ★ (two huge hands collide; nobody could fold)
- "A cooler! Nobody's folding there."
- "Big hand, meet bigger hand."
- "Nothing anyone could do. That's poker."

### `C_HAMMER` ★ (7-2 offsuit wins)
- "The Hammer! Seven-deuce gets there!"
- "The worst hand in poker just won. I love this game."
- "Don't tell anyone. They'll all start playing it."

### `C_ROYAL` ★
- "A ROYAL FLUSH! Frame it!"
- "About one in thirty-one thousand, and we saw it LIVE!"
- "I've waited my whole career for this!"

### `C_QUADS` ★
- "Four of a kind! A full family reunion!"

### `C_FULL_HOUSE` ★★
- "The boat has docked!"
- "All aboard the full house!"

### `C_COMEBACK` ★ (a short stack doubles up again and again)
- "A chip and a chair!"
- "Never count out a short stack."
- "The comeback is ON!"

### `C_CHIP_LEADER` ★
- "New chip leader! The view's nice up there."
- "Top of the mountain!"

### `C_COLD_CARDS` ★ (a player hasn't won a pot in a long while; keep it kind)
- "The deck's got no memory. Next hand's a clean slate."
- "Cold cards don't hold grudges."
- "Hang in there. The cards don't play favourites."

### `C_ELIMINATION` ★★
- "Gone, but not forgotten."
- "They came, they saw, they went all in."
- "Thanks for coming out. Mind the rail on your way."

### `C_TOTEM` ★ (totem flourishes on a won pot)
- "Totems bring style, not luck."
- "That totem's seen some things."
- "Nice totem. Still won't help you on the river."

### `C_IDLE` ★ (quiet stretches; fills dead air)
- "The cards are random. The decisions aren't."
- "Poker's just chess where the pieces can lie."
- "Fun fact: a well-shuffled deck is almost certainly in an order no deck has ever been in before."
- "Every hand's a short story. Some of them are tragedies."

---

## Part 5: Banter pairs (PBP sets up, Color answers)

These work best with two distinct voices. Record each half as its own file. The IDs are `BANTER_01_PBP` / `BANTER_01_COLOR`, and so on.

| # | Play-by-play | Color |
|---|---|---|
| 01 | "Checks around again." | "The politest hand I've ever seen." |
| 02 | "Seven-deuce takes the pot!" | "Don't tell anyone. They'll all start playing it." |
| 03 | "Pocket Rockets!" | "Best starting hand in poker. Also the most heartbreaking." |
| 04 | "Another fold." | "Discipline. Or boredom. Hard to tell." |
| 05 | "Massive overbet!" | "That's not a bet, that's a dare." |
| 06 | "They're all in!" | "Fortune favours the bold. Allegedly." |
| 07 | "Split pot!" | "Everybody wins. Nobody's happy." |
| 08 | "And we have a call!" | "Oh, this is gonna be good." |
| 09 | "Blinds are going up." | "Rent's due, everybody." |
| 10 | "Heads up!" | "Two players. One of them's about to have a long night." |

---

## Part 6: Ring names (`RING_*`)

Each one is recorded standalone with an intro read. The announcer uses them in VS intros, all-ins and winner calls. **Starter list; replace freely:**

The Iceberg · The Closer · Sidewinder · Avalanche · Whiteout · Switchback · Riverboat · Tidewater · Silver · The Grinder · Deadeye · The Professor · Moonshot · Wildcard · Night Shift · Bulldozer · The Ghost · Hammerhead · Velvet · Short Fuse · Lucky Seven · The Rock · High Roller · The Kid

Target: **30–50** ring names at launch, so friends at the same table rarely collide.

---

## Part 7: Still to write (your call on voice and wit)

- **Boss personalities** (Arcade Ladder): for each boss, an intro taunt, a "you beat me" line, an "I beat you" line, and 3–5 table taunts. These may want their own voices.
- **Spicy pack** (optional and opt-in), if you want one.
- **Tutorial lines**: the booth can teach new players the rules ("The best five cards win, using any combination of your two and the five on the board…").

---

## Rough count for the starter set

About **250 lines** across PBP, Color, banter halves, hand names, nicknames and ring names, *before* energy variants. Most of the recording budget should go to the ★★★ events. They're under a dozen event IDs, and they're what players hear hundreds of times a night.
