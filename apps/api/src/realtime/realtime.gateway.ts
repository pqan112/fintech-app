import { Inject, Logger, type OnModuleDestroy } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
} from '@nestjs/websockets';
import { parseClientCommand } from '@fintech/shared';
import type { WebSocket } from 'ws';
import { MARKET_DATA_PROVIDER, type MarketDataProvider } from '../market/market-data-provider.js';
import { CommandHandler } from './command-handler.js';
import { ConnectionRegistry } from './connection-registry.js';
import { RAW_FRAME } from './ws-adapter.js';

export const SERVER_TIME_INTERVAL_MS = 1000;

/**
 * Lesson 02: the gateway is the protocol BOUNDARY, nothing more.
 *
 *   raw text ──► parseClientCommand (zod) ──ok──► CommandHandler (business)
 *                                        └─err─► ERROR event back to the sender
 *
 * It owns connection lifecycle and validation. It does not know what SUBSCRIBE means,
 * and it does not build envelopes (ClientConnection.send does).
 */
@WebSocketGateway({ path: '/ws' })
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  private readonly logger = new Logger(RealtimeGateway.name);
  private serverTimeTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly registry: ConnectionRegistry,
    private readonly commands: CommandHandler,
    @Inject(MARKET_DATA_PROVIDER) private readonly market: MarketDataProvider,
  ) {}

  afterInit(): void {
    // Server push: nobody asked for this message. HTTP request/response cannot do that.
    this.serverTimeTimer = setInterval(() => this.broadcastServerTime(), SERVER_TIME_INTERVAL_MS);
  }

  handleConnection(socket: WebSocket): void {
    const connection = this.registry.add(socket);
    this.logger.log(`connected ${connection.id} (open: ${this.registry.size})`);
    connection.send('WELCOME', { clientId: connection.id, serverTime: new Date().toISOString() });
    // New clients learn the current simulator rate without asking.
    connection.send('SIMULATOR_STATUS', { rate: this.market.rate });
  }

  handleDisconnect(socket: WebSocket): void {
    const connection = this.registry.remove(socket);
    this.logger.log(`disconnected ${connection?.id ?? 'unknown'} (open: ${this.registry.size})`);
  }

  /** Every frame lands here as raw text (see ws-adapter.ts). */
  @SubscribeMessage(RAW_FRAME)
  handleFrame(@ConnectedSocket() socket: WebSocket, @MessageBody() raw: string): void {
    const connection = this.registry.get(socket);
    if (!connection) return;

    const result = parseClientCommand(raw);
    if (!result.ok) {
      // Debug level: a public socket must not let any client flood the logs.
      this.logger.debug(`rejected frame from ${connection.id}: ${result.error.code}`);
      connection.send('ERROR', result.error);
      return;
    }
    this.commands.handle(connection, result.value);
  }

  onModuleDestroy(): void {
    // Timers outlive sockets unless cleared: always clean up on shutdown.
    clearInterval(this.serverTimeTimer);
  }

  private broadcastServerTime(): void {
    const serverTime = new Date().toISOString();
    for (const connection of this.registry.all()) connection.send('SERVER_TIME', { serverTime });
  }
}
