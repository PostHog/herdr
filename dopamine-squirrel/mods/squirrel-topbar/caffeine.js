// The coffee cup in the top bar: keeps the Mac awake with `caffeinate -dims` (display, idle, disk and
// system sleep) until clicked off, or for a set time (caffeinate -t ends itself). The file keeps its pid and,
// for a timed run, when it ends, so the cup shows the truth after a restart and an off click still finds a
// caffeinate started by an earlier Herdr.
import { exec, appHome } from "herdr";

const pidFile = () => `${appHome()}/caffeinate.pid`;
const sh = (script, ...args) => exec("/bin/sh", ["-c", script, "sh", pidFile(), ...args]);
const ALIVE = 'p=$(head -n1 "$1" 2>/dev/null) && [ -n "$p" ] && ps -p "$p" -o comm= | grep -q caffeinate';

// { on, until }: until is a ms timestamp for a timed run, else null.
export async function caffeinated() {
  const r = await sh(`${ALIVE} && echo on && sed -n 2p "$1"`).catch(() => null);
  const [state, until] = (r?.stdout ?? "").trim().split("\n");
  return { on: state === "on", until: Number(until) || null };
}

// seconds: null keeps it on until clicked off. Starting again replaces a running one, so a new time wins.
export async function setCaffeinated(on, seconds = null) {
  await sh(`${ALIVE} && kill "$p"; rm -f "$1"`);
  if (on) {
    const until = seconds ? String(Date.now() + seconds * 1000) : "";
    await sh('nohup caffeinate -dims $3 >/dev/null 2>&1 & printf "%s\\n%s\\n" "$!" "$2" > "$1"', until, seconds ? `-t ${Math.round(seconds)}` : "");
  }
  return caffeinated();
}

export function left(until) {
  const m = Math.max(0, Math.ceil((until - Date.now()) / 60000));
  return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`;
}
