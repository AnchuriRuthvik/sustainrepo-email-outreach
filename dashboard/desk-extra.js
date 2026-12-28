/* Outreach Desk: follow-up controls and the Suggestions tab. Uses the helpers in index.html. */
const FU_SENDER_VERSION = 3;                 // first sender version with these follow-up settings
const FU_KEYS = {
  followup_enabled: "yes = send follow-ups to people who have not replied; no = off",
  followup_after: "Wait before each follow-up: 4d = 4 days, 36h = 36 hours, 5m = 5 minutes",
  followup_max: "Most follow-ups per person",
  followup_only: "If filled, follow-ups go ONLY to these addresses (comma separated), for testing",
  followup_from: "Only follow up people whose first email went out on or after this date",
  followup_text_1: "Text of follow-up 1. {first} and {company} are filled in",
  followup_text_2: "Text of follow-up 2. {first} and {company} are filled in",
  followup_text_3: "Text of follow-up 3. {first} and {company} are filled in",
  suggestions_dismissed: "Filled by the dashboard: suggestions you dismissed"
};
const FU_DEFAULT = {
  1: "Hi {first},\n\nJust following up on my note below. Is this something your team is looking at this year?\n\nIf someone else handles it, I'd be grateful if you could point me to them.",
  2: "Hi {first},\n\nI won't keep filling your inbox, so this is my last note on this. If ESG data requests or BRSR reporting become a priority, just reply and I'll send over a short overview."
};
let fuDirty = false, sugArmed = "", sugList = [];

/* Save several settings; a setting that has no row yet gets one at the end of the tab. */
async function saveSettingsMap(map) {
  const s = settings(); let next = (D.settings || []).length + 1;
  for (const [k, v] of Object.entries(map)) {
    if (s[k]) await setValues(`Settings!B${s[k].row}`, [[v]]);
    else { await setValues(`Settings!A${next}:C${next}`, [[k, v, FU_KEYS[k] || ""]]); next++; }
  }
}
function parseGap(v) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*([dhm]?)/i.exec(v || ""); if (!m) return { n: 4, u: "d" };
  return { n: parseFloat(m[1]), u: (m[2] || "d").toLowerCase() };
}
const gapMs = g => g.n * ({ d: 86400000, h: 3600000, m: 60000 }[g.u]);
const gapText = g => `${g.n} ${{ d: "day", h: "hour", m: "minute" }[g.u]}${g.n === 1 ? "" : "s"}`;
const istMs = v => { const m = /(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/.exec(v || ""); return m ? Date.parse(`${m[1]}T${m[2] || "00:00"}:00+05:30`) : NaN; };
const senderVersion = s => { const m = /sender v(\d+)/.exec(s.last_run?.v || ""); return m ? +m[1] : 0; };

function sheetPeople() {
  return [
    ...(D.contacts || []).slice(1).map(r => ({ company: c(r,2), name: c(r,4), email: low(c(r,7)), check: low(c(r,8)), sent: c(r,10), replied: c(r,11) })),
    ...(D.bulk || []).slice(1).map(r => ({ company: c(r,0), name: c(r,1), email: low(c(r,2)), check: low(c(r,14)), sent: c(r,12), replied: c(r,13) }))
  ].filter(p => p.email);
}
const followRows = () => (D.activity || []).slice(1).filter(r => low(c(r,1)) === "follow-up");

/* How many people a set of follow-up settings would reach right now. */
function dueNow(cfg) {
  if (!cfg.only.length && !cfg.from) return 0;
  const blk = blocked(), done = {}, repliedDomains = new Set();
  followRows().forEach(r => { const e = low(c(r,2)); (done[e] = done[e] || []).push(istMs(c(r,0))); });
  const people = sheetPeople();
  people.forEach(p => { if (p.replied) repliedDomains.add(domain(p.email)); });
  return people.filter(p => {
    if (!/^\s*sent\b/i.test(p.sent) || p.replied || blk.emails.has(p.email) || blk.domains.has(domain(p.email)) || repliedDomains.has(domain(p.email))) return false;
    if (cfg.only.length ? !cfg.only.includes(p.email) : !(p.sent.match(/\d{4}-\d{2}-\d{2}/) || [""])[0] || p.sent.match(/\d{4}-\d{2}-\d{2}/)[0] < cfg.from) return false;
    const past = done[p.email] || [];
    return past.length < cfg.max && Date.now() - Math.max(istMs(p.sent), ...past) >= gapMs(cfg.gap);
  }).length;
}
function readFuForm() {
  return {
    gap: { n: parseFloat($("fuN").value), u: $("fuU").value }, max: parseInt($("fuMax").value, 10),
    test: $("fuWho").value === "test", from: $("fuFrom").value,
    only: $("fuWho").value === "test" ? $("fuOnly").value.toLowerCase().split(/[,;\s]+/).filter(e => e.includes("@")) : []
  };
}
function fuReach() {
  const f = readFuForm();
  $("fuFromRow").hidden = f.test; $("fuOnlyRow").hidden = !f.test;
  for (let n = 1; n <= 3; n++) $("fuTextRow" + n).hidden = !(n <= f.max);
  const n = dueNow(f);
  $("fuReach").textContent = f.test
    ? `Test: only ${f.only.length || "no"} address${f.only.length === 1 ? "" : "es"} can get follow-ups. ${n} due now.`
    : !f.from ? "Choose a start date. Without one, no follow-ups are sent."
    : `With these settings, ${n} ${n === 1 ? "person is" : "people are"} due a follow-up now. Follow-ups use the daily cap before new emails.`;
}

function renderFollowups(s) {
  const box = $("followPanel"), on = YES.has(low(s.followup_enabled?.v || "no"));
  const g = parseGap(s.followup_after?.v), only = s.followup_only?.v || "", max = Math.min(3, Math.max(1, parseInt(s.followup_max?.v || "2", 10) || 2));
  const live = senderVersion(s) >= FU_SENDER_VERSION;
  if (!fuDirty) {
    box.innerHTML = `
      <h2>Follow-ups</h2>
      <div class="banner ${live ? "info" : "warn"}" id="fuLive"></div>
      <div class="switch"><div class="lbl"><b>Automatic follow-ups</b><span id="fuSummary"></span></div>
        <button class="btn" id="fuToggle" type="button"></button></div>
      <div class="grid2">
        <label class="f" for="fuMax">How many follow-ups<input id="fuMax" type="number" min="1" max="3" step="1" value="${max}"></label>
        <label class="f" for="fuN">Wait before each one<span style="display:flex;gap:8px"><input id="fuN" type="number" min="1" step="1" value="${g.n}">
          <select id="fuU" aria-label="Unit" style="font:inherit;padding:7px 10px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--ink)">
            <option value="d">days</option><option value="h">hours</option><option value="m">minutes</option></select></span></label>
        <label class="f" for="fuWho">Who gets them<select id="fuWho" style="font:inherit;padding:9px 10px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--ink)">
          <option value="test">Test addresses only</option><option value="all">Real prospects</option></select></label>
        <label class="f" for="fuOnly" id="fuOnlyRow">Test addresses<input id="fuOnly" type="text" autocomplete="off" value="${esc(only)}"></label>
        <label class="f" for="fuFrom" id="fuFromRow">First emailed on or after<input id="fuFrom" type="date" style="font:inherit;padding:8px 10px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--ink)" value="${esc((s.followup_from?.v || "").slice(0, 10))}"></label>
      </div>
      ${[1,2,3].map(n => `<label class="f" for="fuText${n}" id="fuTextRow${n}">Follow-up ${n} text<textarea id="fuText${n}" style="min-height:130px">${esc(s["followup_text_" + n]?.v || FU_DEFAULT[n] || FU_DEFAULT[2])}</textarea></label>`).join("")}
      <p class="note">{first} becomes the person's first name and {company} the company. Your signature and the first email are added underneath.</p>
      <p class="note" id="fuReach"></p>
      <div class="actions"><button class="btn primary" id="fuSave" type="button">Save follow-ups</button></div>`;
    $("fuU").value = g.u; $("fuWho").value = only ? "test" : "all";
    fuReach();
  }
  $("fuLive").className = "banner " + (live ? "info" : "warn");
  $("fuLive").textContent = live ? `The sender is running the follow-up version. ${followRows().length} follow-ups sent so far.`
    : "The sender on Render is still an older version, so no follow-ups go out yet. You can set everything here now; it takes effect after Render deploys the latest code.";
  $("fuSummary").textContent = on ? `On: up to ${max}, ${gapText(g)} apart, ${only ? "test addresses only" : "real prospects"}` : "Off: nobody gets a follow-up.";
  $("fuToggle").textContent = on ? "Turn off" : "Turn on";
  $("fuToggle").className = on ? "btn danger" : "btn primary";
}

/* ── Suggestions ──────────────────────────────────────────────────────── */
function buildSuggestions(s, M) {
  const out = [], blk = blocked(), people = sheetPeople(), bounced = new Set();
  (D.dne || []).slice(1).forEach(r => { if (low(c(r,1)).startsWith("bounce")) bounced.add(low(c(r,0))); });
  const sent = people.filter(p => isCounted(p.sent));
  const pct = (a, b) => Math.round(a / b * 1000) / 10;

  people.filter(p => p.replied && !/earlier/i.test(p.sent)).forEach(p => out.push({ id: "reply:" + p.email, level: "good", tag: "Reply",
    title: `${p.name || p.email} replied`, text: `${p.company}, ${p.email}. Answer from your GoDaddy inbox. No more automatic emails go to this company.`, actions: [] }));

  const lr = istMs(s.last_run?.v), nowIst = new Date(Date.now() + 330 * 60000), day = nowIst.getUTCDay(), hr = nowIst.getUTCHours();
  if (day >= 1 && day <= 5 && hr >= 12 && hr < 17 && !(Date.now() - lr < 3600000)) out.push({ id: "stale:" + todayIST(), level: "bad", tag: "Sender",
    title: "The sender has not run in the last hour", text: `Last run: ${s.last_run?.v || "never"}. Check the job on Render.`, actions: [] });

  const by = {};
  sent.forEach(p => { const d = domain(p.email); const x = by[d] = by[d] || { sent: 0, bad: 0, company: p.company }; x.sent++; if (bounced.has(p.email)) x.bad++; });
  Object.entries(by).filter(([d, x]) => x.bad >= 2 && !blk.domains.has(d)).sort((a, b) => b[1].bad - a[1].bad).forEach(([d, x]) => {
    const left = people.filter(p => domain(p.email) === d && !p.sent && !blk.emails.has(p.email) && /^(valid|catch)/.test(p.check)).length;
    if (!left) return;                               // nobody left to protect, so nothing to decide
    out.push({ id: `domain:${d}:${x.bad}`, level: "bad", tag: "Bounces", title: `${x.company}: ${x.bad} of ${x.sent} emails bounced`,
      text: `Addresses at ${d} look wrong, and each bounce makes your other emails more likely to land in spam. ${left} more ${left === 1 ? "person" : "people"} there could still be emailed. Blocking stops new sends; you can undo it in the sheet's Do not email tab.`,
      actions: [["block", `Stop emailing ${d}`, d]] });
  });

  const isCatch = p => p.check.startsWith("catch"), ca = sent.filter(isCatch), va = sent.filter(p => !isCatch(p));
  const cb = ca.filter(p => bounced.has(p.email)).length, vb = va.filter(p => bounced.has(p.email)).length;
  if (ca.length >= 10 && cb / ca.length > 0.05 && parseFloat(s.catchall_share?.v || "0.33") > 0) out.push({ id: `catchall:${cb}`, level: "warn", tag: "Bounces",
    title: `Catch-all addresses bounce ${pct(cb, ca.length)}% of the time`,
    text: `${cb} of ${ca.length} catch-all sends bounced, against ${vb} of ${va.length} (${va.length ? pct(vb, va.length) : 0}%) for checked ones. A catch-all address could not be confirmed before sending.`,
    actions: [["nocatch", "Stop sending to catch-alls", ""]] });

  const pending = M.groups.filter(g => g.state === "pending" && g.ready.length), cap = parseInt(s.daily_cap?.v || "15", 10) || 15;
  if (pending.length && M.canToday + M.sentToday < cap / 2) out.push({ id: "queue:" + todayIST(), level: "info", tag: "Queue",
    title: "The approved queue is nearly empty", text: `${M.canToday} more can go today, out of a cap of ${cap}. ${pending.length} drafted ${pending.length === 1 ? "company is" : "companies are"} waiting for your review.`, actions: [["go", "Open Review", "review"]] });

  const noName = M.groups.filter(g => g.kind === "bulk" && g.state !== "held" && g.ready.length && g.ready.every(p => !p.name));
  if (noName.length) out.push({ id: "noname:" + noName.length, level: "warn", tag: "Targeting", title: `${noName.length} drafted ${noName.length === 1 ? "company has" : "companies have"} no contact name`,
    text: `These emails open with "Hi there", which reads like mass mail: ${noName.slice(0, 5).map(g => g.name).join(", ")}${noName.length > 5 ? " and others" : ""}. Holding keeps the drafts, and you can approve them later.`, actions: [["holdnoname", `Hold ${noName.length === 1 ? "it" : "all " + noName.length}`, ""]] });

  if (senderVersion(s) < FU_SENDER_VERSION) out.push({ id: "oldsender", level: "warn", tag: "Sender", title: "Render is running an older sender",
    text: "Follow-ups and their settings need the latest code. In Render, open sustainrepo-outreach-sender and choose Manual Deploy, then Deploy latest commit. This card goes away by itself once the new version runs.", actions: [["go", "See follow-up settings", "controls"]] });
  else if (!YES.has(low(s.followup_enabled?.v || "no"))) out.push({ id: "fuoff", level: "info", tag: "Follow-ups", title: "Follow-ups are off", text: "Each prospect gets one email only.", actions: [["go", "Open follow-up settings", "controls"]] });
  else if (s.followup_only?.v) out.push({ id: "futest", level: "info", tag: "Follow-ups", title: "Follow-ups go to test addresses only", text: `Only ${s.followup_only.v} gets them. Switch to real prospects when you are happy with the test.`, actions: [["go", "Open follow-up settings", "controls"]] });
  return out;
}
const dismissed = s => new Set((s.suggestions_dismissed?.v || "").split("|").filter(Boolean));

function renderSuggestions(s, M) {
  const hide = dismissed(s), all = buildSuggestions(s, M);
  sugList = all.filter(x => !hide.has(x.id));
  $("suggestCount").textContent = sugList.length || "";
  const hidden = all.length - sugList.length;
  $("suggestList").innerHTML = (sugList.length ? sugList.map((x, i) => `
    <article class="card" data-i="${i}">
      <div class="head"><span class="co">${esc(x.title)}</span><span class="pill ${x.level}">${esc(x.tag)}</span></div>
      <p class="note" style="margin:0;overflow-wrap:anywhere">${esc(x.text)}</p>
      <div class="actions">${x.actions.map(([a, label], j) => `<button class="btn ${j ? "" : "primary"}" data-sug="${a}" type="button">${esc(label)}</button>`).join("")}
        <button class="btn" data-sug="dismiss" type="button">${x.tag === "Reply" ? "Handled" : "Dismiss"}</button></div>
    </article>`).join("") : `<div class="empty">Nothing needs your attention.</div>`)
    + (hidden ? `<div class="actions"><button class="btn" data-sug="restore" type="button">Show ${hidden} dismissed</button></div>` : "");
}

async function runSuggestion(btn) {
  const a = btn.dataset.sug;
  if (a === "restore") return act("Dismissed suggestions are back", () => saveSettingsMap({ suggestions_dismissed: "" }));
  const x = sugList[+btn.closest("article").dataset.i]; if (!x) return;
  const arg = (x.actions.find(y => y[0] === a) || [])[2];
  if (a === "go") { location.hash = arg; show(arg); return; }
  if (a === "dismiss") return act("Dismissed", () => saveSettingsMap({ suggestions_dismissed: [...dismissed(settings()), x.id].slice(-80).join("|") }));
  if (sugArmed !== x.id + a) {                       // second press confirms
    sugArmed = x.id + a; const t = btn.textContent; btn.textContent = "Confirm: " + t;
    setTimeout(() => { if (sugArmed === x.id + a) { sugArmed = ""; btn.textContent = t; } }, 5000); return;
  }
  sugArmed = "";
  if (a === "block") return act(`${arg} blocked`, async () => { const n = (await getValues(RANGES.dne)).length + 1;
    await setValues(`'Do not email'!A${n}:E${n}`, [["@" + arg, "blocked", todayIST(), x.title, "you (dashboard)"]]); });
  if (a === "nocatch") return act("Catch-all sends stopped", () => saveSettingsMap({ catchall_share: "0" }));
  if (a === "holdnoname") { const gs = model().groups.filter(g => g.kind === "bulk" && g.state !== "held" && g.ready.length && g.ready.every(p => !p.name));
    return act(`${gs.length} on hold`, async () => {
      // One write for the whole column: null leaves a row as it is.
      const rows = gs.flatMap(g => g.bulkRows.map(b => b.row)), a0 = Math.min(...rows), a1 = Math.max(...rows), set = new Set(rows);
      await setValues(`'Bulk list'!P${a0}:P${a1}`, Array.from({ length: a1 - a0 + 1 }, (_, i) => [set.has(a0 + i) ? "Hold" : null]));
    }); }
}

function renderExtra(s, M) { renderFollowups(s); renderSuggestions(s, M); }

let fuArmed = false;
function saveFollowups() {
  const f = readFuForm();
  if (!(f.gap.n >= 1)) return banner("The wait must be at least 1.", "warn");
  if (!(f.max >= 1 && f.max <= 3)) return banner("Choose 1 to 3 follow-ups.", "warn");
  if (f.test && !f.only.length) return banner("Enter at least one test address.", "warn");
  if (!f.test && !f.from) return banner("Choose a start date for real prospects.", "warn");
  if (!f.test && gapMs(f.gap) < 86400000) return banner("For real prospects, wait at least 1 day.", "warn");
  const texts = {}; for (let n = 1; n <= f.max; n++) { texts["followup_text_" + n] = $("fuText" + n).value.trim(); if (!texts["followup_text_" + n]) return banner(`Follow-up ${n} text is empty.`, "warn"); }
  if (!f.test && !fuArmed) { fuArmed = true; $("fuSave").textContent = `Confirm: real prospects (${dueNow(f)} due now)`; setTimeout(() => { fuArmed = false; if ($("fuSave")) $("fuSave").textContent = "Save follow-ups"; }, 6000); return; }
  fuArmed = false; banner(null);
  act("Follow-ups saved", async () => {
    // The start date is written before the test limit is removed, so nobody older can slip through in between.
    await saveSettingsMap({ followup_after: f.gap.n + f.gap.u, followup_max: String(f.max), ...texts, ...(f.from ? { followup_from: f.from } : {}) });
    await saveSettingsMap({ followup_only: f.only.join(", ") });
    fuDirty = false;
  });
}
document.addEventListener("input", e => { if (e.target.closest("#followPanel")) { fuDirty = true; fuReach(); } });
document.addEventListener("click", e => {
  const sug = e.target.closest("button[data-sug]"); if (sug) return void runSuggestion(sug);
  if (e.target.id === "fuSave") saveFollowups();
  if (e.target.id === "fuToggle") { const on = YES.has(low(settings().followup_enabled?.v || "no")); act(on ? "Follow-ups off" : "Follow-ups on", () => saveSettingsMap({ followup_enabled: on ? "no" : "yes" })); }
});
