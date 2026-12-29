import { isPtyNoise, rechnerCommand } from './agent.js';

/** The command `rechner …` of the server program and of the Rechner-Agent's own program (main.ts). */
export function runRechner(args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  // 7.4.1: see isPtyNoise; everything else still ends the agent with a message.
  process.on('uncaughtException', (e) => {
    if (isPtyNoise(e)) return;
    console.error(e);
    process.exit(1);
  });
  return rechnerCommand(args, env);
}
