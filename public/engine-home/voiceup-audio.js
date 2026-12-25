/* VoiceUp Engine audio: one music track and one narration at a time, both off until the visitor asks. Works from file:// */
(function (g) {
  "use strict";
  var KEY = "voiceup.engine.audio.v1", FADE_OUT = 500, FADE_IN = 900, DUCK = 0.2;
  function read() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }
  /** Edition 1: 00–08, 2: 08–16, 3: 16–24, visitor local time. */
  function editionFor(date) { return Math.floor(date.getHours() / 8) + 1; }
  function VoiceUpAudio(o) {
    o = o || {};
    var s = read();
    this.base = o.base || "audio/"; this.cues = o.cues || g.VOICEUP_CUES || {}; this.on = o.on || function () {};
    this.volume = typeof s.volume === "number" ? Math.min(1, Math.max(0, s.volume)) : 0.6;
    this.remembered = s.music === true; // stored choice only: playback still needs a click
    this.musicOn = false; this.track = null; this.level = 0; this.job = 0; this.timer = 0; this.voiceJob = 0;
    this.music = new Audio(); this.music.loop = true; this.music.preload = "none";
    this.voice = new Audio(); this.voice.preload = "none"; this.voiceState = "stopped"; this.current = null;
    var me = this;
    this.voice.addEventListener("timeupdate", function () { me._cue(); });
    this.voice.addEventListener("ended", function () { me._voice("ended"); });
    this.voice.addEventListener("error", function () { if (me.current) { me._voice("stopped"); me.on("error", { kind: "narration", id: me.current }); } });
    this.music.addEventListener("error", function () { if (me.musicOn) { me.musicOn = false; me.level = 0; me.on("error", { kind: "music", id: me.track }); me.on("music", me.status()); } });
  }
  var p = VoiceUpAudio.prototype;
  p.status = function () { return { on: this.musicOn, track: this.track, volume: this.volume, voice: this.voiceState, current: this.current }; };
  p._save = function (music) { try { localStorage.setItem(KEY, JSON.stringify({ volume: this.volume, music: music })); } catch (e) {} };
  p._target = function () { return this.voiceState === "playing" ? DUCK : 1; };
  p._apply = function () { this.music.volume = Math.min(1, Math.max(0, this.level * this.volume)); };
  p._fade = function (to, ms) {
    var me = this, from = this.level, t0 = performance.now(); clearInterval(this.timer);
    return new Promise(function (done) {
      me.timer = setInterval(function () {
        var k = Math.min(1, (performance.now() - t0) / ms); me.level = from + (to - from) * k * (2 - k); me._apply();
        if (k === 1) { clearInterval(me.timer); done(); }
      }, 30);
    });
  };
  /** Call from a click or key press. Same track again is a no-op; a new track fades the old one out first. */
  p.playMusic = async function (app, edition) {
    var id = app + "-" + edition, job;
    if (this.musicOn && this.track === id) return true;
    job = ++this.job; var wasOn = this.musicOn; this.musicOn = true; this._save(true);
    if (wasOn && !this.music.paused) { await this._fade(0, FADE_OUT); if (job !== this.job) return false; }
    this.music.pause(); this.track = id; this.level = 0; this._apply(); this.music.src = this.base + "music/" + id + ".mp3";
    try { await this.music.play(); } catch (e) {
      if (job !== this.job) return false;
      if (this.musicOn) { this.musicOn = false; this.on("error", { kind: "music", id: id, reason: e.name }); }
      this.on("music", this.status()); return false;
    }
    if (job !== this.job) { return false; }
    this.on("music", this.status()); this._fade(this._target(), FADE_IN); return true;
  };
  p.stopMusic = async function () {
    var job = ++this.job; this.musicOn = false; this._save(false); this.on("music", this.status());
    await this._fade(0, FADE_OUT); if (job === this.job) this.music.pause();
  };
  p.setVolume = function (v) { this.volume = Math.min(1, Math.max(0, v)); this.voice.volume = Math.min(1, 0.4 + this.volume); this._apply(); this._save(this.musicOn); };
  p._voice = function (state) { this.voiceState = state; if (this.musicOn) this._fade(this._target(), state === "playing" ? 350 : 900); this.on("voice", this.status()); };
  p._cue = function () {
    if (!this.current) return; var t = this.voice.currentTime, c = this.cues[this.current.app][this.current.lang], i = -1, n;
    for (n = 0; n < c.length; n++) if (t >= c[n][0] - 0.05) i = n;
    if (i !== this.line) { this.line = i; this.on("cue", { index: i, text: i < 0 ? "" : c[i][2] }); }
  };
  /** Plays or replays an introduction; any other narration stops first. */
  p.speak = async function (app, lang) {
    var job = ++this.voiceJob; this.voice.pause(); this.current = { app: app, lang: lang }; this.line = -2;
    this.voice.src = this.base + "narration/" + app + "-" + lang + ".mp3"; this.voice.volume = Math.min(1, 0.4 + this.volume);
    try { await this.voice.play(); } catch (e) {
      if (job === this.voiceJob && this.voiceState !== "stopped") this._voice("stopped");
      if (job === this.voiceJob && e.name === "NotAllowedError") this.on("error", { kind: "narration", id: this.current, reason: e.name });
      return false;
    }
    if (job !== this.voiceJob) return false; this._voice("playing"); this._cue(); return true;
  };
  p.pause = function () { if (this.voiceState === "playing") { this.voice.pause(); this._voice("paused"); } };
  p.resume = async function () { if (this.voiceState === "paused") { await this.voice.play(); this._voice("playing"); } };
  p.stop = function () { ++this.voiceJob; this.voice.pause(); try { this.voice.currentTime = 0; } catch (e) {} this.current = null; this._voice("stopped"); this.on("cue", { index: -1, text: "" }); };
  g.VoiceUpAudio = VoiceUpAudio; g.VoiceUpAudio.editionFor = editionFor;
})(window);
