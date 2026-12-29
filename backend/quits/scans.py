"""From a photo or a sentence to a saved expense. The thinking is in decide.py; this part touches the database."""

import logging
from dataclasses import asdict
from datetime import timedelta
from fractions import Fraction

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import Sum
from django.utils import timezone

from . import ledger, money, photos
from .decide import Draft, Known, Line, Question, adds_up, decide, needs_second_look, paise, weigh
from .models import AIUse, Expense, Group, Habit, Photo, Scan, User
from .readers import Bill, ReadError, get_reader

logger = logging.getLogger(__name__)
STUCK_AFTER = timedelta(minutes=3)


class NotNow(Exception):
    """The request doesn't fit the state things are in. The message is for the user."""


# ---- in ----------------------------------------------------------------------------------------------------


def start(
    group: Group, user: User, files: list[bytes], at=None, key: str | None = None, text: str = ""
) -> Scan:
    """Keep what was sent first, then read it. The same key always gives the same scan."""
    if key and (existing := Scan.objects.filter(user=user, key=key).first()):
        return existing
    cleaned = [photos.clean(f) for f in files]
    taken = min((t for _, t in cleaned if t), default=None)
    at = min(at or taken or timezone.now(), timezone.now())
    try:
        with transaction.atomic():
            scan = Scan.objects.create(
                group=group, user=user, key=key or None, state=Scan.READING, at=at, text=text.strip()[:500]
            )
            for i, (jpeg, _) in enumerate(cleaned):
                photos.store(scan, i, jpeg)
    except IntegrityError:
        return Scan.objects.get(user=user, key=key)  # the same request, twice at once
    return read(scan)


def _fresh(scan: Scan) -> Scan:
    return Scan.objects.select_related("user", "group").get(pk=scan.pk)


def read(scan: Scan) -> Scan:
    """Read what hasn't been read yet, then settle. No transaction is open while a model thinks."""
    scan = _fresh(scan)
    if scan.state not in Scan.OPEN:
        return scan
    scan.state, scan.error, scan.question = Scan.READING, "", None
    scan.save()
    reader = get_reader()
    people = [m.name for m in scan.group.members.filter(left_at=None)]
    try:
        if scan.first is None:
            if not reader:
                raise ReadError("Bills can't be read here yet, so type it instead.")
            if scan.text:
                me = ledger.member_of(scan.group, scan.user).name
                scan.first = _ask(scan.user, lambda: reader.understand(scan.text, people, me))
            else:
                jpegs = [p.path.read_bytes() for p in scan.photos.all()]
                scan.first = _ask(scan.user, lambda: reader.read(jpegs, people))
            scan.save(update_fields=["first"])
        again = reader and settings.SECOND_MODEL and not scan.text and scan.second is None
        if again and needs_second_look(Bill.model_validate(scan.first)):
            try:
                jpegs = [p.path.read_bytes() for p in scan.photos.all()]
                scan.second = _ask(scan.user, lambda: reader.read(jpegs, people, second=True))
            except ReadError as e:
                logger.warning("No second look: %s", e)  # the first reading has to do, and raises its doubt
                scan.second = {}
            scan.save(update_fields=["second"])
    except ReadError as e:
        scan.state, scan.error = Scan.UNREAD, str(e)
        scan.save()
        return scan
    return settle(scan)


def _ask(user: User, call) -> dict:
    check_budget(user)
    result = call()
    AIUse.objects.create(user=user, model=result.model, cost_usd=result.cost_usd, seconds=result.seconds)
    return result.value.model_dump(by_alias=True)


def check_budget(user: User) -> None:
    month = timezone.now().replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    used = AIUse.objects.filter(at__gte=month)
    mine = used.filter(user=user).aggregate(s=Sum("cost_usd"))["s"] or 0
    everybody = used.aggregate(s=Sum("cost_usd"))["s"] or 0
    if mine >= settings.MONTHLY_LIMIT_USD or everybody >= settings.TOTAL_LIMIT_USD:
        raise ReadError("This month's budget for reading is used up. You can still type it.")


# ---- deciding ----------------------------------------------------------------------------------------------


def counts(group: Group) -> dict[int, Fraction]:
    return {m.pk: Fraction(m.weight) for m in group.members.all() if m.weight != 1}


def known(scan: Scan) -> Known:
    group = scan.group
    members = {m.pk: m.name for m in group.members.filter(left_at=None)}
    near = (scan.at - timedelta(hours=6), scan.at + timedelta(hours=6))
    recent = [
        (str(e.pk), e.title, e.amount, e.at, e.created_by.name if e.created_by else "Somebody")
        for e in group.expenses.filter(deleted_at=None, kind=Expense.SPENT, at__range=near).exclude(
            pk=scan.expense_id
        ).select_related("created_by")
    ]  # fmt: skip
    me = ledger.member_of(group, scan.user).pk
    return Known(
        members=members,
        me=me,
        usual=ledger.usual(group, me),
        counts=counts(group),
        habits={h.what: (h.who, h.times) for h in group.habits.all()},
        recent=[] if scan.text else recent,  # the same words twice are two cabs, not one photo sent twice
        at=scan.at,
        currency=group.currency,
        enough=Habit.ENOUGH,
        can_tell=get_reader() is not None,
    )


def readings(scan: Scan) -> tuple[Bill, Bill | None, Bill]:
    """The first look, the second if there was one, and the one to go by."""
    first = Bill.model_validate(scan.first)
    second = Bill.model_validate(scan.second) if scan.second else None
    better = second and second.kind != "none" and (adds_up(second) or not adds_up(first))
    return first, second, second if better else first


def draft(scan: Scan) -> Draft:
    first, second, best = readings(scan)
    d = decide(best, scan.answers, known(scan))
    totals = list(dict.fromkeys(t for b in (second, first) if b and (t := paise(b.total))))
    proven = best.items and adds_up(best)
    if len(totals) > 1 and not proven and "total" not in scan.answers and not d.nothing:
        # Nothing on the bill confirms the amount, and the two readings differ.
        options = [{"value": str(t), "label": money.show(t, scan.group.currency)} for t in totals]
        d.question = Question(
            "total", "total", "Which amount is it?", "It's hard to read in the photo.", options
        )
    elif scan.answers.get("total", "").isdigit():
        d.amount = int(scan.answers["total"])
        for line in d.items if not best.items else []:
            line.amount = d.amount
    return d


def settle(scan: Scan) -> Scan:
    """Save the expense if everything is certain. Otherwise ask the next question."""
    with transaction.atomic():
        d = draft(scan)
        if d.nothing:
            scan.state, scan.question = Scan.UNREAD, None
            what = "that sentence" if scan.text else "this photo"
            scan.error = f"I can't find an amount in {what}. Try again, or type it."
        elif d.question:
            scan.state, scan.question = Scan.QUESTION, asdict(d.question)
        else:
            _save(scan, d)
        scan.save()
        scan.group.touch()
    return scan


def _save(scan: Scan, d: Draft) -> None:
    shares = money.split(d.amount, weigh(d.items, d.charges, counts(scan.group)), first=d.payer)
    has_lines = bool(readings(scan)[2].items)
    scan.expense = ledger.add(
        scan.group,
        scan.user,
        title=d.title,
        amount=d.amount,
        paid={d.payer: d.amount},
        shares=shares,
        at=scan.at,
        bill=d.bill if has_lines else None,
        key=f"scan-{scan.pk}",
    )
    scan.state, scan.question, scan.error = Scan.SAVED, None, ""


def answer(scan: Scan, question: str, value: str = "", who: list[int] | None = None, text: str = "") -> Scan:
    if question == "tell" and text.strip():
        return _told(scan, text)
    with transaction.atomic():  # checked and changed under one lock, so a double tap can't answer twice
        scan = _fresh(scan)
        q = scan.question
        if scan.state != Scan.QUESTION or not q or q["id"] != question:
            raise NotNow("That question has already been answered.")
        answers = {**scan.answers}
        if value == "mine":
            return _hand_over(scan)
        if q["kind"] in ("who", "there"):
            members = set(scan.group.members.filter(left_at=None).values_list("pk", flat=True))
            chosen = sorted(set(who or []) & members)
            if not chosen:
                raise NotNow("Tap at least one face.")
            if q["kind"] == "there":
                answers["there"] = chosen
            else:
                n = question.removeprefix("who-")
                answers["who"] = {**answers.get("who", {}), n: {"who": chosen, "how": "asked"}}
                _learn(scan, int(n), chosen)
        elif q["kind"] == "tell":
            answers["told"] = True  # "one by one"
        else:
            if value not in [o["value"] for o in q["options"]]:
                raise NotNow("Pick one of the answers.")
            if q["kind"] == "same" and value == "yes":
                scan.state, scan.question = Scan.DISCARDED, None
                scan.save()
                scan.group.touch()
                return scan
            answers[q["kind"]] = value
        scan.answers = answers
        return settle(scan)


def _hand_over(scan: Scan) -> Scan:
    """ "I'll do it myself": whatever is still open is shared by everybody, and changed by hand from there."""
    knows = known(scan)
    for _ in range(9):  # total, same, payer, and all the lines at once
        d = draft(scan)
        if d.nothing or not d.question:
            break
        kind, answers = d.question.kind, {**scan.answers}
        everyone = answers.get("there") or sorted(knows.members)
        if kind == "there":
            answers["there"] = sorted({*d.question.pick, knows.me})
        elif kind in ("who", "tell"):
            open_ = {
                str(n): {"who": everyone, "how": "shared"} for n, line in enumerate(d.items) if not line.who
            }
            answers["who"] = {**answers.get("who", {}), **open_}
        elif kind == "payer":
            answers["payer"] = str(knows.me)
        else:
            answers[kind] = "no" if kind == "same" else d.question.options[0]["value"]
        scan.answers = answers
    return settle(scan)


def by_hand(scan: Scan, expense: Expense) -> None:
    """Somebody filled it in from the photo, which now belongs to what they saved."""
    if Scan.objects.filter(pk=scan.pk, state__in=Scan.OPEN).update(
        state=Scan.SAVED, question=None, error="", expense=expense
    ):
        scan.group.touch()


def relearn(group: Group, old: dict, new: dict) -> None:
    """Changing who had something by hand also corrects what was learned about it."""
    was = {i["name"].lower(): sorted(i["who"]) for i in old["items"]}
    for i in new["items"]:
        name, who = i["name"].lower(), sorted(i["who"])
        if name in was and was[name] != who:
            Habit.objects.filter(group=group, what=name).exclude(who=who).update(who=who, times=1)


def _told(scan: Scan, text: str) -> Scan:
    """One sentence for the whole bill: "Dev had the dosa, the rest is shared"."""
    scan = _fresh(scan)
    if scan.state != Scan.QUESTION or scan.question["kind"] != "tell":
        raise NotNow("That question has already been answered.")
    d = draft(scan)
    rows, payer, _ = _correct(scan.group, scan.user, d.items, d.payer, text, scan.answers.get("there"))
    with transaction.atomic():
        scan = _fresh(scan)
        said = {**scan.answers.get("who", {})}
        said.update({str(n): {"who": who, "how": "said"} for n, who in rows.items()})
        scan.answers = {**scan.answers, "who": said, "told": True} | ({"payer": str(payer)} if payer else {})
        return settle(scan)


def _correct(
    group: Group, user: User, items: list[Line], payer: int, text: str, there: list[int] | None = None
):
    reader = get_reader()
    if not reader:
        raise NotNow("There's nobody to understand that here. Change it by hand.")
    names = {m.pk: m.name for m in group.members.all()}
    me = ledger.member_of(group, user)
    split = {
        "people": [m.name for m in group.members.filter(left_at=None) if not there or m.pk in there],
        "payer": names.get(payer, ""),
        "lines": [
            {"i": n, "name": i.name, "qty": i.qty, "amount": i.amount / 100, "who": [names[m] for m in i.who]}
            for n, i in enumerate(items)
        ],
    }
    try:
        said = _ask(user, lambda: reader.correct(split, text.strip()[:500], me.name))
    except ReadError as e:
        raise NotNow(str(e)) from e
    look = {n.lower(): pk for pk, n in names.items()} | {"me": me.pk, "i": me.pk, "you": me.pk}
    rows = {}
    for row in said["items"]:
        who = sorted({look[w.lower()] for w in row["who"] if w.lower() in look})
        if who and 0 <= row["i"] < len(items):
            rows[row["i"]] = who
    return rows, look.get(said["payer"].lower()), said["say"].strip()[:200]


def tell(expense: Expense, user: User, text: str) -> tuple[Expense, str]:
    """Fix a saved split in plain words."""
    members = [m.pk for m in expense.group.members.filter(left_at=None)]
    parts = list(expense.parts.all())
    if expense.bill:
        items, charges = [Line(**i) for i in expense.bill["items"]], expense.bill["charges"]
    else:
        items = [
            Line(
                expense.title, 1, expense.amount, [p.member_id for p in parts if p.share] or members, "shared"
            )
        ]
        charges = []
    payer = max(parts, key=lambda p: p.paid).member_id
    # For "everybody", those who share this one already; anybody else can still be named.
    there = sorted({m for i in items for m in i.who})
    rows, new_payer, say = _correct(expense.group, user, items, payer, text, there)
    if not rows and not new_payer:
        return expense, say or "I'm not sure what to change. Say it another way?"
    for n, who in rows.items():
        items[n].who, items[n].how = who, "said"
    payer = new_payer or payer
    changed = {}
    if rows:
        changed["shares"] = money.split(
            expense.amount, weigh(items, charges, counts(expense.group)), first=payer
        )
        changed["bill"] = {"items": [asdict(i) for i in items], "charges": charges} if expense.bill else None
    if new_payer:
        changed["paid"] = {payer: expense.amount}
    return ledger.change(
        expense, user, expense.version, text=f"fixed {expense.title}: “{text.strip()[:120]}”", **changed
    ), say


def _learn(scan: Scan, n: int, who: list[int]) -> None:
    """Remember who has the coffee. Two bills with the same answer, and it isn't asked again."""
    bill = readings(scan)[2]
    if n >= len(bill.items) or bill.items[n].for_ != "one":
        return
    what = " ".join(bill.items[n].name.lower().split())[:60]
    habit, new = Habit.objects.get_or_create(group=scan.group, what=what, defaults={"who": who})
    if not new:
        habit.times = habit.times + 1 if habit.who == who else 1
        habit.who = who
        habit.save()


def discard(scan: Scan) -> None:
    with transaction.atomic():
        if Scan.objects.filter(pk=scan.pk, state__in=Scan.OPEN).update(state=Scan.DISCARDED, question=None):
            Photo.objects.filter(scan=scan).delete()
            scan.group.touch()


def is_stuck(scan: Scan) -> bool:
    """The server stopped halfway through reading."""
    return scan.state == Scan.READING and timezone.now() - scan.updated_at > STUCK_AFTER


def habit_words(group: Group) -> list[dict]:
    names = dict(group.members.values_list("pk", "name"))
    return [
        {
            "id": h.pk,
            "what": h.what,
            "who": [names[m] for m in h.who if m in names],
            "asks": h.times < Habit.ENOUGH,
        }
        for h in group.habits.all()
    ]
