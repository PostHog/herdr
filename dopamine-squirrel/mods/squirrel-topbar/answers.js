// Answers to my comments in the main conversation of other people's PRs, for the banner in Reviews.
// A comment there has no thread, so an answer is any later comment or review text from a person (not a bot)
// that quotes me, @-mentions me, or comes from the PR's author. Only what came after my latest comment
// counts: anything before it I've already seen, since I commented again. Code-line comments stay out, and
// so does anything older than ANSWER_DAYS.
// No herdr imports, so it runs under Node too.

export const ANSWER_DAYS = 14;
// The answers I've ticked off, by their URL (squirrel-answers writes it).
export const ANSWERS_SEEN = "squirrel.answers-seen";

const at = (x) => Date.parse(x.createdAt ?? x.submittedAt);
const person = (x, me) => x.author?.login && x.author.__typename !== "Bot" && x.author.login !== me;
const squash = (s) => (s ?? "").replace(/\s+/g, " ").trim();
// Cuts text without splitting an emoji: Herdr can't store half of one, and setShared throws on it.
const clip = (s, n) => s.slice(0, n).replace(/[\uD800-\uDBFF]$/, "");

// My comments, and my reviews that have text (an approval alone isn't something to answer).
function myItems(n, me) {
  return [...(n.comments?.nodes ?? []), ...(n.reviews?.nodes ?? [])]
    .filter((x) => x.author?.login === me && (x.bodyText === undefined || x.bodyText.trim()))
    .sort((a, b) => at(a) - at(b));
}

// The cheap first pass, on PRs fetched without comment text: true when I said something in the main
// conversation and a person posted after my latest. `mine` is my own reviews (the only ones whose text is fetched).
export function maybeAnswered(n, me) {
  const mine = [...(n.comments?.nodes ?? []).filter((c) => c.author?.login === me), ...(n.mine?.nodes ?? []).filter((r) => r.bodyText.trim())];
  if (!mine.length) return false;
  const latest = Math.max(...mine.map(at));
  return [...(n.comments?.nodes ?? []), ...(n.reviews?.nodes ?? [])].some((x) => person(x, me) && at(x) > latest);
}

// Sentences of mine long enough that finding one in someone's comment means they quoted me.
const quotable = (text) => text.split(/\n|(?<=[.?!:;])\s/).map(squash).filter((s) => s.length >= 20);

export function findAnswers(n, me) {
  const mine = myItems(n, me);
  if (!mine.length) return [];
  const latest = mine.at(-1), since = Math.max(at(latest), Date.now() - ANSWER_DAYS * 864e5);
  const author = n.author?.login, mention = new RegExp(`@${me.replace(/[^\w-]/g, "")}(?![\\w-])`, "i");
  const quotes = mine.map((m) => ({ m, parts: quotable(m.bodyText) }));
  return [...(n.comments?.nodes ?? []), ...(n.reviews?.nodes ?? [])]
    .filter((x) => person(x, me) && at(x) > since && squash(x.bodyText))
    // Commands to bots (/trunk merge) aren't answers.
    .filter((x) => !/^\//.test(squash(x.bodyText)))
    // The author's comment opening with someone else's @ ("@PostHog review", "@team-x can you look") is for them.
    .filter((x) => x.author.login !== n.author?.login || !/^@/.test(squash(x.bodyText)) || mention.test(squash(x.bodyText).split(" ")[0]))
    .map((x) => {
      const text = squash(x.bodyText);
      const quoted = quotes.find((q) => q.parts.some((p) => text.includes(p)))?.m;
      const why = quoted ? "quote" : mention.test(text) ? "mention" : x.author.login === author ? "author" : null;
      return why && { url: x.url, who: x.author.login, at: x.createdAt ?? x.submittedAt, text: clip(text, 600), why,
        pr: { url: n.url, number: n.number, title: n.title, repo: n.repository?.nameWithOwner },
        to: { text: clip(squash((quoted ?? latest).bodyText), 300), url: (quoted ?? latest).url } };
    })
    .filter(Boolean);
}
