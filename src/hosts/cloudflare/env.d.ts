declare namespace Cloudflare {
  interface Env extends Partial<import('../../server/auth.ts').AuthEnv> {
    DB: D1Database;
  }
}

interface Env extends Cloudflare.Env {}
