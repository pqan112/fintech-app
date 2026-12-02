import { Inject, Logger, type OnModuleDestroy } from '@nestjs/common';
import {
  WebSocketGateway,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
} from '@nestjs/websockets';
import {
  COMMAND_TYPES,
  isCommandType,
  parseCommand,
  type CommandAck,
  type CommandType,
  type ProtocolError,
} from '@fintech/shared';
import type { Server, Socket } from 'socket.io';
import { MARKET_DATA_PROVIDER, type MarketDataProvider } from '../market/market-data-provider.js';
import { ServerMetrics } from '../observability/server-metrics.js';
import type { ClientConnection } from './client-connection.js';
import { CommandHandler } from './command-handler.js';
import { ConnectionRegistry } from './connection-registry.js';
import { MarketEventPublisher } from './market-event-publisher.js';

export const SERVER_TIME_INTERVAL_MS = 1000;

type Ack = (ack: CommandAck<CommandType>) => void;
/** What socket.use() receives: [eventName, ...args], the ack callback last if there is one. */
type Packet = [string, ...unknown[]];

/**
 * Lesson 02: the gateway is the protocol BOUNDARY, nothing more.
 *
 *   socket.io packet ─► socket.use: rate limit (Lesson 14), unknown name ─► socket.on(type): parseCommand (zod)
 *                                                                ├─ok──► CommandHandler ─► ack({ ok: true, data })
 *                                                                └─err─► ack({ ok: false, error })
 *
 * Socket.IO migration: no raw frames, no JSON.parse, no heartbeat timer, no requestId.
 * Socket.IO decodes the message and gives us (eventName, payload, ack).
 */
@WebSocketGateway()
export class RealtimeGateway
  implements
    OnGatewayInit<Server>,
    OnGatewayConnection<Socket>,
    OnGatewayDisconnect<Socket>,
    OnModuleDestroy
{
  private readonly logger = new Logger(RealtimeGateway.name);
  private serverTimeTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly registry: ConnectionRegistry,
    private readonly commands: CommandHandler,
    @Inject(MARKET_DATA_PROVIDER) private readonly market: MarketDataProvider,
    private readonly publisher: MarketEventPublisher,
    private readonly metrics: ServerMetrics,
  ) {}

  afterInit(server: Server): void {
    this.registry.attach(server);
    // Lesson 14 metrics: Engine.IO reports every packet it creates for a client. Counting
    // here sees room broadcasts too (one emit, N packets), which our code never loops over.
    server.engine.on('connection', (conn: EngineConnection) => {
      conn.on('packetCreate', (packet) => {
        if (packet.type === 'message') this.metrics.sent(sizeOf(packet.data));
      });
    });
    // Server push: nobody asked for this message. HTTP request/response cannot do that.
    this.serverTimeTimer = setInterval(() => this.broadcastServerTime(), SERVER_TIME_INTERVAL_MS);
  }

  handleConnection(socket: Socket): void {
    const connection = this.registry.add(socket);
    this.logger.log(`connected ${connection.id} (open: ${this.registry.size})`);
    // Lesson 14: socket.use runs for every incoming packet BEFORE its listeners (socket.on).
    // Rate limiting here means a flood never reaches validation (zod costs CPU).
    socket.use((packet, next) => this.gate(connection, packet as Packet, next));
    // One listener per command name; the generic handler validates and dispatches.
    // NOT socket.onAny: Socket.IO calls onAny listeners BEFORE the socket.use middleware,
    // so a catch-all handler would bypass the rate limit (a test caught exactly that).
    for (const type of COMMAND_TYPES) {
      socket.on(type, (...args: unknown[]) => this.onCommand(connection, type, args));
    }

    connection.send('WELCOME', {
      clientId: connection.id,
      serverTime: new Date().toISOString(),
      // Lesson 05: lets the client notice a server restart (market seq restarted at 1).
      epoch: this.publisher.epoch,
    });
    // New clients learn the current simulator rate without asking.
    connection.send('SIMULATOR_STATUS', { rate: this.market.rate });
  }

  handleDisconnect(socket: Socket): void {
    const connection = this.registry.remove(socket);
    this.logger.log(`disconnected ${connection?.id ?? 'unknown'} (open: ${this.registry.size})`);
  }

  onModuleDestroy(): void {
    // Timers outlive sockets unless cleared: always clean up on shutdown.
    clearInterval(this.serverTimeTimer);
  }

  private onCommand(connection: ClientConnection, event: CommandType, args: unknown[]): void {
    const ack = typeof args.at(-1) === 'function' ? (args.pop() as Ack) : undefined;
    const result = parseCommand(event, args[0]);
    if (!result.ok) {
      // Debug level: a public socket must not let any client flood the logs.
      this.logger.debug(`rejected ${event} from ${connection.id}: ${result.error.code}`);
      this.metrics.rejectedFrame(result.error.code);
      this.reply(connection, ack, result.error);
      return;
    }
    if (!ack) {
      // Without an ack the client cannot get the answer (or know it failed). Refuse loudly.
      this.reply(connection, ack, {
        code: 'INVALID_MESSAGE',
        message: 'commands must be sent with an ack (emitWithAck)',
      });
      return;
    }
    ack({ ok: true, data: this.commands.handle(connection, result.value) });
  }

  /** Errors go back in the ack when there is one, else as a pushed ERROR event. */
  private reply(connection: ClientConnection, ack: Ack | undefined, error: ProtocolError): void {
    if (ack) ack({ ok: false, error });
    else connection.send('ERROR', error);
  }

  /**
   * Middleware for every incoming packet. Not calling next() drops the packet: no listener runs.
   * 1. Lesson 14 rate limit: one token per packet.
   * 2. Unknown event name: answer UNSUPPORTED_TYPE (no listener exists, it would vanish silently).
   */
  private gate(connection: ClientConnection, packet: Packet, next: (err?: Error) => void) {
    this.metrics.frameIn();
    const last = packet.at(-1);
    const ack = typeof last === 'function' ? (last as Ack) : undefined;
    const verdict = connection.rateLimit();
    if (verdict === 'allow') {
      if (isCommandType(packet[0])) return next();
      this.metrics.rejectedFrame('UNSUPPORTED_TYPE');
      this.reply(connection, ack, {
        code: 'UNSUPPORTED_TYPE',
        message: `Unsupported type "${String(packet[0]).slice(0, 64)}"`,
      });
      return;
    }
    this.metrics.rateLimitedCommand();
    if (verdict === 'reject-first') {
      this.reply(connection, ack, {
        code: 'RATE_LIMITED',
        message: 'too many commands: slow down or you will be disconnected',
      });
    } else if (verdict === 'close') {
      this.metrics.rateLimitClose();
      this.logger.warn(`rate limit: disconnecting ${connection.id}`);
      // setImmediate, not now: Socket.IO runs accepted packets' listeners on process.nextTick.
      // Kicking synchronously would silently drop commands we already accepted (a test caught it).
      setImmediate(() => connection.kick());
    }
    // 'reject': silent. The client's emitWithAck times out on its own.
  }

  private broadcastServerTime(): void {
    const serverTime = new Date().toISOString();
    for (const connection of this.registry.all()) connection.send('SERVER_TIME', { serverTime });
  }
}

/** The part of an Engine.IO connection we listen to (its full type is not exported cleanly). */
interface EngineConnection {
  on(event: 'packetCreate', listener: (packet: { type: string; data?: unknown }) => void): void;
}

/** Bytes of an encoded packet: a string for JSON, a Buffer for binary. */
function sizeOf(data: unknown): number {
  if (typeof data === 'string') return data.length;
  if (data instanceof Uint8Array) return data.byteLength;
  return 0;
}
