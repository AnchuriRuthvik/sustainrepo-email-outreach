"""Pure decision logic: which rows may be sent, which one goes next, and whether to send now.

Nothing here touches the network, so it is fully unit-testable.
"""

from __future__ import annotations

import math
import random
import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta

EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+'\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$")
SENT_RE = re.compile(r"^\s*(sent|sending)\b", re.I)
DATE_RE = re.compile(r"(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?")
FREE_MAIL = {
    "gmail.com", "yahoo.com", "yahoo.co.in", "hotmail.com", "outlook.com", "live.com",
    "rediffmail.com", "icloud.com", "aol.com", "protonmail.com", "zoho.com",
}
YES = {"yes", "y", "approved", "approve", "true", "1"}


# ── small helpers ────────────────────────────────────────────────────────────

def cell(row: list, idx: int) -> str:
    return str(row[idx]).strip() if idx < len(row) and row[idx] is not None else ""


def norm_email(value: str) -> str:
    return value.strip().lower()


def domain_of(email: str) -> str:
    return email.rsplit("@", 1)[-1].lower() if "@" in email else ""


def company_key(email: str) -> str:
    """Companies are grouped by email domain (free-mail addresses are their own group)."""
    d = domain_of(email)
    return email.lower() if d in FREE_MAIL else d


def is_yes(value: str) -> bool:
    return value.strip().lower() in YES


def parse_when(value: str) -> datetime | None:
    m = DATE_RE.search(value or "")
    if not m:
        return None
    try:
        if m.group(2):
            return datetime.strptime(f"{m.group(1)} {m.group(2)}", "%Y-%m-%d %H:%M")
        return datetime.strptime(m.group(1), "%Y-%m-%d")
    except ValueError:
        return None


def first_name(full_name: str) -> str:
    first = (full_name or "").strip().split(" ")[0] if full_name else ""
    if not first or re.fullmatch(r"[A-Z]{1,3}\.?", first):
        return "there"
    return first


# ── data model ───────────────────────────────────────────────────────────────

@dataclass
class Lead:
    source: str          # "contacts" or "bulk"
    row: int             # 1-based sheet row
    email: str
    name: str
    company: str
    tier: str
    status: str          # "valid" or "catchall"
    subject: str
    body: str

    @property
    def key(self) -> str:
        return company_key(self.email)


@dataclass
class Context:
    blocked_emails: set[str] = field(default_factory=set)
    blocked_domains: set[str] = field(default_factory=set)
    sent_log: dict[str, datetime | None] = field(default_factory=dict)        # email -> last sent
    company_sends: dict[str, list[datetime]] = field(default_factory=dict)    # company key -> send times
    replied_companies: set[str] = field(default_factory=set)
    sent_today: int = 0
    catchall_sent_today: int = 0
    last_send_today: datetime | None = None
    last_send_was_catchall: bool = False

    def record_send(self, email: str, when: datetime, status: str, today: date) -> None:
        """Count one send (real, or simulated in test mode) towards today's limits."""
        self.company_sends.setdefault(company_key(email), []).append(when)
        self.sent_log.setdefault(email, when)
        if when.date() == today:
            self.sent_today += 1
            catch = "catch" in status
            if catch:
                self.catchall_sent_today += 1
            if self.last_send_today is None or when >= self.last_send_today:
                self.last_send_today = when
                self.last_send_was_catchall = catch


DRY_STATUS_RE = re.compile(r"\((valid|catchall|catch-all)[,)]", re.I)


def add_dry_runs(ctx: Context, activity: list[list], today: date) -> int:
    """Test mode: treat today's dry-run entries as sends, so the simulation follows the same
    cap, per-company and no-repeat rules as real sending."""
    n = 0
    for r in activity[1:]:
        if cell(r, 1).lower() != "dry-run":
            continue
        when = parse_when(cell(r, 0))
        email = norm_email(cell(r, 2))
        if not when or not email or when.date() != today:
            continue
        m = DRY_STATUS_RE.search(cell(r, 4))
        ctx.record_send(email, when, m.group(1).lower() if m else "valid", today)
        n += 1
    return n


@dataclass
class Settings:
    sending_enabled: bool = False
    daily_cap: int = 15
    catchall_share: float = 0.33
    per_company_per_day: int = 2
    company_gap_days: int = 4
    window_start_hour: int = 11
    window_end_hour: int = 17
    send_on_weekends: bool = False
    dry_run: bool = True
    followup_enabled: bool = False
    followup_after: timedelta = timedelta(days=4)
    followup_max: int = 2
    followup_only: set = field(default_factory=set)
    followup_from: date | None = None      # only people first emailed on or after this day
    followup_texts: dict = field(default_factory=dict)      # {(number, segment): text}
    followup_after_2: timedelta | None = None               # wait before follow-up 2 (default: same as the first)
    followup_for: dict = field(default_factory=lambda: {1: "all", 2: "all"})      # n -> all | listed | supplier | off
    followup_days: str = "any"                              # any | weekdays | weekends
    followup_stop: set = field(default_factory=set)         # domains or addresses that get no follow-ups
    auto_approve: bool = False                              # new-style drafts send without a review

    @classmethod
    def from_rows(cls, rows: list[list]) -> "Settings":
        kv = {cell(r, 0).lower(): cell(r, 1) for r in rows[1:] if cell(r, 0)}
        s = cls()

        def num(key, default, kind):
            try:
                return kind(kv.get(key, "") or default)
            except ValueError:
                return default

        s.sending_enabled = is_yes(kv.get("sending_enabled", "no"))
        s.daily_cap = max(0, num("daily_cap", 15, int))
        s.catchall_share = min(1.0, max(0.0, num("catchall_share", 0.33, float)))
        s.per_company_per_day = max(1, num("per_company_per_day", 2, int))
        s.company_gap_days = max(0, num("company_gap_days", 4, int))
        s.window_start_hour = num("window_start_hour", 11, int)
        s.window_end_hour = num("window_end_hour", 17, int)
        s.send_on_weekends = is_yes(kv.get("send_on_weekends", "no"))
        # Anything other than an explicit "no" keeps test mode on.
        s.dry_run = kv.get("dry_run", "yes").strip().lower() not in {"no", "n", "false", "0"}
        s.followup_enabled = is_yes(kv.get("followup_enabled", "no"))
        s.followup_after = parse_gap(kv.get("followup_after", "")) or timedelta(days=4)
        s.followup_max = max(0, num("followup_max", 2, int))
        s.followup_only = {norm_email(x) for x in re.split(r"[,;\s]+", kv.get("followup_only", "")) if "@" in x}
        start = parse_when(kv.get("followup_from", ""))
        s.followup_from = start.date() if start else None
        for n in (1, 2):
            for seg, key in (("listed", f"followup_text_{n}"), ("supplier", f"followup_text_{n}_supplier")):
                if kv.get(key, "").strip():
                    s.followup_texts[(n, seg)] = kv[key]
        s.followup_after_2 = parse_gap(kv.get("followup_after_2", ""))
        for n in (1, 2):
            who = kv.get(f"followup_{n}_for", "").strip().lower()
            s.followup_for[n] = who if who in {"listed", "supplier", "off"} else "all"
        if s.followup_max < 2:
            s.followup_for[2] = "off"
        days = kv.get("followup_days", "").strip().lower()
        s.followup_days = days if days in {"weekdays", "weekends"} else "any"
        s.followup_stop = {x.lower().lstrip("@") for x in re.split(r"[,;\s]+", kv.get("followup_stop", "")) if x}
        s.auto_approve = is_yes(kv.get("auto_approve", "no"))
        return s


def parse_gap(value: str) -> timedelta | None:
    """'4d', '36h', '5m' (or a plain number of days) -> timedelta."""
    m = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*([dhm]?)\w*\s*", value or "", re.I)
    if not m:
        return None
    n, unit = float(m.group(1)), (m.group(2) or "d").lower()
    return {"d": timedelta(days=n), "h": timedelta(hours=n), "m": timedelta(minutes=n)}[unit]


# ── building the context and the candidate list from sheet values ────────────

def build_context(contacts: list[list], bulk: list[list], do_not_email: list[list],
                  sent_log: list[list], today: date) -> Context:
    ctx = Context()
    for r in do_not_email[1:]:
        v = cell(r, 0).lower()
        if not v:
            continue
        if v.startswith("@"):
            ctx.blocked_domains.add(v[1:])
        elif "@" in v:
            ctx.blocked_emails.add(v)
        else:
            ctx.blocked_domains.add(v)

    for r in sent_log[1:]:
        e = norm_email(cell(r, 0))
        if e:
            when = parse_when(cell(r, 1))
            prev = ctx.sent_log.get(e)
            ctx.sent_log[e] = max(filter(None, [prev, when]), default=None)

    def note_send(email: str, sent_cell: str, status: str):
        when = parse_when(sent_cell) or datetime.combine(today, datetime.min.time())
        ctx.record_send(email, when, status, today)

    # Contacts: H=7 email, I=8 status, K=10 sent, L=11 replied
    for r in contacts[1:]:
        e = norm_email(cell(r, 7))
        if not e:
            continue
        if SENT_RE.match(cell(r, 10)):
            note_send(e, cell(r, 10), cell(r, 8).lower())
        if cell(r, 11):
            ctx.replied_companies.add(company_key(e))
    # Bulk list: C=2 email, M=12 sent, N=13 replied, O=14 check
    for r in bulk[1:]:
        e = norm_email(cell(r, 2))
        if not e:
            continue
        if SENT_RE.match(cell(r, 12)):
            note_send(e, cell(r, 12), cell(r, 14).lower())
        if cell(r, 13):
            ctx.replied_companies.add(company_key(e))
    return ctx


def may_send(approval: str, body: str, auto: bool) -> bool:
    """Approved by hand, or auto-approved: never a held draft, and never an old-style one (those have "* " bullets)."""
    if is_yes(approval):
        return True
    return auto and not approval.strip() and not re.search(r"^\* ", body, re.M)


def contact_leads(contacts: list[list], companies: list[list], auto: bool = False) -> list[Lead]:
    approval = {cell(r, 0): cell(r, 9) for r in companies[1:] if cell(r, 0)}
    leads = []
    for i, r in enumerate(contacts[1:], start=2):
        email = cell(r, 7)
        status = cell(r, 8).lower()
        if not EMAIL_RE.match(email) or status not in {"valid", "catchall"}:
            continue
        if cell(r, 10) or cell(r, 11):                      # already sent / failed / replied
            continue
        subject, body = cell(r, 13), cell(r, 14)
        if not subject or not body or "{first}" in body:
            continue
        if cell(r, 1) not in approval or not may_send(approval[cell(r, 1)], body, auto):
            continue
        leads.append(Lead("contacts", i, email, cell(r, 4), cell(r, 2), cell(r, 6).upper(),
                          status, subject, body))
    return leads


def bulk_leads(bulk: list[list], auto: bool = False) -> list[Lead]:
    leads = []
    for i, r in enumerate(bulk[1:], start=2):
        email = cell(r, 2)
        check = cell(r, 14).lower()
        if not EMAIL_RE.match(email):
            continue
        if check == "valid":
            status = "valid"
        elif check.startswith("catch"):
            status = "catchall"
        else:
            continue
        if cell(r, 12) or cell(r, 13):
            continue
        subject, body = cell(r, 9), cell(r, 10)
        if not subject or not body or "{first}" in body:
            continue
        if not may_send(cell(r, 15), body, auto):
            continue
        leads.append(Lead("bulk", i, email, cell(r, 1), cell(r, 0), "", status, subject, body))
    return leads


# ── the rules ────────────────────────────────────────────────────────────────

def blocked_reason(lead: Lead, ctx: Context) -> str | None:
    e = lead.email.lower()
    if e in ctx.blocked_emails or domain_of(e) in ctx.blocked_domains:
        return "on Do not email"
    if e in ctx.sent_log:
        return "already emailed"
    if lead.key in ctx.replied_companies:
        return "someone at this company replied"
    return None


def company_allows(lead: Lead, ctx: Context, s: Settings, today: date) -> bool:
    sends = ctx.company_sends.get(lead.key, [])
    today_count = sum(1 for t in sends if t.date() == today)
    if today_count >= s.per_company_per_day:
        return False
    earlier = [t for t in sends if t.date() < today]
    if earlier and (today - max(earlier).date()).days < s.company_gap_days:
        return False
    return True


def catchall_allowance(s: Settings) -> int:
    if s.catchall_share <= 0:
        return 0
    return max(1, math.floor(s.daily_cap * s.catchall_share))


TIER_ORDER = {"A": 0, "B": 1, "C": 2}


def pick_next(leads: list[Lead], ctx: Context, s: Settings, today: date) -> Lead | None:
    eligible = [l for l in leads if blocked_reason(l, ctx) is None and company_allows(l, ctx, s, today)]
    if not eligible:
        return None
    eligible.sort(key=lambda l: (TIER_ORDER.get(l.tier, 3), 0 if l.source == "contacts" else 1, l.row))
    valid = [l for l in eligible if l.status == "valid"]
    catch = [l for l in eligible if l.status == "catchall"]
    # Catch-alls: never past the day's share, never two in a row, and mixed in
    # (roughly every third send) when valid addresses are also waiting.
    catch_ok = bool(catch) and ctx.catchall_sent_today < catchall_allowance(s) \
        and not ctx.last_send_was_catchall
    if catch_ok and (not valid or ctx.sent_today % 3 == 2):
        return catch[0]
    return valid[0] if valid else None


def should_send_now(now: datetime, s: Settings, ctx: Context, run_every_minutes: int = 10,
                    rng: random.Random | None = None) -> tuple[bool, str]:
    rng = rng or random.Random()
    if not s.send_on_weekends and now.weekday() >= 5:
        return False, "weekend"
    start = now.replace(hour=s.window_start_hour, minute=0, second=0, microsecond=0)
    end = now.replace(hour=s.window_end_hour, minute=0, second=0, microsecond=0)
    if not (start <= now < end):
        return False, "outside sending hours"
    remaining = s.daily_cap - ctx.sent_today
    if remaining <= 0:
        return False, f"daily cap reached ({ctx.sent_today}/{s.daily_cap})"
    if ctx.last_send_today and now - ctx.last_send_today < timedelta(minutes=max(6, run_every_minutes - 2)):
        return False, "sent very recently"
    runs_left = max(1, int((end - now).total_seconds() // (run_every_minutes * 60)))
    p = min(1.0, remaining / runs_left)
    if rng.random() < p:
        return True, f"send (chance {p:.0%})"
    return False, f"waiting for a random slot (chance {p:.0%})"


# ── follow-ups ───────────────────────────────────────────────────────────────

SENT_AT_RE = re.compile(r"^\s*sent\b", re.I)
FOLLOWUP_RE = re.compile(r"follow-up (\d+)", re.I)


@dataclass
class FollowUp:
    source: str
    row: int
    email: str
    name: str
    company: str
    subject: str           # the original subject (without "Re:")
    body: str              # the original body
    first_sent: datetime
    number: int            # 1 for the first follow-up, 2 for the second
    segment: str = "listed"        # "listed" (BRSR) or "supplier"


def followup_history(activity: list[list]) -> dict[str, list[tuple[datetime, int]]]:
    """email -> [(when, which follow-up)], from the Activity tab."""
    out: dict[str, list[tuple[datetime, int]]] = {}
    for r in activity[1:]:
        if cell(r, 1).lower() == "follow-up":
            when = parse_when(cell(r, 0))
            if when:
                sent = out.setdefault(norm_email(cell(r, 2)), [])
                m = re.search(r"\(follow-up (\d+),", cell(r, 4))
                sent.append((when, int(m.group(1)) if m else len(sent) + 1))
    return out


def add_followups_to_ctx(ctx: Context, activity: list[list], today: date) -> None:
    """Follow-ups count towards the daily cap and the gap between sends."""
    for email, times in followup_history(activity).items():
        for t, _ in times:
            if t.date() == today:
                ctx.sent_today += 1
                if ctx.last_send_today is None or t > ctx.last_send_today:
                    ctx.last_send_today = t
                    ctx.last_send_was_catchall = False


def due_followups(contacts: list[list], companies: list[list], bulk: list[list], activity: list[list],
                  ctx: Context, s: Settings, now: datetime) -> list[FollowUp]:
    if not s.followup_enabled or s.followup_max <= 0:
        return []
    if not s.followup_only and not s.followup_from:
        return []      # no start date: never follow up the whole back catalogue by accident
    drafts = {cell(r, 0): (cell(r, 7), cell(r, 8)) for r in companies[1:] if cell(r, 0)}
    history = followup_history(activity)
    rows = []
    for i, r in enumerate(contacts[1:], start=2):     # H email, K sent, L replied, B rank, E name, C company
        subj, body = (cell(r, 13), cell(r, 14)) if cell(r, 13) else drafts.get(cell(r, 1), ("", ""))
        rows.append(("contacts", i, cell(r, 7), cell(r, 10), cell(r, 11), cell(r, 4), cell(r, 2), subj, body, "listed"))
    for i, r in enumerate(bulk[1:], start=2):         # C email, M sent, N replied, B name, A company, J/K draft
        segment = "listed" if cell(r, 7).lower().startswith("listed") else "supplier"      # H = Listed?
        rows.append(("bulk", i, cell(r, 2), cell(r, 12), cell(r, 13), cell(r, 1), cell(r, 0), cell(r, 9), cell(r, 10), segment))
    out = []
    for src, row, email, sent, replied, name, company, subj, body, segment in rows:
        e = norm_email(email)
        if not e or not SENT_AT_RE.match(sent) or replied or not subj or not body:
            continue
        if s.followup_only and e not in s.followup_only:
            continue
        if e in ctx.blocked_emails or domain_of(e) in ctx.blocked_domains or company_key(e) in ctx.replied_companies:
            continue
        first = parse_when(sent)
        if not first or (s.followup_from and not s.followup_only and first.date() < s.followup_from):
            continue
        if e in s.followup_stop or domain_of(e) in s.followup_stop:
            continue
        done = sorted(history.get(e, []))
        last_n = max((n for _, n in done), default=0)
        number = next((n for n in (1, 2) if n > last_n and s.followup_for[n] in ("all", segment)), None)
        if number is None:
            continue
        gap = s.followup_after if number == 1 else (s.followup_after_2 or s.followup_after)
        if now - max([first] + [t for t, _ in done]) < gap:
            continue
        out.append(FollowUp(src, row, e, name, company, subj, body, first, number, segment))
    # No more than the usual number of people at one company on one day.
    today = Counter(company_key(e) for e, sent in history.items() for t, _ in sent if t.date() == now.date())
    out = [f for f in out if today[company_key(f.email)] < s.per_company_per_day]
    out.sort(key=lambda f: f.first_sent)
    return out


def sent_subject(sent_log: list[list], email: str, first_sent: datetime) -> str:
    """Subject of the first email to this person, from the Sent log tab."""
    for r in sent_log[1:]:
        when = parse_when(cell(r, 1))
        if norm_email(cell(r, 0)) == email and when and when.date() == first_sent.date() and not cell(r, 2).lower().startswith("re:"):
            return cell(r, 2)
    return ""


def followup_day_ok(now: datetime, s: Settings) -> bool:
    if s.followup_only or s.followup_days == "any":      # test addresses get theirs on any day
        return True
    return (now.weekday() >= 5) == (s.followup_days == "weekends")


FOLLOWUP_DEFAULTS = {
    (1, "listed"): "Hi {first},\n\nFollowing up on my note below. Would a quick review of {company}'s last BRSR help, "
                   "flagging what an assurer may question? Happy to do it at no cost.",
    (1, "supplier"): "Hi {first},\n\nFollowing up on my note below. Would a one-page guide to getting {topic}-ready help? "
                     "Happy to send it.",
    (2, "listed"): "Hi {first},\n\nLast note from me. Should I close the loop, or is this worth a look next quarter?",
    (2, "supplier"): "Hi {first},\n\nLast note from me. Should I close the loop, or is this worth a look next quarter?",
}


def short_company(name: str) -> str:
    """'Omco Enterprises Private Limited' -> 'Omco Enterprises'."""
    out = re.sub(r"[\s,]+(?:(?:private|pvt|public|limited|ltd)\b\.?[\s,]*)+$", "", name.strip(), flags=re.I).strip()
    return out or "your company"


def topic_of(body: str) -> str:
    """What the first email was mostly about: whichever of CBAM and PCF comes first, else GHG."""
    m = re.search(r"\bCBAM\b|\bPCFs?\b|product carbon footprint", body, re.I)
    if not m:
        return "GHG"
    return "CBAM" if m.group(0).upper() == "CBAM" else "PCF"


def followup_body(f: FollowUp, texts: dict | None = None) -> str:
    key = (min(f.number, 2), f.segment)
    text = (texts or {}).get(key) or FOLLOWUP_DEFAULTS[key]
    return (text.replace("{first}", first_name(f.name)).replace("{company}", short_company(f.company))
            .replace("{topic}", topic_of(f.body)))


def window_ok(now: datetime, s: Settings, ctx: Context, run_every_minutes: int = 10) -> tuple[bool, str]:
    """The fixed checks for a follow-up (no random slot): day, hours, cap, gap since the last send."""
    if not followup_day_ok(now, s):
        return False, f"follow-ups go out on {s.followup_days}"
    start = now.replace(hour=s.window_start_hour, minute=0, second=0, microsecond=0)
    end = now.replace(hour=s.window_end_hour, minute=0, second=0, microsecond=0)
    if not (start <= now < end):
        return False, "outside sending hours"
    if s.daily_cap - ctx.sent_today <= 0:
        return False, f"daily cap reached ({ctx.sent_today}/{s.daily_cap})"
    if ctx.last_send_today and now - ctx.last_send_today < timedelta(minutes=max(6, run_every_minutes - 2)):
        return False, "sent very recently"
    return True, "ok"
