// Minimal ambient Deno global declarations for IDE TypeScript checking
// of Supabase Edge Functions when the Deno VS Code extension isn't active.

declare namespace Deno {
  export const env: {
    get(key: string): string | undefined;
    set(key: string, value: string): void;
    delete(key: string): void;
    toObject(): Record<string, string>;
  };

  export interface NetAddr {
    transport: "tcp" | "udp";
    hostname: string;
    port: number;
  }

  export interface ServeHandlerInfo {
    remoteAddr: NetAddr;
    completed: Promise<void>;
  }

  export type ServeHandler = (
    request: Request,
    info: ServeHandlerInfo,
  ) => Response | Promise<Response>;

  export interface ServeOptions {
    port?: number;
    hostname?: string;
    signal?: AbortSignal;
    onError?: (error: unknown) => Response | Promise<Response>;
    onListen?: (localAddr: NetAddr) => void;
  }

  export interface HttpServer {
    finished: Promise<void>;
    shutdown(): Promise<void>;
  }

  export function serve(handler: ServeHandler): HttpServer;
  export function serve(options: ServeOptions, handler: ServeHandler): HttpServer;
}

declare module "npm:@supabase/supabase-js@2" {
  export function createClient(
    supabaseUrl: string,
    supabaseKey: string,
    options?: Record<string, unknown>,
  ): any;
}
