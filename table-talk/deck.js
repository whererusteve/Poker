/* THE DECK
   ========
   This is the only file you need to touch to change the questions.

   How to read it: every line below is one card.

     "7S": "What is the earliest thing you can remember?",
      |     |                                            |
      |     the words on the card, inside "quotes"       a comma ends the line
      |
      the card's name: its rank (A 2 3 ... 10 J Q K), then its suit (H C S D)

   To rewrite a card, change the words between the second pair of quotes and save.
   Leave the card's name alone: recordings remember which card they answered by
   that name, and it's how next year's answer finds this year's.
   To use a quotation mark inside a question, write \" instead of ".

   The words are a first draft, written to be replaced. */

const SUITS = {
  H: { name: "Hearts",   about: "The people we love" },
  C: { name: "Clubs",    about: "Outside" },
  S: { name: "Spades",   about: "Digging things up" },
  D: { name: "Diamonds", about: "Worth keeping, worth wanting" },
};

/* A card's rank says who it suits. Aces are for everyone, every year. */
const LEVELS = {
  all:    { name: "Any card",    ranks: "A 2 3 4 5 6 7 8 9 10 J Q K" },
  little: { name: "Little ones", ranks: "A 2 3 4 5" },
  story:  { name: "Stories",     ranks: "6 7 8 9 10" },
  face:   { name: "Face cards",  ranks: "J Q K" },
};

const DECK = {
  /* Hearts: the people we love */
  "AH":  "Say your name, how old you are, and three things you love right now.",
  "2H":  "Who makes you laugh the hardest? Do their laugh.",
  "3H":  "Who gives the best hugs? What makes them good?",
  "4H":  "What song gets sung around here? Sing a bit of it.",
  "5H":  "What is something kind somebody did for you this week?",
  "6H":  "Tell us about a time you were brave.",
  "7H":  "Tell us about a time someone in this family surprised you.",
  "8H":  "What do you do when a friend is sad?",
  "9H":  "Which rule in our house would you keep forever? Which one would you throw out?",
  "10H": "Describe the person on your left to someone who has never met them.",
  "JH":  "Who taught you something you still use? What was it?",
  "QH":  "When did you first feel like a grown-up?",
  "KH":  "What do you want the people at this table to know, in case you never get around to saying it?",

  /* Clubs: outside */
  "AC":  "Open a door and listen for ten seconds. What can you hear?",
  "2C":  "Make the sound of your favourite animal. Why that one?",
  "3C":  "What is the best stick, rock or shell you ever found?",
  "4C":  "Rain, snow, sun or wind: which one are you today?",
  "5C":  "If you were a tree, where would you grow?",
  "6C":  "Tell us about the coldest, wettest or muddiest you have ever been.",
  "7C":  "Take us to your favourite place outside. Start at the front door and tell us the way.",
  "8C":  "Tell us about an animal you met and still think about.",
  "9C":  "What can you do outside now that you couldn't do last year?",
  "10C": "Someone has never left the city. Where do you take them first?",
  "JC":  "Tell us about a time the weather, the water or the mountain was in charge.",
  "QC":  "What place has changed the most since you first knew it?",
  "KC":  "Which piece of land or water do you hope is just the same in a hundred years?",

  /* Spades: digging things up */
  "AS":  "What happened today? Start from when you woke up.",
  "2S":  "What did you eat today that was good? What wasn't?",
  "3S":  "What is the oldest thing you own?",
  "4S":  "What were you like as a baby? Tell us what you've been told.",
  "5S":  "What did you used to be scared of?",
  "6S":  "Tell us the story of a scar, a scrape or a broken bone.",
  "7S":  "What is the earliest thing you can remember?",
  "8S":  "What is something you got away with?",
  "9S":  "Describe a kitchen from when you were small. Who is in it?",
  "10S": "Tell us a family story you have heard more than once.",
  "JS":  "What was your first job? What did it pay?",
  "QS":  "Who is the oldest relative you remember? What did their voice sound like?",
  "KS":  "Which story about this family will be lost if nobody tells it now?",

  /* Diamonds: worth keeping, worth wanting */
  "AD":  "What do you hope you're doing one year from today?",
  "2D":  "You get one superpower until bedtime. Which one?",
  "3D":  "What would you put in a box to open in ten years?",
  "4D":  "You're in charge of dinner tomorrow. What are we having?",
  "5D":  "Make up a holiday. What do we do on it?",
  "6D":  "What are you getting better at?",
  "7D":  "What do you wonder about when you can't sleep?",
  "8D":  "What have you made that you're proud of?",
  "9D":  "What do grown-ups get wrong?",
  "10D": "Leave a message for yourself, ten years older.",
  "JD":  "What did you used to want that you don't want any more?",
  "QD":  "What are you still practising?",
  "KD":  "What would you like to be remembered for, by someone who hasn't been born yet?",
};
