"""Who is on this phone: joining by a group's link, one-time links, and passkeys for those who want one."""

import json
from datetime import datetime
from zoneinfo import available_timezones

import webauthn
from django.conf import settings
from django.contrib.auth import login, logout
from django.db import IntegrityError, transaction
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema, Status
from ninja.errors import HttpError
from pydantic import Field
from webauthn.helpers import base64url_to_bytes, bytes_to_base64url, options_to_json
from webauthn.helpers.exceptions import WebAuthnException
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from .. import ledger, people
from ..models import Group, Knock, Member, Passkey, SignInLink, User
from .auth import session
from .limits import per_address

router = Router(tags=["account"])
BACKEND = "django.contrib.auth.backends.ModelBackend"
GONE = "This link doesn't work any more. Ask for a new one."


class Me(Schema):
    signed_in: bool
    name: str = ""
    upi: str = ""
    passkeys: int = 0
    reads: bool = False  # can bills be read here?


class Credential(Schema):
    credential: dict
    label: str = Field("Passkey", max_length=80)


def _me(request) -> dict:
    get_token(request)  # sets the CSRF cookie the app needs for its first change
    if not request.user.is_authenticated:
        return {"signed_in": False}
    return {
        "signed_in": True,
        "name": request.user.profile.name,
        "upi": request.user.profile.upi,
        "passkeys": request.user.passkeys.count(),
        "reads": settings.READER != "none",
    }


@router.get("/me", response=Me, auth=None)
def me(request):
    return _me(request)


class MeIn(Schema):
    """Your profile. It's the same in every group you're in."""

    name: str | None = Field(None, min_length=1, max_length=40)
    upi: str | None = Field(None, max_length=300)
    timezone: str | None = None


@router.patch("/me", response=Me, auth=session)
def change_me(request, body: MeIn):
    if body.timezone and body.timezone not in available_timezones():
        raise HttpError(422, "I don't know that time zone.")
    name = " ".join(body.name.split()) if body.name else None
    people.change_profile(request.user, name or None, body.upi)
    if body.timezone:
        request.user.timezone = body.timezone
        request.user.save()
    return _me(request)


# ---- joining a group ---------------------------------------------------------------------------------------


class SeatOut(Schema):
    id: int
    name: str
    position: int
    claimed: bool


class Door(Schema):
    """What somebody with the link sees before they are in. Names, and nothing about money."""

    group: str
    id: str = ""  # only for those who are in already
    seats: list[SeatOut]


class JoinIn(Schema):
    member: int | None = None
    name: str = Field("", max_length=40)


class Joined(Schema):
    group: str


def _group(link: str) -> Group:
    group = Group.objects.filter(link=link).first()
    if not group:
        raise HttpError(404, GONE)
    if group.deleted_at:
        raise HttpError(404, "This group was deleted.")
    return group


@router.get("/join/{link}", response=Door, auth=None, throttle=per_address("120/m"))
def look_in(request, link: str):
    group = _group(link)
    seats = group.members.filter(left_at=None)
    mine = request.user.is_authenticated and seats.filter(user=request.user).exists()
    return {
        "group": group.name,
        "id": str(group.pk) if mine else "",
        "seats": [
            {"id": m.pk, "name": m.name, "position": m.position, "claimed": m.user_id is not None}
            for m in seats
        ],
    }


@router.post("/join/{link}", response=Joined, auth=None, throttle=per_address("30/m"))
def join(request, link: str, body: JoinIn):
    """Tap your name, or add it. That is the whole sign-up."""
    group = _group(link)
    with transaction.atomic():
        user = request.user if request.user.is_authenticated else None
        if user and group.members.filter(user=user, left_at=None).exists():
            return {"group": str(group.pk)}
        if body.member:
            member = get_object_or_404(group.members.select_for_update(), pk=body.member, left_at=None)
            if member.user_id:
                raise HttpError(409, f"{member.name} has already joined, on another phone.")
            people.claim(member, user or User.objects.create_user(member.name))
        else:
            # The user is made only once the name is known to work.
            member = ledger.seat(group, body.name, user)
            if not user:
                people.claim(member, User.objects.create_user(member.name))
        ledger.record(group, member.name, "joined")
        people.keep_an_admin(group)
    if not user:
        login(request, member.user, backend=BACKEND)
    return {"group": str(group.pk)}


class KnockIn(Schema):
    member: int
    device: str = Field("another phone", max_length=40)


class KnockOut(Schema):
    id: str
    state: str  # waiting, in or closed
    name: str
    group: str = ""


@router.post("/join/{link}/knock", response=KnockOut, auth=None, throttle=per_address("10/m"))
def knock(request, link: str, body: KnockIn):
    """ "I'm Dev, on a new phone." Dev, or somebody else in the group, has to say yes."""
    group = _group(link)
    member = get_object_or_404(group.members, pk=body.member, left_at=None)
    if Knock.waiting().filter(member=member).count() >= 3:
        raise HttpError(429, "Others are already waiting for this name. Ask somebody in the group to answer.")
    made = Knock.objects.create(member=member, device=" ".join(body.device.split()) or "another phone")
    # Only this browser may come in on it.
    request.session["knocks"] = [*request.session.get("knocks", []), str(made.pk)][-5:]
    group.touch()
    return {"id": str(made.pk), "state": "waiting", "name": member.name}


@router.get("/knocks/{uuid:pk}", response=KnockOut, auth=None)
def knocked(request, pk):
    if str(pk) not in request.session.get("knocks", []):
        raise HttpError(404, GONE)
    found = get_object_or_404(Knock.objects.select_related("member__group", "user"), pk=pk)
    out = {"id": str(pk), "state": "closed", "name": found.member.name}
    if found.user_id:
        request.session["knocks"] = [k for k in request.session["knocks"] if k != str(pk)]
        login(request, found.user, backend=BACKEND)
        return {**out, "state": "in", "group": str(found.member.group_id)}
    if Knock.waiting().filter(pk=pk).exists():
        out["state"] = "waiting"
    return out


class AnswerKnock(Schema):
    ok: bool


@router.post("/knocks/{uuid:pk}/answer", response={204: None}, auth=session)
def answer_knock(request, pk, body: AnswerKnock):
    found = get_object_or_404(
        Knock.waiting().select_related("member__group", "member__profile", "wants"), pk=pk
    )
    group, member = found.member.group, found.member
    get_object_or_404(Group.objects.of(request.user), pk=group.pk)
    with transaction.atomic():
        found.closed_at = timezone.now()
        me = ledger.member_of(group, request.user)
        if found.wants_id:
            # Somebody who joined another group, and is only a name in this one.
            if body.ok and not member.user_id:
                people.claim(member, found.wants)
            what = f"{'let' if body.ok else 'kept'} {member.name} {'in' if body.ok else 'out'}"
        else:
            if body.ok and member.user_id == request.user.pk:
                found.user = request.user  # the same person on a second phone: everything comes along
            elif body.ok:
                # Somebody else can only vouch for this group. The new phone gets the name here, and none of the
                # other groups the old one is in. Being an admin is only handed on by an admin.
                old = member.profile
                found.user = member.user = User.objects.create_user(member.name)
                member.profile = member.user.profile
                member.profile.upi = old.upi
                member.profile.save()
                if me.role != Member.ADMIN:
                    member.role = Member.MEMBER
                member.save()
            what = f"{'let' if body.ok else 'turned away'} a new phone {'in as' if body.ok else 'for'} {member.name}"
        found.save()
        ledger.record(group, me.name, what)
        # Not the phone that was just let in, or vouching for it would make it an admin after all.
        people.keep_an_admin(group, heir=me)
    return Status(204, None)


class LinkIn(Schema):
    token: str


@router.post("/in", response=Me, auth=None, throttle=per_address("10/m"))
def use_link(request, body: LinkIn):
    """A one-time link made on the server."""
    with transaction.atomic():
        found = SignInLink.find(body.token)
        if not found:
            raise HttpError(404, "This link has expired or was already used.")
        found.used_at = timezone.now()
        found.save()
    login(request, found.user, backend=BACKEND)
    return _me(request)


# ---- passkeys ----------------------------------------------------------------------------------------------


@router.post("/passkeys/begin", auth=session)
def begin_passkey(request):
    user = request.user
    options = webauthn.generate_registration_options(
        rp_id=settings.HOST,
        rp_name="Quits",
        user_name=user.name,
        user_display_name=user.name,
        user_id=user.webauthn_id.bytes,
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.REQUIRED,
            user_verification=UserVerificationRequirement.REQUIRED,
        ),
        exclude_credentials=[
            PublicKeyCredentialDescriptor(id=base64url_to_bytes(p.credential_id)) for p in user.passkeys.all()
        ],
    )
    request.session["passkey"] = bytes_to_base64url(options.challenge)
    return json.loads(options_to_json(options))


@router.post("/passkeys/finish", response=Me, auth=session)
def finish_passkey(request, body: Credential):
    challenge = request.session.pop("passkey", None)
    if not challenge:
        raise HttpError(400, "That took too long. Try again.")
    try:
        done = webauthn.verify_registration_response(
            credential=body.credential,
            expected_challenge=base64url_to_bytes(challenge),
            expected_rp_id=settings.HOST,
            expected_origin=settings.ORIGIN,
            require_user_verification=True,
        )
    except (WebAuthnException, ValueError, KeyError) as e:
        raise HttpError(400, "That passkey couldn't be checked. Try again.") from e
    try:
        with transaction.atomic():
            Passkey.objects.create(
                user=request.user,
                credential_id=bytes_to_base64url(done.credential_id),
                public_key=done.credential_public_key,
                sign_count=done.sign_count,
                name=body.label or "Passkey",
            )
    except IntegrityError as e:
        raise HttpError(409, "That passkey is already in use.") from e
    return _me(request)


@router.post("/login/begin", auth=None, throttle=per_address("20/m"))
def begin_login(request):
    options = webauthn.generate_authentication_options(
        rp_id=settings.HOST, user_verification=UserVerificationRequirement.REQUIRED
    )
    request.session["login"] = bytes_to_base64url(options.challenge)
    return json.loads(options_to_json(options))


@router.post("/login/finish", response=Me, auth=None, throttle=per_address("20/m"))
def finish_login(request, body: Credential):
    challenge = request.session.pop("login", None)
    passkey = (
        Passkey.objects.select_related("user").filter(credential_id=body.credential.get("id", "")).first()
    )
    if not challenge or not passkey or not passkey.user.is_active:
        raise HttpError(400, "I don't know that passkey.")
    try:
        done = webauthn.verify_authentication_response(
            credential=body.credential,
            expected_challenge=base64url_to_bytes(challenge),
            expected_rp_id=settings.HOST,
            expected_origin=settings.ORIGIN,
            credential_public_key=bytes(passkey.public_key),
            credential_current_sign_count=passkey.sign_count,
            require_user_verification=True,
        )
    except (WebAuthnException, ValueError, KeyError) as e:
        raise HttpError(400, "That passkey couldn't be checked. Try again.") from e
    passkey.sign_count, passkey.last_used_at = done.new_sign_count, timezone.now()
    passkey.save(update_fields=["sign_count", "last_used_at"])
    login(request, passkey.user, backend=BACKEND)
    return _me(request)


@router.post("/logout", response=Me, auth=session)
def sign_out(request):
    logout(request)
    return _me(request)


class PasskeyOut(Schema):
    id: int
    name: str
    created_at: datetime
    last_used_at: datetime | None


@router.get("/passkeys", response=list[PasskeyOut], auth=session)
def passkeys(request):
    return request.user.passkeys.order_by("created_at")


@router.delete("/passkeys/{int:pk}", response={204: None}, auth=session)
def remove_passkey(request, pk: int):
    get_object_or_404(request.user.passkeys, pk=pk).delete()
    return Status(204, None)
