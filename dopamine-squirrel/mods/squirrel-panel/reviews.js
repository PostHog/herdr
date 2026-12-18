import { div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { agents, panes, terminals, run, theme, setAgentOrder, shared, setShared, home, exec, openOverlay } from "herdr";
import { REVIEW_SESSIONS, ANSWERS_SEEN } from "./shared.js";
import { clouds, skyBase, sky } from "./sky.js";

const AI_TRIAGE = "squirrel.ai-triage";
const REVIEW_PICK = "squirrel.review-pick";
const AI_FEEDBACK = "squirrel.ai-triage-feedback";
// When you last opened each PR's row: comments after that light its blue dot.
const SEEN = "squirrel.seen";
import { NAMES, VIEW, GITHUB, TRIAGED, REVIEW_PANES, VISITED, ROW, HEADER, COLS, MAX_ROWS, LINE, STALE_MS, CARD_W, CARD_H, GAP, now, settings, ago, order, newest } from "./shared.js";

const LEAVE_MS = 550;
const ANSWERS_H = 32;
// Antigravity on the Google AI Ultra plan, offered next to the Claude subscriptions for a fresh review.
const AGY = "agy", GEMINI_MODEL = "gemini-4-neon-high";
const AGY_PROFILE = { name: "Antigravity", configDir: AGY, tone: 2 };
const agyBin = () => `${home()}/.local/bin/agy`;
const AGY_CONVERSATIONS = () => `${home()}/.gemini/antigravity-cli/conversations`;
const agyConversations = async () => {
  const r = await exec("/bin/sh", ["-c", 'ls "$1" 2>/dev/null', "sh", AGY_CONVERSATIONS()]).catch(() => null);
  return new Set((r?.stdout ?? "").split("\n").filter((f) => f.endsWith(".db")).map((f) => f.slice(0, -3)));
};

// The env prefix that runs claude on a subscription: none for ~/.claude, Claude's default (as in squirrel-topbar).
function accountEnv(configDir) {
  const dir = (configDir ?? "~/.claude").replace(/^~/, home()).replace(/\/$/, "");
  return dir === `${home()}/.claude` ? [] : ["env", `CLAUDE_CONFIG_DIR=${dir}`];
}

// Stacked PRs: one based on another PR's branch. Each stack stays together, bottom first (the one to
// review first), where its earliest member would sort. `all` is the whole queue, so a PR whose parent is
// in the other list (done) still knows it.
// Reviews' action columns: CC, then the DONE / WATCH (or SEEN) boxes.
const CC_W = 24, TICK_W = 26;

function stackOrder(list, all) {
  const byHead = new Map(all.filter((p) => p.head).map((p) => [`${p.repo}:${p.head}`, p]));
  const parentOf = (p) => { const q = p.stacked && byHead.get(`${p.repo}:${p.base}`); return q && q.url !== p.url ? q : null; };
  const inList = new Set(list.map((p) => p.url)), children = new Map();
  for (const p of list) {
    const q = parentOf(p);
    if (q && inList.has(q.url)) children.set(q.url, [...(children.get(q.url) ?? []), p]);
  }
  const rootOf = (p) => {
    for (const seen = new Set([p.url]); ;) {
      const q = parentOf(p);
      if (!q || !inList.has(q.url) || seen.has(q.url)) return p;
      seen.add(q.url);
      p = q;
    }
  };
  const ordered = [], info = new Map(), placed = new Set();
  for (const p of list) {
    const group = [];
    const walk = (x, depth) => {
      if (placed.has(x.url)) return;
      placed.add(x.url);
      group.push({ p: x, depth });
      for (const child of children.get(x.url) ?? []) walk(child, depth + 1);
    };
    walk(rootOf(p), 0);
    group.forEach(({ p: x, depth }, i) => {
      ordered.push(x);
      const q = parentOf(x), outside = q && !inList.has(q.url) ? { number: q.number, url: q.url } : null;
      const off = !q && x.stackParent?.state === "OPEN" ? x.stackParent : null;
      if (group.length > 1 || outside || off) info.set(x.url, { index: i + 1, size: group.length, depth, first: group[0].p.number, on: outside ?? off });
    });
  }
  return { list: ordered, info };
}

// Reviews: PRs waiting on my review, triage (DONE / WATCH), the Claude review button and confetti.
export const reviewViews = {
  reviewPane(pr) {
    const id = (shared(REVIEW_PANES) ?? {})[pr.url];
    return id ? panes().find((p) => p.pane === id) : null;
  },

  // One Claude pane per PR: a second click focuses it instead of starting another.
  // Remembers the Claude session behind each review pane (from the statusline), so a closed review
  // can be resumed later instead of starting over.
  rememberReviewSessions(terminals) {
    const panesByPr = shared(REVIEW_PANES) ?? {}, saved = shared(REVIEW_SESSIONS) ?? {};
    let changed = false;
    for (const [url, paneId] of Object.entries(panesByPr)) {
      const term = panes().find((p) => p.pane === paneId)?.terminal, live = term && terminals[term];
      if (!live?.sessionId || saved[url]?.sessionId === live.sessionId) continue;
      saved[url] = { sessionId: live.sessionId, cwd: live.cwd };
      changed = true;
    }
    if (changed) setShared(REVIEW_SESSIONS, { ...saved });
  },

  // One Claude pane per PR: a second click focuses it instead of starting another. If that pane was
  // closed, the click resumes its conversation (claude --resume in the folder it ran in).
  // A fresh review of someone else's PR asks Grill or Soft, and which subscription, first (squirrel-review-pick).
  review(pr, cx, ownPrompt) {
    const existing = this.reviewPane(pr);
    if (existing) { run("tab.select", { id: existing.tab }); run("pane.focus", { pane: existing.pane }); return; }
    if (this.starting[pr.url]) return;
    const past = (shared(REVIEW_SESSIONS) ?? {})[pr.url];
    if (ownPrompt || past?.sessionId || past?.conversationId) return this.startReview(pr, cx, ownPrompt, "grill");
    const req = `${Date.now()}-${Math.random()}`;
    this.reviewAsk = req;
    const profiles = [...(settings().claudeProfiles ?? []).filter((x) => x.configDir), ...(shared("squirrel.clis")?.agy ? [AGY_PROFILE] : [])];
    openOverlay({ mod: "squirrel-review-pick", kind: "dialog", width: profiles.length > 2 ? 620 : 440, height: 254, props: { req, profiles } });
    cx.spawn(async (cx) => {
      for (let i = 0; i < 2000 && this.reviewAsk === req; i++) {
        await cx.sleep(60);
        const pick = shared(REVIEW_PICK);
        if (pick?.req !== req) continue;
        this.reviewAsk = null;
        if (pick.mode) this.startReview(pr, cx, null, pick.mode, pick.configDir);
      }
    });
  },

  async startReview(pr, cx, ownPrompt, mode, configDir) {
    this.starting[pr.url] = true;
    cx.notify();
    const before = new Set(panes().map((p) => p.pane));
    const skill = settings().reviewSkill, past = (shared(REVIEW_SESSIONS) ?? {})[pr.url];
    // Someone else's PR: the deep review skill finds the bugs, the explaining skill shapes what you read.
    const deep = settings().deepReviewSkill ?? "reviewing-code-deeply";
    const soft = `Load my ${skill} skill from the PostHog MCP (learn project:${skill}) and use it on ${pr.url}. `
      + "You are a reviewer, not the author: don't fix, commit, push or post anything. Work in this session only: don't start sub-agents. "
      + "Check every claim against the code before you state it; if you haven't checked something, say so or leave it out. "
      + "Label opinion as opinion. Be clear, concise and direct: answer first, no filler, no recap, no pedantry.";
    const prompt = ownPrompt ?? (mode === "soft" ? soft : `Load my ${skill} and ${deep} skills from the PostHog MCP (learn project:${skill}, then learn project:${deep}) and use them on ${pr.url}. `
      + `Do ${deep} steps 1-4 as a reviewer, not the author: don't fix, commit, push or post anything. `
      + "Step 3 is required whatever the size: start one fresh reviewer agent per system the change touches, and at least two. "
      + "In your reply, say how many reviewers ran. "
      + `Reply in the ${skill} shape, with "**Bugs:**" in place of "Worth checking": each verified finding on one line, saying what breaks, for whom, `
      + "and whether this PR introduced it, made it worse or it was already there. If you found none, write \"No bugs found in what I checked.\" "
      + "Check every claim against the code before you state it; if you haven't checked something, say so or leave it out. "
      + "Label opinion as opinion. Be clear, concise and direct: answer first, no filler, no recap, no pedantry.");
    // A closed Antigravity review resumes its conversation; a fresh one gets the prompt through -i.
    const agy = !past && !ownPrompt && configDir === AGY;
    const known = agy ? await agyConversations() : null;
    const argv = past?.conversationId
      ? ["/bin/sh", "-c", 'cd "$1" 2>/dev/null; exec "$2" --conversation "$3"', "sh", past.cwd ?? home(), agyBin(), past.conversationId]
      : agy ? [agyBin(), "--model", GEMINI_MODEL, "-i", prompt]
      : past?.sessionId
      ? ["/bin/sh", "-c", 'cd "$1" 2>/dev/null; exec claude --model claude-opus-5-5 --effort high --resume "$2"', "sh", past.cwd ?? home(), past.sessionId]
      : [...accountEnv(configDir), "claude", "--model", "claude-opus-5-5", "--effort", "high", prompt];
    run("pane.split", { direction: "down", argv });
    cx.spawn(async (cx) => {
      for (let i = 0; i < 50; i++) {
        const added = panes().find((p) => !before.has(p.pane));
        if (added) {
          setShared(REVIEW_PANES, { ...(shared(REVIEW_PANES) ?? {}), [pr.url]: added.pane });
          setShared(NAMES, { ...(shared(NAMES) ?? {}), [added.pane]: `Review #${pr.number}` });
          // Antigravity has no statusline to report its conversation, so take the one that appears now.
          if (agy) cx.spawn(async (cx) => {
            for (let j = 0; j < 60; j++) {
              await cx.sleep(1000);
              const id = [...await agyConversations()].find((x) => !known.has(x));
              if (!id) continue;
              setShared(REVIEW_SESSIONS, { ...(shared(REVIEW_SESSIONS) ?? {}), [pr.url]: { conversationId: id, cwd: added.cwd ?? home() } });
              return;
            }
          });
          break;
        }
        await cx.sleep(100);
      }
      delete this.starting[pr.url];
      cx.notify();
    });
  },

  // The banner over Reviews when someone answered a comment of mine, in squirrel-answers' sky look: a pale
  // sky with small clouds drifting through (the panel redraws for the tab-bar strip, so they move), and who answered.
  answersBanner(answers, t) {
    const now = Date.now() / 1000, base = skyBase(t.background, 0.07), hover = skyBase(t.background, 0.1);
    const who = [...new Set(answers.map((a) => settings().nicknames?.[a.who] ?? a.who))];
    return h_flex().id("answers").relative().h(ANSWERS_H).mb(6).mx(2).rounded(8).overflow_hidden().cursor_pointer()
      .bg(base).border(1).border_color(sky(0.35)).hover((s) => s.bg(hover))
      .on_click(() => run("mod.open", { name: "squirrel-answers" }))
      .children(clouds(now, 2400, ANSWERS_H, base, { count: 22, min: 34, max: 62, faint: 0.07, near: 0.15, wisps: 10 }))
      .child(h_flex().relative().size_full().px(12).gap(10).items_center()
        .child(div().text_size(15).child("💬"))
        .child(div().flex_none().text_size(13).font_semibold().text_color(sky())
          .child(`${answers.length} ${answers.length === 1 ? "answer" : "answers"} to your comments`))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.foreground).opacity(0.85).child(who.join(" · ")))
        .child(div().flex_none().px(10).h(22).flex().items_center().rounded(11).text_size(11.5).font_semibold()
          .bg(skyBase(t.background, 0.2)).text_color(sky()).child("Read them ›")));
  },

  // mode "done": hidden for good. "watch": hidden until new commits, a new comment or a re-request. null: untriaged.
  // Ticking DONE or WATCH shows the tick, then fades and folds the row away over about half a second
  // before the mark is saved, so the list doesn't jump under the pointer.
  triage(pr, mode, open, cx) {
    if (mode && !this.showTriaged && cx) {
      if (this.leaving[pr.url]) return;
      this.leaving[pr.url] = { mode, start: Date.now() };
      cx.spawn(async (cx) => {
        while (Date.now() - this.leaving[pr.url].start < LEAVE_MS) { await cx.sleep(16); cx.notify(); }
        delete this.leaving[pr.url];
        this.triage(pr, mode, open);
        cx.notify();
      });
      cx.notify();
      return;
    }
    const marks = { ...(shared(TRIAGED) ?? {}) };
    const prev = marks[pr.url];
    this.undo.push({ number: pr.number, label: { done: "Done", watch: "Watch" }[mode] ?? "untick", restore: () => {
      const now = { ...(shared(TRIAGED) ?? {}) };
      if (prev === undefined) delete now[pr.url]; else now[pr.url] = prev;
      setShared(TRIAGED, now);
    } });
    if (mode === "done") marks[pr.url] = Date.now();
    else if (mode === "watch") marks[pr.url] = { at: Date.now(), watch: true };
    else delete marks[pr.url];
    setShared(TRIAGED, marks);
    // Confetti when this clears the list. Checked on save, not on click, so fast clicks on the last few rows
    // (each still fading when the next is clicked) still count: those were all marked in the last minute.
    const fresh = (v) => (typeof v === "number" ? v : v?.at ?? 0) > Date.now() - 60000;
    if (mode && open.some((o) => o.url === pr.url) && open.every((o) => o.url === pr.url || (!this.leaving[o.url] && fresh(marks[o.url]))))
      run("mod.open", { name: "squirrel-confetti" });
  },

  // A stack member: indented under its parent, "stack 2/3", and "on #N" when the PR it's based on isn't
  // in this list (click to open it: that one is reviewed first).
  stackTag(p, s, c, t) {
    return h_flex().flex_none().gap(4).items_center()
      .when(s.depth > 0, (el) => el.child(div().flex_none().w((s.depth - 1) * 10)).child(div().flex_none().text_size(11).text_color(t.dim).child("↳")))
      .when(s.size > 1, (el) => el.child(div().id(`stack-${p.url}`).tooltip(s.index === 1 ? "Bottom of a stack: review this one first" : `Stacked on the PR above. Review #${s.first} first.`)
        .child(c.tag(`stack ${s.index}/${s.size}`, t.ansi5, false))))
      .when(Boolean(s.on), (el) => el.child(div().id(`stack-on-${p.url}`).cursor_pointer().tooltip(`Stacked on #${s.on.number}, which isn't in this list. Review that one first.`)
        .on_click((_e, cx) => { cx.stop_propagation(); cx.open_url(s.on.url); })
        .child(c.tag(`on #${s.on.number}`, t.ansi5, false))));
  },

  // Clicking an AI tag flips it to your call; clicking again hands the call back to the AI. A flip or a
  // note becomes an example for the next tags.
  correctTag(p) {
    const tag = (shared(AI_TRIAGE) ?? {})[p.url];
    if (!tag) return;
    this.undo.push({ number: p.number, label: "tag change", restore: () => this.saveTag(p, tag) });
    this.saveTag(p, tag.corrected
      ? { ...tag, verdict: tag.aiVerdict, reason: tag.aiReason, corrected: false }
      : { ...tag, verdict: tag.verdict === "needs" ? "skip" : "needs", aiVerdict: tag.verdict, aiReason: tag.reason, reason: `Your call (AI said: ${tag.reason})`, corrected: true });
  },

  saveNote(p, text) {
    const tag = (shared(AI_TRIAGE) ?? {})[p.url], note = text.trim().slice(0, 300).replace(/[\uD800-\uDBFF]$/, "");
    if (tag && (tag.note ?? "") !== note) this.saveTag(p, { ...tag, note });
  },

  saveTag(p, tag) {
    setShared(AI_TRIAGE, { ...(shared(AI_TRIAGE) ?? {}), [p.url]: tag });
    const feedback = (shared(AI_FEEDBACK) ?? []).filter((f) => f.url !== p.url);
    if (tag.corrected || tag.note) feedback.push({ url: p.url, title: p.title, verdict: tag.verdict,
      aiVerdict: tag.corrected ? tag.aiVerdict : tag.verdict, aiReason: tag.corrected ? tag.aiReason : tag.reason, note: tag.note || undefined, at: Date.now() });
    setShared(AI_FEEDBACK, feedback);
  },

  // InputState can't be made during render, so the click that shows the note box makes it.
  noteState(p) {
    this.notes ??= {};
    if (this.notes[p.url] || !(shared(AI_TRIAGE) ?? {})[p.url]) return;
    const s = InputState.new({ placeholder: "Why? Optional, steers the next tags", value: (shared(AI_TRIAGE) ?? {})[p.url].note ?? "" });
    // Saves a moment after you stop typing.
    s.on("change", (_e, cx) => {
      const typed = s.value();
      cx.spawn(async (cx) => { await cx.sleep(800); if (s.value() === typed) this.saveNote(p, typed); });
    });
    s.on("submit", () => this.saveNote(p, s.value()));
    s.on("blur", () => this.saveNote(p, s.value()));
    this.notes[p.url] = s;
  },

  // The PR number with its author under it, in the author's nickname when there is one.
  prCell(p, w, c, t) {
    return v_flex().w(w).flex_none().min_w(0).child(c.link(p, w).line_height("13px"))
      .child(div().id(`author-${p.url}`).w(w).truncate().text_size(10).line_height("12px").text_color(t.dim).tooltip(p.author).child(settings().nicknames?.[p.author] ?? p.author));
  },

  // Teammates who approved, or asked for changes, in one chip each; comments only show in the row's detail.
  // Click a chip to open the newest of those reviews.
  mateTags(p, c) {
    const nick = (l) => settings().nicknames?.[l] ?? l;
    return [["APPROVED", "✓", c.green, "approved"], ["CHANGES_REQUESTED", "✗", c.red, "asked for changes"]].flatMap(([state, mark, color, verb]) => {
      const who = (p.mates ?? []).filter((m) => m.state === state);
      if (!who.length) return [];
      const last = who.reduce((a, b) => (Date.parse(b.at) > Date.parse(a.at) ? b : a));
      return [div().id(`mate-${p.url}-${state}`).flex_none().cursor_pointer().tooltip(who.map((m) => `${m.who} ${verb} ${ago(Date.parse(m.at))} ago`).join("\n"))
        .on_click((_e, cx) => { cx.stop_propagation(); cx.open_url(last.url); })
        .child(c.tag(`${mark} ${who.map((m) => nick(m.who)).join(", ")}`, color, false))];
    });
  },

  aiTag(p, tag, key, c, t) {
    const care = tag.verdict === "needs", recheck = !tag.corrected && p.headSha && tag.sha !== p.headSha && tag.sha !== "merged";
    return div().id(`ai-${key}`).flex_none().cursor_pointer().when(recheck, (el) => el.opacity(0.55))
      .tooltip(`${recheck ? "From an earlier commit, re-checking the new ones\n" : ""}${tag.reason}${tag.note ? `\nYour note: ${tag.note}` : ""}\nClick to ${tag.corrected ? "hand it back to the AI" : "flip it"}`)
      .on_click((_e, cx) => { cx.stop_propagation(); this.correctTag(p); this.noteState(p); this.expanded[key] = true; cx.notify(); })
      .child(c.tag(`${care ? "You care" : "Not important"}${tag.corrected ? " ✓" : ""}`, care ? c.yellow : t.dim, Boolean(tag.corrected)));
  },

  // The tag's reason and the note box, for a row's detail. Returns the extra height with the lines.
  aiLines(p, tag, t, c) {
    if (!tag) return { lines: [], extra: 0 };
    const lines = [div().text_color(tag.verdict === "needs" ? c.yellow : t.dim).child(`${tag.verdict === "needs" ? "You care" : "Not important"}: ${tag.reason}`)];
    const s = this.notes?.[p.url];
    if (!s) return { lines, extra: 0 };
    lines.push(div().id(`note-${p.url}`).h(26).max_w(560).rounded(5).border_1().border_color(t.border)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => cx.stop_propagation())
      .child(Input.new(s).h(24).px(4).bg(t.background).text_size(11.5).text_color(t.foreground)));
    return { lines, extra: 26 - LINE };
  },

  // DONE hides a PR for good. WATCH ({at, watch}) brings it back on new commits, a new comment or a re-request.
  resurfaced(p, mark) {
    if (!mark?.watch) return null;
    if (Date.parse(p.requestedAt) > mark.at) return "asked again";
    if (Date.parse(p.headAt) > mark.at) return "new commits";
    if (p.activity.some((a) => Date.parse(a.at) > mark.at)) return "new comment";
    return null;
  },

  details(p, t, c) {
    const lines = [];
    lines.push(div().text_color(t.muted).child(`Waiting on ${p.waiting.join(", ") || "nobody"} · requested ${ago(Date.parse(p.requestedAt))} ago`));
    if (p.notification) lines.push(div().text_color(p.notification.unread ? t.accent : t.dim)
      .child(`GitHub inbox: ${p.notification.reason.replace(/_/g, " ")}${p.notification.unread ? ", unread" : ""}`));
    const ai = p.mine ? { lines: [], extra: 0 } : this.aiLines(p, (shared(AI_TRIAGE) ?? {})[p.url], t, c);
    lines.push(...ai.lines);
    if (!p.activity.length) lines.push(div().text_color(t.dim).child("No comments yet"));
    for (const a of p.activity) {
      lines.push(h_flex().id(`act-${p.number}-${a.at}`).gap(6).min_w(0).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); cx.open_url(a.url); })
        .child(div().flex_none().w(110).truncate().text_color(a.mentionsMe ? t.accent : t.muted).child(a.who))
        .child(div().flex_none().w(36).text_color(t.dim).child(ago(Date.parse(a.at))))
        .when(Boolean(a.state && a.state !== "COMMENTED"), (el) => el.child(c.tag(a.state === "APPROVED" ? "approved" : "changes", a.state === "APPROVED" ? c.green : c.red)))
        .child(div().flex_1().min_w(0).truncate().text_color(a.mentionsMe ? t.foreground : t.muted).child(a.text)));
    }
    return { height: 10 + lines.length * LINE + ai.extra, el: v_flex().pl(30).pr(12).pb(6).pt(2).gap(2).text_size(11.5).children(lines) };
  },

  reviewsView(t, gh) {
    const c = this.cells(t);
    const marks = shared(TRIAGED) ?? {}, aiTags = shared(AI_TRIAGE) ?? {};
    const seen = shared(SEEN) ?? {}, visited = shared(VISITED) ?? {};
    // Drafts aren't asking for review yet; they show up once they're marked ready.
    const prs = (gh.prs ?? []).filter((p) => !p.draft);
    const back = new Map(prs.map((p) => [p.url + p.number, this.resurfaced(p, marks[p.url])]));
    const isDone = (p) => Boolean(marks[p.url]) && !back.get(p.url + p.number);
    // You care (asked by name, tagged You care, or not tagged yet): approved with CI passed, then CI passed, then the rest.
    // Not important last. Longest waiting first in each group.
    // After new commits the previous tag shows and counts until the AI re-checks, the same as it shows.
    const tagOf = (p) => aiTags[p.url] ?? null;
    const group = (p) => p.mine || tagOf(p)?.verdict !== "skip" ? (p.ci !== "SUCCESS" ? 2 : p.review === "APPROVED" ? 0 : 1) : 3;
    // The order is set when GitHub data arrives or the AI tags a PR, so your own click (a tag flip) never
    // moves rows under the pointer.
    const aiKey = gh.at + prs.map((p) => { const tag = tagOf(p); return tag ? (tag.corrected ? tag.aiVerdict : tag.verdict) : "-"; }).join();
    if (this.reviewOrder?.at !== aiKey) this.reviewOrder = { at: aiKey,
      pos: new Map(prs.slice().sort((a, b) => group(a) - group(b) || Date.parse(a.requestedAt) - Date.parse(b.requestedAt)).map((p, i) => [p.url, i])) };
    const sorted = prs.slice().sort((a, b) => (this.reviewOrder.pos.get(a.url) ?? 1e9) - (this.reviewOrder.pos.get(b.url) ?? 1e9));
    const openStacks = stackOrder(sorted.filter((p) => !isDone(p)), prs), doneStacks = stackOrder(sorted.filter(isDone), prs);
    const open = openStacks.list, done = doneStacks.list, stackOf = (p) => openStacks.info.get(p.url) ?? doneStacks.info.get(p.url);
    const prW = Math.max(84, Math.ceil(Math.max(2 * 6.2, ...prs.map((p) => `#${p.number}`.length * 7.2))) + 6);
    const sizeW = Math.ceil(Math.max(4 * 6.2, ...prs.map((p) => `+${p.additions} −${p.deletions}`.length * 6.4))) + 6;
    const watching = done.filter((p) => marks[p.url]?.watch).length;
    const rows = this.showTriaged ? [...open, ...done] : open;
    let content = 0;

    const row = (p) => {
      const key = p.url + p.number, expanded = Boolean(this.expanded[key]);
      // returned: a WATCH PR that came back (its box shows ↻); rereview: new commits since my review.
      const triaged = isDone(p), returned = back.get(key), again = returned ?? (p.rereview ? "new commits" : null);
      const leaving = this.leaving[p.url];
      const mode = leaving ? leaving.mode : !triaged ? null : marks[p.url]?.watch ? "watch" : "done";
      // 0 → 1 while the row leaves: a short pause on the tick, then an eased fade and fold.
      const out = leaving ? Math.min(1, Math.max(0, (Date.now() - leaving.start - 150) / (LEAVE_MS - 150))) : 0;
      const ease = out * out * (3 - 2 * out);
      const pane = this.reviewPane(p), starting = this.starting[p.url];
      const waited = now() - Date.parse(p.requestedAt);
      const stale = waited > STALE_MS && p.review !== "APPROVED" && !p.draft;
      // New comments since my review, the last time I opened the row or the PR, or ticked it.
      const mark = marks[p.url], seenAt = Math.max(seen[p.url] ?? 0, visited[p.url] ?? 0, typeof mark === "number" ? mark : mark?.at ?? 0);
      const unread = p.newActivity > 0 && Date.parse(p.activity.at(-1)?.at ?? 0) > seenAt;
      const dot = unread ? div().size(7).rounded(4).bg(c.blue) : div().size(7);
      const detail = expanded ? this.details(p, t, c) : null;
      content += (ROW + (detail?.height ?? 0)) * (1 - ease);
      return v_flex().when(Boolean(leaving), (el) => el.h((ROW + (detail?.height ?? 0)) * (1 - ease)).overflow_hidden().opacity(1 - ease))
        .child(h_flex().id(`pr-${key}`).h(ROW).px(6).gap(8).items_center().min_w(0).rounded(4)
          .when(p.mine, (el) => el.border_l(2).border_color(t.accent))
          .when(Boolean(again), (el) => el.border_l(2).border_color(c.yellow))
          .when(triaged, (el) => el.opacity(0.45))
          .when(expanded, (el) => el.bg(t.surface))
          .hover((s) => s.bg(t.hover)).cursor_pointer()
          .on_click((_e, cx) => {
            this.expanded[key] = !expanded;
            if (!expanded) setShared(SEEN, Object.fromEntries([...Object.entries(shared(SEEN) ?? {}).filter(([, at]) => at > Date.now() - 30 * 864e5), [p.url, Date.now()]]));
            if (!p.mine) this.noteState(p);
            cx.notify();
          })
          .child(h_flex().w(22).flex_none().gap(3).items_center()
            .child(svg(`mods/squirrel-panel/${expanded ? "chevron-down" : "chevron-right"}.svg`).size(11).text_color(t.dim)).child(dot))
          .child(c.review(p)).child(c.ci(p)).child(this.prCell(p, prW, c, t))
          .child(h_flex().flex_1().min_w(0).gap(5).items_center()
            .when(Boolean(stackOf(p)), (el) => el.child(this.stackTag(p, stackOf(p), c, t)))
            .when(p.mine, (el) => el.child(c.tag("@you", t.accent, true)))
            .when(Boolean(again) && !returned, (el) => el.child(c.tag(`↻ ${again}`, c.yellow, false)))
            .when(p.mentioned, (el) => el.child(c.tag("mentioned", t.accent, false)))
            .when(!p.mine && Boolean(aiTags[p.url]), (el) => el.child(this.aiTag(p, aiTags[p.url], key, c, t)))
            .children(this.mateTags(p, c))
            .child(div().id(`title-r0-${p.url}`).tooltip(p.title).flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).when(p.myReview === null, (el) => el.font_semibold()).child(p.title)))
          .child(v_flex().w(52).flex_none()
            .child(div().text_size(11).line_height("13px").when(stale, (el) => el.font_semibold()).text_color(stale ? c.red : t.dim).child(ago(Date.parse(p.requestedAt))))
            .child(div().font_family("Helvetica Neue").italic().text_size(10).line_height("12px").text_color(t.dim).opacity(0.7).child(`upd ${ago(Date.parse(p.updated))}`)))
          .child(c.size(p, sizeW))
          .child(this.iconButton(`review-${key}`, "mods/squirrel-panel/open-pane.svg", (_e, cx) => this.review(p, cx), t,
            { spin: starting, color: pane ? t.accent : t.muted, w: CC_W }))
          .child(this.emojiToggle(`done-${key}`, "✅", mode === "done", (cx) => this.triage(p, mode === "done" ? null : "done", open, cx), t,
            mode === "done" ? "Done. Click to bring it back" : "Done: hide it for good", null, TICK_W))
          .child(this.emojiToggle(`watch-${key}`, "👀", mode === "watch", (cx) => this.triage(p, mode === "watch" ? null : "watch", open, cx), t,
            returned ? `Back from Watch: ${returned}. Click to watch it again`
              : mode === "watch" ? "Watching. Click to stop" : "Watch: hide it until new commits, a new comment or you're asked again",
            returned ? c.yellow : null, TICK_W)))
        .when(Boolean(detail), (el) => el.child(detail.el));
    };

    const columns = h_flex().flex_none().h(COLS).px(10).gap(8).items_center().border_b(1).border_color(t.border)
      .child(c.head(22, "")).child(c.head(116, "STATUS")).child(c.head(70, "CI")).child(c.head(prW, "PR")).child(c.headFlex("TITLE"))
      .child(c.head(52, "WAITING"))
      .child(c.head(sizeW, "SIZE")).child(c.head(CC_W, "CC", true)).child(c.head(TICK_W, "✅", true)).child(c.head(TICK_W, "👀", true));

    // Merged without my review though I was asked by name, or a team request tagged likely mine. Shown only while one is unchecked.
    // Newest merge first. Ones a teammate approved or the AI called not important are dimmed.
    const rank = (p) => (p.coveredBy?.length ? 2 : 0) + (aiTags[p.url]?.verdict === "skip" ? 1 : 0);
    const skipped = (gh.skipped ?? []).filter((p) => !marks[p.url] || this.leaving[p.url]).sort((a, b) => Date.parse(b.mergedAt) - Date.parse(a.mergedAt));
    // Click a row to see why it's here: who asked for me by name and when, and who reviewed instead.
    const skippedWhy = (p) => {
      const lines = [
        ...p.askedMe.map((a, i) => div().id(`asked-${p.url}-${i}`).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); cx.open_url(p.url); })
          .child(`${a.by}${a.by === p.author ? " (author)" : ""} requested your review on GitHub ${ago(Date.parse(a.at))} ago`)),
        ...(p.askedMe.length ? [] : (p.askedTeams ?? []).map((a) => div().text_color(t.muted).child(`${a.team} asked to review ${ago(Date.parse(a.at))} ago`))),
        ...this.aiLines(p, aiTags[p.url], t, c).lines,
        ...(p.mentions ?? []).map((m, i) => h_flex().id(`mention-${p.url}-${i}`).gap(6).min_w(0).cursor_pointer().hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); cx.open_url(m.url); })
          .child(div().flex_none().text_color(t.accent).child(`${m.who} mentioned you ${ago(Date.parse(m.at))} ago:`))
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(m.text))),
        ...p.reviews.map((r) => div().text_color(t.dim).child(`${r.who} ${r.state === "APPROVED" ? "approved" : r.state === "CHANGES_REQUESTED" ? "requested changes" : "commented"} ${ago(Date.parse(r.at))} ago`)),
        div().text_color(t.dim).child(`Merged${p.mergedBy && p.mergedBy !== "trunk-io" ? ` by ${p.mergedBy}` : ""} ${ago(Date.parse(p.mergedAt))} ago`),
      ];
      const extra = aiTags[p.url] && this.notes?.[p.url] ? 26 - LINE : 0;
      return { height: 10 + lines.length * LINE + extra, el: v_flex().pl(30).pr(12).pb(6).pt(2).gap(2).text_size(11.5).children(lines) };
    };
    const skippedRow = (p) => {
      const key = `skipped:${p.url}`, expanded = Boolean(this.expanded[key]);
      const leaving = this.leaving[p.url];
      const out = leaving ? Math.min(1, Math.max(0, (Date.now() - leaving.start - 150) / (LEAVE_MS - 150))) : 0;
      const ease = out * out * (3 - 2 * out);
      const detail = expanded ? skippedWhy(p) : null;
      content += (ROW + (detail?.height ?? 0)) * (1 - ease);
      return v_flex().when(Boolean(leaving), (el) => el.h((ROW + (detail?.height ?? 0)) * (1 - ease)).overflow_hidden().opacity(1 - ease))
        .child(h_flex().id(`skipped-${p.url}`).h(ROW).px(6).gap(8).items_center().min_w(0).rounded(4)
          .when(expanded, (el) => el.bg(t.surface))
          .hover((s) => s.bg(t.hover)).cursor_pointer()
          .on_click((_e, cx) => { this.expanded[key] = !expanded; this.noteState(p); cx.notify(); })
          .child(h_flex().w(22).flex_none().items_center()
            .child(svg(`mods/squirrel-panel/${expanded ? "chevron-down" : "chevron-right"}.svg`).size(11).text_color(t.dim)))
          .child(c.chip(116, "Merged", c.green)).child(div().w(70).flex_none()).child(this.prCell(p, prW, c, t))
          .child(h_flex().flex_1().min_w(0).gap(5).items_center()
            .when(Boolean(aiTags[p.url]), (el) => el.child(this.aiTag(p, aiTags[p.url], key, c, t)))
            .when(Boolean(p.coveredBy?.length), (el) => el.child(c.tag(`✓ ${p.coveredBy.map((l) => settings().nicknames?.[l] ?? l).join(", ")}`, c.green, false)))
            .child(div().id(`title-r1-${p.url}`).tooltip(p.title).flex_1().min_w(0).truncate().text_size(12.5).text_color(rank(p) ? t.muted : t.foreground).child(p.title)))
          .child(c.cell(52, ago(Date.parse(p.mergedAt)), c.green))
          .child(c.size(p, sizeW))
          .child(this.iconButton(`review-skipped-${p.url}`, "mods/squirrel-panel/open-pane.svg", (_e, cx) => this.review(p, cx), t,
            { spin: this.starting[p.url], color: this.reviewPane(p) ? t.accent : t.muted, w: CC_W }))
          .child(this.emojiToggle(`seen-${p.url}`, "✅", Boolean(leaving), (cx) => this.triage(p, "done", [], cx), t, "Seen: hide it", null, TICK_W))
          .child(div().w(TICK_W).flex_none()))
        .when(Boolean(detail), (el) => el.child(detail.el));
    };
    const skippedHeader = h_flex().flex_none().h(COLS).px(6).gap(8).items_center().border_b(1).border_color(t.border)
      .child(c.head(22, "")).child(c.head(116, "STATUS")).child(c.head(70, "")).child(c.head(prW, "PR")).child(c.headFlex("MERGED WITHOUT YOUR REVIEW"))
      .child(c.head(52, "MERGED"))
      .child(c.head(sizeW, "SIZE")).child(c.head(CC_W, "CC", true)).child(c.head(TICK_W, "✅", true)).child(c.head(TICK_W, ""));

    // The sprint-planning issue, until my team comments there or I tick it. 👀 hides it until a new comment.
    const sprintMark = gh.sprint && marks[gh.sprint.url];
    const sprintBack = sprintMark?.watch && Date.parse(gh.sprint.lastCommentAt ?? 0) > sprintMark.at;
    const sprint = gh.sprint && (!sprintMark || sprintBack) ? gh.sprint : null;
    const sprintRow = sprint && h_flex().id("sprint").h(ROW).px(6).gap(8).items_center().min_w(0).rounded(4)
      .hover((s) => s.bg(t.hover)).cursor_pointer().on_click((_e, cx) => cx.open_url(sprint.url))
      .child(div().w(22).flex_none())
      .child(c.chip(116, "Sprint plan", c.yellow)).child(div().w(70).flex_none()).child(this.prCell(sprint, prW, c, t))
      .child(div().id("title-sprint").tooltip("Your team hasn't posted its sprint plan here yet").flex_1().min_w(0).truncate()
        .text_size(12.5).text_color(t.foreground).child(sprint.title))
      .child(div().w(52 + 8 + sizeW + 8 + CC_W).flex_none())
      .child(this.emojiToggle("done-sprint", "✅", false, (cx) => { setShared(TRIAGED, { ...(shared(TRIAGED) ?? {}), [sprint.url]: Date.now() }); cx.notify(); },
        t, "Done: hide it until the next sprint", null, TICK_W))
      .child(this.emojiToggle("watch-sprint", "👀", false, (cx) => { setShared(TRIAGED, { ...(shared(TRIAGED) ?? {}), [sprint.url]: { at: Date.now(), watch: true } }); cx.notify(); },
        t, "Watch: hide it until someone comments", null, TICK_W));
    if (sprint) content += ROW;
    // Answers to my comments in other people's PRs: a glowing banner that opens them (squirrel-answers).
    const ticked = shared(ANSWERS_SEEN) ?? {}, answers = (gh.answers ?? []).filter((a) => !ticked[a.url]);
    const answersRow = answers.length > 0 && this.answersBanner(answers, t);
    if (answersRow) content += ANSWERS_H + 6;
    const body = v_flex().px(4).py(2)
      .when(Boolean(answersRow), (el) => el.child(answersRow))
      .when(Boolean(sprintRow), (el) => el.child(sprintRow))
      .when(Boolean(gh.at) && open.length === 0, (el) => el.child(div().px(8).h(ROW).flex().items_center().text_size(12).text_color(t.dim).child("Nothing waiting on you")))
      .children(rows.map(row))
      .when(skipped.length > 0, (el) => el.child(div().h(9).flex().items_center().child(div().w_full().h(2).bg(t.border)))
        .child(skippedHeader).children(skipped.map(skippedRow)))
      .when(done.length > 0, (el) => el.child(div().id("show-triaged").px(8).h(ROW).flex().items_center().text_size(11).text_color(t.dim)
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.showTriaged = !this.showTriaged; cx.notify(); })
        .child(`${this.showTriaged ? "Hide" : "Show"} ${done.length} triaged (${watching} watching)`)));
    if (skipped.length) content += COLS + 9;
    if (done.length) content += ROW;
    if (gh.at && open.length === 0) content += ROW;
    return { columns, body, content: Math.max(content, ROW) };
  },
};
