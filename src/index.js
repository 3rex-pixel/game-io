import { DurableObject } from "cloudflare:workers";

const LUAS = 2000, MAKANAN = 150, MAKS = 30;
const acak = () => Math.round(Math.random() * LUAS);
const titik = () => [acak(), acak()];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/ws") return new Response("Tidak ditemukan", { status: 404 });
    if (request.headers.get("Upgrade") !== "websocket")
      return new Response("Butuh WebSocket", { status: 426 });
    const room = (url.searchParams.get("room") || "utama").slice(0, 20);
    return env.ROOM.getByName(room).fetch(request);
  },
};

export class Room extends DurableObject {
  players = new Map();
  food = Array.from({ length: MAKANAN }, titik);
  timer = null;

  async fetch(request) {
    if (this.players.size >= MAKS) return new Response("Room penuh", { status: 503 });
    const nama = (new URL(request.url).searchParams.get("nama") || "Anonim").slice(0, 12);
    const [client, ws] = Object.values(new WebSocketPair());
    ws.accept();

    const id = crypto.randomUUID().slice(0, 8);
    const warna = `hsl(${Math.floor(Math.random() * 360)} 75% 55%)`;
    this.players.set(ws, { id, nama, warna, x: acak(), y: acak(), r: 15, a: null });
    ws.send(JSON.stringify({ t: "halo", id, luas: LUAS }));

    // Klien hanya mengirim arah; posisi dihitung di server (anti-cheat)
    ws.addEventListener("message", (e) => {
      if (typeof e.data !== "string" || e.data.length > 100) return;
      try {
        const { a } = JSON.parse(e.data);
        const p = this.players.get(ws);
        if (p && Number.isFinite(a)) p.a = a;
      } catch {}
    });
    const keluar = () => this.hapus(ws);
    ws.addEventListener("close", keluar);
    ws.addEventListener("error", keluar);

    this.timer ??= setInterval(() => this.tick(0.05), 50);
    return new Response(null, { status: 101, webSocket: client });
  }

  hapus(ws) {
    this.players.delete(ws);
    if (this.players.size === 0) {
      clearInterval(this.timer); // room kosong: hentikan agar hemat kuota
      this.timer = null;
    }
  }

  tick(dt) {
    for (const p of this.players.values()) {
      if (p.a === null) continue;
      const v = Math.max(80, 220 - p.r) * dt;
      p.x = Math.min(LUAS, Math.max(0, p.x + Math.cos(p.a) * v));
      p.y = Math.min(LUAS, Math.max(0, p.y + Math.sin(p.a) * v));
      this.food.forEach((f, i) => {
        if (Math.hypot(f[0] - p.x, f[1] - p.y) < p.r) {
          p.r = Math.sqrt(p.r * p.r + 16);
          this.food[i] = titik();
        }
      });
    }
    for (const [, a] of this.players) {
      for (const [ws, b] of this.players) {
        if (a !== b && a.r > b.r * 1.15 && Math.hypot(a.x - b.x, a.y - b.y) < a.r - b.r / 2) {
          a.r = Math.hypot(a.r, b.r);
          ws.send(JSON.stringify({ t: "mati" }));
          ws.close(1000, "dimakan");
          this.hapus(ws);
        }
      }
    }
    const data = JSON.stringify({
      t: "dunia",
      p: [...this.players.values()].map((p) => [p.id, p.nama, p.warna, Math.round(p.x), Math.round(p.y), Math.round(p.r)]),
      f: this.food,
    });
    for (const ws of this.players.keys()) {
      try { ws.send(data); } catch { this.hapus(ws); }
    }
  }
}
