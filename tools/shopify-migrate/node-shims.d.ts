/**
 * Minimal ambient declarations for the three Node built-ins the migration CLI
 * touches.
 *
 * WHY not just install @types/node: the app targets the Workers runtime, and
 * @types/node is not a dependency of this repo. Adding it would put Node's
 * globals (`process`, `Buffer`, `__dirname`, …) into scope for every file under
 * src/ — which is exactly how `Buffer` or `process.env` ends up silently in
 * Worker code that has neither. Declaring only what this one script uses keeps
 * it inside the normal typecheck without widening the app's global surface.
 *
 * `process` is exported from 'node:process' rather than declared as a global on
 * purpose: the CLI imports it explicitly, so nothing under src/ can reach it.
 */

declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function writeFileSync(path: string, data: string): void;
  export function appendFileSync(path: string, data: string): void;
  export function mkdirSync(path: string, options: { recursive: true }): void;
  export function existsSync(path: string): boolean;
}

declare module 'node:path' {
  export function dirname(path: string): string;
  export function join(...parts: string[]): string;
}

declare module 'node:process' {
  interface ProcessLike {
    argv: string[];
    env: Record<string, string | undefined>;
    exit(code?: number): never;
  }
  const process: ProcessLike;
  export default process;
}
