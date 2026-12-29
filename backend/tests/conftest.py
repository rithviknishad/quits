import io

import pytest
from django.core.cache import cache
from django.test import Client
from PIL import Image

from quits import ledger, scans
from quits.models import Group, User
from quits.readers import Bill, Correction, ReadError, Result


class Script:
    """Stands in for the models: tests queue what each one will say."""

    def __init__(self):
        self.answers = {"first": [], "second": [], "understand": [], "correct": []}
        self.calls = []

    def _next(self, what, kind):
        self.calls.append(what)
        queue = self.answers[what]
        answer = queue.pop(0) if queue else "fail"
        if answer == "fail":
            raise ReadError("Claude is busy. Try again in a minute.")
        return Result(kind.model_validate(answer), what, cost_usd=0.01, seconds=1)

    def read(self, photos, people, *, second=False):
        self.people = people
        return self._next("second" if second else "first", Bill)

    def understand(self, text, people, me):
        return self._next("understand", Bill)

    def correct(self, split, text, me):
        self.split = split
        return self._next("correct", Correction)


@pytest.fixture(autouse=True)
def _clean(settings, tmp_path):
    settings.PHOTO_DIR = tmp_path
    cache.clear()  # what the doors have counted


@pytest.fixture
def reader(monkeypatch):
    script = Script()
    monkeypatch.setattr(scans, "get_reader", lambda: script)
    return script


class Trip:
    """A group of five. Only You and Asha have joined; the others are names."""

    def __init__(self):
        self.me, self.asha = (
            User.objects.create_user("Rithvik", "me"),
            User.objects.create_user("Asha", "asha"),
        )
        self.group = Group.objects.create(name="Trip", created_by=self.me)
        self.seats = {}
        for name, user in (
            ("Rithvik", self.me),
            ("Asha", self.asha),
            ("Dev", None),
            ("Meera", None),
            ("Kiran", None),
        ):
            self.seats[name] = ledger.seat(self.group, name, user).pk
        self.api, self.url = client_for(self.me), f"/api/v1/groups/{self.group.pk}"

    def ids(self, *names):
        return [self.seats[n] for n in names]

    def get(self):
        return self.api.get(self.url).json()

    def balances(self):
        return {m["name"]: m["balance"] for m in self.get()["members"]}

    def add(self, title, rupees, payer="Rithvik", *who, client=None, **extra):
        body = {
            "title": title,
            "amount": round(rupees * 100),
            "payer": self.seats.get(payer, payer),
            "weights": {self.seats[n]: 1 for n in who or self.seats},
            **extra,
        }
        return (client or self.api).post(f"{self.url}/expenses", body, content_type="application/json")

    def snap(self, *photos, client=None, key="", **extra):
        r = (client or self.api).post(
            f"{self.url}/scans",
            {"photos": list(photos) or [jpeg()], **extra},
            headers={"Idempotency-Key": key},
        )
        assert r.status_code == 200, r.content
        return r.json()

    def answer(self, scan, **body):
        r = self.api.post(
            f"/api/v1/scans/{scan['id']}/answer",
            {"question": scan["question"]["id"], **body},
            content_type="application/json",
        )
        assert r.status_code == 200, r.content
        return r.json()


@pytest.fixture
def trip(db):
    return Trip()


@pytest.fixture
def stranger(db):
    return client_for(User.objects.create_user("Stranger", "stranger"))


def client_for(user):
    client = Client()
    client.force_login(user)
    return client


def jpeg(shade=0, size=(320, 240)):
    out = io.BytesIO()
    Image.new("RGB", size, (shade, shade, shade)).save(out, "JPEG")
    out.seek(0)
    out.name = "photo.jpg"
    return out


def item(name, qty, amount, whose="all", **extra):
    return {"name": name, "qty": qty, "amount": str(amount), "for": whose, **extra}


SHACK = {
    "title": "Beach shack",
    "total": "2562",
    "items": [
        item("Fish thali", 4, 1240, "one"),
        item("Beer", 2, 360, "one"),
        item("Prawn fry", 1, 420),
        item("Chapati", 6, 120),
        item("Lime soda", 5, 300, "one"),
    ],
    "charges": [{"name": "GST 5%", "amount": "122"}],
}
