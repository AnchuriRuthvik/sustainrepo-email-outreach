from datetime import datetime, timedelta

from outreach import mailer, rules

ME = "ruthvikanchuri@sustainrepo.com"
HDR = [["h"] * 16]


def bulk_row(email, name="Ruthvik Anchuri", sent="sent (2026-12-17 11:00)", replied=""):
    r = [""] * 16
    r[0], r[1], r[2], r[9], r[10], r[12], r[13], r[14], r[15] = "Co", name, email, "Subj", "Hi R,\n\n* a\n* b", sent, replied, "valid", "Yes"
    return r


def settings(**kv):
    rows = [["k", "v"], ["followup_enabled", "yes"]] + [[k, v] for k, v in kv.items()]
    return rules.Settings.from_rows(rows)


def ctx():
    return rules.Context()


def test_gap_parsing():
    assert rules.parse_gap("5m") == timedelta(minutes=5)
    assert rules.parse_gap("4d") == timedelta(days=4)
    assert rules.parse_gap("36h") == timedelta(hours=36)
    assert rules.parse_gap("3") == timedelta(days=3)
    assert rules.parse_gap("soon") is None


def test_due_only_after_gap_and_only_listed_addresses():
    s = settings(followup_after="5m", followup_only="a@x.com")
    bulk = HDR + [bulk_row("a@x.com"), bulk_row("b@y.com")]
    assert rules.due_followups(HDR, HDR, bulk, HDR, ctx(), s, datetime(2026, 12, 17, 11, 4)) == []
    due = rules.due_followups(HDR, HDR, bulk, HDR, ctx(), s, datetime(2026, 12, 17, 11, 6))
    assert [f.email for f in due] == ["a@x.com"] and due[0].number == 1


def test_replied_blocked_and_max_reached_get_nothing():
    s = settings(followup_after="5m", followup_max="2", followup_from="2026-12-01")
    now = datetime(2026, 12, 17, 12, 0)
    bulk = HDR + [bulk_row("r@x.com", replied="Yes"), bulk_row("d@blocked.com"), bulk_row("m@z.com")]
    c = ctx(); c.blocked_domains.add("blocked.com")
    act = [["h"], ["2026-12-17 11:10", "follow-up", "m@z.com"], ["2026-12-17 11:20", "follow-up", "m@z.com"]]
    assert rules.due_followups(HDR, HDR, bulk, act, c, s, now) == []


def test_second_followup_waits_from_the_first_followup():
    s = settings(followup_after="5m", followup_from="2026-12-01")
    bulk = HDR + [bulk_row("a@x.com")]
    act = [["h"], ["2026-12-17 11:10", "follow-up", "a@x.com"]]
    assert rules.due_followups(HDR, HDR, bulk, act, ctx(), s, datetime(2026, 12, 17, 11, 13)) == []
    due = rules.due_followups(HDR, HDR, bulk, act, ctx(), s, datetime(2026, 12, 17, 11, 16))
    assert due[0].number == 2


def test_disabled_by_default():
    s = rules.Settings.from_rows([["k", "v"]])
    assert rules.due_followups(HDR, HDR, HDR + [bulk_row("a@x.com")], HDR, ctx(), s, datetime(2030, 1, 1)) == []


def test_followup_message_is_threaded_and_quotes_original():
    f = rules.FollowUp("bulk", 2, "a@x.com", "Ruthvik Anchuri", "Co", "Subj", "Hi R,\n\n* a\n* b",
                       datetime(2026, 12, 17, 11, 0), 1)
    m = mailer.build_message(sender_email=ME, sender_name="Ruthvik Anchuri", to_email=f.email, subject="Re: Subj",
                             body=rules.followup_body(f), in_reply_to="<abc@sustainrepo.com>",
                             quote=("17 Dec 2026, 11:00", f.body))
    assert m["In-Reply-To"] == "<abc@sustainrepo.com>" and m["Subject"] == "Re: Subj"
    plain = m.get_body(("plain",)).get_content()
    assert plain.startswith("Hi Ruthvik,") and "> \u2022 a" in plain and "wrote:" in plain
    html = m.get_body(("html",)).get_content()
    assert "<blockquote" in html and html.count("<li") == 2


def test_followups_count_towards_cap():
    c = ctx()
    rules.add_followups_to_ctx(c, [["h"], ["2026-12-17 11:10", "follow-up", "a@x.com"]], datetime(2026, 12, 17).date())
    assert c.sent_today == 1 and c.last_send_today == datetime(2026, 12, 17, 11, 10)


def test_start_date_protects_people_emailed_before_it():
    now = datetime(2026, 12, 30, 12, 0)
    bulk = HDR + [bulk_row("old@x.com", sent="sent (2026-12-17 11:00)"), bulk_row("new@y.com", sent="sent (2026-12-24 11:00)")]
    due = rules.due_followups(HDR, HDR, bulk, HDR, ctx(), settings(followup_after="4d", followup_from="2026-12-20"), now)
    assert [f.email for f in due] == ["new@y.com"]
    assert rules.due_followups(HDR, HDR, bulk, HDR, ctx(), settings(followup_after="4d"), now) == []


def fu(number=1, segment="supplier", body="Hi,\n\nCBAM and PCF"):
    return rules.FollowUp("bulk", 2, "a@x.com", "Mohit Sehgal", "Omco Enterprises Private Limited", "S", body,
                          datetime(2026, 12, 17), number, segment)


def test_texts_per_segment_and_placeholders():
    s = settings(followup_text_1="L {first}", followup_text_1_supplier="S {first} {company} {topic}")
    assert rules.followup_body(fu(segment="listed"), s.followup_texts) == "L Mohit"
    assert rules.followup_body(fu(), s.followup_texts) == "S Mohit Omco Enterprises CBAM"
    assert "PCF-ready" in rules.followup_body(fu(body="product carbon footprints then CBAM"))
    assert "GHG-ready" in rules.followup_body(fu(body="emissions data"))
    for n in (1, 2):
        for seg in ("listed", "supplier"):
            assert "{" not in rules.followup_body(fu(n, seg))


def test_second_followup_has_its_own_wait_audience_and_switch():
    bulk = HDR + [bulk_row("a@x.com")]
    act = [["h"], ["2026-12-20 11:00", "follow-up", "a@x.com"]]
    base = dict(followup_from="2026-12-01", followup_after="2d", followup_after_2="6d")
    run = lambda day, **kv: rules.due_followups(HDR, HDR, bulk, act, ctx(), settings(**{**base, **kv}), datetime(2026, 12, day, 12, 0))
    assert run(24) == []
    assert [f.number for f in run(27)] == [2]
    assert run(27, followup_max="1") == []
    assert run(27, followup_2_for="listed") == []
    assert [f.segment for f in run(27, followup_2_for="supplier")] == ["supplier"]


def test_first_followup_can_be_off_and_companies_can_be_stopped():
    now = datetime(2026, 12, 27, 12, 0)
    bulk = HDR + [bulk_row("a@x.com")]
    base = dict(followup_from="2026-12-01", followup_after="2d", followup_after_2="6d")
    run = lambda act=HDR, **kv: [f.number for f in rules.due_followups(HDR, HDR, bulk, act, ctx(), settings(**{**base, **kv}), now)]
    assert run() == [1]
    assert run(followup_1_for="off") == [2]
    assert run(followup_1_for="off", followup_2_for="off") == []
    done2 = [["h"], ["2026-12-19 11:00", "follow-up", "a@x.com", "Co", "Re: S (follow-up 2, bulk row 2)"]]
    assert run(done2) == []
    assert run(followup_stop="x.com") == [] and run(followup_stop="a@x.com, y.com") == [] and run(followup_stop="y.com") == [1]


def test_auto_approve_skips_held_and_old_style_drafts():
    def row(email, body, approved):
        r = bulk_row(email, sent=""); r[10], r[15] = body, approved
        return r
    bulk = HDR + [row("new@a.com", "Hi A,\n\nShort?", ""), row("old@b.com", "Hi B,\n\nHelp:\n* x", ""),
                  row("held@c.com", "Hi C,\n\nShort?", "Hold"), row("yes@d.com", "Hi D,\n* x", "Yes")]
    assert [l.email for l in rules.bulk_leads(bulk)] == ["yes@d.com"]
    assert [l.email for l in rules.bulk_leads(bulk, True)] == ["new@a.com", "yes@d.com"]
    con = HDR + [[""] * 16]
    con[1][1], con[1][7], con[1][8], con[1][13], con[1][14] = "7", "z@z.com", "valid", "S", "Hi Z,\n\nShort?"
    com = [["h"] * 10, ["7"] + [""] * 9]
    assert rules.contact_leads(con, com) == [] and len(rules.contact_leads(con, com, True)) == 1


def sent_mail(subject, date, body="Hi R,\n\n* old point"):
    m = mailer.build_message(sender_email=ME, sender_name="R", to_email="a@x.com", subject=subject, body=body)
    del m["Date"]; m["Date"] = date
    return m


def test_original_email_is_read_back_not_the_rewritten_draft():
    first = sent_mail("Old subject", "Mon, 07 Dec 2026 05:40:00 +0000")
    reply = sent_mail("Re: Old subject", "Mon, 07 Dec 2026 06:40:00 +0000")
    other = sent_mail("Quotation", "Fri, 20 Nov 2026 06:40:00 +0000")
    got = mailer.pick_original([other, first, reply], datetime(2026, 12, 7, 11, 10))
    assert got["subject"] == "Old subject" and got["message_id"] == first["Message-ID"]
    assert got["body"] == "Hi R,\n\n\u2022 old point"
    assert mailer.pick_original([other], datetime(2026, 12, 7, 11, 10)) is None


def test_followup_days_and_per_company_limit():
    s = settings(followup_from="2026-11-16", followup_days="weekends", followup_after="4d")
    sat, mon = datetime(2027, 1, 2, 12, 0), datetime(2027, 1, 4, 12, 0)
    assert rules.window_ok(sat, s, ctx())[0] and not rules.window_ok(mon, s, ctx())[0]
    assert rules.should_send_now(sat, s, ctx())[1] == "weekend"          # no first emails on a weekend
    test = settings(followup_days="weekends", followup_only="a@x.com")
    assert rules.window_ok(mon, test, ctx())[0]
    bulk = HDR + [bulk_row(f"p{i}@x.com") for i in range(3)]
    act = [["h"]] + [["2027-01-02 11:00", "follow-up", f"p{i}@x.com"] for i in range(2)]
    assert rules.due_followups(HDR, HDR, bulk, act, ctx(), s, sat) == []
    assert len(rules.due_followups(HDR, HDR, bulk, HDR, ctx(), s, sat)) == 3


def test_send_followup_end_to_end(monkeypatch):
    from types import SimpleNamespace
    from outreach import main
    sent, added = [], []
    monkeypatch.setattr(mailer, "find_original", lambda **k: {"message_id": "<m@x>", "subject": "Real subject", "body": "Hi R,\n\nCBAM text"})
    monkeypatch.setattr(mailer, "send", lambda m, **k: sent.append(m))
    monkeypatch.setattr(mailer, "file_in_sent", lambda m, **k: None)
    cfg = SimpleNamespace(imap_host="", smtp_host="", smtp_port=1, sender_email=ME, sender_name="R", sender_password="")
    sheet = SimpleNamespace(append=lambda tab, rows: added.append((tab, rows)))
    data = dict(contacts=HDR, companies=HDR, bulk=HDR + [bulk_row("a@x.com")], activity=HDR, sent_log=HDR)
    s = settings(followup_from="2026-11-16", followup_days="weekends", followup_after="4d", dry_run="no")
    log = []
    assert main.send_followup(sheet, cfg, data, s, ctx(), datetime(2027, 1, 2, 12, 0), log) and len(sent) == 1
    assert sent[0]["Subject"] == "Re: Real subject" and sent[0]["In-Reply-To"] == "<m@x>"
    text = sent[0].get_body(("plain",)).get_content()
    assert "CBAM-ready" in text and "> CBAM text" in text and added[0][1][0][1] == "follow-up"
    assert not main.send_followup(sheet, cfg, data, s, ctx(), datetime(2027, 1, 4, 12, 0), log) and len(sent) == 1
