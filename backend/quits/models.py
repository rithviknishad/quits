"""Groups, the people in them, and what they spent.

A profile is a person: one name and one UPI ID, however many groups they are in. A member is that person in one
group. A user is somebody with a phone who can sign in. Money always belongs to members, so somebody who never
joins can still owe and be owed.

What a user may see hangs on `Member.user`, never on the profile. Two groups can share the profile of somebody
who hasn't been let into the second one yet.

Everything a user may see goes through `Group.objects.of(user)`. Balances are never stored: they are the sum
of all parts, so fixing an old expense corrects everything after it.
"""

import hashlib
import secrets
import uuid
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.db import models
from django.db.models import Q, Sum
from django.utils import timezone


def digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_link() -> str:
    return secrets.token_urlsafe(16)


# ---- phones ------------------------------------------------------------------------------------------------


class UserManager(BaseUserManager):
    def create_user(self, name: str, handle: str = "", **extra):
        user = self.model(handle=(handle or f"u{secrets.token_hex(6)}").lower(), name=name, **extra)
        user.set_unusable_password()  # a group link or a passkey, never a password
        user.save()
        Profile.objects.create(user=user, name=name)
        return user


class User(AbstractBaseUser):
    handle = models.SlugField(max_length=40, unique=True)
    name = models.CharField(max_length=40)
    timezone = models.CharField(max_length=60, default=settings.DEFAULT_USER_TIMEZONE)
    is_active = models.BooleanField(default=True)
    is_admin = models.BooleanField(default=False)
    # A stable random handle for WebAuthn, so passkeys don't reveal an account number.
    webauthn_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)

    USERNAME_FIELD = "handle"
    objects = UserManager()

    def __str__(self):
        return self.handle


class Profile(models.Model):
    """A person, the same one in every group. Without a user it's somebody who hasn't joined anywhere."""

    user = models.OneToOneField(User, on_delete=models.CASCADE, null=True, related_name="profile")
    name = models.CharField(max_length=40)
    # Where to pay them. Once they have joined, only they can change it: otherwise anybody in a group could
    # send everybody's payments somewhere else.
    upi = models.CharField(max_length=120, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name


class Passkey(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="passkeys")
    credential_id = models.CharField(max_length=1400, unique=True)  # base64url
    public_key = models.BinaryField()
    sign_count = models.PositiveBigIntegerField(default=0)
    name = models.CharField(max_length=80, default="Passkey")
    created_at = models.DateTimeField(auto_now_add=True)
    last_used_at = models.DateTimeField(null=True)

    def __str__(self):
        return self.name


class SignInLink(models.Model):
    """A one-time link that signs a phone in as somebody. Made on the server, for the owner."""

    token_hash = models.CharField(max_length=64, unique=True)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="links")
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True)

    def __str__(self):
        return str(self.user)

    @classmethod
    def make(cls, user: User) -> str:
        token = secrets.token_urlsafe(32)
        cls.objects.create(token_hash=digest(token), user=user, expires_at=timezone.now() + timedelta(days=1))
        return f"{settings.ORIGIN}/in/{token}"

    @classmethod
    def find(cls, token: str) -> "SignInLink | None":
        return cls.objects.filter(
            token_hash=digest(token), used_at=None, expires_at__gt=timezone.now()
        ).first()


# ---- groups ------------------------------------------------------------------------------------------------


class GroupQuerySet(models.QuerySet):
    def of(self, user):
        """The groups somebody is in. A deleted one is gone for everybody at once."""
        return self.filter(members__user=user, members__left_at=None, deleted_at=None).distinct()

    def deleted_for(self, user):
        return self.filter(members__user=user, members__left_at=None).exclude(deleted_at=None).distinct()


class Group(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=60)
    currency = models.CharField(max_length=3, default="INR")
    # The key to the group. Kept readable because every member may send it on; anybody can replace it.
    link = models.CharField(max_length=40, unique=True, default=new_link)
    created_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)
    # Changes with every write, so phones can ask cheaply whether anything is new.
    version = models.PositiveIntegerField(default=1)
    external_id = models.CharField(max_length=80, null=True, unique=True)  # noqa: DJ001 - NULLs don't collide
    # Deleted groups wait KEEP_DELETED days, in case it was a mistake.
    deleted_at = models.DateTimeField(null=True)
    deleted_by = models.CharField(max_length=40, blank=True, default="")

    KEEP_DELETED = 30

    objects = GroupQuerySet.as_manager()

    def __str__(self):
        return self.name

    def balances(self) -> dict[int, int]:
        """What everybody gets back (above zero) or owes (below)."""
        out = dict.fromkeys(self.members.values_list("pk", flat=True), 0)
        rows = Part.objects.filter(expense__group=self, expense__deleted_at=None).values("member")
        for row in rows.annotate(paid_=Sum("paid"), share_=Sum("share")):
            out[row["member"]] = row["paid_"] - row["share_"]
        return out

    def touch(self) -> None:
        Group.objects.filter(pk=self.pk).update(version=models.F("version") + 1)


class Member(models.Model):
    MEMBER, ADMIN = "member", "admin"

    group = models.ForeignKey(Group, on_delete=models.CASCADE, related_name="members")
    profile = models.ForeignKey(Profile, on_delete=models.PROTECT, related_name="members")
    user = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="memberships")
    name = models.CharField(max_length=40)  # what they're called here; normally the profile's name
    role = models.CharField(max_length=10, choices=[(r, r) for r in (MEMBER, ADMIN)], default=MEMBER)
    # How many people they count as when something is split evenly: 2 for a couple, 0 for "only when picked".
    weight = models.DecimalField(max_digits=4, decimal_places=2, default=1)
    position = models.PositiveSmallIntegerField()  # the seat at the table, and with it the colour
    archived_at = models.DateTimeField(null=True)  # out of the way in this person's own list
    created_at = models.DateTimeField(auto_now_add=True)
    left_at = models.DateTimeField(null=True)
    external_id = models.CharField(max_length=80, blank=True, default="")
    aliases = models.JSONField(default=list)  # external ids of members that were merged into this one

    class Meta:
        ordering = ["position"]
        constraints = [
            models.UniqueConstraint(fields=["group", "position"], name="one_member_per_seat"),
            models.UniqueConstraint(fields=["group", "user"], name="one_name_per_user_in_a_group"),
        ]

    def __str__(self):
        return self.name


class Knock(models.Model):
    """Somebody has to be let in: a second phone that says it is somebody who already joined, or a person who
    joined another group and is in this one by name."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    member = models.ForeignKey(Member, on_delete=models.CASCADE, related_name="knocks")
    device = models.CharField(max_length=40)
    created_at = models.DateTimeField(auto_now_add=True)
    # Who asks, when they have joined somewhere else already.
    wants = models.ForeignKey(User, on_delete=models.CASCADE, null=True, related_name="+")
    # The user the waiting phone becomes. Set when it is let in.
    user = models.ForeignKey(User, on_delete=models.CASCADE, null=True, related_name="+")
    closed_at = models.DateTimeField(null=True)

    def __str__(self):
        return f"{self.device} as {self.member}"

    @classmethod
    def waiting(cls):
        # A phone waits in somebody's hand; a person who is in another group can wait longer.
        now = timezone.now()
        fresh = Q(wants=None, created_at__gt=now - timedelta(hours=12))
        return cls.objects.filter(
            fresh | Q(wants__isnull=False, created_at__gt=now - timedelta(days=30)), closed_at=None
        )


# ---- money -------------------------------------------------------------------------------------------------


class Expense(models.Model):
    SPENT, PAYMENT = "spent", "payment"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    group = models.ForeignKey(Group, on_delete=models.CASCADE, related_name="expenses")
    kind = models.CharField(max_length=10, choices=[(k, k) for k in (SPENT, PAYMENT)], default=SPENT)
    title = models.CharField(max_length=80)
    amount = models.BigIntegerField()  # paise; below zero is an income
    at = models.DateTimeField()
    # The lines of the bill and who had them: {"items": [...], "charges": [...]}. Null when split by hand.
    bill = models.JSONField(null=True)
    created_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    deleted_at = models.DateTimeField(null=True)
    version = models.PositiveIntegerField(default=1)
    key = models.CharField(max_length=80, null=True)  # noqa: DJ001 - the phone's own key: sending twice is safe
    external_id = models.CharField(max_length=80, null=True)  # noqa: DJ001

    class Meta:
        ordering = ["-at", "-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["group", "key"], name="one_expense_per_key"),
            models.UniqueConstraint(fields=["group", "external_id"], name="one_expense_per_import"),
        ]

    def __str__(self):
        return self.title


class Part(models.Model):
    """What one member put in and what their share is. Both columns add up to the expense's amount."""

    expense = models.ForeignKey(Expense, on_delete=models.CASCADE, related_name="parts")
    member = models.ForeignKey(Member, on_delete=models.PROTECT, related_name="parts")
    paid = models.BigIntegerField(default=0)
    share = models.BigIntegerField(default=0)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["expense", "member"], name="one_part_per_member")]

    def __str__(self):
        return f"{self.member}: {self.paid} / {self.share}"


class Change(models.Model):
    """The group's history. Written once, never edited."""

    group = models.ForeignKey(Group, on_delete=models.CASCADE, related_name="changes")
    expense = models.ForeignKey(Expense, on_delete=models.CASCADE, null=True, related_name="changes")
    at = models.DateTimeField(auto_now_add=True)
    who = models.CharField(max_length=40)  # the name at the time
    text = models.CharField(max_length=200)

    class Meta:
        ordering = ["-at", "-pk"]

    def __str__(self):
        return f"{self.who} {self.text}"


# ---- photos and sentences on their way to becoming an expense ----------------------------------------------


class Scan(models.Model):
    """A bill's photos, or a sentence, until it is an expense."""

    UNREAD, READING, QUESTION, SAVED, DISCARDED = "unread", "reading", "question", "saved", "discarded"
    OPEN = (UNREAD, READING, QUESTION)

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    group = models.ForeignKey(Group, on_delete=models.CASCADE, related_name="scans")
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="scans")
    state = models.CharField(max_length=10, choices=[(s, s) for s in (*OPEN, SAVED, DISCARDED)])
    at = models.DateTimeField()
    key = models.CharField(max_length=80, null=True)  # noqa: DJ001 - NULLs don't collide, "" would
    text = models.CharField(max_length=500, blank=True, default="")  # a sentence instead of a photo
    # What the models said, word for word. Kept so a new model can be measured against your corrections.
    first = models.JSONField(null=True)
    second = models.JSONField(null=True)
    answers = models.JSONField(default=dict)
    question = models.JSONField(null=True)
    error = models.CharField(max_length=200, blank=True, default="")
    expense = models.OneToOneField(Expense, on_delete=models.SET_NULL, null=True, related_name="scan")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [models.UniqueConstraint(fields=["user", "key"], name="one_scan_per_key")]

    def __str__(self):
        return f"{self.state} {self.at:%Y-%m-%d}"


class Photo(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    scan = models.ForeignKey(Scan, on_delete=models.CASCADE, related_name="photos")
    position = models.PositiveSmallIntegerField()
    sha256 = models.CharField(max_length=64)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["position"]

    def __str__(self):
        return str(self.pk)

    @property
    def path(self):
        return settings.PHOTO_DIR / self.sha256[:2] / f"{self.sha256}.jpg"


class Habit(models.Model):
    """Who had something last time. After the same answer twice, Quits stops asking."""

    ENOUGH = 2

    group = models.ForeignKey(Group, on_delete=models.CASCADE, related_name="habits")
    what = models.CharField(max_length=60)  # lower case
    who = models.JSONField()  # member ids, sorted
    times = models.PositiveSmallIntegerField(default=1)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["what"]
        constraints = [models.UniqueConstraint(fields=["group", "what"], name="one_habit_per_thing")]

    def __str__(self):
        return self.what


class AIUse(models.Model):
    user = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="ai_use")
    at = models.DateTimeField(auto_now_add=True)
    model = models.CharField(max_length=60)
    cost_usd = models.FloatField()
    seconds = models.FloatField()

    def __str__(self):
        return f"{self.model} ${self.cost_usd:.4f}"


def visible_photos(user):
    return Photo.objects.filter(Q(scan__group__in=Group.objects.of(user)))
