import { bridge } from '../bridge.js';
import { runRechner } from './run.js';

/**
 * 9.2.1: the Rechner-Agent as a program of its own (dist/backsaide-rechner.cjs, scripts/build-rechner.mjs). The Windows
 * package held the whole server until 9.2.0, with the embedded app and web page (35 MB); the agent needs none of it.
 * The same two commands as in the server program: `rechner …`, and `mcp` for the Claude Code it starts (agent.ts writeMcp).
 */
async function main([cmd, ...args]: string[]): Promise<void> {
  if (cmd === 'mcp') return bridge(process.env);
  if (cmd === 'rechner') {
    process.exitCode = await runRechner(args, process.env);
    return;
  }
  console.error('Use: rechner koppeln|start|status|werkzeuge|trennen | mcp');
  process.exitCode = 2;
}

main(process.argv.slice(2)).catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : 'unknown error');
  process.exitCode = 1;
});
