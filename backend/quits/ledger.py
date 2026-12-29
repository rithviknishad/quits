"""Everything that changes money, and the history it leaves. Views, scans and the importer all go through here."""

from collections.abc import Mapping
from datetime import datetime

from django.db import IntegrityError, transaction
from django.utils import timezone

from . import money
from .models import Change, Expense, Group, Member, Part, Profile, User

MANY_PEOPLE = 8  # beyond this, a group rarely does everything together
MOST = 100_000_000_00  # ten crore: anything above is a slip of the finger


class Wrong(Exception):
    """The values don't work. The message is for the user."""


class Stale(Exception):
    """Somebody else was faster. The message is for the user."""


def member_of(group: Group, user: User) -> Member:
    return group.members.get(user=user, left_at=None)


def usual(group: Group, me: int) -> list[int] | None:
    """Who normally shares things here, going by the last thirty. None when that is simply everybody.

    In a flat of four that's everybody. In a group of twenty it's the few who were out together.
    """
    here = set(group.members.filter(left_at=None).values_list("pk", flat=True))
    if len(here) <= 2:
        return None
    last = group.expenses.filter(deleted_at=None, kind=Expense.SPENT).prefetch_related("parts")[:30]
    seen = [frozenset(p.member_id for p in e.parts.all() if p.share) & here for e in last]
    seen = [s for s in seen if s]
    if len(here) <= MANY_PEOPLE and len(seen) < 4:
        return None  # too little to go by, and everybody is a fair guess
    if not seen:
        return [me]
    if sum(s == here for s in seen) * 2 >= len(seen):
        return None
    # Something for one person is mostly somebody paying for somebody else. It says nothing about who goes out.
    mine = [s for s in seen if me in s and len(s) > 1] or [frozenset([me])]
    best = max(mine, key=lambda s: (mine.count(s), -mine.index(s)))  # the most common, or else the latest
    return None if best == here else sorted(best)


def record(group: Group, who: str, text: str, expense: Expense | None = None) -> None:
    Change.objects.create(group=group, expense=expense, who=who[:40], text=text[:200])
    group.touch()


def add(
    group: Group,
    user: User,
    *,
    title: str,
    amount: int,
    paid: Mapping[int, int],
    shares: Mapping[int, int],
    at: datetime | None = None,
    kind: str = Expense.SPENT,
    bill: dict | None = None,
    key: str | None = None,
) -> Expense:
    """A new expense. The same key always gives the same one."""
    if key and (existing := group.expenses.filter(key=key).first()):
        return existing
    try:
        with transaction.atomic():
            expense = Expense.objects.create(
                group=group,
                kind=kind,
                title=_title(title),
                amount=amount,
                at=at or timezone.now(),
                bill=bill,
                created_by=user,
                key=key or None,
            )
            write_parts(expense, paid, shares)
            group.members.exclude(archived_at=None).update(archived_at=None)  # it isn't over after all
            me = member_of(group, user)
            what = f"added {expense.title}, {money.show(amount, group.currency)}"
            if kind == Expense.PAYMENT:
                names = dict(group.members.values_list("pk", "name"))
                payer, to = next(iter(paid)), next(iter(shares))
                what = f"noted that {names[payer]} paid {names[to]} {money.show(amount, group.currency)}"
            record(group, me.name, what, expense)
    except IntegrityError:
        return group.expenses.get(key=key)  # the same request, twice at once
    return expense


def write_parts(expense: Expense, paid: Mapping[int, int], shares: Mapping[int, int]) -> None:
    amount = expense.amount
    if not amount or abs(amount) > MOST:
        raise Wrong("That amount can't be right.")
    if sum(paid.values()) != amount or sum(shares.values()) != amount:
        raise Wrong("The shares don't add up to the amount.")
    people = {m for m in (*paid, *shares) if paid.get(m) or shares.get(m)}
    if Member.objects.filter(group=expense.group_id, pk__in=people).count() != len(people):
        raise Wrong("Somebody in this split isn't in the group.")
    expense.parts.all().delete()
    Part.objects.bulk_create(
        Part(expense=expense, member_id=m, paid=paid.get(m, 0), share=shares.get(m, 0))
        for m in sorted(people)
    )


def change(
    expense: Expense,
    user: User,
    version: int | None,
    *,
    text: str = "",
    title: str | None = None,
    amount: int | None = None,
    at: datetime | None = None,
    paid: Mapping[int, int] | None = None,
    shares: Mapping[int, int] | None = None,
    bill: dict | type(...) | None = ...,
) -> Expense:
    with transaction.atomic():
        now = Expense.objects.select_related("group").get(pk=expense.pk)  # as it is under the lock
        if version is not None and now.version != version:
            last = now.changes.first()
            raise Stale(f"{last.who if last else 'Somebody'} just changed this. Look at it again first.")
        if now.deleted_at:
            raise Stale("This was removed. Bring it back first.")
        before = (now.title, now.amount)
        if title is not None:
            now.title = _title(title)
        if at is not None:
            now.at = at
        if amount is not None:
            now.amount = amount
        if bill is not ...:
            now.bill = bill
        now.version += 1
        now.save()
        if paid is not None or shares is not None or amount is not None:
            old = {p.member_id: (p.paid, p.share) for p in now.parts.all()}
            write_parts(
                now,
                paid if paid is not None else {m: p for m, (p, _) in old.items() if p},
                shares if shares is not None else {m: s for m, (_, s) in old.items() if s},
            )
        if not text:
            show = money.show(now.amount, now.group.currency)
            text = f"changed {before[0]}" + (
                f" to {now.title}, {show}" if (now.title, now.amount) != before else ""
            )
        record(now.group, member_of(now.group, user).name, text, now)
    return now


def remove(expense: Expense, user: User) -> None:
    with transaction.atomic():
        if Expense.objects.filter(pk=expense.pk, deleted_at=None).update(deleted_at=timezone.now()):
            record(expense.group, member_of(expense.group, user).name, f"removed {expense.title}", expense)


def restore(expense: Expense, user: User) -> None:
    with transaction.atomic():
        if Expense.objects.filter(pk=expense.pk).exclude(deleted_at=None).update(deleted_at=None):
            record(
                expense.group, member_of(expense.group, user).name, f"brought back {expense.title}", expense
            )


def pay(group: Group, user: User, payer: int, to: int, amount: int, key: str | None = None) -> Expense:
    if payer == to or amount <= 0:
        raise Wrong("A payment goes from one person to another.")
    return add(
        group, user, title="Payment", amount=amount, paid={payer: amount}, shares={to: amount},
        kind=Expense.PAYMENT, key=key,
    )  # fmt: skip


def seat(group: Group, name: str, user: User | None = None, **extra) -> Member:
    """Somebody new at the table. The first one with a phone runs the group."""
    name = " ".join(name.split())[:40]
    if not name:
        raise Wrong("What's their name?")
    if group.members.filter(name__iexact=name, left_at=None).exists():
        raise Wrong(f"There's already a {name} in this group.")
    last = group.members.order_by("-position").values_list("position", flat=True).first()
    first = user and not group.members.filter(role=Member.ADMIN, left_at=None).exists()
    return Member.objects.create(
        group=group,
        name=name,
        user=user,
        profile=user.profile if user else Profile.objects.create(name=name),
        role=Member.ADMIN if first else Member.MEMBER,
        position=0 if last is None else last + 1,
        **extra,
    )


def _title(text: str) -> str:
    return " ".join(text.split())[:80] or "Something"
