import { randomUUID } from 'node:crypto';
import { Logger, type OnModuleDestroy } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  type WsResponse,
} from '@nestjs/websockets';
import { WebSocket, type WebSocketServer as WsServer } from 'ws';

export const SERVER_TIME_INTERVAL_MS = 1000;

/**
 * Lesson 01: the smallest useful native WebSocket gateway.
 *
 * Messages use Nest WsAdapter's routing convention `{ event, data }`:
 * the adapter reads `event` to pick the @SubscribeMessage handler.
 * Lesson 02 replaces this with our own typed protocol (type/seq/timestamp/payload).
 */
@WebSocketGateway({ path: '/ws' })
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  private readonly logger = new Logger(RealtimeGateway.name);
  /** One id per open socket, so logs and the UI can tell connections apart. */
  private readonly clientIds = new Map<WebSocket, string>();
  private serverTimeTimer: NodeJS.Timeout | undefined;

  @WebSocketServer()
  private server!: WsServer;

  afterInit(): void {
    // Server push: nobody asked for this message. HTTP request/response cannot do that.
    this.serverTimeTimer = setInterval(() => this.broadcastServerTime(), SERVER_TIME_INTERVAL_MS);
  }

  handleConnection(client: WebSocket): void {
    const clientId = randomUUID();
    this.clientIds.set(client, clientId);
    this.logger.log(`connected ${clientId} (open: ${this.clientIds.size})`);
    this.send(client, 'welcome', { clientId, serverTime: new Date().toISOString() });
  }

  handleDisconnect(client: WebSocket): void {
    const clientId = this.clientIds.get(client);
    this.clientIds.delete(client);
    this.logger.log(`disconnected ${clientId ?? 'unknown'} (open: ${this.clientIds.size})`);
  }

  /** Request/response over the socket: the returned value is sent back to the same client. */
  @SubscribeMessage('echo')
  handleEcho(
    @ConnectedSocket() client: WebSocket,
    @MessageBody() data: unknown,
  ): WsResponse<unknown> {
    this.logger.debug(
      `echo from ${this.clientIds.get(client) ?? 'unknown'} - data: ${JSON.stringify(data)}`,
    );
    return { event: 'echo', data };
  }

  onModuleDestroy(): void {
    // Timers outlive sockets unless cleared: always clean up on shutdown.
    clearInterval(this.serverTimeTimer);
  }

  private broadcastServerTime(): void {
    // this.server is the underlying `ws` WebSocketServer; .clients holds every connected socket.
    if (this.server.clients.size === 0) return;
    const message = JSON.stringify({ event: 'server-time', data: new Date().toISOString() });
    for (const client of this.server.clients) {
      // Only OPEN sockets can send. CLOSING/CLOSED sockets would throw or drop the frame.
      if (client.readyState === WebSocket.OPEN) client.send(message);
    }
  }

  private send(client: WebSocket, event: string, data: unknown): void {
    if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify({ event, data }));
  }
}
