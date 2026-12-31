// Lets Node load the Worker's code: "cloudflare:workers" exists only on Cloudflare, so a small stand-in is used here.
import { register } from 'node:module';
register('./hooks.mjs', import.meta.url);
