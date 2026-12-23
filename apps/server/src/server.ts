import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { parseClientMessage, type ServerMsg } from '@poker/game';
import { Hub, RoomError, type Conn, type HubLimits, type Player, type Room, type RoomOptions } from './room';
import { isLoopback } from './network';
import { securityHeaders, serveStatic } from './static';

/**
 * The game server: one web address that serves the game to browsers and runs
 * the online tables over a live connection at /ws.
 */

export interface GameServerOptions extends RoomOptions {
  /** The built game (apps/client/dist). Null serves only the live connection. */
  staticDir: string | null;
  /**
   * Web pages allowed to connect, e.g. https://poker.example.com. By default
   * only pages served from this same address can.
   */
  allowedOrigins?: string[];
  /**
   * Where to read a visitor's real address when something passes connections on.
   *   'cloudflare'  a Cloudflare Tunnel running on this same computer (its CF-Connecting-IP
   *                 header). Devices that connect directly are known by their own address.
   *   'forwarded'   one proxy of your own that adds to X-Forwarded-For. Only safe when
   *                 nothing can reach the server except through it.
   */
  trustProxy?: 'cloudflare' | 'forwarded' | null;
  /** This computer's addresses on the home network, for invite links made on the computer itself. */
  homeAddresses?: () => string[];
  limits?: Partial<HubLimits & ConnectionLimits>;
  log?: (line: string) => void;
}

export interface ConnectionLimits {
  /** Messages a connection can send in a burst, and per second after that. */
  burst: number;
  perSecond: number;
  /** Wrong codes or tokens before a connection is closed. */
  maxFailedJoins: number;
  /** Wrong codes or tokens from one address in ten minutes before it has to wait. */
  maxFailedJoinsPerAddress: number;
  /** Open connections from one address. */
  perAddress: number;
  maxConnections: number;
  heartbeatMs: number;
}

const DEFAULT_CONNECTION_LIMITS: ConnectionLimits = {
  burst: 30,
  perSecond: 10,
  maxFailedJoins: 20,
  maxFailedJoinsPerAddress: 100,
  perAddress: 32,
  maxConnections: 2000,
  heartbeatMs: 30_000,
};

export interface GameServer {
  server: Server;
  hub: Hub;
  listen(port: number, host?: string): Promise<number>;
  close(): Promise<void>;
}

interface Client {
  ws: WebSocket;
  conn: Conn;
  address: string;
  room: Room | null;
  player: Player | null;
  tokens: number;
  refilledAt: number;
  failedJoins: number;
  alive: boolean;
}

export function createGameServer(options: GameServerOptions): GameServer {
  const limits = { ...DEFAULT_CONNECTION_LIMITS, ...options.limits };
  const hub = new Hub(options, options.limits);
  const log = options.log ?? (() => {});
  const perAddress = new Map<string, number>();
  /** Wrong codes per address, so nobody can guess their way into a table. Cleared every ten minutes. */
  let failedByAddress = new Map<string, number>();
  const clients = new Set<Client>();

  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path === '/healthz') {
      securityHeaders(res);
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end('ok');
      return;
    }
    if (path === '/network.json') {
      // Only for someone sitting at this computer: a visitor from outside doesn't get to see home addresses.
      const local = isLoopback(req.socket.remoteAddress) && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '');
      const at = (server.address() as AddressInfo).port;
      const links = local ? (options.homeAddresses?.() ?? []).map((a) => `http://${a}:${at}`) : [];
      securityHeaders(res);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ links }));
      return;
    }
    if (options.staticDir) {
      serveStatic(options.staticDir, req, res);
      return;
    }
    securityHeaders(res);
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });

  function addressOf(req: IncomingMessage): string {
    if (options.trustProxy === 'cloudflare' && isLoopback(req.socket.remoteAddress)) {
      const visitor = req.headers['cf-connecting-ip'];
      if (typeof visitor === 'string' && visitor) return visitor;
    } else if (options.trustProxy === 'forwarded') {
      // The proxy adds the real address at the end. Anything before it came from the visitor, who could have made it up.
      const last = String(req.headers['x-forwarded-for'] ?? '').split(',').pop()!.trim();
      if (last) return last;
    }
    return req.socket.remoteAddress ?? 'unknown';
  }

  function originAllowed(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    if (!origin) return true; // Not a browser: nothing for another web page to borrow.
    if (options.allowedOrigins?.includes(origin)) return true;
    try {
      return new URL(origin).host === req.headers.host;
    } catch {
      return false;
    }
  }

  server.on('upgrade', (req, socket, head) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    const address = addressOf(req);
    const refuse = (status: string) => {
      socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    };
    if (path !== '/ws') return refuse('404 Not Found');
    if (!originAllowed(req)) return refuse('403 Forbidden');
    if (clients.size >= limits.maxConnections || (perAddress.get(address) ?? 0) >= limits.perAddress) {
      return refuse('503 Service Unavailable');
    }
    wss.handleUpgrade(req, socket, head, (ws) => welcome(ws, address));
  });

  function welcome(ws: WebSocket, address: string): void {
    perAddress.set(address, (perAddress.get(address) ?? 0) + 1);
    const conn: Conn = {
      send: (msg: ServerMsg) => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
      },
      close: () => ws.close(1000),
    };
    const client: Client = {
      ws,
      conn,
      address,
      room: null,
      player: null,
      tokens: limits.burst,
      refilledAt: Date.now(),
      failedJoins: 0,
      alive: true,
    };
    clients.add(client);

    ws.on('pong', () => {
      client.alive = true;
    });
    ws.on('message', (data, isBinary) => {
      if (isBinary || !takeToken(client)) {
        if (client.tokens < -limits.burst) ws.terminate();
        else conn.send({ t: 'error', code: 'rate', message: 'Slow down a little.' });
        return;
      }
      onMessage(client, data.toString());
    });
    ws.on('close', () => {
      clients.delete(client);
      const n = (perAddress.get(address) ?? 1) - 1;
      if (n <= 0) perAddress.delete(address);
      else perAddress.set(address, n);
      if (client.room && client.player) client.room.disconnect(client.player, conn);
    });
    ws.on('error', () => ws.terminate());
  }

  function takeToken(c: Client): boolean {
    const now = Date.now();
    c.tokens = Math.min(limits.burst, c.tokens + ((now - c.refilledAt) / 1000) * limits.perSecond);
    c.refilledAt = now;
    c.tokens -= 1;
    return c.tokens >= 0;
  }

  function onMessage(c: Client, raw: string): void {
    const msg = parseClientMessage(raw);
    if (!msg) {
      c.conn.send({ t: 'error', code: 'bad-message', message: "The server didn't understand that." });
      return;
    }
    if (msg.t === 'ping') {
      c.conn.send({ t: 'pong' });
      return;
    }
    try {
      if (msg.t === 'create' || msg.t === 'join' || msg.t === 'resume') {
        if ((failedByAddress.get(c.address) ?? 0) >= limits.maxFailedJoinsPerAddress) {
          throw new RoomError('rate', 'Too many wrong codes. Wait a few minutes and try again.');
        }
        if (c.player && c.room) c.room.leave(c.player);
        c.room = null;
        c.player = null;
        const seated =
          msg.t === 'create'
            ? hub.create(msg.name, msg.settings, c.conn)
            : (() => {
                const room = hub.find(msg.code);
                const player = msg.t === 'join' ? room.add(msg.name, c.conn) : room.resume(msg.token, c.conn);
                return { room, player };
              })();
        c.room = seated.room;
        c.player = seated.player;
        if (msg.t === 'create') log(`table ${seated.room.code} opened (${hub.rooms.size} open)`);
        return;
      }
      if (!c.room || !c.player) {
        c.conn.send({ t: 'error', code: 'no-room', message: 'Join a table first.' });
        return;
      }
      const room = c.room;
      const player = c.player;
      if (msg.t === 'leave') {
        c.room = null;
        c.player = null;
      }
      room.handle(player, msg);
    } catch (err) {
      if (!(err instanceof RoomError)) {
        log(`error: ${(err as Error).stack ?? err}`);
        c.conn.send({ t: 'error', code: 'bad-message', message: 'Something went wrong on the server.' });
        return;
      }
      c.conn.send({ t: 'error', code: err.code, message: err.message });
      if (err.code === 'no-room' || err.code === 'bad-token') {
        c.failedJoins += 1;
        failedByAddress.set(c.address, (failedByAddress.get(c.address) ?? 0) + 1);
        if (c.failedJoins >= limits.maxFailedJoins) c.ws.close(1008, 'Too many tries');
      }
    }
  }

  const heartbeat = setInterval(() => {
    for (const c of clients) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      c.ws.ping();
    }
  }, limits.heartbeatMs);
  heartbeat.unref();
  const sweeper = setInterval(() => hub.sweep(), 60_000);
  sweeper.unref();
  const forgiver = setInterval(() => {
    failedByAddress = new Map();
  }, 10 * 60_000);
  forgiver.unref();

  return {
    server,
    hub,
    listen(port, host) {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          resolve((server.address() as AddressInfo).port);
        });
      });
    },
    close() {
      clearInterval(heartbeat);
      clearInterval(sweeper);
      clearInterval(forgiver);
      hub.close();
      for (const c of clients) c.ws.terminate();
      wss.close();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
