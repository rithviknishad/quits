"""Who is who: roles, profiles that span groups, and joining them up.

The rule behind all of it: being the same person is one thing, being let into a group is another. Only somebody
who is in a group can let anybody else into it.
"""

import re
from collections import defaultdict
from datetime import timedelta

from django.db import transaction
from django.utils import timezone

from . import ledger, money
from .models import Expense, Group, Habit, Knock, Member, Part, Profile, User

UPI = re.compile(r"[a-z0-9][a-z0-9._-]{1,99}@[a-z][a-z0-9.-]{1,60}")


def clean_upi(text: str) -> str:
    """abhi@okaxis, also out of a pasted payment link. Empty takes it away."""
    text = text.strip()
    if m := re.search(r"[?&]pa=([^&\s]+)", text):
        text = m[1].replace("%40", "@")
    text = text.lower().replace(" ", "")
    if text and not UPI.fullmatch(text):
        raise ledger.Wrong("That doesn't look like a UPI ID. It has an @, like abhi@okaxis.")
    return text


# ---- roles -------------------------------------------------------------------------------------------------


def is_admin(group: Group, user: User) -> bool:
    return group.members.filter(user=user, left_at=None, role=Member.ADMIN).exists()


def need_admin(group: Group, user: User, to_do: str) -> None:
    if not is_admin(group, user):
        admins = ", ".join(
            group.members.filter(role=Member.ADMIN, left_at=None).values_list("name", flat=True)
        )
        raise ledger.Wrong(f"Only an admin can {to_do}. Ask {admins or 'whoever started the group'}.")


def keep_an_admin(group: Group, heir: Member | None = None) -> None:
    """A group always has one. If the last one goes, `heir` or whoever has been in it longest takes over."""
    here = group.members.filter(left_at=None)
    if here.filter(role=Member.ADMIN).exists():
        return
    heir = heir or here.exclude(user=None).order_by("created_at", "position").first()
    if heir:
        Member.objects.filter(pk=heir.pk).update(role=Member.ADMIN)
        ledger.record(group, heir.name, "is an admin now")


def set_role(member: Member, user: User, role: str) -> None:
    need_admin(member.group, user, "choose admins")
    if role == Member.ADMIN and not member.user_id:
        raise ledger.Wrong(f"{member.name} has to join first.")
    others = member.group.members.filter(role=Member.ADMIN, left_at=None).exclude(pk=member.pk)
    if role == Member.MEMBER and not others.exists():
        raise ledger.Wrong("A group needs an admin. Make somebody else one first.")
    if member.role != role:
        Member.objects.filter(pk=member.pk).update(role=role)
        who = ledger.member_of(member.group, user).name
        ledger.record(
            member.group, who, f"made {member.name} {'an admin' if role == Member.ADMIN else 'a member'}"
        )


# ---- one person, several groups ----------------------------------------------------------------------------


def claim(member: Member, user: User) -> None:
    """A name becomes somebody's. In other groups where the same person is only a name, they have to be let in."""
    old, mine = member.profile, user.profile
    if not mine.upi and old.upi:
        mine.upi = old.upi
        mine.save()
    if old != mine:
        for other in old.members.filter(user=None, left_at=None, group__deleted_at=None).exclude(
            pk=member.pk
        ):
            if not other.group.members.filter(user=user, left_at=None).exists():
                Knock.objects.get_or_create(member=other, wants=user, closed_at=None, defaults={"device": ""})
                other.group.touch()
    member.user, member.profile = user, mine
    member.save()
    _tidy(old)


def _tidy(profile: Profile) -> None:
    if not profile.user_id and not profile.members.exists():
        profile.delete()


def same(user: User) -> list[dict]:
    """People of the same name in several of this user's groups, who aren't one profile yet."""
    groups = Group.objects.of(user)
    by_name = defaultdict(list)
    for m in (
        Member.objects.filter(group__in=groups, left_at=None)
        .select_related("group", "profile")
        .order_by("pk")
    ):
        if m.user_id != user.pk:
            by_name[" ".join(m.name.lower().split())].append(m)
    out = []
    for members in by_name.values():
        users = {m.user_id for m in members if m.user_id}
        if len({m.profile_id for m in members}) < 2 or len(users) > 1:
            continue  # one person already, or two who both joined: then they know who they are
        out.append(
            {
                "name": members[0].name,
                "members": [m.pk for m in members],
                "groups": [m.group.name for m in members],
                # Joining them up also lets them into these, because in another group they have joined.
                "opens": [m.group.name for m in members if users and not m.user_id],
            }
        )
    return sorted(out, key=lambda r: r["name"].lower())


@transaction.atomic
def join_up(user: User, ids: list[int]) -> None:
    """These are one person. Whoever says so is in all of the groups, so they may let that person in."""
    members = list(
        Member.objects.filter(pk__in=ids, left_at=None, group__in=Group.objects.of(user)).select_related(
            "profile", "group"
        )
    )
    if len(members) != len(set(ids)) or len(members) < 2:
        raise ledger.Wrong("Those people aren't all there any more.")
    users = {m.user_id for m in members if m.user_id}
    if len(users) > 1 or user.pk in users:
        raise ledger.Wrong("Two of them have joined on their own. They can't be the same person.")
    if len({m.group_id for m in members}) < len(members):
        raise ledger.Wrong("Two of them are in the same group. Merge them there first.")
    who = User.objects.get(pk=users.pop()) if users else None
    keep = (
        who.profile
        if who
        else max((m.profile for m in members), key=lambda p: (bool(p.upi), p.members.count(), -p.pk))
    )
    if not keep.upi:
        keep.upi = next((m.profile.upi for m in members if m.profile.upi), "")
        keep.save()
    for m in members:
        old = m.profile
        let_in = who and not m.user_id and not m.group.members.filter(user=who, left_at=None).exists()
        if let_in:
            m.user = who
            ledger.record(m.group, ledger.member_of(m.group, user).name, f"let {m.name} in")
        m.profile = keep
        m.save()
        m.group.touch()
        if old != keep:
            _tidy(old)


@transaction.atomic
def split_off(member: Member, user: User) -> None:
    """Not the same person after all. Only for a name nobody has claimed: a joined person is who they are."""
    if member.user_id:
        raise ledger.Wrong(f"{member.name} has joined, so that's really them.")
    old = member.profile
    member.profile = Profile.objects.create(name=member.name)
    member.save()
    _tidy(old)
    member.group.touch()


def change_profile(user: User, name: str | None, upi: str | None) -> None:
    profile = user.profile
    with transaction.atomic():
        if name is not None and name != profile.name:
            old = profile.name
            for m in user.memberships.filter(left_at=None, name=old).select_related("group"):
                if not m.group.members.filter(name__iexact=name, left_at=None).exclude(pk=m.pk).exists():
                    m.name = name
                    m.save()
                    ledger.record(m.group, old, f"is called {name} now")
            profile.name = user.name = name
            user.save()
        if upi is not None and (upi := clean_upi(upi)) != profile.upi:
            profile.upi = upi
            for m in user.memberships.filter(left_at=None).select_related("group"):
                # Everybody can see that it changed, in case it wasn't them.
                ledger.record(m.group, m.name, "changed their UPI ID" if upi else "removed their UPI ID")
        profile.save()


def set_upi(member: Member, user: User, upi: str) -> None:
    """For somebody who hasn't joined. Admins only, and it's written in the history."""
    if member.profile.user_id:
        raise ledger.Wrong(f"Only {member.name} can change that. It's in their own profile.")
    need_admin(member.group, user, "set somebody's UPI ID")
    member.profile.upi = clean_upi(upi)
    member.profile.save()
    for m in member.profile.members.filter(group__in=Group.objects.of(user)).select_related("group"):
        ledger.record(m.group, ledger.member_of(m.group, user).name, f"set {m.name}'s UPI ID")


# ---- one person, twice in a group --------------------------------------------------------------------------


@transaction.atomic
def merge(keep: Member, gone: Member, user: User) -> None:
    """The same person twice in one group: everything of `gone` becomes `keep`'s. This can't be undone."""
    group = keep.group
    need_admin(group, user, "merge two people")
    if keep.pk == gone.pk or gone.group_id != group.pk:
        raise ledger.Wrong("Pick two different people from this group.")
    if keep.user_id and gone.user_id:
        raise ledger.Wrong("Both have joined, so they are two people.")
    if gone.user_id:
        keep.user, keep.profile = gone.user, gone.profile  # whoever has the phone stays signed in
        keep.role = gone.role
        Member.objects.filter(pk=gone.pk).update(user=None)
    have = {p.expense_id: p for p in Part.objects.filter(member=keep)}
    for part in Part.objects.filter(member=gone):
        if mine := have.get(part.expense_id):
            mine.paid, mine.share = mine.paid + part.paid, mine.share + part.share
            part.delete()
            mine.save()
        else:
            part.member = keep
            part.save()
    swap = lambda ids: list(dict.fromkeys(keep.pk if i == gone.pk else i for i in ids))  # noqa: E731
    for e in group.expenses.exclude(bill__isnull=True):
        if any(gone.pk in i["who"] for i in e.bill["items"]):
            for i in e.bill["items"]:
                i["who"] = swap(i["who"])
            Expense.objects.filter(pk=e.pk).update(bill=e.bill, version=e.version + 1)
    for h in Habit.objects.filter(group=group):
        if gone.pk in h.who:
            Habit.objects.filter(pk=h.pk).update(who=sorted(swap(h.who)))
    keep.aliases = [*keep.aliases, *gone.aliases, *filter(None, [gone.external_id])]
    if not keep.profile.upi and gone.profile.upi and not keep.profile.user_id:
        keep.profile.upi = gone.profile.upi
        keep.profile.save()
    old, name = gone.profile, gone.name
    gone.delete()
    keep.save()
    _tidy(old)
    ledger.record(group, ledger.member_of(group, user).name, f"merged {name} into {keep.name}")
    keep_an_admin(group)


# ---- deleting and putting away -----------------------------------------------------------------------------


def delete_group(group: Group, user: User) -> None:
    need_admin(group, user, "delete the group")
    who = ledger.member_of(group, user).name
    ledger.record(group, who, "deleted the group")
    Group.objects.filter(pk=group.pk).update(deleted_at=timezone.now(), deleted_by=who)


def bring_back(group: Group, user: User) -> None:
    need_admin(group, user, "bring the group back")
    Group.objects.filter(pk=group.pk).update(deleted_at=None, deleted_by="")
    ledger.record(group, ledger.member_of(group, user).name, "brought the group back")


def purge() -> int:
    """Really delete what has been deleted for long enough, photos included."""
    old = Group.objects.filter(deleted_at__lt=timezone.now() - timedelta(days=Group.KEEP_DELETED))
    n = 0
    for group in old:
        with transaction.atomic():
            profiles = list(Profile.objects.filter(members__group=group, user=None))
            group.expenses.all().delete()  # first: a member with money on them is protected
            group.delete()
            for p in profiles:
                _tidy(p)
        n += 1
    return n


def leave(member: Member, user: User) -> None:
    """Leave, or be taken out by an admin. Only when quits: nobody disappears with a debt."""
    group = member.group
    if member.user_id != user.pk:
        need_admin(group, user, "take somebody out")
    if money.owed(group.balances()[member.pk]):
        raise ledger.Wrong(f"{member.name} isn't quits yet. Settle up first.")
    who = ledger.member_of(group, user).name
    member.left_at, member.user, member.role = timezone.now(), None, Member.MEMBER
    member.save()
    ledger.record(group, who, "left" if who == member.name else f"took {member.name} out")
    keep_an_admin(group)
