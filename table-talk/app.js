/* TABLE TALK
   ==========
   This file is the go-between. It draws what you see, listens for taps, and asks
   Sound and Keep to do the heavy lifting. Read it top to bottom: state first,
   then drawing, then the table, the recorder, the voices and the deck. */

{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const RANKS = { A: "Ace", J: "Jack", Q: "Queen", K: "King" };
const suitOf = c => c.slice(-1), rankOf = c => c.slice(0, -1);
const cardName = c => c === "ROOM" ? "Room tone" : `${RANKS[rankOf(c)] || rankOf(c)} of ${SUITS[suitOf(c)].name}`;
const isRed = c => /[HD]$/.test(c);
const pip = (c, cls = "") => `<svg class="${cls}" aria-hidden="true"><use href="#s-${suitOf(c)}"/></svg>`;
const ICON = {
  play: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 2.500v15l12.500-7.500z"/></svg>',
  pause: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 3h4v14H4zM12 3h4v14h-4z"/></svg>',
};

/* ---------- State ---------- */

/* `state` is everything small: who's at the table, which card is showing.
   `takes` is one entry per recording (its details; the sound itself is kept
   separately, because it's big). */
let state = { people: [], who: null, card: null, left: [], past: [], level: "all", words: {}, room: "Our house" };
let takes = [], shelfWorks = true, show = "all";

const save = () => Keep.put("kv", "state", state).catch(() => {});
const words = c => c === "ROOM" ? "The sound of the room" : state.words[c] || DECK[c];
const person = id => state.people.find(p => p.id === id);
const uid = () => Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);

/* ---------- Ages and dates ---------- */

function ageOn(born, when) {
  if (!born) return "";
  const [y, m, d] = born.split("-").map(Number), w = new Date(when);
  let months = (w.getFullYear() - y) * 12 + w.getMonth() + 1 - m - (w.getDate() < d ? 1 : 0);
  if (months < 0) return "";
  return months < 24 ? `${months} month${months === 1 ? "" : "s"}` : String(Math.floor(months / 12));
}
const day = at => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const nameOf = t => t.kind === "room" ? "The room" : person(t.person)?.name || t.name || "Someone";
const ageOf = t => t.kind === "room" ? "" : ageOn(person(t.person)?.born, t.at) || t.age || "";
const whoLine = t => nameOf(t) + (ageOf(t) ? `, ${ageOf(t)}` : "");

/* ---------- Shuffling, honestly ---------- */

/* A fair shuffle: walk the deck from the bottom, swapping each card with one
   picked at random from those above it. The random number comes from the
   browser's cryptographic source, and `while` throws away the few values that
   would make some cards a hair likelier than others. */
function shuffle(cards) {
  const a = [...cards], roll = new Uint32Array(1);
  for (let i = a.length - 1; i > 0; i--) {
    const fair = 4294967296 - 4294967296 % (i + 1);
    do crypto.getRandomValues(roll); while (roll[0] >= fair);
    const j = roll[0] % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const inLevel = c => LEVELS[state.level].ranks.split(" ").includes(rankOf(c));

function deal() {
  if (!state.left.some(inLevel)) {                 // this part of the deck has run out: shuffle it back in
    const again = Object.keys(DECK).filter(c => inLevel(c) && c !== state.card);
    state.left = [...state.left, ...shuffle(again)];
  }
  const i = state.left.findIndex(inLevel);
  if (state.card) state.past = [...state.past, state.card].slice(-60);
  state.card = state.left.splice(i, 1)[0];
  save(); drawTable(true);
}
function layDown(c) {
  if (state.card && state.card !== c) state.past = [...state.past, state.card].slice(-60);
  state.left = state.left.filter(x => x !== c);
  state.card = c; save();
  location.hash = "table"; drawTable(true);
}

/* ---------- The table ---------- */

function drawSeats() {
  $("seats").innerHTML = state.people.map(p => {
    const on = p.id === state.who, age = ageOn(p.born, Date.now());
    return `<div class="seat${on ? " on" : ""}"><button role="radio" aria-checked="${on}" data-sit="${esc(p.id)}">${esc(p.name)}${age ? `<small>${esc(age)}</small>` : ""}</button>` +
      (on ? `<button class="ed" data-edit="${esc(p.id)}" aria-label="Change ${esc(p.name)}'s place">edit</button>` : "") + `</div>`;
  }).join("") + `<div class="seat add"><button data-add>${state.people.length ? "Set another place" : "Who's at the table?"}</button></div>`;
}

function drawTable(fresh) {
  drawSeats();
  const c = state.card, f = $("face");
  f.className = "face" + (c ? isRed(c) ? " is-red" : "" : " blank") + (fresh ? " dealt" : "");
  if (fresh) { f.style.animation = "none"; void f.offsetWidth; f.style.animation = ""; }
  if (!c) f.innerHTML = `<p class="q">Deal a card. Someone answers it. You keep their voice.</p>`;
  else {
    const mine = takes.filter(t => t.card === c && t.person === state.who), last = mine[mine.length - 1], q = words(c);
    const corner = k => `<div class="pip ${k}" aria-hidden="true">${rankOf(c)}${pip(c)}</div>`;
    f.innerHTML = corner("a") + corner("b") + `<p class="top">${esc(rankOf(c) === "A" ? "Everyone, every year" : SUITS[suitOf(c)].about)}</p>` +
      `<p class="q${q.length > 74 ? " long" : ""}" style="color:var(--ink)"><span class="defs" style="clip-path:inset(50%)">${cardName(c)}. </span>${esc(q)}</p>` +
      (last ? `<p class="foot">${esc(nameOf(last))} answered this on ${day(last.at)}. Listen after you've recorded, not before.</p>` : "");
  }
  $("roll").disabled = !c;
  $("deal").textContent = c ? "Deal another" : "Deal a card";
  $("back").disabled = !state.past.length;
  $("level").value = state.level;
}

$("level").innerHTML = Object.entries(LEVELS).map(([k, l]) => `<option value="${k}">${l.name}</option>`).join("");
$("level").onchange = e => { state.level = e.target.value; save(); };
$("deal").onclick = $("pile").onclick = deal;
$("back").onclick = () => {
  const c = state.past.pop();
  if (!c) return;
  if (state.card) state.left.unshift(state.card);
  state.card = c; save(); drawTable(true);
};
$("seats").onclick = e => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.sit) { state.who = b.dataset.sit; save(); drawTable(); $("seats").querySelector('[aria-checked="true"]').focus(); }
  else askPerson(b.dataset.edit);
};

/* The back of the card: a tree with a few made-up years in it. */
{
  let seed = 7;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const year = () => { let v = 0.4; return Array.from({ length: 120 }, () => (v = Math.max(0.06, Math.min(1, v + (rnd() - 0.5) * 0.7)))); };
  $("pile").innerHTML = `<svg viewBox="0 0 182 262" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect x="7" y="7" width="168" height="248" rx="7" fill="none" stroke="#fff" stroke-width="1.500"/><g transform="translate(16 56)">${
    Keep.rings(Array.from({ length: 7 }, year), 150).map(d => `<path d="${d}"/>`).join("")}</g></svg>`;
}

/* ---------- Setting a place ---------- */

function openForm(id, onDone) {                      // shows a dialog; onDone gets the button's value
  const d = $(id);
  d.returnValue = "cancel";
  d.onclose = () => onDone(d.returnValue);
  d.showModal();
}
function askPerson(id, then) {
  const p = person(id);
  $("person-title").textContent = p ? `${p.name}'s place` : "Set a place";
  $("person-name").value = p?.name || ""; $("person-born").value = p?.born || "";
  $("person-remove").hidden = !p;
  openForm("d-person", how => {
    const name = $("person-name").value.trim(), born = $("person-born").value;
    if (how === "save" && name) {
      if (p) Object.assign(p, { name, born });
      else { const n = { id: uid(), name, born }; state.people.push(n); state.who = n.id; }
    } else if (how === "remove" && p) {              // their recordings stay, still under their name
      for (const t of takes) if (t.person === p.id) { t.name = p.name; t.age = ageOf(t); Keep.put("takes", t.id, t).catch(() => {}); }
      state.people = state.people.filter(x => x !== p);
      if (state.who === p.id) state.who = state.people[0]?.id || null;
    } else return;
    save(); drawTable(); drawVoices();
    if (how === "save") then?.();
  });
}

/* ---------- Recording ---------- */

let live = null;                                     // the take in progress, if there is one
const ROOM_SECONDS = 30;

function recScreen(mode, hint, buttons) {
  $("rec").className = "rec " + mode;
  $("hint").textContent = hint;
  $("recacts").innerHTML = buttons.map(([id, text, cls]) => `<button class="btn ${cls || "line"}" data-rec="${id}">${text}</button>`).join("");
}

async function roll(kind) {
  if (live) return;
  if (kind === "answer" && !person(state.who)) return askPerson(null, () => roll(kind));
  player.close(); hush();                            // nothing may sit on top of the Stop button
  const p = person(state.who), at = Date.now();
  const t = live = {
    id: uid(), kind, at, card: kind === "room" ? "ROOM" : state.card, asked: kind === "room" ? "Room tone" : words(state.card),
    person: kind === "room" ? null : p.id, name: kind === "room" ? "The room" : p.name, age: kind === "room" ? "" : ageOn(p.born, at),
    levels: [], samples: 0, peak: 0, n: 0, source: "mic",
  };
  $("slate").textContent = kind === "room" ? `Room tone. ${day(at)}` : `${whoLine(t)}. ${cardName(t.card)}. ${day(at)}`;
  $("recq").textContent = kind === "room" ? "Hold still. Let the room talk." : t.asked;
  $("clock").textContent = kind === "room" ? clock(ROOM_SECONDS) : "0:00";
  $("rec").hidden = false; document.body.style.overflow = "hidden";
  recScreen("asking", "Waiting for the microphone. Say yes if your browser asks.", [["cancel", "Never mind"]]);
  $("recq").focus();
  groove.clear(kind === "room" ? ROOM_SECONDS : 60);
  Keep.clear("parts").catch(() => {});
  let quiet = 0;
  try {
    const mic = await Sound.open((pcm, peak, count) => {
      if (live !== t || t.stopped) return;
      t.levels.push(peak); t.samples += count; t.peak = Math.max(t.peak, peak);
      /* Written to the shelf as it happens, about every second. If the phone dies
         mid-sentence, everything up to that second is still there. */
      t.hold.push(pcm);
      if (t.hold.length >= 12) flush(t);
      const s = t.samples / t.rate;
      groove.add(s, peak);
      $("clock").textContent = clock(kind === "room" ? Math.max(0, Math.ceil(ROOM_SECONDS - s)) : s);
      if (kind === "room") { if (s >= ROOM_SECONDS) stop(); return; }
      quiet = Sound.db(peak) < -48 ? quiet + 1 : 0;
      const say = peak > 0.98 ? "Too loud. Move the phone back a little." : quiet > 50 ? "Very quiet. Is the microphone covered?" : null;
      if (say) { $("hint").textContent = say; t.said = s; } else if (t.said && s - t.said > 3) { $("hint").textContent = "Put the phone down on the table and look at each other."; t.said = 0; }
    }, () => { if (live === t) stop("The phone took the microphone back, so the recording stopped there. Everything up to that point is safe."); });
    if (live !== t) return mic.close();              // they changed their mind while it was asking
    Object.assign(t, { rate: mic.rate, mic, hold: [], at: Date.now() });
  } catch (e) {
    if (live !== t) return;
    const no = e.name === "NotAllowedError" ? "The microphone is turned off for this page. Allow it in your browser's settings and try again. Inside the Claude app it isn't available, so open this page in Safari or Chrome."
      : e.name === "NotFoundError" ? "No microphone found on this device." : "This browser can't record here. Try Safari or Chrome.";
    return recScreen("blocked", `${no} You can also record in another app and bring the file in.`, [["cancel", "Back to the table"], ["import", "Bring in a recording"]]);
  }
  Keep.put("kv", "live", slim(t)).catch(() => {});
  navigator.wakeLock?.request("screen").then(l => live === t && !t.stopped ? t.lock = l : l.release()).catch(() => {});
  recScreen("rolling", kind === "room" ? "Nobody has to do anything." : "Put the phone down on the table and look at each other.", [["stop", kind === "room" ? "Stop early" : "Stop", "red"]]);
}

const slim = ({ mic, hold, lock, stopped, said, levels, parts, writing, ...t }) => t;   // the bits worth writing down
function flush(t) {
  const pcm = new Blob(t.hold.splice(0)), n = t.n++;
  t.parts = [...(t.parts || []), pcm];
  if (n % 5 === 0) Keep.put("kv", "live", { ...slim(t), shape: Sound.shape(t.levels) }).catch(() => {});
  t.writing = Promise.all([t.writing, pcm.arrayBuffer().then(b => Keep.put("parts", `${t.id}:${String(n).padStart(6, "0")}`, b))]).catch(() => {});
}

function stop(why) {
  const t = live;
  if (!t || t.stopped) return;
  t.stopped = true;
  t.mic.close(); t.lock?.release().catch(() => {});
  if (t.hold.length) flush(t);
  review(finish(t), why);
}
function finish(t) {
  return { ...slim(t), pcm: new Blob(t.parts || []), seconds: t.samples / t.rate, shape: Sound.shape(t.levels), gainDb: Sound.gainFor(t.peak, t.kind) };
}

let pending = null;                                  // stopped, not yet kept
function review(t, why) {
  if (!t.pcm.size) return leave();
  pending = t;
  $("rec").hidden = false; document.body.style.overflow = "hidden";
  $("clock").textContent = clock(t.seconds);
  groove.ring(t.shape);
  const silent = t.peak < 0.0005;
  recScreen("review", why || (silent ? "That came through silent. Check the microphone and try once more." : "Have a listen, or just keep it."),
    [["keep", "Keep it", "paper"], ["hear", "Listen"], ["drop", "Let it go"]]);
}
async function keepIt() {
  const t = pending;
  if (!t) return;
  $("recacts").querySelectorAll("button").forEach(b => b.disabled = true);
  const { pcm, n, samples, ...rest } = t;
  const kept = { ...rest, copied: 0 };
  try {
    await Keep.put("audio", t.id, pcm);
    await Keep.put("takes", t.id, kept);
  } catch {
    recScreen("review", "There isn't room to keep this. Save a copy of your recordings, delete a few here, then press Keep it again. Don't close this page yet.", [["keep", "Keep it", "paper"], ["export", "Save this one as a file"], ["drop", "Let it go"]]);
    return;
  }
  Keep.settle();
  takes.push(kept); sortTakes();
  const same = takes.filter(x => x.card === t.card && x.person === t.person);
  await wipeLive(); leave(); drawAll();
  if (same.length > 1 && t.kind === "answer") toast(`Kept. ${nameOf(t)} has answered this ${same.length} times.`, "Play them in order", () => player.play(same));
  else toast(`Kept: ${whoLine(t)}, ${clock(t.seconds)}.`, "Save a copy", () => saveCopy(true));
}
async function wipeLive() {
  await live?.writing;                               // let the last second land before sweeping up
  live = pending = null;
  await Keep.del("kv", "live").catch(() => {});
  await Keep.clear("parts").catch(() => {});
}
function leave() { player.close(); live = pending = null; $("rec").hidden = true; document.body.style.overflow = ""; $("roll").focus(); }

$("recacts").onclick = async e => {
  const b = e.target.closest("button"), what = b?.dataset.rec;
  if (what === "stop") stop();
  if (what === "keep") keepIt();
  if (what === "hear") {
    if (player.trial === pending && !player.audio.paused) { player.audio.pause(); b.textContent = "Listen"; }
    else { b.textContent = "Pause"; player.preview(pending, () => { b.textContent = "Listen"; }); }
  }
  if (what === "drop") {                             // ask twice: you can't re-record a five-year-old being five
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Sure? It can't come back"; return; }
    await wipeLive(); leave();
  }
  if (what === "cancel" || what === "import") { live = null; leave(); if (what === "import") $("f-audio").click(); }
  if (what === "export") pack([pending], false).catch(problem);
};
$("roll").onclick = () => roll("answer");
$("room").onclick = () => roll("room");
addEventListener("beforeunload", e => { if (live && live.mic && !live.stopped) e.preventDefault(); });

/* The groove: while you talk, your voice is drawn around the clock, one turn a
   minute, stepping outward each time, like a tree in a hurry. */
const groove = {
  clear(turn) {
    const c = $("groove"), px = c.clientWidth * devicePixelRatio;
    c.width = c.height = px; this.turn = turn; this.g = c.getContext("2d"); this.R = px / 2; this.last = null;
  },
  add(s, peak) {
    const { g, R } = this, loud = Math.max(0.03, Math.min(1, (Sound.db(peak) + 55) / 50));
    const turn = s / this.turn, r = R * Math.min(0.92, 0.6 + 0.08 * turn), a = turn * Math.PI * 2 - Math.PI / 2, from = this.last ?? a - 0.01;
    g.strokeStyle = "#b9b2a8"; g.lineWidth = R * 0.085 * loud + devicePixelRatio;
    g.beginPath(); g.arc(R, R, r, from, a + 0.004); g.stroke();
    this.last = a;
  },
  ring(shape) {
    this.clear(60);
    const size = this.R * 2;
    this.g.fillStyle = "#d9d5cf";
    this.g.save(); this.g.translate(-size * 0.125, -size * 0.125); this.g.scale(1.25, 1.25);
    for (const d of Keep.rings([shape], size)) this.g.fill(new Path2D(d), "evenodd");
    this.g.restore();
  },
};

/* ---------- Listening ---------- */

const infoFor = t => ({
  id: t.id, asked: t.asked || words(t.card), name: t.kind === "room" ? "" : nameOf(t), age: ageOf(t), scene: t.card, at: t.at, rate: t.rate, note: t.note, gainDb: t.gainDb,
  take: Math.max(1, takes.filter(x => x.card === t.card && x.person === t.person && x.at <= t.at).length),
});
async function fileFor(t) {                          // a playable file: ours is wrapped fresh, yours is untouched
  const sound = t.pcm || await Keep.get("audio", t.id);
  if (!sound) throw new Error("missing sound");
  return t.source === "mic" ? Sound.wav(sound, infoFor(t)) : sound;
}

const player = {
  list: [], i: 0, audio: new Audio(), trial: null, done: null,
  /* iPhones only let a page make sound straight from a tap, and fetching a
     recording takes a moment. Playing a blink of silence first keeps the door open. */
  wake() { if (!this.awake) { this.awake = true; this.audio.src = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA="; this.audio.play().catch(() => {}); } },
  async load(t) {
    const a = this.audio, turn = this.turn = {};
    a.pause();
    const file = await fileFor(t);
    if (turn !== this.turn) return;                  // something else was tapped meanwhile
    if (this.url) URL.revokeObjectURL(this.url);
    a.src = this.url = URL.createObjectURL(file);
    await a.play().catch(e => { if (e.name !== "AbortError") throw e; });
  },
  preview(t, done) {                                 // the take you've just made, before keeping it
    this.wake(); this.list = []; this.done = done;
    if (this.trial === t) return this.audio.play();
    this.trial = t; this.load(t).catch(done);
  },
  play(list, i = 0) {
    this.wake(); this.trial = this.done = null; this.list = list; this.i = i;
    const t = list[i];
    $("player").hidden = false; document.body.classList.add("playing");
    $("pwho").textContent = `${whoLine(t)}, ${day(t.at)}`;
    $("pask").textContent = t.kind === "room" ? "Room tone" : t.asked;
    $("pnext").hidden = i >= list.length - 1;
    this.load(t).catch(() => toast("That recording wouldn't play here."));
  },
  close() { this.turn = null; this.audio.pause(); this.trial = this.done = null; $("player").hidden = true; document.body.classList.remove("playing"); },
};
player.audio.onplay = player.audio.onpause = () => { const p = player.audio.paused; $("pp").innerHTML = p ? ICON.play : ICON.pause; $("pp").setAttribute("aria-label", p ? "Play" : "Pause"); };
player.audio.onended = () => player.audio.src !== player.url ? null : player.done ? player.done() : player.i < player.list.length - 1 && player.play(player.list, player.i + 1);
player.audio.ontimeupdate = () => { const a = player.audio; if (isFinite(a.duration)) $("seek").value = a.currentTime / a.duration * 1000; };
$("seek").oninput = e => { const a = player.audio; if (isFinite(a.duration)) a.currentTime = e.target.value / 1000 * a.duration; };
$("pp").onclick = () => player.audio.paused ? player.audio.play().catch(() => {}) : player.audio.pause();
$("pnext").onclick = () => player.play(player.list, player.i + 1);
$("pclose").onclick = () => player.close();

/* ---------- Voices ---------- */

const sortTakes = () => takes.sort((a, b) => a.at - b.at);
const minutes = s => s < 90 ? `${Math.round(s)} seconds` : `${Math.round(s / 60)} minutes`;

function drawVoices() {
  const fresh = takes.filter(t => !t.copied), voices = takes.length, rooms = takes.filter(t => t.kind === "room").length;
  const count = (n, one, many) => n ? `${n} ${n === 1 ? one : many}` : "";
  const paths = Keep.rings(takes.slice(-36).map(t => t.shape), 330), kinds = takes.slice(-36).map(t => t.kind);
  $("bigring").innerHTML = `<svg viewBox="0 0 330 330" role="img" aria-label="${voices ? `A ring for each of your ${voices} recordings` : "No rings yet"}">${
    voices ? paths.map((d, i) => `<path class="${kinds[i]}" d="${d}"/>`).join("") : [44, 88, 132].map(r => `<circle class="none" cx="165" cy="165" r="${r}"/>`).join("")}</svg>`;
  $("tally").textContent = voices ? `${[count(voices - rooms, "voice", "voices"), count(rooms, "room", "rooms")].filter(Boolean).join(" and ")}, ${minutes(takes.reduce((n, t) => n + t.seconds, 0))}` : "The first ring goes here";
  $("shelfnote").textContent = !shelfWorks ? "This browser is refusing to store anything, so recordings will vanish when you close the page. Save a copy before you leave."
    : !voices ? "Every recording adds a ring, oldest in the middle, like a tree. Deal a card to begin."
    : fresh.length ? `${fresh.length === voices ? (voices === 1 ? "It lives" : "They live") : `${fresh.length} of them ${fresh.length === 1 ? "lives" : "live"}`} only in this browser, on this device. Browsers do clear things out. Save a copy and put it somewhere you trust.`
    : "You've saved a copy of everything here. The best copy is the one that isn't in the same house.";
  $("savenew").hidden = !fresh.length; $("saveall").hidden = !voices || fresh.length === voices;
  $("savenew").textContent = fresh.length === voices ? "Save a copy" : `Save the ${fresh.length} new`;

  const names = [...new Map(takes.filter(t => t.kind !== "room").map(t => [t.person || t.name, nameOf(t)]))];
  if (show !== "all" && show !== "room" && !names.some(([id]) => id === show)) show = "all";
  $("who").hidden = names.length < 2;
  $("who").innerHTML = [["all", "Everyone"], ...names, ...(takes.some(t => t.kind === "room") ? [["room", "The room"]] : [])]
    .map(([id, n]) => `<button data-show="${esc(id)}" aria-pressed="${id === show}">${esc(n)}</button>`).join("");

  const groups = new Map();
  for (const t of takes) if (show === "all" || (show === "room" ? t.kind === "room" : (t.person || t.name) === show && t.kind !== "room")) groups.set(t.card, [...(groups.get(t.card) || []), t]);
  $("groups").innerHTML = [...groups].sort((a, b) => b[1].at(-1).at - a[1].at(-1).at).map(([c, list]) => `
    <article class="group"><header><div>
      <p class="tag${isRed(c) ? " is-red" : ""}">${c === "ROOM" ? "" : pip(c)}${cardName(c)}</p><h3>${esc(c === "ROOM" ? words(c) : list.at(-1).asked)}</h3>
      ${list.length > 1 ? `<button class="link" data-run="${c}">Play these ${list.length} in order</button>` : ""}
      </div><svg class="r" viewBox="0 0 104 104" aria-hidden="true">${Keep.rings(list.slice(-12).map(t => t.shape), 104).map(d => `<path d="${d}"/>`).join("")}</svg></header>
    <ol>${list.map(t => `<li><button class="round" data-hear="${t.id}" aria-label="Play ${esc(whoLine(t))}, ${day(t.at)}">${ICON.play}</button>
      <div><b>${esc(whoLine(t))}</b><p>${day(t.at)}, ${clock(t.seconds)}${t.copied ? "" : ` <span class="new">not copied yet</span>`}</p>${t.note ? `<p class="n">${esc(t.note)}</p>` : ""}</div>
      <button class="link" data-about="${t.id}" aria-label="Edit ${esc(whoLine(t))}, ${day(t.at)}">Edit</button></li>`).join("")}</ol></article>`).join("");
}
$("who").onclick = e => { const b = e.target.closest("button"); if (b) { show = b.dataset.show; drawVoices(); } };
const shown = c => takes.filter(t => t.card === c && (show === "all" || show === "room" || (t.person || t.name) === show));
$("groups").onclick = e => {
  const { hear, run, about } = e.target.closest("button")?.dataset || {};
  if (hear) player.play([takes.find(t => t.id === hear)]);
  if (run) player.play(shown(run));
  if (about) askTake(takes.find(t => t.id === about));
};

const localInput = at => { const d = new Date(at); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
function askTake(t, isNew) {
  $("take-title").textContent = isNew ? "Who is this?" : "About this recording";
  $("take-who").innerHTML = state.people.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("") +
    (t.person && !person(t.person) ? `<option value="${esc(t.person)}">${esc(t.name)}</option>` : "") + `<option value="ROOM">Nobody: it's the room</option>`;
  $("take-who").value = t.kind === "room" ? "ROOM" : t.person;
  if (!$("take-who").value) $("take-who").selectedIndex = 0;
  $("take-card").innerHTML = Object.keys(DECK).map(c => `<option value="${c}">${cardName(c)}: ${esc(words(c))}</option>`).join("");
  $("take-card").value = t.card === "ROOM" ? state.card || "AH" : t.card;
  $("take-at").value = localInput(t.at); $("take-note").value = t.note || "";
  $("take-remove").hidden = !!isNew;
  openForm("d-take", async how => {
    if (how === "save") {
      const who = $("take-who").value, card = $("take-card").value, at = new Date($("take-at").value).getTime() || t.at, room = who === "ROOM";
      if (at !== t.at && localInput(t.at) !== localInput(at)) t.at = at;
      if (!room && (card !== t.card || !t.asked || t.kind === "room")) t.asked = words(card);
      Object.assign(t, { kind: room ? "room" : "answer", person: room ? null : who, name: room ? "The room" : person(who)?.name || t.name, card: room ? "ROOM" : card, note: $("take-note").value.trim(), copied: 0 });
      if (room) t.asked = "Room tone";
      t.age = ageOn(person(t.person)?.born, t.at) || (person(t.person) ? "" : t.age);
      if (isNew) {
        try { await Keep.put("audio", t.id, isNew); } catch { return toast("There isn't room to keep that here."); }
        takes.push(t); Keep.settle();
      }
      await Keep.put("takes", t.id, t).catch(() => {});
      sortTakes(); drawAll();
      if (isNew) { location.hash = "voices"; toast(`Kept: ${whoLine(t)}.`); }
    } else if (how === "remove") {
      takes = takes.filter(x => x !== t); drawAll(); player.close();
      let gone = true;                               // eight seconds to change your mind
      const timer = setTimeout(async () => { if (gone) { await Keep.del("takes", t.id); await Keep.del("audio", t.id); } }, 8000);
      toast("Deleted.", "Undo", () => { gone = false; clearTimeout(timer); takes.push(t); sortTakes(); drawAll(); });
    }
  });
}

/* ---------- Bringing in a file from a real recorder ---------- */

$("bring").onclick = () => $("f-audio").click();
$("f-audio").onchange = async e => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  if (!state.people.length) return askPerson(null, () => take(f));
  take(f);
  async function take(f) {
    toast("Reading the file…");
    const file = new Blob([f], { type: f.type || "audio/wav" });            // your file, byte for byte
    const w = await Sound.readWav(f).catch(() => null);
    let look = { shape: [], seconds: w?.seconds || 0 };
    if (f.size < 300e6) look = await Sound.shapeOfFile(f).catch(() => look);
    if (!look.seconds) return toast("That doesn't seem to be a sound file this browser can read.");
    hush();
    askTake({ id: uid(), kind: "answer", card: state.card || "AH", person: state.who || state.people[0].id, at: w?.at || f.lastModified || Date.now(),
      note: "", source: "file", fileName: f.name, shape: look.shape, seconds: w?.seconds || look.seconds, copied: 0 }, file);
  }
};

/* ---------- Copies: out and back ---------- */

const safe = s => s.replace(/[\\/:*?"<>|\x00-\x1f]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
const stamp = at => localInput(at).slice(0, 10);

async function pack(list, mark) {
  toast("Packing your recordings…");
  const root = `Table Talk ${stamp(Date.now())}`, files = [], rows = [], used = new Set();
  for (const t of list) {
    const ext = t.source === "mic" ? "wav" : (t.fileName?.match(/\.([a-z0-9]{2,5})$/i)?.[1] || "wav").toLowerCase();
    const base = safe(`${stamp(t.at)} ${whoLine(t)} - ${cardName(t.card)}`);
    let name = `${base}.${ext}`;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} (${n}).${ext}`;
    used.add(name.toLowerCase());
    files.push({ name: `${root}/recordings/${name}`, blob: await fileFor(t), at: t.at });
    const { pcm, ...rest } = t;
    rows.push({ ...rest, name: nameOf(t), age: ageOf(t), file: `recordings/${name}` });
  }
  const today = day(Date.now()), text = (name, body, type) => files.push({ name: `${root}/${name}`, blob: new Blob([body], { type }) });
  text("Listen.html", Keep.listenPage(rows.map(t => ({ file: t.file, group: t.card, card: cardName(t.card), asked: t.asked, who: whoLine(t), when: day(t.at), at: t.at, note: t.note || "", shape: t.shape })), today), "text/html");
  text("READ ME.txt", Keep.README(today).replace(/\n/g, "\r\n"), "text/plain");
  text("table-talk.json", JSON.stringify({ app: "table-talk", version: 1, saved: Date.now(), people: state.people, words: state.words, takes: rows }, null, 1), "application/json");
  const z = await Keep.zip(files, p => { $("toast-text").textContent = `Packing your recordings… ${Math.round(p * 100)}%`; });
  hush();
  await Keep.hand(`${root}.zip`, z);
  if (mark) {
    for (const t of list) { t.copied = Date.now(); Keep.put("takes", t.id, t).catch(() => {}); }
    drawAll();
  }
  toast("Copy sent to your downloads. Open it once to be sure it arrived.");
}
const saveCopy = onlyNew => pack(takes.filter(t => !onlyNew || !t.copied), true).catch(problem);
$("savenew").onclick = () => saveCopy(true);
$("saveall").onclick = () => saveCopy(false);
function problem(e) {
  hush();
  if (e.code === "declined") return;
  toast(e.name === "TooBig" ? "That's more than one zip can hold. Save the new ones on their own."
    : e.code === "rate_limited" ? "A save is already waiting for your answer." : "This view can't save files. Open the page in Safari or Chrome on a computer or phone and save from there.");
}

$("restore").onclick = () => $("f-zip").click();
$("f-zip").onchange = async e => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  toast("Unpacking…");
  try {
    const z = await Keep.unzip(f), listName = [...z.keys()].find(n => /(^|\/)table-talk\.json$/.test(n) && !/__MACOSX/.test(n));
    if (!listName) throw new Error("no list");
    const root = listName.replace(/table-talk\.json$/, ""), data = JSON.parse(await (await z.get(listName)()).text());
    for (const p of data.people || []) if (!person(p.id)) state.people.push({ id: String(p.id), name: String(p.name), born: String(p.born || "") });
    for (const [c, w] of Object.entries(data.words || {})) if (DECK[c] && !state.words[c]) state.words[c] = String(w);
    state.who ||= state.people[0]?.id || null;
    let added = 0;
    for (const t of data.takes || []) {
      if (takes.some(x => x.id === t.id) || !(t.card === "ROOM" || DECK[t.card]) || !z.has(root + t.file)) continue;
      const blob = await z.get(root + t.file)(), { file, ...rest } = t;
      let sound = blob;
      if (t.source === "mic") {                      // take the audio back out of its wrapper; its gain is already in it
        const w = await Sound.readWav(blob);
        if (!w?.size) continue;
        sound = blob.slice(w.from, w.from + w.size);
        Object.assign(rest, { rate: w.rate, gainDb: 0, baked: (t.baked || 0) + (t.gainDb || 0) });
      }
      const kept = { ...rest, id: String(t.id), copied: Date.now() };
      await Keep.put("audio", kept.id, sound); await Keep.put("takes", kept.id, kept);
      takes.push(kept); added++;
    }
    sortTakes(); save(); drawAll();
    toast(added ? `Put back ${added} ${added === 1 ? "recording" : "recordings"}.` : "Everything in that copy is already here.");
  } catch { toast("That isn't a Table Talk copy. Choose the .zip you saved from here."); }
};

/* ---------- The deck ---------- */

function drawDeck() {
  $("suits").innerHTML = Object.entries(SUITS).map(([s, suit]) => `<h3><svg class="sfx" aria-hidden="true"><use href="#s-${s}"/></svg>${suit.name} <span>${suit.about}</span></h3><div class="grid">${
    LEVELS.all.ranks.split(" ").map(r => r + s).map(c => {
      const n = takes.filter(t => t.card === c).length;
      return `<button class="mini" data-card="${c}"><span class="k${isRed(c) ? " is-red" : ""}">${rankOf(c)}${pip(c)}</span><span class="w">${esc(words(c))}</span>${n ? `<span class="c">${n} ${n === 1 ? "voice" : "voices"}</span>` : ""}</button>`;
    }).join("")}</div>`).join("");
}
$("suits").onclick = e => {
  const c = e.target.closest("button")?.dataset.card;
  if (!c) return;
  $("card-title").textContent = cardName(c); $("card-words").value = state.draft?.card === c ? state.draft.text : words(c);
  $("card-words").oninput = e => { state.draft = { card: c, text: e.target.value }; save(); };   // half a sentence is still worth keeping
  $("card-reset").hidden = !state.words[c];
  $("card-note").textContent = takes.some(t => t.card === c) ? "Recordings already made keep the question as it was asked." : "New words are kept in this browser and go along with every copy you save.";
  openForm("d-card", how => {
    const w = $("card-words").value.trim();
    delete state.draft; save();
    if (how === "cancel") return;
    if (how === "reset" || !w || w === DECK[c]) delete state.words[c]; else state.words[c] = w;
    save(); drawDeck(); drawTable();
    if (how === "table") layDown(c);
  });
};

/* ---------- Odds and ends ---------- */

let toastTimer;
function toast(text, act, go) {
  clearTimeout(toastTimer);
  $("toast").hidden = false; $("toast-text").textContent = text;
  $("toast-act").hidden = !act; $("toast-act").textContent = act || ""; $("toast-act").onclick = () => { hush(); go(); };
  if (!text.endsWith("…")) toastTimer = setTimeout(hush, act ? 8000 : 5000);
}
const hush = () => { $("toast").hidden = true; };

function drawAll() { drawTable(); drawVoices(); drawDeck(); }
function route() {
  const v = ["table", "voices", "deck"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "table";
  for (const n of ["table", "voices", "deck"]) $("v-" + n).hidden = n !== v;
  document.querySelectorAll(".bar a").forEach(a => a.hash === "#" + v ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  scrollTo(0, 0);
}
addEventListener("hashchange", route);
document.querySelectorAll("dialog").forEach(d => d.addEventListener("click", e => { if (e.target === d) d.close("cancel"); }));

/* ---------- Begin ---------- */

(async () => {
  route(); drawAll();
  shelfWorks = await Keep.start();
  Object.assign(state, await Keep.get("kv", "state").catch(() => null));
  takes = await Keep.all("takes").catch(() => []);
  sortTakes(); drawAll();

  /* Was a recording cut off last time? Offer it back. */
  const cut = await Keep.get("kv", "live").catch(() => null), parts = cut && await Keep.all("parts").catch(() => []);
  if (parts?.length) {
    const pcm = new Blob(parts), seconds = pcm.size / 3 / cut.rate;
    $("slate").textContent = `${whoLine(cut)}. ${cardName(cut.card)}. ${day(cut.at)}`; $("recq").textContent = cut.asked;
    review({ ...cut, pcm, seconds, shape: cut.shape || [], gainDb: Sound.gainFor(cut.peak || 0.1, cut.kind) }, "This recording was cut off last time, but it's safe. Keep it?");
  }

  /* Installed copies work with no signal. (Not inside claude.ai, which has its own rules.) */
  if ("serviceWorker" in navigator && location.protocol === "https:" && !window.claude && self === top) navigator.serviceWorker.register("sw.js").catch(() => {});
})();
}
