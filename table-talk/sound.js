/* SOUND
   =====
   Two jobs: get clean audio out of the microphone, and wrap it in a proper
   Broadcast Wave file (the kind a field recorder writes), so each recording
   still says who, when and what was asked, even if this app is long gone. */

const Sound = (() => {
  const BYTES = 3;                       // 24-bit audio is 3 bytes per sample
  const FULL = 8388607;                  // the loudest value 24 bits can hold

  /* ---------- Recording ---------- */

  /* Phones "improve" voices: they pump the level and scrub out the room.
     We turn all of that off. The room is part of the recording. */
  const RAW_MIC = { audio: {
    channelCount: { ideal: 1 }, sampleRate: { ideal: 48000 },
    echoCancellation: false, noiseSuppression: false, autoGainControl: false,
  } };

  /* A tiny program that runs on the browser's audio thread and passes every
     sample through to us untouched, in blocks of 4096. */
  const TAP = `registerProcessor("tap", class extends AudioWorkletProcessor {
    constructor() { super(); this.b = new Float32Array(4096); this.n = 0; }
    process([input]) {
      const c = input[0];
      if (c) for (let i = 0; i < c.length; i++) {
        this.b[this.n++] = c[i];
        if (this.n === 4096) { this.port.postMessage(this.b.slice()); this.n = 0; }
      }
      return true;
    }
  })`;

  function toPcm(floats) {
    const out = new Uint8Array(floats.length * BYTES);
    for (let i = 0, o = 0; i < floats.length; i++) {
      const v = Math.round(Math.max(-1, Math.min(1, floats[i])) * FULL);
      out[o++] = v; out[o++] = v >> 8; out[o++] = v >> 16;
    }
    return out;
  }

  /* open() must be called straight from a tap: browsers only allow sound then.
     onBlock(pcmBytes, peak) is called about twelve times a second.
     onLost() is called if the phone takes the microphone away (a call, say). */
  async function open(onBlock, onLost) {
    const AC = window.AudioContext || window.webkitAudioContext;
    const mic = navigator.mediaDevices?.getUserMedia;
    if (!AC || !mic) throw Object.assign(new Error("no microphone here"), { name: "NotSupportedError" });
    const ctx = new AC();
    let stream, tap, source, closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      try { source?.disconnect(); tap?.disconnect(); } catch {}
      stream?.getTracks().forEach(t => t.stop());
      ctx.close().catch(() => {});
    };
    try {
      stream = await navigator.mediaDevices.getUserMedia(RAW_MIC);
      await ctx.resume();
      source = ctx.createMediaStreamSource(stream);
      const take = floats => {
        if (closed) return;
        let peak = 0;
        for (let i = 0; i < floats.length; i++) { const a = Math.abs(floats[i]); if (a > peak) peak = a; }
        onBlock(toPcm(floats), peak, floats.length);
      };
      try {
        const url = URL.createObjectURL(new Blob([TAP], { type: "text/javascript" }));
        await ctx.audioWorklet.addModule(url);
        URL.revokeObjectURL(url);
        tap = new AudioWorkletNode(ctx, "tap", { channelCount: 1, channelCountMode: "explicit" });
        tap.port.onmessage = e => take(e.data);
      } catch {                                   // older browsers: same job, older tool
        tap = ctx.createScriptProcessor(4096, 1, 1);
        tap.onaudioprocess = e => take(e.inputBuffer.getChannelData(0).slice());
      }
      const mute = ctx.createGain();              // keeps the chain running without
      mute.gain.value = 0;                        // playing the mic back at you
      source.connect(tap); tap.connect(mute); mute.connect(ctx.destination);
      const lost = () => { if (!closed) onLost(); };
      stream.getTracks().forEach(t => t.addEventListener("ended", lost));
      ctx.addEventListener("statechange", () => { if (ctx.state === "interrupted") lost(); });
    } catch (e) { close(); throw e; }
    return { rate: ctx.sampleRate, close };
  }

  /* ---------- Level ---------- */

  const db = x => x > 0 ? 20 * Math.log10(x) : -120;

  /* With the phone's automatic level off, voices come in quiet. Rather than
     touch the original, we work out ONE fixed gain for the whole take and use it
     for listening and for saved copies. It is written into the file's history,
     so it can be undone exactly. Loudest peak lands at -3 dBFS. */
  function gainFor(peak, kind) {
    const most = kind === "room" ? 18 : 30;
    return Math.round(Math.max(0, Math.min(most, -3 - db(peak))) * 10) / 10;
  }

  async function withGain(pcm, gainDb) {
    if (!gainDb) return [pcm];
    const g = 10 ** (gainDb / 20), out = [], step = BYTES * 1048576;
    for (let at = 0; at < pcm.size; at += step) {
      const b = new Uint8Array(await pcm.slice(at, at + step).arrayBuffer());
      for (let i = 0; i + 2 < b.length; i += 3) {
        const v = (b[i] | b[i + 1] << 8 | b[i + 2] << 16) << 8 >> 8;
        const w = Math.max(-FULL, Math.min(FULL, Math.round(v * g)));
        b[i] = w; b[i + 1] = w >> 8; b[i + 2] = w >> 16;
      }
      out.push(new Blob([b]));
    }
    return out;
  }

  /* ---------- Writing the WAV ---------- */

  const utf8 = s => new TextEncoder().encode(s);
  const ascii = s => String(s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, "-")
    .replace(/[^\x20-\x7e\r\n]/g, "?");
  const xml = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const two = n => String(n).padStart(2, "0");

  function chunk(id, body) {                      // every part of a WAV: name, size, contents
    const out = new Uint8Array(8 + body.length + body.length % 2);
    out.set(utf8(id));
    new DataView(out.buffer).setUint32(4, body.length, true);
    out.set(body, 8);
    return out;
  }

  /* info: { asked, name, age, scene, take, at (Date), rate, note, gainDb } */
  function header(info, pcmBytes) {
    const d = new Date(info.at), rate = info.rate;
    const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
    const time = `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
    const sinceMidnight = Math.round((d - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 1000 * rate);
    const lo = sinceMidnight % 4294967296, hi = Math.floor(sinceMidnight / 4294967296);
    const who = info.name ? info.name + (info.age ? `, ${info.age}` : "") : "";
    const about = [who, info.asked, info.note].filter(Boolean).join(" | ");
    const history = `A=PCM,F=${rate},W=24,M=mono,T=Table Talk` +
      (info.gainDb ? `; fixed gain +${info.gainDb.toFixed(1)} dB applied` : "; level as recorded") + "\r\n";

    const fmt = new DataView(new ArrayBuffer(16));
    fmt.setUint16(0, 1, true); fmt.setUint16(2, 1, true);
    fmt.setUint32(4, rate, true); fmt.setUint32(8, rate * BYTES, true);
    fmt.setUint16(12, BYTES, true); fmt.setUint16(14, 24, true);

    const bext = new Uint8Array(602 + history.length), bv = new DataView(bext.buffer);
    const put = (text, at, size) => bext.set(utf8(ascii(text)).slice(0, size), at);
    put(about, 0, 256); put("Table Talk", 256, 32); put(info.id || "", 288, 32);
    put(day, 320, 10); put(time, 330, 8);
    bv.setUint32(338, lo, true); bv.setUint32(342, hi, true); bv.setUint16(346, 1, true);
    put(history, 602, history.length);

    const ixml = `<?xml version="1.0" encoding="UTF-8"?><BWFXML><IXML_VERSION>1.61</IXML_VERSION>` +
      `<PROJECT>Table Talk</PROJECT><TAPE>${day}</TAPE><SCENE>${xml(info.scene || "")}</SCENE><TAKE>${info.take || 1}</TAKE>` +
      `<NOTE>${xml(about)}</NOTE><SPEED><FILE_SAMPLE_RATE>${rate}</FILE_SAMPLE_RATE><AUDIO_BIT_DEPTH>24</AUDIO_BIT_DEPTH>` +
      `<TIMESTAMP_SAMPLES_SINCE_MIDNIGHT_HI>${hi}</TIMESTAMP_SAMPLES_SINCE_MIDNIGHT_HI>` +
      `<TIMESTAMP_SAMPLES_SINCE_MIDNIGHT_LO>${lo}</TIMESTAMP_SAMPLES_SINCE_MIDNIGHT_LO>` +
      `<TIMESTAMP_SAMPLE_RATE>${rate}</TIMESTAMP_SAMPLE_RATE></SPEED>` +
      `<TRACK_LIST><TRACK_COUNT>1</TRACK_COUNT><TRACK><CHANNEL_INDEX>1</CHANNEL_INDEX><INTERLEAVE_INDEX>1</INTERLEAVE_INDEX>` +
      `<NAME>${xml(info.name || "Room")}</NAME></TRACK></TRACK_LIST></BWFXML>`;

    const tag = (id, text) => chunk(id, utf8(text + "\0"));
    const tags = [utf8("INFO"), tag("INAM", info.asked || ""), tag("IART", info.name || "Room"), tag("ICRD", day), tag("ICMT", about)];
    const list = new Uint8Array(tags.reduce((n, t) => n + t.length, 0));
    tags.reduce((at, t) => (list.set(t, at), at + t.length), 0);

    const parts = [chunk("fmt ", new Uint8Array(fmt.buffer)), chunk("bext", bext), chunk("iXML", utf8(ixml)), chunk("LIST", list)];
    const before = parts.reduce((n, p) => n + p.length, 0);
    const riff = new Uint8Array(12), rv = new DataView(riff.buffer);
    riff.set(utf8("RIFF")); riff.set(utf8("WAVE"), 8);
    rv.setUint32(4, 4 + before + 8 + pcmBytes + pcmBytes % 2, true);
    const data = new Uint8Array(8);
    data.set(utf8("data")); new DataView(data.buffer).setUint32(4, pcmBytes, true);
    return [riff, ...parts, data];
  }

  async function wav(pcm, info) {
    const body = await withGain(pcm, info.gainDb);
    return new Blob([...header(info, pcm.size), ...body, ...(pcm.size % 2 ? [new Uint8Array(1)] : [])], { type: "audio/wav" });
  }

  /* ---------- Reading a WAV (ours, or one from a field recorder) ---------- */

  async function readWav(blob) {
    const at = async (from, n) => new Uint8Array(await blob.slice(from, from + n).arrayBuffer());
    const str = (b, from, n) => new TextDecoder("latin1").decode(b.slice(from, from + n)).replace(/\0.*$/s, "");
    const first = await at(0, 12);
    if (!/^(RIFF|RF64)$/.test(str(first, 0, 4)) || str(first, 8, 4) !== "WAVE") return null;
    const out = {};
    for (let p = 12; p + 8 <= blob.size;) {
      const h = await at(p, 8), id = str(h, 0, 4), size = new DataView(h.buffer).getUint32(4, true);
      if (id === "fmt ") {
        const v = new DataView((await at(p + 8, 16)).buffer);
        Object.assign(out, { format: v.getUint16(0, true), channels: v.getUint16(2, true), rate: v.getUint32(4, true), bits: v.getUint16(14, true) });
      } else if (id === "bext") {
        const b = await at(p + 8, 346);
        out.about = str(b, 0, 256).trim();
        const m = `${str(b, 320, 10)}T${str(b, 330, 8)}`.match(/^(\d{4}).(\d\d).(\d\d)T(\d\d).(\d\d).(\d\d)$/);
        if (m && +m[1] > 1980) out.at = new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
      } else if (id === "data") {
        out.from = p + 8; out.size = Math.min(size, blob.size - p - 8);
        if (out.rate) out.seconds = out.size / (out.rate * out.channels * out.bits / 8);
      }
      p += 8 + size + size % 2;
    }
    return out;
  }

  /* ---------- The shape of a voice, for drawing rings ---------- */

  function shape(levels, points = 180) {           // squeeze any length into 180 points
    if (!levels.length) return [];
    const top = levels.reduce((m, v) => Math.max(m, v), 1e-6), out = [];
    for (let i = 0; i < points; i++) {
      const a = Math.floor(i * levels.length / points), b = Math.max(a + 1, Math.floor((i + 1) * levels.length / points));
      let m = 0;
      for (let j = a; j < b; j++) m = Math.max(m, levels[j]);
      out.push(Math.round((m / top) ** 0.65 * 100) / 100);
    }
    return out;
  }

  async function shapeOfFile(blob) {               // for files brought in from elsewhere
    const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const audio = await new AC(1, 1, 44100).decodeAudioData(await blob.arrayBuffer());
    const c = audio.getChannelData(0), step = 2048, levels = [];
    for (let i = 0; i < c.length; i += step) {
      let m = 0;
      for (let j = i; j < Math.min(i + step, c.length); j += 4) m = Math.max(m, Math.abs(c[j]));
      levels.push(m);
    }
    return { shape: shape(levels), seconds: audio.duration };
  }

  return { open, wav, readWav, shape, shapeOfFile, gainFor, db };
})();
