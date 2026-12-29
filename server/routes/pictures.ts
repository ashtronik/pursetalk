import { randomBytes } from "node:crypto";

/** What a file really is, by its first bytes. The name and label that came with it prove nothing. */
export function kindOf(b: Uint8Array): string | null {
  const head = Buffer.from(b.subarray(0, 12)), text = head.toString("latin1");
  if (text.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") return "image/webp";
  return text.startsWith("%PDF-") ? "application/pdf" : null;
}

/** All pictures in memory together. */
const MOST = 80_000_000;

export interface Picture {
  type: string;
  bytes: Uint8Array;
}

/** Pictures that were read and wait for a yes. They live in memory for ten minutes and are never written down without one. */
export class Drafts {
  private readonly list = new Map<string, Picture & { userId: number; at: number }>();
  private readonly clock: () => number;
  constructor(clock: () => number) {
    this.clock = clock;
  }

  put(userId: number, p: Picture): string {
    const now = this.clock(), id = randomBytes(12).toString("hex"), mine = [...this.list].filter(([, d]) => d.userId === userId);
    for (const [k, d] of this.list) if (now - d.at > 600_000) this.list.delete(k);
    if (mine.length >= 3) this.list.delete(mine[0]![0]);
    for (let all = p.bytes.length + [...this.list.values()].reduce((n, d) => n + d.bytes.length, 0); all > MOST; ) {
      const [first, d] = this.list.entries().next().value!;
      this.list.delete(first);
      all -= d.bytes.length;
    }
    this.list.set(id, { ...p, userId, at: now });
    return id;
  }

  get(userId: number, id: unknown): Picture | null {
    const d = typeof id === "string" ? this.list.get(id) : undefined;
    return d && d.userId === userId && this.clock() - d.at <= 600_000 ? d : null;
  }
}
