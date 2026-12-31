// A stand-in for Cloudflare's DurableObject base class, for the tests only.
export class DurableObject {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
}
