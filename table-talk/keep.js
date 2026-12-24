/* KEEPING
   =======
   Where recordings live, and how they get out.

   - Everything is stored in this browser, on this device. Nothing is uploaded.
   - A browser's storage is a shelf, not a safe. "Save a copy" packs everything
     into one .zip of ordinary WAV files, with a page that plays them. */

const Keep = (() => {
  /* ---------- The shelf (the browser's own database) ---------- */

  const STORES = ["kv", "takes", "audio", "parts"];
  let db = null;
  const spare = Object.fromEntries(STORES.map(s => [s, new Map()]));   // used if the browser refuses storage

  function start() {
    return new Promise(done => {
      try {
        const r = indexedDB.open("table-talk", 1);
        r.onupgradeneeded = () => STORES.forEach(s => r.result.createObjectStore(s));
        r.onsuccess = () => { db = r.result; db.onversionchange = () => db.close(); done(true); };
        r.onerror = r.onblocked = () => done(false);
      } catch { done(false); }
    });
  }
  function run(store, mode, act) {
    return new Promise((ok, no) => {
      const t = db.transaction(store, mode), r = act(t.objectStore(store));
      t.oncomplete = () => ok(r?.result);
      t.onerror = t.onabort = () => no(t.error || new Error("storage failed"));
    });
  }
  const get = (s, k) => db ? run(s, "readonly", o => o.get(k)) : Promise.resolve(spare[s].get(k));
  const all = s => db ? run(s, "readonly", o => o.getAll()) : Promise.resolve([...spare[s].values()]);
  const put = (s, k, v) => db ? run(s, "readwrite", o => o.put(v, k)) : Promise.resolve(void spare[s].set(k, v));
  const del = (s, k) => db ? run(s, "readwrite", o => o.delete(k)) : Promise.resolve(void spare[s].delete(k));
  const clear = s => db ? run(s, "readwrite", o => o.clear()) : Promise.resolve(void spare[s].clear());

  /* Ask the browser not to tidy us away when space runs low. It may say no. */
  const settle = () => navigator.storage?.persist?.().catch(() => false);

  /* ---------- Rings: one per recording, like a tree ---------- */

  /* Each ring is one voice, drawn around the clock from the shape of its sound.
     The oldest is in the middle. This same function is copied into the saved
     page, so it can't rely on anything outside itself. */
  function rings(shapes, size) {
    const R = size / 2 - 2, hole = R * 0.14, n = shapes.length;
    const gap = Math.min((R - hole) / Math.max(n, 1), R * 0.3);
    return shapes.map((pts, i) => {
      if (!pts || !pts.length) pts = [0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15];
      const r = (n === 1 ? R * 0.6 : n < 3 ? R * 0.42 : hole) + gap * (i + 0.5) - (n < 3 ? gap * 0.5 : 0), edge = side => pts.map((p, j) => {
        const a = j / pts.length * Math.PI * 2 - Math.PI / 2, q = r + side * (gap * 0.44 * p + 0.5);
        return (size / 2 + Math.cos(a) * q).toFixed(1) + " " + (size / 2 + Math.sin(a) * q).toFixed(1);
      }).join("L");
      return "M" + edge(1) + "ZM" + edge(-1) + "Z";
    });
  }

  /* ---------- Zip ---------- */

  const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ n >>> 1 : n >>> 1; return n >>> 0; });
  async function crc(blob) {
    let c = 0xFFFFFFFF;
    for (let at = 0; at < blob.size; at += 4194304)
      for (const b of new Uint8Array(await blob.slice(at, at + 4194304).arrayBuffer())) c = CRC[(c ^ b) & 255] ^ c >>> 8;
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  async function zip(files, progress = () => {}) {          // files: [{ name, blob, at }]
    const parts = [], index = [];
    let at = 0;
    const row = (sig, n, f, sum, name, extra) => {
      const d = new Date(f.at || Date.now()), v = new DataView(new ArrayBuffer(n));
      const date = (Math.max(0, d.getFullYear() - 1980) << 9 | d.getMonth() + 1 << 5 | d.getDate()), time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1;
      v.setUint32(0, sig, true);
      const o = extra ? 6 : 4;
      if (extra) v.setUint16(4, 20, true);
      v.setUint16(o, 20, true); v.setUint16(o + 2, 0x0800, true);
      v.setUint16(o + 6, time, true); v.setUint16(o + 8, date, true); v.setUint32(o + 10, sum, true);
      v.setUint32(o + 14, f.blob.size, true); v.setUint32(o + 18, f.blob.size, true); v.setUint16(o + 22, name.length, true);
      if (extra) v.setUint32(42, extra.at, true);
      return v.buffer;
    };
    for (const [i, f] of files.entries()) {
      progress(i / files.length);
      const name = new TextEncoder().encode(f.name), sum = await crc(f.blob);
      parts.push(row(0x04034b50, 30, f, sum, name), name, f.blob);
      index.push(row(0x02014b50, 46, f, sum, name, { at }), name);
      at += 30 + name.length + f.blob.size;
      if (at > 4e9) throw Object.assign(new Error("too big for one zip"), { name: "TooBig" });
    }
    const size = index.reduce((n, p) => n + (p.byteLength ?? p.length), 0), end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, size, true); end.setUint32(16, at, true);
    return new Blob([...parts, ...index, end.buffer], { type: "application/zip" });
  }

  async function unzip(blob) {                              // resolves a Map: file name -> how to read it
    const bytes = async (a, n) => new DataView(await blob.slice(a, a + n).arrayBuffer());
    const tailAt = Math.max(0, blob.size - 66000), tail = await bytes(tailAt, 66000);
    let e = tail.byteLength - 22;
    while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error("not a zip");
    const dir = await bytes(tail.getUint32(e + 16, true), tail.getUint32(e + 12, true)), out = new Map();
    for (let p = 0; p + 46 <= dir.byteLength && dir.getUint32(p, true) === 0x02014b50;) {
      const n = dir.getUint16(p + 28, true), how = dir.getUint16(p + 10, true), size = dir.getUint32(p + 20, true), from = dir.getUint32(p + 42, true);
      const name = new TextDecoder().decode(new Uint8Array(dir.buffer, p + 46, n));
      out.set(name, async () => {
        const h = await bytes(from, 30), a = from + 30 + h.getUint16(26, true) + h.getUint16(28, true), raw = blob.slice(a, a + size);
        return how === 0 ? raw : new Response(raw.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
      });
      p += 46 + n + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
    }
    return out;
  }

  /* ---------- The page that travels with the recordings ---------- */

  /* No fonts to fetch, no app to run: a plain page that plays plain files. */
  function listenPage(entries, savedOn) {
    const data = JSON.stringify(entries).replace(/</g, "\\u003c");
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Table Talk</title>
<style>
body{margin:0;background:#1d3d80;color:#fff;font:17px/1.5 Georgia,serif}main{max-width:760px;margin:0 auto;padding:36px 18px 80px}
h1{font-size:40px;line-height:1.05;margin:0 0 6px}article{background:#fffefa;color:#1b1d22;border-radius:14px;padding:22px;margin-top:18px}
h2{font-size:25px;line-height:1.2;margin:0}.top{display:grid;grid-template-columns:1fr 110px;gap:16px;align-items:start}svg{width:110px;height:110px;fill:#1d3d80;fill-rule:evenodd}
.card{margin:0 0 6px;color:#5a5f6b}.red{color:#c21f27}ol{list-style:none;margin:14px 0 0;padding:0}li{padding:12px 0;border-top:1px solid #dcd9d0}
audio{display:block;width:100%;margin-top:8px}button{font:inherit;padding:10px 18px;border:0;border-radius:99px;background:#1d3d80;color:#fff;cursor:pointer;margin-top:12px}.note{margin:6px 0 0;font-style:italic}
</style></head><body><main><h1>Table Talk</h1><p id="sum"></p><div id="all"></div></main>
<script>
var T=${data};var rings=${rings.toString()};
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
document.getElementById("sum").textContent=T.length+(T.length===1?" recording":" recordings")+", saved ${savedOn}.";
var groups={};T.forEach(function(t){(groups[t.group]=groups[t.group]||[]).push(t)});
var now=null;function play(list,i){if(now)now.pause();if(i>=list.length)return;now=list[i];now.currentTime=0;now.onended=function(){now.onended=null;play(list,i+1)};now.play();now.scrollIntoView({block:"center",behavior:"smooth"})}
Object.keys(groups).forEach(function(k){var g=groups[k].sort(function(a,b){return a.at-b.at}),a=el("article"),top=el("div","top"),h=el("div");
h.append(el("p","card"+(/Hearts|Diamonds/.test(g[0].card)?" red":""),g[0].card),el("h2","",g[g.length-1].asked));
var s=document.createElementNS("http://www.w3.org/2000/svg","svg");s.setAttribute("viewBox","0 0 110 110");s.setAttribute("aria-hidden","true");
rings(g.map(function(t){return t.shape}),110).forEach(function(d){var p=document.createElementNS("http://www.w3.org/2000/svg","path");p.setAttribute("d",d);s.append(p)});
top.append(h,s);a.append(top);var ol=el("ol"),au=[];g.forEach(function(t){var li=el("li"),x=document.createElement("audio");x.controls=true;x.preload="none";x.src=t.file.split("/").map(encodeURIComponent).join("/");
li.append(el("strong","",t.who),document.createTextNode(" \\u00b7 "+t.when),x);if(t.note)li.append(el("p","note",t.note));ol.append(li);au.push(x)});
if(g.length>1){var b=el("button","","Play these in order");b.onclick=function(){play(au,0)};a.append(b)}a.append(ol);document.getElementById("all").append(a)});
<\/script></body></html>`;
  }

  const README = savedOn => `TABLE TALK, saved ${savedOn}

Open "Listen.html" to hear everything. It works without the internet.
Unzip the folder first: the page can't find the sound files while they're zipped.

The recordings folder holds ordinary WAV files. Any audio program opens them.
Who is speaking, the question, the date and the time of day are written inside
each file as Broadcast Wave metadata, as well as in its name.

table-talk.json lets the Table Talk app put everything back.

To keep this for a long time, keep it in three places: this device,
a drive in a drawer, and somewhere that isn't your house.
`;

  /* ---------- Getting a file to the person ---------- */

  async function hand(name, blob) {
    if (window.claude?.use) {
      const d = await window.claude.use("downloads");
      if (!d) throw Object.assign(new Error("can't save here"), { code: "unavailable" });
      return d.save({ filename: name, data: blob });
    }
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  return { start, get, all, put, del, clear, settle, rings, zip, unzip, listenPage, README, hand };
})();
