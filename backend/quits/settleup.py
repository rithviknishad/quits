"""Bringing groups over from Settle Up. Reads what k8s/quits/settleup-dump.py in systems.nix writes.

Running it again brings over what is new or changed. Expenses changed or removed here since stay that way. A
group is taken over only if every balance comes out as Settle Up shows it; otherwise nothing of it is kept.
"""

from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from fractions import Fraction

from django.db import transaction

from . import ledger, money, people
from .decide import paise
from .models import Expense, Group, Member, User

CLOSE = 1_00  # Settle Up rounds its debts; anything more than a rupee apart is a real difference


class Different(Exception):
    pass


@dataclass
class Outcome:
    name: str
    new: int = 0
    changed: int = 0
    same: int = 0
    problem: str = ""
    note: str = ""


def bring(doc: dict, owner: User) -> list[Outcome]:
    out = []
    for raw in doc["groups"]:
        result = Outcome(raw.get("name") or "Group")
        try:
            with transaction.atomic():
                _group(raw, owner, result)
        except (Different, ledger.Wrong) as e:
            result = Outcome(result.name, problem=str(e))
        out.append(result)
    return out


def _group(raw: dict, owner: User, result: Outcome) -> None:
    group, _ = Group.objects.get_or_create(
        external_id=raw["id"],
        defaults={"name": result.name[:60], "currency": raw.get("currency") or "INR", "created_by": owner},
    )
    if group.deleted_at:
        result.note = "deleted here, so it's left alone"
        return
    seats = {m.external_id: m for m in group.members.all() if m.external_id}
    seats |= {alias: m for m in group.members.all() for alias in m.aliases}
    for m in raw["members"]:
        if m["id"] not in seats:
            seats[m["id"]] = _seat(group, m)
        # How many people they count as. Changed here since, it stays that way.
        weight = _weight(m)
        if weight != 1 and seats[m["id"]].weight == 1:
            Member.objects.filter(pk=seats[m["id"]].pk).update(weight=weight)
    mine = seats.get(raw.get("me") or "")
    if mine and not mine.user_id and not group.members.filter(user=owner).exists():
        people.claim(mine, owner)
        Member.objects.filter(pk=mine.pk).update(role=Member.ADMIN)
    if not group.members.filter(user=owner, left_at=None).exists():
        raise Different("I can't tell which member is you.")

    # What came over earlier and was then changed here has a version above 1, and is left alone.
    have = {e.external_id: e for e in group.expenses.exclude(external_id=None).prefetch_related("parts")}
    seen, touched = set(), False
    for t in raw["transactions"]:
        seen.add(t["id"])
        made = _expense(group, t, seats)
        old = have.get(t["id"])
        if not made:
            continue
        fields, paid, shares = made
        if old:
            parts = {p.member_id: (p.paid, p.share) for p in old.parts.all()}
            wanted = {
                m: (paid.get(m, 0), shares.get(m, 0))
                for m in {*paid, *shares}
                if paid.get(m) or shares.get(m)
            }
            if old.version > 1 or old.deleted_at:
                touched = True
                continue
            if parts == wanted and all(getattr(old, k) == v for k, v in fields.items()):
                result.same += 1
                continue
            for k, v in fields.items():
                setattr(old, k, v)
            old.save()
            result.changed += 1
        else:
            old = Expense.objects.create(group=group, external_id=t["id"], created_by=None, **fields)
            result.new += 1
        ledger.write_parts(old, paid, shares)
    # Removed over there, untouched here.
    for key, e in have.items():
        if key not in seen and e.version == 1 and not e.deleted_at:
            ledger.remove(e, owner)
            result.changed += 1

    ours_only = group.expenses.filter(external_id=None, deleted_at=None).exists()
    if not (touched or ours_only):
        _compare(group, raw, seats)
    if result.new or result.changed:
        ledger.record(
            group,
            ledger.member_of(group, owner).name,
            f"brought over {result.new + result.changed} from Settle Up",
        )


def _weight(m: dict) -> Decimal:
    try:
        weight = Decimal(str(m.get("weight", "1"))).quantize(Decimal("0.01"))
    except InvalidOperation:
        return Decimal(1)
    return weight if 0 <= weight <= 99 else Decimal(1)


def _seat(group: Group, m: dict) -> Member:
    name = " ".join(str(m.get("name") or "Somebody").split())[:36]
    taken = {n.lower() for n in group.members.values_list("name", flat=True)}
    label, n = name, 2
    while label.lower() in taken:
        label, n = f"{name} {n}", n + 1
    seat = ledger.seat(group, label, external_id=m["id"])
    if not m.get("active", True):
        seat.left_at = datetime.now(UTC)
        seat.save()
    return seat


def _expense(group: Group, t: dict, seats: dict[str, Member]):
    rate = Fraction(1)
    currency = t.get("currencyCode") or group.currency
    if currency != group.currency:
        given = (t.get("exchangeRates") or {}).get(group.currency)
        if not given:
            raise Different(
                f"“{t.get('purpose') or 'an expense'}” is in {currency}, without an exchange rate."
            )
        rate = Fraction(str(given))

    def shares_of(rows, amount):
        weights = defaultdict(Fraction)
        for r in rows or []:
            if r["memberId"] not in seats:
                raise Different("An expense names somebody who isn't in the group.")
            weights[seats[r["memberId"]].pk] += Fraction(str(r.get("weight", 1)))
        return weights if any(w > 0 for w in weights.values()) else None

    items = [(round(paise(i.get("amount")) * rate), i.get("forWhom")) for i in t.get("items") or []]
    amount = sum(a for a, _ in items)
    if not amount:
        return None
    paid, share = defaultdict(int), defaultdict(int)
    for a, rows in items:
        weights = shares_of(rows, a)
        if a and not weights:
            raise Different(f"“{t.get('purpose') or 'an expense'}” is for nobody.")
        for m, v in _exact(a, weights).items() if a else ():
            share[m] += v
    payers = shares_of(t.get("whoPaid"), amount)
    if not payers:
        raise Different(f"“{t.get('purpose') or 'an expense'}” was paid by nobody.")
    paid.update(_exact(amount, payers))
    kind = Expense.PAYMENT if t.get("type") == "transfer" else Expense.SPENT
    fields = {
        "title": " ".join(str(t.get("purpose") or "").split())[:80]
        or ("Payment" if kind == Expense.PAYMENT else "Expense"),
        "amount": amount,
        "kind": kind,
        "at": datetime.fromtimestamp(int(t.get("dateTime") or 0) / 1000, UTC),
    }
    return fields, dict(paid), dict(share)


def _exact(amount: int, weights) -> dict[int, int]:
    """To the paisa, the way Settle Up does it: whole-rupee rounding is only for what is split here."""
    total, out = sum(weights.values()), {}
    exact = {m: amount * w / total for m, w in weights.items() if w > 0}
    out = {m: int(x // 1) for m, x in exact.items()}
    for m in sorted(exact, key=lambda m: -(exact[m] - out[m]))[: amount - sum(out.values())]:
        out[m] += 1
    return out


def _compare(group: Group, raw: dict, seats: dict[str, Member]) -> None:
    theirs = defaultdict(int)
    for d in raw["debts"]:
        amount = paise(d.get("amount"))
        theirs[seats[d["from"]].pk] -= amount
        theirs[seats[d["to"]].pk] += amount
    ours = group.balances()
    for m in seats.values():
        # Many small shares can each round the other way.
        if abs(ours[m.pk] - theirs[m.pk]) > CLOSE:
            show = lambda v: money.show(v, group.currency)  # noqa: E731
            raise Different(
                f"{m.name} comes out at {show(ours[m.pk])}, but Settle Up says {show(theirs[m.pk])}."
            )
