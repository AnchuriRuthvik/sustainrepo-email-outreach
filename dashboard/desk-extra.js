/* Outreach Desk: follow-up controls and the Suggestions tab. Uses the helpers in index.html. */
const FU_SENDER_VERSION = 4;                 // first sender version with these follow-up settings
const FU_KEYS = {
  followup_enabled: "yes = send follow-ups to people who have not replied; no = off",
  followup_after: "Wait before follow-up 1: 4d = 4 days, 36h = 36 hours, 5m = 5 minutes",
  followup_after_2: "Wait between follow-up 1 and follow-up 2",
  followup_max: "Follow-ups per person: 1 = follow-up 2 is off, 2 = both",
  followup_2_for: "Who gets follow-up 2: all, listed or supplier",
  followup_only: "If filled, follow-ups go ONLY to these addresses (comma separated), for testing",
  followup_from: "Only follow up people whose first email went out on or after this date",
  followup_text_1: "Follow-up 1, listed companies. {first}, {company} and {topic} are filled in",
  followup_text_1_supplier: "Follow-up 1, suppliers",
  followup_text_2: "Follow-up 2, listed companies",
  followup_text_2_supplier: "Follow-up 2, suppliers",
  suggestions_dismissed: "Filled by the dashboard: suggestions you dismissed"
};
const FU_DEFAULT = {
  followup_text_1: "Hi {first},\n\nFollowing up on my note below. Would a quick review of {company}'s last BRSR help, flagging what an assurer may question? Happy to do it at no cost.",
  followup_text_1_supplier: "Hi {first},\n\nFollowing up on my note below. Would a one-page guide to getting {topic}-ready help? Happy to send it.",
  followup_text_2: "Hi {first},\n\nLast note from me. Should I close the loop, or is this worth a look next quarter?",
  followup_text_2_supplier: "Hi {first},\n\nLast note from me. Should I close the loop, or is this worth a look next quarter?"
};
const FU2_READY = {
  "Close the loop": "Last note from me. Should I close the loop, or is this worth a look next quarter?",
  "Reply 1, 2 or 3": "Last note from me. Just reply with a number:\n\n1. Interested\n2. Later\n3. Not for us",
  "Reply later": "No rush on this. Reply \"later\" and I'll check back next quarter.",
  "Ask who handles it": "If someone else handles this at {company}, could you point me to them?",
  "Client result": "One client cut reporting from 3 months to 10 days with SustainRepo. Would a short summary of how they did it help?",
  "Say goodbye": "I'll assume the timing isn't right and won't follow up again. If that changes, just reply here."
};
const FU_FIELD = "font:inherit;width:100%;padding:9px 10px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--ink)";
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
    ...(D.contacts || []).slice(1).map(r => ({ seg: "listed", company: c(r,2), name: c(r,4), email: low(c(r,7)), check: low(c(r,8)), sent: c(r,10), replied: c(r,11) })),
    ...(D.bulk || []).slice(1).map(r => ({ seg: /^listed/i.test(c(r,7)) ? "listed" : "supplier", company: c(r,0), name: c(r,1), email: low(c(r,2)), check: low(c(r,14)), sent: c(r,12), replied: c(r,13) }))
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
    if (past.length >= cfg.max || (past.length && cfg.for2 !== "all" && cfg.for2 !== p.seg)) return false;
    return Date.now() - Math.max(istMs(p.sent), ...past) >= gapMs(past.length ? cfg.gap2 : cfg.gap);
  }).length;
}
function readFuForm() {
  const two = $("fuTwo").value;
  return {
    gap: { n: parseFloat($("fuN").value), u: $("fuU").value }, gap2: { n: parseFloat($("fuN2").value), u: $("fuU2").value },
    max: two === "off" ? 1 : 2, for2: two === "off" ? "all" : two,
    test: $("fuWho").value === "test", from: $("fuFrom").value,
    only: $("fuWho").value === "test" ? $("fuOnly").value.toLowerCase().split(/[,;\s]+/).filter(e => e.includes("@")) : []
  };
}
const setHidden = (id, h) => { $(id).style.display = h ? "none" : ""; };
function fuReach() {
  const f = readFuForm();
  setHidden("fuFromRow", f.test); setHidden("fuOnlyRow", !f.test);
  setHidden("fuTwoBox", f.max < 2);
  setHidden("row-followup_text_2", f.for2 === "supplier"); setHidden("row-followup_text_2_supplier", f.for2 === "listed");
  const n = dueNow(f);
  $("fuReach").textContent = f.test
    ? `Test: only ${f.only.length || "no"} address${f.only.length === 1 ? "" : "es"} can get follow-ups. ${n} due now.`
    : !f.from ? "Choose a start date. Without one, no follow-ups are sent."
    : `With these settings, ${n} ${n === 1 ? "person is" : "people are"} due a follow-up now. Follow-ups use the daily cap before new emails.`;
}
const fuWait = (id, label, g) => `<label class="f" for="fuN${id}">${label}<span style="display:flex;gap:8px"><input id="fuN${id}" type="number" min="1" step="1" value="${g.n}">
  <select id="fuU${id}" aria-label="Unit" style="${FU_FIELD};width:auto">${[["d","days"],["h","hours"],["m","minutes"]].map(([v, t]) => `<option value="${v}"${g.u === v ? " selected" : ""}>${t}</option>`).join("")}</select></span></label>`;
const fuText = (s, key, label) => `<label class="f" for="t-${key}" id="row-${key}">${label}<textarea id="t-${key}" style="min-height:120px">${esc(s[key]?.v || FU_DEFAULT[key])}</textarea></label>`;

function renderFollowups(s) {
  const box = $("followPanel"), on = YES.has(low(s.followup_enabled?.v || "no")), only = s.followup_only?.v || "";
  const g = parseGap(s.followup_after?.v), g2 = s.followup_after_2?.v ? parseGap(s.followup_after_2.v) : g;
  const max = Math.min(2, Math.max(1, parseInt(s.followup_max?.v || "2", 10) || 2)), for2 = ["listed", "supplier"].includes(low(s.followup_2_for?.v || "")) ? low(s.followup_2_for.v) : "all";
  const live = senderVersion(s) >= FU_SENDER_VERSION;
  if (!fuDirty) {
    box.innerHTML = `
      <h2>Follow-ups</h2>
      <div class="banner" id="fuLive"></div>
      <div class="switch"><div class="lbl"><b>All follow-ups</b><span id="fuSummary"></span></div>
        <button class="btn" id="fuToggle" type="button"></button></div>
      <div class="grid2">
        <label class="f" for="fuWho">Who gets them<select id="fuWho" style="${FU_FIELD}">
          <option value="test">Test addresses only</option><option value="all">Real prospects</option></select></label>
        <label class="f" for="fuOnly" id="fuOnlyRow">Test addresses<input id="fuOnly" type="text" autocomplete="off" value="${esc(only)}"></label>
        <label class="f" for="fuFrom" id="fuFromRow">First emailed on or after<input id="fuFrom" type="date" style="${FU_FIELD}" value="${esc((s.followup_from?.v || "").slice(0, 10))}"></label>
      </div>
      <h2>Follow-up 1</h2>
      <div class="grid2">${fuWait("", "Wait after the first email", g)}</div>
      <div class="split">${fuText(s, "followup_text_1", "Text for listed companies")}${fuText(s, "followup_text_1_supplier", "Text for suppliers")}</div>
      <h2>Follow-up 2</h2>
      <div class="grid2"><label class="f" for="fuTwo">Send follow-up 2 to<select id="fuTwo" style="${FU_FIELD}">
        <option value="off">Nobody (off)</option><option value="all">Everyone</option><option value="listed">Listed companies only</option><option value="supplier">Suppliers only</option></select></label></div>
      <div id="fuTwoBox"><div style="display:grid;gap:12px">
        <div class="grid2">${fuWait("2", "Wait after follow-up 1", g2)}
          <label class="f" for="fuReady">Use a ready text<select id="fuReady" style="${FU_FIELD}"><option value="">Choose one to fill the boxes</option>${Object.keys(FU2_READY).map(k => `<option>${esc(k)}</option>`).join("")}</select></label></div>
        <div class="split">${fuText(s, "followup_text_2", "Text for listed companies")}${fuText(s, "followup_text_2_supplier", "Text for suppliers")}</div>
      </div></div>
      <p class="note">{first} is the first name, {company} the company, {topic} is CBAM, PCF or GHG from the first email. Your signature and the first email are added underneath.</p>
      <p class="note" id="fuReach"></p>
      <div class="actions"><button class="btn primary" id="fuSave" type="button">Save follow-ups</button></div>`;
    $("fuWho").value = only ? "test" : "all"; $("fuTwo").value = max < 2 ? "off" : for2;
    fuReach();
  }
  $("fuLive").className = "banner " + (live ? "info" : "warn");
  $("fuLive").textContent = live ? `The sender is running the follow-up version. ${followRows().length} follow-ups sent so far.`
    : "The sender on Render is still an older version, so these settings have no effect yet. Set everything here now; it applies once Render deploys the latest code.";
  $("fuSummary").textContent = !on ? "Off: nobody gets a follow-up."
    : `On for ${only ? "test addresses only" : "real prospects"}. Follow-up 1 after ${gapText(g)}. ` + (max < 2 ? "Follow-up 2 is off." : `Follow-up 2 after ${gapText(g2)} more${for2 === "all" ? "" : for2 === "listed" ? ", listed companies only" : ", suppliers only"}.`);
  $("fuToggle").textContent = on ? "Turn all off" : "Turn on";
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
  if (!(f.gap.n >= 1) || (f.max > 1 && !(f.gap2.n >= 1))) return banner("Each wait must be at least 1.", "warn");
  if (f.test && !f.only.length) return banner("Enter at least one test address.", "warn");
  if (!f.test && !f.from) return banner("Choose a start date for real prospects.", "warn");
  if (!f.test && (gapMs(f.gap) < 86400000 || (f.max > 1 && gapMs(f.gap2) < 86400000))) return banner("For real prospects, wait at least 1 day.", "warn");
  const texts = {};
  for (const k of Object.keys(FU_DEFAULT)) {
    if (f.max < 2 && k.startsWith("followup_text_2")) continue;
    texts[k] = $("t-" + k).value.trim(); if (!texts[k]) return banner("A follow-up text is empty.", "warn");
  }
  if (!f.test && !fuArmed) { fuArmed = true; $("fuSave").textContent = `Confirm: real prospects (${dueNow(f)} due now)`; setTimeout(() => { fuArmed = false; if ($("fuSave")) $("fuSave").textContent = "Save follow-ups"; }, 6000); return; }
  fuArmed = false; banner(null);
  act("Follow-ups saved", async () => {
    // The start date is written before the test limit is removed, so nobody older can slip through in between.
    await saveSettingsMap({ followup_after: f.gap.n + f.gap.u, followup_max: String(f.max), ...(f.max > 1 ? { followup_after_2: f.gap2.n + f.gap2.u, followup_2_for: f.for2 } : {}), ...texts, ...(f.from ? { followup_from: f.from } : {}) });
    await saveSettingsMap({ followup_only: f.only.join(", ") });
    fuDirty = false;
  });
}
document.addEventListener("input", e => { if (e.target.closest("#followPanel")) {
  if (e.target.id === "fuReady" && e.target.value) ["followup_text_2", "followup_text_2_supplier"].forEach(k => { $("t-" + k).value = "Hi {first},\n\n" + FU2_READY[e.target.value]; });
  fuDirty = true; fuReach(); } });
document.addEventListener("click", e => {
  const sug = e.target.closest("button[data-sug]"); if (sug) return void runSuggestion(sug);
  if (e.target.id === "fuSave") saveFollowups();
  if (e.target.id === "fuToggle") { const on = YES.has(low(settings().followup_enabled?.v || "no")); act(on ? "Follow-ups off" : "Follow-ups on", () => saveSettingsMap({ followup_enabled: on ? "no" : "yes" })); }
});
