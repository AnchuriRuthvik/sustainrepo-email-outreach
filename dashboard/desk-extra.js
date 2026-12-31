/* Outreach Desk: follow-up controls and the Suggestions tab. Uses the helpers in index.html. */
const FU_SENDER_VERSION = 5;                 // first sender version with these follow-up settings
const FU_KEYS = {
  followup_enabled: "yes = send follow-ups to people who have not replied; no = off",
  followup_after: "Wait before follow-up 1: 4d = 4 days, 36h = 36 hours, 5m = 5 minutes",
  followup_after_2: "Wait between follow-up 1 and follow-up 2",
  followup_max: "Most follow-ups per person",
  followup_1_for: "Who gets follow-up 1: all, listed, supplier or off",
  followup_stop: "Company domains or addresses that get no follow-ups (set from the company card)",
  auto_approve: "yes = new-style drafts are sent without a review; no = you approve each one",
  followup_2_for: "Who gets follow-up 2: all, listed, supplier or off",
  followup_per_day: "Most follow-ups sent per day (part of the daily cap)",
  followup_mode: "test = only the addresses in followup_test; prospects = real people from the Follow-up queue tab",
  followup_test: "Test addresses, comma separated",
  followup_start: "Only people whose first email went out on or after this date",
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
const stopSet = s => new Set((s.followup_stop?.v || "").toLowerCase().split(/[,;\s]+/).filter(Boolean).map(x => x.replace(/^@/, "")));
const FREE_MAIL = /^(gmail|yahoo|hotmail|outlook|live|rediffmail|icloud|aol|protonmail|zoho)\./;
/* What identifies a company for stopping its follow-ups: its domains, or the address itself for free mail. */
const stopKeys = g => [...new Set(g.people.map(p => low(p.email)).filter(e => e.includes("@")).map(e => FREE_MAIL.test(domain(e)) ? e : domain(e)))];
const isStopped = (g, s) => { const st = stopSet(s), k = stopKeys(g); return k.length > 0 && k.every(x => st.has(x)); };
const forOf = (s, n) => { const v = low(s[`followup_${n}_for`]?.v || ""); return n === 2 && parseInt(s.followup_max?.v || "2", 10) < 2 ? "off" : ["listed", "supplier", "off"].includes(v) ? v : "all"; };
/* followup_only itself is a formula in the sheet: it lists today's people from the Follow-up queue tab. Never write it here. */
const testMode = s => low(s.followup_mode?.v || "test") !== "prospects";
const autoOn = s => YES.has(low(s.auto_approve?.v || "no"));
/* Used by index.html: an unreviewed new-style draft counts as approved while auto-approve is on. Old-style drafts have "* " bullets. */
function autoApproved(body) { return autoOn(settings()) && !/^\* /m.test(body); }
const followRows = () => (D.activity || []).slice(1).filter(r => low(c(r,1)) === "follow-up");

/* How many people a set of follow-up settings would reach right now. */
function dueNow(cfg) {
  if (!cfg.only.length && !cfg.from) return 0;
  const blk = blocked(), stop = stopSet(settings()), done = {}, repliedDomains = new Set();
  followRows().forEach(r => { const e = low(c(r,2)); const m = /\(follow-up (\d+),/.exec(c(r,4)); const a = done[e] = done[e] || []; a.push({ t: istMs(c(r,0)), n: m ? +m[1] : a.length + 1 }); });
  const people = sheetPeople();
  people.forEach(p => { if (p.replied) repliedDomains.add(domain(p.email)); });
  return people.filter(p => {
    if (!/^\s*sent\b/i.test(p.sent) || p.replied || blk.emails.has(p.email) || blk.domains.has(domain(p.email)) || repliedDomains.has(domain(p.email)) || stop.has(p.email) || stop.has(domain(p.email))) return false;
    if (cfg.only.length ? !cfg.only.includes(p.email) : !(p.sent.match(/\d{4}-\d{2}-\d{2}/) || [""])[0] || p.sent.match(/\d{4}-\d{2}-\d{2}/)[0] < cfg.from) return false;
    const past = done[p.email] || [];
    const last = Math.max(0, ...past.map(x => x.n)), n = [1, 2].find(k => k > last && (cfg.who[k] === "all" || cfg.who[k] === p.seg));
    return !!n && Date.now() - Math.max(istMs(p.sent), ...past.map(x => x.t)) >= gapMs(n === 1 ? cfg.gap : cfg.gap2);
  }).length;
}
function readFuForm() {
  return {
    gap: { n: parseFloat($("fuN").value), u: $("fuU").value }, gap2: { n: parseFloat($("fuN2").value), u: $("fuU2").value },
    perDay: parseInt($("fuPer").value, 10), who: { 1: $("fuOne").value, 2: $("fuTwo").value },
    test: $("fuWho").value === "test", from: $("fuFrom").value,
    only: $("fuWho").value === "test" ? $("fuOnly").value.toLowerCase().split(/[,;\s]+/).filter(e => e.includes("@")) : []
  };
}
const setHidden = (id, h) => { $(id).style.display = h ? "none" : ""; };
function fuReach() {
  const f = readFuForm();
  setHidden("fuFromRow", f.test); setHidden("fuOnlyRow", !f.test);
  for (const n of [1, 2]) {
    setHidden("fuBox" + n, f.who[n] === "off");
    setHidden("row-followup_text_" + n, f.who[n] === "supplier"); setHidden(`row-followup_text_${n}_supplier`, f.who[n] === "listed");
  }
  $("fuWaitLabel2").textContent = f.who[1] === "off" ? "Wait after the first email" : "Wait after follow-up 1";
  const n = dueNow(f);
  $("fuReach").textContent = f.test
    ? `Test: only ${f.only.length || "no"} address${f.only.length === 1 ? "" : "es"} can get follow-ups. ${n} due now.`
    : !f.from ? "Choose a start date. Without one, no follow-ups are sent."
    : `With these settings, ${n} ${n === 1 ? "person is" : "people are"} due a follow-up now. Up to ${f.perDay} go out each weekday, oldest first, as part of the daily cap: about ${Math.ceil(n / Math.max(1, f.perDay) / 5)} weeks.`;
}
const fuWait = (id, label, g) => `<label class="f" for="fuN${id}"><span id="fuWaitLabel${id || 1}">${label}</span><span style="display:flex;gap:8px"><input id="fuN${id}" type="number" min="1" step="1" value="${g.n}">
  <select id="fuU${id}" aria-label="Unit" style="${FU_FIELD};width:auto">${[["d","days"],["h","hours"],["m","minutes"]].map(([v, t]) => `<option value="${v}"${g.u === v ? " selected" : ""}>${t}</option>`).join("")}</select></span></label>`;
const fuWho = (id, n) => `<label class="f" for="${id}">Send follow-up ${n} to<select id="${id}" style="${FU_FIELD}">
  <option value="off">Nobody (off)</option><option value="all">Everyone</option><option value="listed">Listed companies only</option><option value="supplier">Suppliers only</option></select></label>`;
const fuText = (s, key, label) => `<label class="f" for="t-${key}" id="row-${key}">${label}<textarea id="t-${key}" style="min-height:120px">${esc(s[key]?.v || FU_DEFAULT[key])}</textarea></label>`;

function renderFollowups(s) {
  const box = $("followPanel"), on = YES.has(low(s.followup_enabled?.v || "no")), only = testMode(s) ? (s.followup_test?.v || " ") : "";
  const g = parseGap(s.followup_after?.v), g2 = s.followup_after_2?.v ? parseGap(s.followup_after_2.v) : g;
  const who = { 1: forOf(s, 1), 2: forOf(s, 2) };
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
        <label class="f" for="fuPer">Follow-ups per weekday<input id="fuPer" type="number" min="1" max="20" step="1" value="${esc(s.followup_per_day?.v || "5")}"></label>
        <label class="f" for="fuOnly" id="fuOnlyRow">Test addresses<input id="fuOnly" type="text" autocomplete="off" value="${esc(s.followup_test?.v || "")}"></label>
        <label class="f" for="fuFrom" id="fuFromRow">First emailed on or after<input id="fuFrom" type="date" style="${FU_FIELD}" value="${esc((s.followup_start?.v || "").slice(0, 10))}"></label>
      </div>
      <h2>Follow-up 1</h2>
      <div class="grid2">${fuWho("fuOne", 1)}</div>
      <div id="fuBox1"><div style="display:grid;gap:12px">
        <div class="grid2">${fuWait("", "Wait after the first email", g)}</div>
        <div class="split">${fuText(s, "followup_text_1", "Text for listed companies")}${fuText(s, "followup_text_1_supplier", "Text for suppliers")}</div>
      </div></div>
      <h2>Follow-up 2</h2>
      <div class="grid2">${fuWho("fuTwo", 2)}</div>
      <div id="fuBox2"><div style="display:grid;gap:12px">
        <div class="grid2">${fuWait("2", "Wait after follow-up 1", g2)}
          <label class="f" for="fuReady">Use a ready text<select id="fuReady" style="${FU_FIELD}"><option value="">Choose one to fill the boxes</option>${Object.keys(FU2_READY).map(k => `<option>${esc(k)}</option>`).join("")}</select></label></div>
        <div class="split">${fuText(s, "followup_text_2", "Text for listed companies")}${fuText(s, "followup_text_2_supplier", "Text for suppliers")}</div>
      </div></div>
      <p class="note">{first} is the first name, {company} the company, {topic} is CBAM, PCF or GHG from the first email. Your signature and the first email are added underneath.</p>
      <p class="note">${stopSet(s).size ? "Follow-ups stopped for: " + esc([...stopSet(s)].join(", ")) + ". " : ""}To stop them for one company, open Review, choose Approved, and press Stop follow-ups on its card.</p>
      <p class="note" id="fuReach"></p>
      <div class="actions"><button class="btn primary" id="fuSave" type="button">Save follow-ups</button></div>`;
    $("fuWho").value = only ? "test" : "all"; $("fuOne").value = who[1]; $("fuTwo").value = who[2];
    fuReach();
  }
  $("fuLive").className = "banner " + (live ? "info" : "warn");
  $("fuLive").textContent = live ? `The sender is running the follow-up version. ${followRows().length} follow-ups sent so far.`
    : "The sender on Render is still an older version, so these settings have no effect yet. Set everything here now; it applies once Render deploys the latest code.";
  $("fuSummary").textContent = !on ? "Off: nobody gets a follow-up."
    : `On for ${only ? "test addresses only" : "real prospects"}, up to ${s.followup_per_day?.v || 5} each weekday. ` + [1, 2].map(n => who[n] === "off" ? `Follow-up ${n} is off.`
      : `Follow-up ${n} after ${gapText(n === 1 ? g : g2)}${who[n] === "all" ? "" : who[n] === "listed" ? ", listed companies only" : ", suppliers only"}.`).join(" ");
  $("fuToggle").textContent = on ? "Turn all off" : "Turn on";
  $("fuToggle").className = on ? "btn danger" : "btn primary";
}

/* ── Rewritten drafts (new-drafts.js): loaded into the sheet with one button ── */
let draftsAsked = false;
function fetchDrafts() {
  if (draftsAsked) return; draftsAsked = true;
  const el = document.createElement("script"); el.src = "new-drafts.js"; el.onload = () => { if (D) render(); }; document.head.append(el);
  const e2 = document.createElement("script"); e2.src = "brsr-contacts.js"; e2.onload = () => { if (D) render(); }; document.head.append(e2);
}
/* ── BRSR contacts (brsr-contacts.js: company, name, email, hold, NSE symbol, shared): added under the Bulk list, skipping anyone already listed ── */
function contactsToAdd(bulk, contacts, sentlog) {
  const have = new Set([...bulk.map(r => low(c(r,2))), ...contacts.map(r => low(c(r,7))), ...sentlog.map(r => low(c(r,0)))]);
  return (window.NEW_CONTACTS || []).filter(x => !have.has(low(x[2])));
}
async function loadContacts() {
  const bulk = await getValues(RANGES.bulk), list = contactsToAdd(bulk, await getValues(RANGES.contacts), await getValues(RANGES.sentlog));
  let last = bulk.length; while (last > 1 && !c(bulk[last - 1], 0) && !c(bulk[last - 1], 2)) last--;
  if (last + list.length > 2990) throw new Error("The Bulk list has no room for these rows.");
  for (let i = 0; i < list.length; i += 150) {
    const part = list.slice(i, i + 150), a = last + 1 + i, z = a + part.length - 1;
    // Holds first, so a live deal is never listed without its hold.
    // Shared inboxes (cs@, investors@) are marked valid without a check: the verifier refuses role addresses, and Ruthvik chose on 31 Dec to email them.
    await setValues(`'Bulk list'!O${a}:P${z}`, part.map(x => [x[5] ? "valid" : "", x[3] ? "Hold" : ""]));
    await setValues(`'Bulk list'!A${a}:G${z}`, part.map(x => [x[0], x[1], x[2], "", "", "Listed company (files a BRSR)", "BRSR contact from NSE filings, added 31 Dec. NSE symbol: " + x[4] + (x[5] ? ". Shared inbox, not verified; Ruthvik chose to email it" : "")]));
  }
}
/* Only rows that are still the same person, not emailed, and still hold the old bulleted text. */
function draftsToLoad(bulk, companies) {
  const isOld = t => /^\* /m.test(t);
  return (window.NEW_DRAFTS || []).filter(d => {
    const row = (d.t === "B" ? bulk : companies)[d.r - 1]; if (!row) return false;
    if (d.t === "L") return c(row,0) === d.k && isOld(c(row,8)) && !(d.h && low(c(row,9)) === "hold");
    return low(c(row,2)) === low(d.k) && !c(row,12) && !c(row,13) && isOld(c(row,10)) && !(d.h && low(c(row,15)) === "hold");
  });
}
async function loadDrafts() {
  const bulk = await getValues(RANGES.bulk), companies = await getValues(RANGES.companies), list = draftsToLoad(bulk, companies), today = todayIST();
  const put = async (tab, from, to, rows) => {                 // rows: Map row -> cells; null leaves a cell as it is
    const nums = [...rows.keys()].sort((a, b) => a - b), width = to.charCodeAt(0) - from.charCodeAt(0) + 1;
    for (let i = 0; i < nums.length;) {
      const start = nums[i], block = []; let j = i;
      while (j < nums.length && nums[j] < start + 150) j++;
      for (let n = start; n <= nums[j - 1]; n++) block.push(rows.get(n) || Array(width).fill(null));
      await setValues(`${tab}!${from}${start}:${to}${nums[j - 1]}`, block); i = j;
    }
  };
  const pick = (t, h, f) => new Map(list.filter(d => d.t === t && d.h === h).map(d => [d.r, f(d)]));
  // Approvals first: a rewritten draft must be reviewed again before it can go out.
  await put("'Bulk list'", "P", "P", new Map([...pick("B", false, () => [""]), ...pick("B", true, () => ["Hold"])]));
  await put("Companies", "J", "J", new Map([...pick("L", false, () => [""]), ...pick("L", true, () => ["Hold"])]));
  await put("'Bulk list'", "J", "L", pick("B", false, d => [d.s, d.b, today]));
  await put("Companies", "H", "I", pick("L", false, d => [d.s, d.b]));
}

/* ── Suggestions ──────────────────────────────────────────────────────── */
function buildSuggestions(s, M) {
  const out = [], blk = blocked(), people = sheetPeople(), bounced = new Set();
  (D.dne || []).slice(1).forEach(r => { if (low(c(r,1)).startsWith("bounce")) bounced.add(low(c(r,0))); });
  const sent = people.filter(p => isCounted(p.sent));
  const pct = (a, b) => Math.round(a / b * 1000) / 10;

  const nd = draftsToLoad(D.bulk || [], D.companies || []), nw = nd.filter(d => !d.h).length, nh = nd.length - nw;
  if (nd.length) out.push({ id: "newdrafts", level: "good", tag: "Drafts", title: `${nw} old drafts are rewritten in the new short style`,
    text: `Loading replaces the old text in your sheet. Nothing is sent: every one waits for your approval in Review, unless auto-approve is on.${nh ? ` ${nh} go on hold: Panasonic Life Science (your client) and Jindal Stainless (a live deal).` : ""}`,
    actions: autoOn(s) ? [["go", "Turn auto-approve off first", "controls"]] : [["loaddrafts", "Load new drafts", ""]] });

  const nc = contactsToAdd(D.bulk || [], D.contacts || [], D.sentlog || []);
  if (nc.length) out.push({ id: "newcontacts", level: "good", tag: "Contacts", title: `${nc.length} BRSR contacts are ready to add`,
    text: `They go at the end of your Bulk list. The daily run then checks each address and drafts the email. ${nc.filter(x => x[3]).length} are clients or live deals and go in on Hold.`,
    actions: [["loadcontacts", "Add them to the Bulk list", ""]] });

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
  else if (testMode(s)) out.push({ id: "futest", level: "info", tag: "Follow-ups", title: "Follow-ups go to test addresses only", text: `Only ${s.followup_test?.v || "nobody"} gets them. Switch to real prospects when you are happy with the test.`, actions: [["go", "Open follow-up settings", "controls"]] });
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
  if (a === "loaddrafts") return act("New drafts loaded", loadDrafts);
  if (a === "loadcontacts") return act("BRSR contacts added", loadContacts);
  if (a === "nocatch") return act("Catch-all sends stopped", () => saveSettingsMap({ catchall_share: "0" }));
  if (a === "holdnoname") { const gs = model().groups.filter(g => g.kind === "bulk" && g.state !== "held" && g.ready.length && g.ready.every(p => !p.name));
    return act(`${gs.length} on hold`, async () => {
      // One write for the whole column: null leaves a row as it is.
      const rows = gs.flatMap(g => g.bulkRows.map(b => b.row)), a0 = Math.min(...rows), a1 = Math.max(...rows), set = new Set(rows);
      await setValues(`'Bulk list'!P${a0}:P${a1}`, Array.from({ length: a1 - a0 + 1 }, (_, i) => [set.has(a0 + i) ? "Hold" : null]));
    }); }
}

let autoArmed = false;
/* Drafts auto-approve would release: new-style, not reviewed, not held. */
const autoWaiting = M => M.groups.filter(g => !g.reviewed && g.ready.length && g.state !== "held" && !/^\* /m.test(g.body)).length;
function renderAuto(s, M) {
  const on = autoOn(s), live = senderVersion(s) >= FU_SENDER_VERSION, n = autoWaiting(M);
  $("autoNote").textContent = (on ? "On: new drafts are sent without your review, within the daily cap. Press Hold on a card to stop one."
    : "Off: nothing is sent until you approve it.") + ` ${n} new-style ${n === 1 ? "draft" : "drafts"} not reviewed yet. Old-style drafts always need your approval.` + (on && !live ? " Takes effect once Render has the latest code." : "");
  if (!autoArmed) $("toggleAuto").textContent = on ? "Turn off" : "Turn on";
  $("toggleAuto").className = on ? "btn danger" : "btn primary";
}
/* Follow-up switch on each company card that has been emailed. */
function renderStops(s, M) {
  document.querySelectorAll("#reviewList article").forEach(card => {
    const g = M.groups.find(x => x.key === card.dataset.key), box = card.querySelector(".actions");
    if (!g || !box || !(g.sent.length || g.state === "approved")) return;
    const b = document.createElement("button"); b.type = "button"; b.className = "btn"; b.dataset.stop = g.key;
    b.textContent = isStopped(g, s) ? "Allow follow-ups" : "Stop follow-ups"; box.append(b);
  });
}
function renderExtra(s, M) { fetchDrafts(); renderAuto(s, M); renderFollowups(s); renderSuggestions(s, M); }

let fuArmed = false;
function saveFollowups() {
  const f = readFuForm();
  const on1 = f.who[1] !== "off", on2 = f.who[2] !== "off";
  if ((on1 && !(f.gap.n >= 1)) || (on2 && !(f.gap2.n >= 1))) return banner("Each wait must be at least 1.", "warn");
  if (f.test && !f.only.length) return banner("Enter at least one test address.", "warn");
  if (!(f.perDay >= 1 && f.perDay <= 20)) return banner("Choose 1 to 20 follow-ups per day.", "warn");
  if (!f.test && ((f.who[1] !== "off" && f.gap.u !== "d") || (f.who[2] !== "off" && f.gap2.u !== "d"))) return banner("For real prospects, set the waits in days.", "warn");
  if (!f.test && !f.from) return banner("Choose a start date for real prospects.", "warn");
  if (!f.test && ((on1 && gapMs(f.gap) < 86400000) || (on2 && gapMs(f.gap2) < 86400000))) return banner("For real prospects, wait at least 1 day.", "warn");
  const texts = {};
  for (const k of Object.keys(FU_DEFAULT)) {
    if (f.who[k.startsWith("followup_text_1") ? 1 : 2] === "off") continue;
    texts[k] = $("t-" + k).value.trim(); if (!texts[k]) return banner("A follow-up text is empty.", "warn");
  }
  if (!f.test && !fuArmed) { fuArmed = true; $("fuSave").textContent = `Confirm: real prospects (${dueNow(f)} due now)`; setTimeout(() => { fuArmed = false; if ($("fuSave")) $("fuSave").textContent = "Save follow-ups"; }, 6000); return; }
  fuArmed = false; banner(null);
  act("Follow-ups saved", async () => {
    await saveSettingsMap({ followup_after: f.gap.n + f.gap.u, followup_max: "2", followup_per_day: String(f.perDay), followup_after_2: f.gap2.n + f.gap2.u,
      followup_1_for: f.who[1], followup_2_for: f.who[2], ...texts, ...(f.from ? { followup_start: f.from } : {}), ...(f.only.length ? { followup_test: f.only.join(", ") } : {}) });
    await saveSettingsMap({ followup_mode: f.test ? "test" : "prospects" });
    fuDirty = false;
  });
}
document.addEventListener("input", e => { if (e.target.closest("#followPanel")) {
  if (e.target.id === "fuReady" && e.target.value) ["followup_text_2", "followup_text_2_supplier"].forEach(k => { $("t-" + k).value = "Hi {first},\n\n" + FU2_READY[e.target.value]; });
  fuDirty = true; fuReach(); } });
document.addEventListener("click", e => {
  const sug = e.target.closest("button[data-sug]"); if (sug) return void runSuggestion(sug);
  if (e.target.id === "fuSave") saveFollowups();
  if (e.target.id === "toggleAuto") {
    const s = settings(), on = autoOn(s);
    if (!on && !autoArmed) { const n = autoWaiting(model()); autoArmed = true; $("toggleAuto").textContent = `Confirm: send without review (${n} now)`; setTimeout(() => { autoArmed = false; if (D) renderAuto(settings(), model()); }, 6000); return; }
    autoArmed = false; act(on ? "Auto-approve off" : "Auto-approve on", () => saveSettingsMap({ auto_approve: on ? "no" : "yes" }));
  }
  const stop = e.target.closest("button[data-stop]");
  if (stop) {
    const s = settings(), g = groupByKey(stop.dataset.stop); if (!g) return;
    const set = stopSet(s), was = isStopped(g, s); stopKeys(g).forEach(k => was ? set.delete(k) : set.add(k));
    act(was ? `Follow-ups allowed for ${g.name}` : `No follow-ups for ${g.name}`, () => saveSettingsMap({ followup_stop: [...set].join(", ") }));
  }
  if (e.target.id === "fuToggle") { const on = YES.has(low(settings().followup_enabled?.v || "no")); act(on ? "Follow-ups off" : "Follow-ups on", () => saveSettingsMap({ followup_enabled: on ? "no" : "yes" })); }
});
