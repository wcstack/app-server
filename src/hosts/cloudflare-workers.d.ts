declare module "cloudflare:workers" {
  export const env: any;
  export class DurableObject {
    protected readonly ctx: any;
    constructor(ctx: any, env: any);
  }
}
