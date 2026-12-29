"""Is it certain who pays what, or what is the one question? Pure functions: no database, no AI.

`decide` takes what the model read, what has already been answered, and what the group is known to do. It
returns either a finished draft or the single next question. Answering runs the same function again, so there
is no other state. The model only says what is printed; every sum and every doubt is worked out here.
"""

from collections.abc import Sequence
from dataclasses import asdict, dataclass, field
from datetime import datetime, timedelta
from fractions import Fraction

from . import money
from .readers.base import Bill

SMALL = 50_00  # a line up to this much isn't worth a question: it is shared, and the split says so
LEEWAY = 1_00  # bills round to the rupee
MANY = 3  # more open lines than this are asked for in one sentence
SAME_BILL = timedelta(hours=3)


@dataclass(frozen=True)
class Known:
    """What the group already knows. Members are ids, in the order they sit."""

    members: dict[int, str]
    me: int
    habits: dict[str, tuple[list[int], int]] = field(default_factory=dict)  # what -> (who, times in a row)
    # Recent expenses: id, title, amount, when, who added it.
    recent: Sequence[tuple[str, str, int, datetime, str]] = ()
    at: datetime | None = None
    currency: str = "INR"
    enough: int = 2
    # Who normally shares things here, when that isn't everybody. Then it's worth asking who was there.
    usual: Sequence[int] | None = None
    # How many people somebody counts as, where that isn't one.
    counts: dict[int, Fraction] = field(default_factory=dict)
    can_tell: bool = True  # is there a model to understand a sentence?


@dataclass
class Question:
    id: str
    kind: str  # "who", "there", "tell", "total", "payer" or "same"
    title: str
    detail: str = ""
    options: list[dict] = field(default_factory=list)  # {"value", "label"} where one is picked
    pick: list[int] = field(default_factory=list)  # "who": the faces already lit up
    name: str = ""  # "who": the line on the ticket
    amount: int = 0
    left: int = 1  # how many questions there are, this one included


@dataclass
class Line:
    name: str
    qty: int
    amount: int
    who: list[int]
    how: str  # shared, enough, small, learned, asked, said, named


@dataclass
class Draft:
    title: str = ""
    amount: int = 0
    payer: int | None = None
    items: list[Line] = field(default_factory=list)
    charges: list[dict] = field(default_factory=list)
    question: Question | None = None
    nothing: bool = False  # there was nothing to pay in the picture

    @property
    def bill(self) -> dict:
        return {"items": [asdict(i) for i in self.items], "charges": self.charges}


def paise(value: float | str | None) -> int:
    """From what is printed to paise. Goes through text, so 0.1 + 0.2 never happens."""
    try:
        return round(Fraction(str(value).replace(",", "").replace("₹", "").strip()) * 100)
    except (ValueError, ZeroDivisionError):
        return 0


def adds_up(bill: Bill) -> bool:
    """Do the lines and charges come to the total? A bill without lines has nothing to check."""
    lines, charges, total = _sums(bill)
    return not bill.items or not total or min(abs(lines - total), abs(lines + charges - total)) <= LEEWAY


def needs_second_look(bill: Bill) -> bool:
    if bill.kind == "none":
        return False
    rates = any(i.rate and abs(paise(i.rate) * i.qty - paise(i.amount)) > LEEWAY for i in bill.items)
    proven = bill.items and bill.total and adds_up(bill)  # then the sum vouches for every digit, sure or not
    return rates or not adds_up(bill) or (bill.unsure and not proven) or not (bill.total or bill.items)


def _sums(bill: Bill) -> tuple[int, int, int]:
    return (
        sum(paise(i.amount) for i in bill.items),
        sum(paise(c.amount) for c in bill.charges),
        paise(bill.total),
    )


def decide(bill: Bill, answers: dict, known: Known) -> Draft:
    d = Draft(title=" ".join(bill.title.split())[:80] or "Bill")
    lines, charges, total = _sums(bill)
    if bill.kind == "none" or not (total or lines):
        d.nothing = True
        return d

    # 1. The amount.
    d.charges = [
        {"name": c.name[:60], "amount": paise(c.amount), "on": c.on} for c in bill.charges if paise(c.amount)
    ]
    if not total:
        d.amount = lines + charges
    elif not bill.items or abs(lines + charges - total) <= LEEWAY:
        d.amount = total
    elif abs(lines - total) <= LEEWAY:
        d.amount, d.charges = total, []  # the prices already include the tax
    elif answers.get("total") in ("lines", "bill"):
        d.amount = total if answers["total"] == "bill" else lines + charges
    else:
        show = lambda v: money.show(v, known.currency)  # noqa: E731
        d.amount = total
        d.question = Question(
            "total",
            "total",
            "Which total is right?",
            f"The lines come to {show(lines + charges)}, but the bill says {show(total)}.",
            [
                {"value": "bill", "label": f"The bill, {show(total)}"},
                {"value": "lines", "label": f"The lines, {show(lines + charges)}"},
            ],
        )
        return d

    # 2. Is it there already? Two people often photograph the same bill.
    if "same" not in answers and known.at:
        for _, title, amount, at, who in known.recent:
            if amount == d.amount and abs(known.at - at) <= SAME_BILL:
                d.question = Question(
                    "same",
                    "same",
                    "Is this the same bill?",
                    f"{who} already added {title}, {money.show(amount, known.currency)}.",
                    [{"value": "yes", "label": "Yes, the same"}, {"value": "no", "label": "No, another one"}],
                )
                return d

    # 3. Who paid. Whoever sends it, unless it names somebody else.
    named = _find(bill.payer, known)
    if "payer" in answers:
        d.payer = int(answers["payer"])
    elif named and named != known.me and bill.kind == "payment":
        d.question = Question(
            "payer",
            "payer",
            f"Did {known.members[named]} pay this?",
            f"The payment is in the name of {bill.payer[:40]}.",
            [
                {"value": str(named), "label": f"Yes, {known.members[named]}"},
                {"value": str(known.me), "label": "No, I did"},
            ],
        )
        return d
    else:
        d.payer = named or known.me

    # 4. Who was there. Only in groups that don't do everything together, and not when it was said.
    everyone = [m for m in known.members if known.counts.get(m, 1)]  # a 0 is only in it when picked
    everyone = everyone or list(known.members)
    said_so = bill.who or (bill.items and all(i.who for i in bill.items))
    if "there" in answers:
        everyone = [m for m in known.members if m in answers["there"]] or everyone
    elif known.usual is not None and not said_so:
        d.question = Question(
            "there",
            "there",
            "Who was there?",
            "Lit up as usual. Tap to change it."
            if len(known.usual) > 1
            else "Tap everybody who shares this.",
            pick=[m for m in everyone if m in known.usual],
        )
        return d

    heads = sum(known.counts.get(m, 1) or 1 for m in everyone)

    # 5. Who had what.
    waiting: list[tuple[Line, str, bool]] = []
    said = answers.get("who", {})
    for n, item in enumerate(bill.items):
        line = Line(
            " ".join(item.name.split())[:60] or "Something", max(1, item.qty), paise(item.amount), [], ""
        )
        d.items.append(line)
        names = [m for m in (_find(w, known) for w in item.who) if m]
        habit, times = known.habits.get(line.name.lower(), ([], 0))
        habit = [m for m in habit if m in everyone]
        if str(n) in said:
            line.who, line.how = [m for m in known.members if m in said[str(n)]["who"]], said[str(n)]["how"]
        elif names:
            line.who, line.how = [m for m in known.members if m in names], "named"
        elif item.for_ == "all":
            line.who, line.how = everyone, "shared"
        elif line.qty >= heads:
            line.who, line.how = everyone, "enough"
        elif line.amount <= SMALL:
            line.who, line.how = everyone, "small"
        elif habit and times >= known.enough:
            line.who, line.how = habit, "learned"
        if not line.who:
            waiting.append((line, str(n), item.for_ == "one"))
    if not bill.items:
        line = Line(d.title, 1, d.amount, [], "")
        d.items.append(line)
        names = [m for m in (_find(w, known) for w in bill.who) if m]
        if "0" in said:
            line.who, line.how = [m for m in known.members if m in said["0"]["who"]], said["0"]["how"]
        elif names:
            line.who, line.how = [m for m in known.members if m in names], "named"
        elif bill.kind == "sentence" or (bill.kind == "bill" and total) or "there" in answers:
            line.who, line.how = everyone, "shared"  # only a payment slip says nothing about what it was for
        if not line.who:
            waiting.append((line, "0", False))
    if waiting:
        d.question = _who(waiting, answers, known, everyone)
    return d


def _who(waiting: list[tuple[Line, str, bool]], answers: dict, known: Known, there: list[int]) -> Question:
    people = sum(known.counts.get(m, 1) or 1 for m in there)
    if len(waiting) > MANY and known.can_tell and not answers.get("told"):
        names = [line.name.lower() for line, _, _ in waiting]
        listed = ", ".join(names[:5]) + (" and more" if len(names) > 5 else "")
        return Question(
            "tell", "tell", "Who had what?", f"{len(names)} of these are one person's own: {listed}."
        )
    line, key, one = waiting[0]
    last = [m for m in known.habits.get(line.name.lower(), ([], 0))[0] if m in there]
    if not one:
        return Question(
            f"who-{key}", "who", "Who is this for?", "A payment doesn't show who shared it.",
            pick=there, name=line.name, amount=line.amount, left=len(waiting),
        )  # fmt: skip
    most = line.qty * 2 > people
    detail = f"{line.qty} on the bill, {float(people):g} of you. "
    detail += "Lit up as last time." if last else "Tap whoever skipped it." if most else "Tap their faces."
    return Question(
        f"who-{key}",
        "who",
        f"Who didn't have the {line.name.lower()}?" if most else f"Who had the {line.name.lower()}?",
        detail,
        pick=last or (there if most else []),
        name=(f"{line.qty} × " if line.qty > 1 else "") + line.name,
        amount=line.amount,
        left=len(waiting),
    )


def _find(name: str, known: Known) -> int | None:
    """A member by the name on the bill: the whole name, or an unmistakable first name."""
    name = " ".join(name.lower().split())
    if not name:
        return None
    if name in ("me", "i", "you", "myself"):
        return known.me
    exact = [m for m, n in known.members.items() if n.lower() == name]
    if len(exact) == 1:
        return exact[0]
    first = [m for m, n in known.members.items() if n.lower().split()[0] == name.split()[0]]
    return first[0] if len(first) == 1 else None


def weigh(
    items: Sequence[Line | dict], charges: Sequence[dict], counts: dict[int, Fraction] | None = None
) -> dict[int, Fraction]:
    """What each person had, with tax. Tax on some lines only, like VAT on liquor, follows just those lines.

    A couple that counts as two has two portions of whatever they share in.
    """
    counts = counts or {}
    lines = [i if isinstance(i, Line) else Line(**i) for i in items]
    total = sum(i.amount for i in lines) or 1
    plain = Fraction(0)
    extra = [Fraction(0)] * len(lines)
    for c in charges:
        on = {str(n).lower().strip() for n in c.get("on") or []}
        hit = [n for n, i in enumerate(lines) if i.name.lower() in on]
        of = sum(lines[n].amount for n in hit)
        if of:
            for n in hit:
                extra[n] += Fraction(c["amount"] * lines[n].amount, of)
        else:
            plain += c["amount"]
    out: dict[int, Fraction] = {}
    for n, i in enumerate(lines):
        worth = i.amount * (1 + plain / total) + extra[n]
        portions = {m: Fraction(counts.get(m, 1)) or Fraction(1) for m in i.who}
        for m, n_ in portions.items():
            out[m] = out.get(m, Fraction(0)) + worth * n_ / sum(portions.values())
    return {m: w for m, w in out.items() if w > 0}
