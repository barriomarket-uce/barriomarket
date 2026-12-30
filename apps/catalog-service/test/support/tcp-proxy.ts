import { type AddressInfo, connect, createServer, type Server, type Socket } from 'node:net';

/** In front of Redis: lets the traffic through, holds it without closing anything, or refuses the connections. */
export class TcpProxy {
  mode: 'ok' | 'hang' | 'down' = 'ok';
  private server?: Server;
  private readonly sockets = new Set<Socket>();

  constructor(
    private readonly host: string,
    private readonly port: number,
  ) {}

  async start(): Promise<number> {
    this.server = createServer((client) => {
      if (this.mode === 'down') return void client.destroy();
      const target = connect(this.port, this.host);
      for (const [from, to] of [[client, target], [target, client]]) {
        this.sockets.add(from);
        from.on('data', (chunk) => {
          if (this.mode !== 'hang') to.write(chunk);
        });
        from.on('error', () => undefined);
        from.on('close', () => {
          this.sockets.delete(from);
          to.destroy();
        });
      }
    });
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    return (this.server.address() as AddressInfo).port;
  }

  cut(): void {
    this.mode = 'down';
    for (const socket of this.sockets) socket.destroy();
  }

  async stop(): Promise<void> {
    this.cut();
    await new Promise((resolve) => this.server?.close(resolve));
  }
}
