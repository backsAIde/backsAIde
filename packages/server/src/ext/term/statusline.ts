/**
 * 7.7.0: the status line of Claude Code in the cockpit. Claude Code hands its status line command a JSON with the
 * model, the context fill and, for claude.ai subscribers, the use of the 5-hour and weekly limits (`rate_limits`). The
 * cockpit starts Claude with its own status line that prints them in one German line; the page reads that line from
 * the terminal output (the Kommandozentrale shows the limits). No credentials are read anywhere.
 *
 * The script has no single quotes (it stands in single quotes in a shell command) and prints only numbers and the
 * model name Claude Code gave it.
 */
export const STATUSLINE_JS = [
  'let s="";',
  'process.stdin.on("data",(d)=>{s+=d;}).on("end",()=>{',
  'let j={};try{j=JSON.parse(s);}catch(e){}',
  'const n=(x)=>typeof x==="number"&&isFinite(x)?Math.max(0,Math.min(100,Math.round(x))):null;',
  'const m=String((j.model&&j.model.display_name)||"Claude").replace(/[^\\w .()-]/g,"").slice(0,40);',
  'const c=n(j.context_window&&j.context_window.used_percentage);',
  'const r=j.rate_limits||{};',
  'const w=(x,l)=>{const p=n(x&&x.used_percentage);if(p===null)return"";let t=l+" "+p+" %";',
  'if(x&&typeof x.resets_at==="number"){const d=new Date(x.resets_at*1000);',
  'if(!isNaN(d.getTime()))t+=" bis "+d.toLocaleString("de-DE",{weekday:"short",hour:"2-digit",minute:"2-digit"});}return t;};',
  'const a=[w(r.five_hour,"5 Std."),w(r.seven_day,"Woche")].filter(Boolean).join(" \\u00b7 ");',
  'process.stdout.write(m+(c!==null?" \\u00b7 Kontext "+c+" %":"")+" \\u00b7 Abo: "+(a||"noch keine Angabe")+"\\n");',
  '});',
].join('');

/** The status line command for a node program at `node` (inline, for the server's own Linux and test sessions). */
export function statusCommand(node: string): string {
  if (/['\n]/.test(node)) throw new Error('bad node path');
  return `'${node}' -e '${STATUSLINE_JS}'`;
}

/** The `--settings` value for Claude Code: only the status line, everything else stays the person's own. */
export function statusSettings(command: string): string {
  return JSON.stringify({ statusLine: { type: 'command', command, padding: 0 } });
}
