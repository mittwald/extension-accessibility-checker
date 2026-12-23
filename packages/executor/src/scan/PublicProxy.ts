import dns from "node:dns";
import http from "node:http";
import net, { type AddressInfo, type LookupFunction } from "node:net";
import type { Duplex } from "node:stream";
import { logger } from "../logger.js";
import { isPublicAddress } from "./publicAddress.js";

const log = logger.child({ module: "PublicProxy" });

const CONNECT_TIMEOUT_MS = 30_000;

// The web app explains these Chrome errors to the user
const chromeErrors: Record<string, string> = {
  ENOTFOUND: "net::ERR_NAME_NOT_RESOLVED",
  EAI_AGAIN: "net::ERR_NAME_NOT_RESOLVED",
  ECONNREFUSED: "net::ERR_CONNECTION_REFUSED",
  ETIMEDOUT: "net::ERR_TIMED_OUT",
};

const proxyErrors = /net::ERR_(TUNNEL_CONNECTION_FAILED|EMPTY_RESPONSE)/;

class NonPublicAddressError extends Error {
  public readonly code = "ENOTPUBLIC";
}

// Runs for every connection, so the checked address is the one connected to.
const lookupPublicAddress: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) {
      callback(error, "", 0);
      return;
    }
    const publicAddresses = addresses.filter(({ address }) =>
      isPublicAddress(address),
    );
    if (publicAddresses.length === 0) {
      callback(new NonPublicAddressError("Address is not public"), "", 0);
      return;
    }
    if (options.all) {
      callback(null, publicAddresses);
      return;
    }
    callback(null, publicAddresses[0].address, publicAddresses[0].family);
  });
};

function connectToPublicHost(hostname: string, port: number): net.Socket {
  const host = hostname.replace(/^\[|\]$/g, "");
  // IP addresses are connected to without a lookup
  if (net.isIP(host) !== 0 && !isPublicAddress(host)) {
    const socket = new net.Socket();
    // Leaves time to register the error handlers
    setImmediate(() =>
      socket.destroy(new NonPublicAddressError("Address is not public")),
    );
    return socket;
  }

  const socket = net.connect({ host, port, lookup: lookupPublicAddress });
  const timeout = setTimeout(() => {
    socket.destroy(
      Object.assign(new Error("Connect timeout"), { code: "ETIMEDOUT" }),
    );
  }, CONNECT_TIMEOUT_MS);
  socket.once("connect", () => clearTimeout(timeout));
  socket.once("close", () => clearTimeout(timeout));
  return socket;
}

/**
 * Forward proxy for the scan browsers. It resolves the hosts on its own and
 * only connects to public addresses, which covers redirects and subrequests.
 */
export class PublicProxy {
  private readonly server = http.createServer();
  private readonly sockets = new Set<Duplex>();
  private lastChromeError?: string;

  private constructor() {
    this.server.on("connection", (socket) => this.track(socket));
    this.server.on("request", (req, res) => this.handleRequest(req, res));
    this.server.on("connect", (req, socket, head) =>
      this.handleConnect(req, socket, head),
    );
  }

  public static async start(): Promise<PublicProxy> {
    const proxy = new PublicProxy();
    await new Promise<void>((resolve, reject) => {
      proxy.server.once("error", reject);
      proxy.server.listen(0, "127.0.0.1", resolve);
    });
    return proxy;
  }

  public get url(): string {
    const { port } = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  public close() {
    this.server.close();
    this.sockets.forEach((socket) => socket.destroy());
  }

  /** Replaces errors caused by the proxy with the error Chrome would report. */
  public restoreChromeError(error: unknown): unknown {
    if (!(error instanceof Error) || !this.lastChromeError) {
      return error;
    }
    if (!proxyErrors.test(error.message)) {
      return error;
    }
    return new Error(error.message.replace(proxyErrors, this.lastChromeError), {
      cause: error,
    });
  }

  private track(socket: Duplex) {
    this.sockets.add(socket);
    socket.once("close", () => this.sockets.delete(socket));
  }

  private onUpstreamError(host: string, error: NodeJS.ErrnoException) {
    // With multiple addresses the code is only set on the inner errors
    const code =
      error.code ??
      (error instanceof AggregateError ? error.errors[0]?.code : undefined);
    log.debug("Connection to %s failed: %s", host, code ?? error.message);
    this.lastChromeError =
      chromeErrors[code ?? ""] ?? "net::ERR_ADDRESS_UNREACHABLE";
  }

  private handleConnect(
    req: http.IncomingMessage,
    client: Duplex,
    head: Buffer,
  ) {
    client.on("error", () => client.destroy());

    const target = URL.parse(`http://${req.url}`);
    if (!target) {
      client.end("HTTP/1.1 400 Bad Request\r\n\r\n");
      return;
    }

    let connected = false;
    const upstream = connectToPublicHost(
      target.hostname,
      Number(target.port || 80),
    );
    this.track(upstream);
    upstream.once("connect", () => {
      connected = true;
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("error", (error) => {
      if (connected) {
        client.destroy();
        return;
      }
      this.onUpstreamError(target.host, error);
      client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    });
    client.once("close", () => upstream.destroy());
    upstream.once("close", () => {
      if (connected) {
        client.end();
      }
    });
  }

  private handleRequest(req: http.IncomingMessage, res: http.ServerResponse) {
    const target = URL.parse(req.url ?? "");
    if (target?.protocol !== "http:") {
      res.writeHead(400).end();
      return;
    }

    const headers = { ...req.headers };
    delete headers["proxy-connection"];
    delete headers["proxy-authorization"];

    const upstream = http.request(
      target,
      {
        method: req.method,
        headers,
        createConnection: () =>
          connectToPublicHost(target.hostname, Number(target.port || 80)),
      },
      (upstreamResponse) => {
        res.writeHead(
          upstreamResponse.statusCode ?? 502,
          upstreamResponse.headers,
        );
        upstreamResponse.pipe(res);
        upstreamResponse.on("error", () => res.destroy());
      },
    );
    upstream.on("error", (error) => {
      this.onUpstreamError(target.host, error);
      // An error page would be scanned like the page itself
      res.destroy();
    });
    res.once("close", () => upstream.destroy());
    req.pipe(upstream);
  }
}
