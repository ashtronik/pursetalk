/** The microphone and the voice. */

export const LONGEST_RECORDING = 45;
const TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

export interface Recording {
  stop: () => Promise<Blob>;
  cancel: () => void;
}

/** Rejects with a "NotAllowedError" when the microphone is off. */
export async function record(): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const off = () => stream.getTracks().forEach((t) => t.stop());
  try {
    const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t)), r = new MediaRecorder(stream, type ? { mimeType: type } : {}), parts: Blob[] = [];
    r.ondataavailable = (e) => parts.push(e.data);
    const done = new Promise<Blob>((ok, no) => {
      r.onstop = () => { off(); ok(new Blob(parts, { type: r.mimeType || type || "audio/webm" })); };
      r.onerror = () => { off(); no(new Error("The recording stopped.")); };
    });
    done.catch(() => undefined); // whoever calls stop() hears about it
    r.start(1000);
    const stop = () => { if (r.state !== "inactive") r.stop(); return done; };
    return { stop, cancel: () => void stop() };
  } catch (e) {
    off();
    throw e;
  }
}

/** A moment of silence. Playing it during a tap is what lets a phone play the answer later. */
function silence(): Blob {
  const samples = 400, b = new DataView(new ArrayBuffer(44 + samples)), text = (at: number, s: string) => [...s].forEach((c, n) => b.setUint8(at + n, c.charCodeAt(0)));
  text(0, "RIFF"); b.setUint32(4, 36 + samples, true); text(8, "WAVEfmt "); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, 8000, true); b.setUint32(28, 8000, true); b.setUint16(32, 1, true); b.setUint16(34, 8, true); text(36, "data"); b.setUint32(40, samples, true);
  for (let n = 44; n < 44 + samples; n++) b.setUint8(n, 128);
  return new Blob([b], { type: "audio/wav" });
}

/** Plays one reply at a time. A new one, or a recording, stops the old one. */
class Speaker {
  private readonly player = new Audio();
  private turn = 0;
  private open = false;

  /** Call this inside a tap, before asking the server for anything. */
  unlock(): void {
    if (this.open) return;
    this.player.src = URL.createObjectURL(silence());
    this.player.play().then(() => (this.open = true), () => undefined);
  }

  stop(): void {
    this.turn++;
    this.player.pause();
  }

  /** All sentences are fetched at once and played in order. False when the voice isn't there; the words are on screen anyway. */
  async say(message: number, lines: number): Promise<boolean> {
    this.stop();
    const turn = this.turn, clips = Array.from({ length: lines }, (_, n) => fetch(`/api/sound/${message}/${n}`).then((r) => (r.ok ? r.blob() : null), () => null));
    let heard = false;
    for (const next of clips) {
      const clip = await next;
      if (turn !== this.turn) return true;
      if (!clip) return heard;
      heard = (await this.play(clip)) || heard;
    }
    return heard;
  }

  private async play(clip: Blob): Promise<boolean> {
    const url = URL.createObjectURL(clip), p = this.player;
    try {
      p.src = url;
      const over = new Promise<void>((ok) => { p.onended = p.onpause = p.onerror = () => ok(); });
      await p.play();
      this.open = true;
      await over;
      return true;
    } catch {
      return false;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}
export const speaker = new Speaker();
