import io
import json

import pytest
from django.core.management import CommandError, call_command
from django.test import Client

from quits import people
from quits.models import Expense, Group, User

pytestmark = pytest.mark.django_db
J = {"content_type": "application/json"}


def run(*args, stdin="", monkeypatch=None):
    out = io.StringIO()
    if monkeypatch:
        monkeypatch.setattr("sys.stdin", io.StringIO(stdin))
    call_command(*args, stdout=out)
    return out.getvalue()


def test_the_owner_comes_in_by_a_link_that_works_once():
    token = run("create_owner", "rithvik", "--name", "Rithvik").strip().rsplit("/in/", 1)[1]
    phone = Client()
    assert phone.post("/api/v1/in", {"token": token}, **J).json()["name"] == "Rithvik"
    assert Client().post("/api/v1/in", {"token": token}, **J).status_code == 404
    with pytest.raises(CommandError, match="already exists"):
        run("create_owner", "rithvik")
    assert "/in/" in run("sign_in_link", "rithvik")
    with pytest.raises(CommandError):
        run("sign_in_link", "nobody")


def tx(id_, amount, payer, who, **extra):
    return {
        "id": id_, "type": "expense", "purpose": id_, "currencyCode": "INR", "dateTime": 1767000000000,
        "whoPaid": [{"memberId": payer, "weight": "1"}],
        "items": [{"amount": str(amount), "forWhom": [{"memberId": m, "weight": str(w)} for m, w in who.items()]}],
        **extra,
    }  # fmt: skip


def dump(*transactions, debts=(), **extra):
    group = {
        "id": "g1", "name": "Flat", "currency": "INR", "me": "a",
        "members": [{"id": "a", "name": "Rithvik", "active": True}, {"id": "b", "name": "Asha", "active": True}, {"id": "c", "name": "Asha", "active": False}],
        "transactions": list(transactions), "debts": [dict(zip(("from", "to", "amount"), d, strict=True)) for d in debts],
        **extra,
    }  # fmt: skip
    return json.dumps({"groups": [group]})


def balances():
    g = Group.objects.get()
    names = dict(g.members.values_list("pk", "name"))
    return {names[m]: v for m, v in g.balances().items()}


def test_coming_over_from_settle_up(monkeypatch):
    run("create_owner", "me", "--name", "Me")
    rent = tx("Rent", 1000, "a", {"a": 1, "b": 2, "c": 0})
    back = tx("", 200, "b", {"a": 1}, type="transfer", id="t2")
    both = tx(
        "Food",
        100,
        "a",
        {"a": 1, "b": 1},
        whoPaid=[{"memberId": "a", "weight": "1"}, {"memberId": "b", "weight": "1"}],
    )
    hotel = tx("Hotel", 10, "a", {"a": 1, "b": 1}, currencyCode="EUR", exchangeRates={"INR": "90.5"})
    first = dump(rent, back, both, hotel, debts=[("b", "a", "919.17")])
    out = run("import_settleup", "--owner", "me", stdin=first, monkeypatch=monkeypatch)
    assert out == "Flat: 4 new, 0 changed, 0 already here\n"
    assert balances() == {"Rithvik": 919_17, "Asha": -919_17, "Asha 2": 0}
    me = User.objects.get(handle="me")
    assert Group.objects.of(me).count() == 1
    assert Expense.objects.get(external_id="t2").kind == "payment"

    # Kiran counts as two there. And what was deleted here stays deleted.
    couple = json.loads(first)
    couple["groups"][0]["members"][1]["weight"] = "2"
    run("import_settleup", "--owner", "me", stdin=json.dumps(couple), monkeypatch=monkeypatch)
    assert Group.objects.get().members.get(name="Asha").weight == 2
    assert Group.objects.get().members.get(user=me).role == "admin"

    # Again: one changed there, one removed there, one new.
    again = dump(
        rent | {"items": [{"amount": "1200", "forWhom": [{"memberId": "b", "weight": "1"}]}]},
        back,
        both,
        tx("New", 50, "b", {"b": 1}),
        debts=[("b", "a", "1000")],
    )
    out = run("import_settleup", "--owner", "me", stdin=again, monkeypatch=monkeypatch)
    assert out == "Flat: 1 new, 2 changed, 2 already here\n" and balances()["Rithvik"] == 1000_00


def test_what_was_deleted_or_merged_here_stays_that_way(monkeypatch):
    run("create_owner", "me", "--name", "Me")
    rent = tx("Rent", 900, "a", {"a": 1, "b": 1, "c": 1})
    doc = dump(rent, debts=[("b", "a", "300"), ("c", "a", "300")])
    run("import_settleup", "--owner", "me", stdin=doc, monkeypatch=monkeypatch)
    g, me = Group.objects.get(), User.objects.get()
    people.merge(g.members.get(name="Asha"), g.members.get(name="Asha 2"), me)
    out = run("import_settleup", "--owner", "me", stdin=doc, monkeypatch=monkeypatch)
    assert out == "Flat: 0 new, 0 changed, 1 already here\n" and balances() == {
        "Rithvik": 600_00,
        "Asha": -600_00,
    }
    people.delete_group(g, me)
    out = run("import_settleup", "--owner", "me", stdin=doc, monkeypatch=monkeypatch)
    assert out == "Flat: deleted here, so it's left alone\n" and Group.objects.get().deleted_at


def test_a_group_that_does_not_match_is_not_kept(monkeypatch):
    run("create_owner", "me")
    wrong = dump(tx("Rent", 1000, "a", {"a": 1, "b": 1}), debts=[("b", "a", "700")])
    with pytest.raises(CommandError, match="didn't match"):
        run("import_settleup", "--owner", "me", stdin=wrong, monkeypatch=monkeypatch)
    assert not Group.objects.exists() and not Expense.objects.exists()
    with pytest.raises(CommandError):
        run("import_settleup", "--owner", "me", stdin="oops", monkeypatch=monkeypatch)
