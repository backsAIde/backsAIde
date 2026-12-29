import { execFile } from 'node:child_process';

/** How a program run with input failed: its exit code (null: killed, not started, or its input was refused). */
export class ChildFailed extends Error {
  constructor(readonly exitCode: number | null) {
    super('child failed');
  }
}

/**
 * Runs a program, writes `input` (if any) to its standard input and answers its output. Review 7.2 (finding 3): a
 * program that ends before it read all of its input makes writing fail (EPIPE); that is an error of this call (a
 * rejected promise), never an uncaught one that would stop the server.
 */
export function execWithInput(file: string, args: string[], o: { env: Record<string, string>; maxBuffer: number; timeout: number }, input?: string | Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    let inputFailed = false;
    const child = execFile(file, args, { env: o.env, maxBuffer: o.maxBuffer, timeout: o.timeout, windowsHide: true }, (err, stdout) => {
      if (err) reject(new ChildFailed(typeof err.code === 'number' ? err.code : null));
      else if (inputFailed) reject(new ChildFailed(null));
      else resolve(stdout);
    });
    child.stdin?.on('error', () => {
      inputFailed = true;
    });
    if (input !== undefined) child.stdin?.end(input);
  });
}
