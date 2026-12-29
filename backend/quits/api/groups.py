"""Groups, expenses and scans. A group somebody isn't in doesn't exist for them: 404, never 403."""

from datetime import datetime
from fractions import Fraction
from typing import Literal

from django.conf import settings
from django.db import transaction
from django.http import FileResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import File, Form, Router, Schema, Status
from ninja.errors import HttpError
from ninja.files import UploadedFile
from pydantic import Field

from .. import ledger, money, people, scans
from ..decide import paise, weigh
from ..models import Expense, Group, Knock, Member, Profile, Scan, new_link, visible_photos
from .auth import session
from .limits import per_person

router = Router(tags=["groups"], auth=session)
PAGE = 40


# ---- what comes out ----------------------------------------------------------------------------------------


class MemberOut(Schema):
    id: int
    name: str
    position: int
    joined: bool
    role: str  # admin or member
    weight: float  # how many people they count as
    upi: str  # from their profile, the same in every group
    balance: int
    left: bool


class PaymentOut(Schema):
    payer: int
    to: int
    amount: int


class PartOut(Schema):
    member: int
    paid: int
    share: int


class LineOut(Schema):
    name: str
    qty: int
    amount: int
    who: list[int]
    how: str


class ChargeOut(Schema):
    name: str
    amount: int
    on: list[str]


class BillOut(Schema):
    items: list[LineOut]
    charges: list[ChargeOut]


class ExpenseOut(Schema):
    id: str
    kind: str
    title: str
    amount: int
    at: datetime
    version: int
    parts: list[PartOut]
    bill: BillOut | None
    photos: list[str]
    by: str
    deleted: bool


class QuestionOut(Schema):
    id: str
    kind: str
    title: str
    detail: str
    options: list[dict[str, str]]
    pick: list[int]
    name: str
    amount: int
    left: int


class ScanOut(Schema):
    id: str
    key: str
    state: str
    text: str
    error: str
    question: QuestionOut | None
    expense: str
    photos: list[str]
    # What has been read so far, for the lines on the screen.
    title: str
    total: int
    lines: list[dict[str, str | int]]


class KnockSeen(Schema):
    id: str
    member: int
    device: str
    elsewhere: bool  # they have joined another group, and are only a name here


class HabitOut(Schema):
    id: int
    what: str
    who: list[str]
    asks: bool


class GroupOut(Schema):
    id: str
    name: str
    currency: str
    version: int
    link: str
    me: int
    members: list[MemberOut]
    payments: list[PaymentOut]
    expenses: list[ExpenseOut]
    more: bool
    scans: list[ScanOut]
    knocks: list[KnockSeen]
    usual: list[int]  # who normally shares things here; empty when that is everybody
    habits: list[HabitOut]


class GroupRow(Schema):
    id: str
    name: str
    currency: str
    balance: int
    people: list[str]
    seats: list[int]
    last_at: datetime | None
    archived: bool


class ChangeOut(Schema):
    at: datetime
    who: str
    text: str
    expense: str


def expense_out(e: Expense) -> dict:
    scan = getattr(e, "scan", None)
    return {
        "id": str(e.pk),
        "kind": e.kind,
        "title": e.title,
        "amount": e.amount,
        "at": e.at,
        "version": e.version,
        "parts": [{"member": p.member_id, "paid": p.paid, "share": p.share} for p in e.parts.all()],
        "bill": e.bill,
        "photos": [str(p.pk) for p in scan.photos.all()] if scan else [],
        "by": e.created_by.name if e.created_by else "",
        "deleted": e.deleted_at is not None,
    }


def full(expenses):
    return expenses.select_related("created_by", "scan").prefetch_related("parts", "scan__photos")


def scan_out(s: Scan) -> dict:
    if scans.is_stuck(s):
        s.state, s.error = Scan.UNREAD, "Reading was interrupted. Try again."
    title, total, lines = "", 0, []
    if s.first:
        bill = scans.readings(s)[2]
        title, total = bill.title[:80], paise(bill.total)
        lines = [{"name": i.name[:60], "qty": max(1, i.qty), "amount": paise(i.amount)} for i in bill.items]
        lines += [{"name": c.name[:60], "qty": 0, "amount": paise(c.amount)} for c in bill.charges]
    return {
        "id": str(s.pk),
        "key": s.key or "",
        "state": s.state,
        "text": s.text,
        "error": s.error,
        "question": s.question,
        "expense": str(s.expense_id or ""),
        "photos": [str(p.pk) for p in s.photos.all()],
        "title": title,
        "total": total,
        "lines": lines,
    }


def group_out(group: Group, user) -> dict:
    balances = group.balances()
    members = list(group.members.select_related("profile"))
    page = list(full(group.expenses.filter(deleted_at=None))[: PAGE + 1])
    names = {m.pk: m for m in members}
    me = next(m.pk for m in members if m.user_id == user.pk and not m.left_at)
    return {
        "id": str(group.pk),
        "name": group.name,
        "currency": group.currency,
        "version": group.version,
        "link": f"{settings.ORIGIN}/join/{group.link}",
        "me": me,
        "usual": ledger.usual(group, me) or [],
        "members": [
            {
                "id": m.pk,
                "name": m.name,
                "position": m.position,
                "joined": m.user_id is not None,
                "role": m.role,
                "weight": float(m.weight),
                "upi": "" if m.left_at else m.profile.upi,
                "balance": money.owed(balances[m.pk]),
                "left": m.left_at is not None,
            }
            for m in members
        ],
        "payments": [{"payer": a, "to": b, "amount": v} for a, b, v in money.payments(balances)],
        "expenses": [expense_out(e) for e in page[:PAGE]],
        "more": len(page) > PAGE,
        "scans": [
            scan_out(s) for s in group.scans.filter(user=user, state__in=Scan.OPEN).prefetch_related("photos")
        ],
        "knocks": [
            {"id": str(k.pk), "member": k.member_id, "device": k.device, "elsewhere": k.wants_id is not None}
            for k in Knock.waiting().filter(member__in=names)
        ],
        "habits": scans.habit_words(group),
    }


def _group(request, pk) -> Group:
    return get_object_or_404(Group.objects.of(request.user), pk=pk)


def _expense(request, pk) -> Expense:
    return get_object_or_404(
        Expense.objects.filter(group__in=Group.objects.of(request.user)).select_related("group"), pk=pk
    )


# ---- groups ------------------------------------------------------------------------------------------------


@router.get("/groups", response=list[GroupRow])
def groups(request):
    people.purge()  # nothing to do almost always, and this is a quiet place to do it
    rows = []
    for g in Group.objects.of(request.user).prefetch_related("members"):
        here = [m for m in g.members.all() if not m.left_at]
        me = next(m for m in here if m.user_id == request.user.pk)
        last = (
            g.expenses.filter(deleted_at=None)
            .values_list("created_at", flat=True)
            .order_by("-created_at")
            .first()
        )
        rows.append(
            {
                "id": str(g.pk),
                "name": g.name,
                "currency": g.currency,
                "balance": money.owed(g.balances()[me.pk]),
                "people": [m.name for m in here],
                "seats": [m.position for m in here],
                "last_at": last or g.created_at,
                "archived": me.archived_at is not None,
            }
        )
    return sorted(rows, key=lambda r: r["last_at"], reverse=True)


class DeletedRow(Schema):
    id: str
    name: str
    by: str
    at: datetime
    days: int  # until it's gone for good
    mine: bool  # may this person bring it back?


@router.get("/groups/deleted", response=list[DeletedRow])
def deleted_groups(request):
    rows = []
    for g in Group.objects.deleted_for(request.user).order_by("-deleted_at"):
        left = Group.KEEP_DELETED - (timezone.now() - g.deleted_at).days
        rows.append(
            {
                "id": str(g.pk),
                "name": g.name,
                "by": g.deleted_by,
                "at": g.deleted_at,
                "days": max(1, left),
                "mine": people.is_admin(g, request.user),
            }
        )
    return rows


class GroupIn(Schema):
    name: str = Field(min_length=1, max_length=60)
    me: str = Field("", max_length=40)
    people: list[str] = Field(default_factory=list, max_length=40)


@router.post("/groups", response=GroupOut, throttle=per_person("20/h"))
def new_group(request, body: GroupIn):
    with transaction.atomic():
        group = Group.objects.create(name=body.name.strip(), created_by=request.user)
        me = ledger.seat(group, body.me or request.user.name, request.user)
        for name in body.people:
            if name.strip():
                ledger.seat(group, name)
        ledger.record(group, me.name, "started the group")
    group.refresh_from_db()
    return group_out(group, request.user)


@router.get("/groups/{uuid:pk}", response=GroupOut)
def group(request, pk):
    return group_out(_group(request, pk), request.user)


class Version(Schema):
    version: int


@router.get("/groups/{uuid:pk}/version", response=Version)
def version(request, pk):
    """Is there anything new? Phones ask this every few seconds, so it costs one small query."""
    return _group(request, pk)


class GroupChange(Schema):
    name: str = Field(min_length=1, max_length=60)


@router.delete("/groups/{uuid:pk}", response={204: None})
def delete_group(request, pk):
    """Gone for everybody at once, and back again for KEEP_DELETED days if it was a mistake."""
    people.delete_group(_group(request, pk), request.user)
    return Status(204, None)


@router.post("/groups/{uuid:pk}/restore", response=GroupOut)
def restore_group(request, pk):
    people.bring_back(get_object_or_404(Group.objects.deleted_for(request.user), pk=pk), request.user)
    return group_out(_group(request, pk), request.user)


class Archive(Schema):
    on: bool


@router.post("/groups/{uuid:pk}/archive", response={204: None})
def archive(request, pk, body: Archive):
    """Out of the way, only in this person's list. A new expense brings it back."""
    ledger.member_of(_group(request, pk), request.user)
    Member.objects.filter(group=pk, user=request.user).update(archived_at=timezone.now() if body.on else None)
    return Status(204, None)


@router.patch("/groups/{uuid:pk}", response=GroupOut)
def rename_group(request, pk, body: GroupChange):
    g = _group(request, pk)
    people.need_admin(g, request.user, "rename the group")
    Group.objects.filter(pk=g.pk).update(name=body.name.strip())
    ledger.record(g, ledger.member_of(g, request.user).name, f"renamed the group to {body.name.strip()}")
    return group_out(_group(request, pk), request.user)


@router.post("/groups/{uuid:pk}/link", response=GroupOut)
def replace_link(request, pk):
    """The old link stops working. Everybody who is in stays in."""
    g = _group(request, pk)
    people.need_admin(g, request.user, "replace the link")
    Group.objects.filter(pk=g.pk).update(link=new_link())
    ledger.record(g, ledger.member_of(g, request.user).name, "replaced the group's link")
    return group_out(_group(request, pk), request.user)


class NameIn(Schema):
    name: str = Field(min_length=1, max_length=40)


@router.post("/groups/{uuid:pk}/members", response=GroupOut)
def add_member(request, pk, body: NameIn):
    g = _group(request, pk)
    new = ledger.seat(g, body.name)
    ledger.record(g, ledger.member_of(g, request.user).name, f"added {new.name}")
    return group_out(_group(request, pk), request.user)


def _member(request, pk: int) -> Member:
    return get_object_or_404(
        Member.objects.select_related("group", "profile"),
        pk=pk,
        left_at=None,
        group__in=Group.objects.of(request.user),
    )


class MemberChange(Schema):
    name: str | None = Field(None, min_length=1, max_length=40)
    weight: float | None = Field(None, ge=0, le=99)
    role: Literal["admin", "member"] | None = None
    upi: str | None = Field(None, max_length=300)


@router.patch("/members/{int:pk}", response=GroupOut)
def change_member(request, pk: int, body: MemberChange):
    m = _member(request, pk)
    who = ledger.member_of(m.group, request.user).name
    with transaction.atomic():
        if body.role:
            people.set_role(m, request.user, body.role)
        if body.upi is not None:
            people.set_upi(m, request.user, body.upi)
        if body.weight is not None and body.weight != float(m.weight):
            Member.objects.filter(pk=pk).update(weight=round(body.weight, 2))
            ledger.record(m.group, who, f"set {m.name} to count as {body.weight:g}")
        if body.name is not None and (name := " ".join(body.name.split())) != m.name:
            if m.user_id and m.user_id != request.user.pk:
                people.need_admin(m.group, request.user, "rename somebody who has joined")
            if m.group.members.filter(name__iexact=name, left_at=None).exclude(pk=pk).exists():
                raise ledger.Wrong(f"There's already a {name} in this group.")
            Member.objects.filter(pk=pk).update(name=name)
            if not m.profile.user_id and m.profile.name == m.name:
                Profile.objects.filter(pk=m.profile_id).update(name=name)
            ledger.record(m.group, who, f"renamed {m.name} to {name}")
    return group_out(_group(request, m.group_id), request.user)


class PersonOut(Schema):
    """One person, as far as whoever asks shares groups with them."""

    groups: list[str]  # other groups they are both in
    shared: bool  # is one profile used in several groups, by name only?


@router.get("/members/{int:pk}", response=PersonOut)
def person(request, pk: int):
    m = _member(request, pk)
    others = m.profile.members.filter(left_at=None, group__in=Group.objects.of(request.user)).exclude(pk=pk)
    names = [o.group.name for o in others.select_related("group").order_by("group__name")]
    return {"groups": names, "shared": bool(names) and not m.user_id}


@router.delete("/members/{int:pk}", response={204: None})
def remove_member(request, pk: int):
    people.leave(_member(request, pk), request.user)
    return Status(204, None)


class MergeIn(Schema):
    gone: int


@router.post("/members/{int:pk}/merge", response=GroupOut)
def merge(request, pk: int, body: MergeIn):
    """The same person twice in this group: everything of `gone` becomes this one's."""
    keep = _member(request, pk)
    people.merge(keep, _member(request, body.gone), request.user)
    return group_out(_group(request, keep.group_id), request.user)


@router.post("/members/{int:pk}/split", response={204: None})
def split_off(request, pk: int):
    """Not the same person as in the other groups after all."""
    people.split_off(_member(request, pk), request.user)
    return Status(204, None)


class SameOut(Schema):
    name: str
    members: list[int]
    groups: list[str]
    opens: list[str]  # groups that joining them up also lets this person into


class SameIn(Schema):
    members: list[int] = Field(min_length=2, max_length=50)


@router.get("/people/same", response=list[SameOut])
def same_people(request):
    return people.same(request.user)


@router.post("/people/same", response=list[SameOut])
def join_up(request, body: SameIn):
    people.join_up(request.user, body.members)
    return people.same(request.user)


@router.get("/groups/{uuid:pk}/changes", response=list[ChangeOut])
def changes(request, pk):
    return [
        {"at": c.at, "who": c.who, "text": c.text, "expense": str(c.expense_id or "")}
        for c in _group(request, pk).changes.all()[:200]
    ]


@router.delete("/habits/{int:pk}", response={204: None})
def forget(request, pk: int):
    for g in Group.objects.of(request.user).filter(habits__pk=pk):
        g.habits.filter(pk=pk).delete()
        g.touch()
    return Status(204, None)


# ---- expenses ----------------------------------------------------------------------------------------------


class LineIn(Schema):
    name: str = Field(min_length=1, max_length=60)
    qty: int = Field(1, ge=1, le=999)
    amount: int
    who: list[int]
    how: str = Field("hand", max_length=10)


class ChargeIn(Schema):
    name: str = Field(max_length=60)
    amount: int
    on: list[str] = Field(default_factory=list)


class BillIn(Schema):
    items: list[LineIn] = Field(min_length=1, max_length=80)
    charges: list[ChargeIn] = Field(default_factory=list, max_length=20)


class Shared(Schema):
    """How something is shared. Exact amounts, dishes, or a weight each; the first one given counts."""

    shares: dict[int, int] | None = None  # paise; they have to add up
    bill: BillIn | None = None
    weights: dict[int, float] | None = None  # equal weights split evenly

    def split(self, amount: int, payer: int, group: Group) -> dict[int, int] | None:
        if self.shares is not None:
            return self.shares
        if self.bill is not None:
            if any(not i.who or i.amount <= 0 for i in self.bill.items):
                raise ledger.Wrong("Every dish needs an amount and somebody who had it.")
            lines = self.bill.dict()
            return money.split(
                amount, weigh(lines["items"], lines["charges"], scans.counts(group)), first=payer
            )
        if self.weights is not None:
            return money.split(amount, _weights(self.weights), first=payer)
        return None


class ExpenseIn(Shared):
    title: str = Field("", max_length=80)
    amount: int
    payer: int
    at: datetime | None = None
    key: str = Field("", max_length=80)
    scan: str = ""  # filled in by hand from this photo, which then belongs to the expense


class ExpenseChange(Shared):
    version: int
    title: str | None = Field(None, max_length=80)
    amount: int | None = None
    payer: int | None = None
    at: datetime | None = None


def _weights(given: dict[int, float]) -> dict[int, Fraction]:
    try:
        out = {m: Fraction(str(w)) for m, w in given.items()}
    except ValueError as e:
        raise ledger.Wrong("Those shares don't work.") from e
    if not any(w > 0 for w in out.values()):
        raise ledger.Wrong("Somebody has to be in it.")
    return out


@router.get("/groups/{uuid:pk}/expenses", response=list[ExpenseOut])
def older(request, pk, before: datetime, find: str = ""):
    found = _group(request, pk).expenses.filter(deleted_at=None, at__lt=before)
    if find.strip():
        found = found.filter(title__icontains=find.strip()[:80])
    return [expense_out(e) for e in full(found)[:PAGE]]


@router.post("/groups/{uuid:pk}/expenses", response=ExpenseOut)
def add_expense(request, pk, body: ExpenseIn):
    g = _group(request, pk)
    if not body.amount:
        raise ledger.Wrong("How much was it?")
    shares = body.split(body.amount, body.payer, g)
    if not shares:
        raise ledger.Wrong("Somebody has to be in it.")
    photo = _scan(request, body.scan) if body.scan else None
    e = ledger.add(
        g,
        request.user,
        title=body.title,
        amount=body.amount,
        paid={body.payer: body.amount},
        shares=shares,
        at=min(body.at or timezone.now(), timezone.now()),
        bill=body.bill.dict() if body.bill else None,
        key=body.key or None,
    )
    if photo:
        scans.by_hand(photo, e)
    return expense_out(full(Expense.objects).get(pk=e.pk))


@router.get("/expenses/{uuid:pk}", response=ExpenseOut)
def expense(request, pk):
    return expense_out(full(Expense.objects).get(pk=_expense(request, pk).pk))


@router.patch("/expenses/{uuid:pk}", response=ExpenseOut)
def change_expense(request, pk, body: ExpenseChange):
    e = _expense(request, pk)
    old = {p.member_id: p for p in e.parts.all()}
    amount = body.amount if body.amount is not None else e.amount
    payer = body.payer or max(old, key=lambda m: old[m].paid)
    changed = {"title": body.title, "at": min(body.at, timezone.now()) if body.at else None}
    if body.amount is not None or body.payer is not None:
        changed |= {"amount": amount, "paid": {payer: amount}}
    shares = body.split(amount, payer, e.group)
    if shares is not None:
        # Split by hand, the dishes no longer explain the shares, unless they were sent along.
        changed |= {"shares": shares, "bill": body.bill.dict() if body.bill else None}
    elif body.amount is not None:
        # Only the total changes: everybody keeps their part of it, by dish if there are dishes.
        weights = (
            weigh(e.bill["items"], e.bill["charges"], scans.counts(e.group))
            if e.bill
            else {m: abs(p.share) for m, p in old.items()}
        )
        changed["shares"] = money.split(amount, weights, first=payer)
    if body.bill and e.bill:
        scans.relearn(e.group, e.bill, body.bill.dict())
    ledger.change(e, request.user, body.version, **changed)
    return expense_out(full(Expense.objects).get(pk=pk))


@router.delete("/expenses/{uuid:pk}", response={204: None})
def remove_expense(request, pk):
    ledger.remove(_expense(request, pk), request.user)
    return Status(204, None)


@router.post("/expenses/{uuid:pk}/restore", response=ExpenseOut)
def restore_expense(request, pk):
    ledger.restore(_expense(request, pk), request.user)
    return expense_out(full(Expense.objects).get(pk=pk))


class Words(Schema):
    text: str = Field(min_length=1, max_length=500)


class Told(Schema):
    say: str
    expense: ExpenseOut


@router.post("/expenses/{uuid:pk}/tell", response=Told)
def tell(request, pk, body: Words):
    """ "Meera had no beer." The split changes, and the answer says how."""
    _, say = scans.tell(_expense(request, pk), request.user, body.text)
    return {"say": say, "expense": expense_out(full(Expense.objects).get(pk=pk))}


class PayIn(Schema):
    payer: int
    to: int
    amount: int
    key: str = Field("", max_length=80)


@router.post("/groups/{uuid:pk}/payments", response=ExpenseOut)
def pay(request, pk, body: PayIn):
    e = ledger.pay(_group(request, pk), request.user, body.payer, body.to, body.amount, body.key or None)
    return expense_out(full(Expense.objects).get(pk=e.pk))


# ---- photos and sentences ----------------------------------------------------------------------------------


def _scan(request, pk) -> Scan:
    # Only whoever sent it: the question is theirs to answer.
    return get_object_or_404(Scan, pk=pk, user=request.user, group__in=Group.objects.of(request.user))


@router.post("/groups/{uuid:pk}/scans", response=ScanOut, throttle=per_person("60/h"))
def scan(request, pk, photos: File[list[UploadedFile]], at: Form[datetime | None] = None):
    """Photos of one bill. Answers when it is saved, or with the first question."""
    g = _group(request, pk)
    if not 1 <= len(photos) <= settings.MAX_PHOTOS:
        raise HttpError(422, f"{settings.MAX_PHOTOS} photos is the most for one bill.")
    if any(p.size > settings.MAX_PHOTO_BYTES for p in photos):
        raise HttpError(422, "That photo is too large.")
    key = request.headers.get("Idempotency-Key", "")[:80]
    return scan_out(scans.start(g, request.user, [p.read() for p in photos], at, key))


class Sentence(Words):
    key: str = Field("", max_length=80)
    at: datetime | None = None


@router.post("/groups/{uuid:pk}/sentences", response=ScanOut)
def sentence(request, pk, body: Sentence):
    return scan_out(scans.start(_group(request, pk), request.user, [], body.at, body.key, body.text))


@router.get("/scans/{uuid:pk}", response=ScanOut)
def one_scan(request, pk):
    return scan_out(_scan(request, pk))


class Answer(Schema):
    question: str
    value: str = ""
    who: list[int] = Field(default_factory=list)
    text: str = Field("", max_length=500)


@router.post("/scans/{uuid:pk}/answer", response=ScanOut)
def answer(request, pk, body: Answer):
    return scan_out(scans.answer(_scan(request, pk), body.question, body.value, body.who, body.text))


@router.post("/scans/{uuid:pk}/retry", response=ScanOut)
def retry(request, pk):
    s = _scan(request, pk)
    if s.state == Scan.UNREAD or scans.is_stuck(s):
        if s.first and not s.error.startswith("Reading"):
            Scan.objects.filter(pk=pk).update(first=None, second=None)  # nothing was found in it: look again
        s = scans.read(s)
    return scan_out(s)


@router.delete("/scans/{uuid:pk}", response={204: None})
def drop_scan(request, pk):
    scans.discard(_scan(request, pk))
    return Status(204, None)


@router.get("/photos/{uuid:pk}")
def photo(request, pk):
    p = get_object_or_404(visible_photos(request.user), pk=pk)
    response = FileResponse(p.path.open("rb"), content_type="image/jpeg")
    response["Cache-Control"] = "private, max-age=31536000, immutable"
    return response
