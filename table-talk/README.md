# Table Talk

A deck of 52 questions for the family table. Deal a card, somebody answers, and you keep their voice. Next year, ask the same card again and play the answers in order.

It has no accounts, no server and no upkeep. Recordings stay in the browser on the device that made them.

## Using it

1. **Set a place** for each person. Add a birthday and their age goes on every recording.
2. **Record the room** for 30 seconds before you start.
3. **Deal, record, keep.** The screen goes nearly black while it's recording so nobody performs for it.
4. **Save a copy** from the Voices page. You get a zip of ordinary WAV files and a page, `Listen.html`, that plays them with no app and no internet.

Step 4 matters. Browsers do clear out old data, and this app can't stop them. Unzip the copy once to check it, then keep it in more than one place.

Low cards suit small children, six to ten ask for a story, face cards are for people with more years behind them, and aces are for everyone, every year.

## Rewriting the questions (your first bit of code)

Open [`deck.js`](deck.js). Each line is one card:

```js
"7S":  "What is the earliest thing you can remember?",
```

Change the words between the second pair of quotes and save. The top of the file explains the rest. If the page goes blank afterwards, the cause is nearly always a missing quote or a missing comma at the end of a line.

You can also reword cards inside the app, on the Deck page. Those changes live in that browser only; `deck.js` changes them for everyone.

## Putting it on a phone

Recording needs a secure (`https`) address. GitHub Pages gives you one for free:

1. In this repository on github.com, go to **Settings → Pages**.
2. Under **Build and deployment**, choose **Deploy from a branch**, pick the branch that holds this folder, and save.
3. After a minute, open `https://<your-username>.github.io/Poker/table-talk/` on the phone, then **Share → Add to Home Screen**.

Anyone with the address can open the page and see the questions. Nobody can see or hear your recordings, because they never leave the phone. After the first visit it opens without a signal.

On a computer you can double-click `index.html` and use Chrome.

## Working with a real recorder

- The app records 24-bit mono WAV at the device's own sample rate, with the phone's echo cancelling, noise reduction and automatic level switched off.
- With auto level off, phones record quietly. Saved copies get one fixed gain per take, peaking at -3 dBFS. The amount is written in the file's coding history, so it can be undone.
- Each file carries Broadcast Wave (`bext`) and iXML metadata: speaker, age, question, date, and time of day as the timestamp. The card is the scene.
- **Bring in a recording** accepts files from a field recorder. It reads the recorder's own date and never alters the file.

## What each file does

| File | Job |
| --- | --- |
| `deck.js` | The questions. The one to edit. |
| `index.html` | What's on the page |
| `style.css` | How it looks |
| `app.js` | What happens when you tap something |
| `sound.js` | The microphone, and writing WAV files |
| `keep.js` | Storage, saved copies, and `Listen.html` |
| `sw.js` | Lets it open with no signal |

Never put recordings in this repository: it's public. The `.gitignore` here blocks sound files and zips as a safety net.
