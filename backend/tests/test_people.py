"""Roles, profiles, merging, deleting: who may do what, and what it opens."""

from datetime import timedelta

import pytest
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import Client
from django.utils import timezone

from quits import ledger, people
from quits.models import Change, Expense, Group, Knock, Member, Part, Photo, Profile, User

from .conftest import SHACK, client_for, item

J = {"content_type": "application/json"}


@pytest.fixture
def asha(trip):
    return client_for(trip.asha)


@pytest.fixture
def flat(trip):
    """A second group of mine. Dev is in both, by name only. Asha isn't in this one."""
    group = Group.objects.create(name="Flat", created_by=trip.me)
    seats = {n: ledger.seat(group, n, u) for n, u in (("Rithvik", trip.me), ("dev", None), ("Zoya", None))}
    return group, seats


def member(trip, name):
    return next(m for m in trip.get()["members"] if m["name"] == name)


def patch(client, pk, **body):
    return client.patch(f"/api/v1/members/{pk}", body, **J)


# ---- roles -------------------------------------------------------------------------------------------------


def test_whoever_starts_a_group_runs_it(trip, asha):
    assert (member(trip, "Rithvik")["role"], member(trip, "Asha")["role"]) == ("admin", "member")
    r = asha.delete(trip.url)
    assert r.status_code == 422 and r.json()["detail"] == "Only an admin can delete the group. Ask Rithvik."
    for r in (asha.patch(trip.url, {"name": "x"}, **J), asha.post(f"{trip.url}/link"), asha.delete(f"/api/v1/members/{trip.seats['Dev']}"),
              patch(asha, trip.seats["Asha"], role="admin"), asha.post(f"/api/v1/members/{trip.seats['Dev']}/merge", {"gone": trip.seats["Kiran"]}, **J)):  # fmt: skip
        assert r.status_code == 422 and "Only an admin" in r.json()["detail"]


def test_admins_can_be_made_and_unmade_but_one_stays(trip, asha):
    assert "has to join first" in patch(trip.api, trip.seats["Dev"], role="admin").json()["detail"]
    assert "needs an admin" in patch(trip.api, trip.seats["Rithvik"], role="member").json()["detail"]
    assert patch(trip.api, trip.seats["Asha"], role="admin").status_code == 200
    assert patch(asha, trip.seats["Rithvik"], role="member").status_code == 200
    assert trip.api.delete(trip.url).status_code == 422
    assert Change.objects.filter(text="made Asha an admin").exists()


def test_when_the_last_admin_leaves_somebody_takes_over(trip):
    assert trip.api.delete(f"/api/v1/members/{trip.seats['Rithvik']}").status_code == 204
    assert client_for(trip.asha).get(trip.url).json()["members"][1]["role"] == "admin"


# ---- deleting, bringing back, putting away -----------------------------------------------------------------


def test_deleting_and_bringing_back(trip, asha, reader):
    reader.answers["first"] = [{"title": "Shop", "total": "150", "items": [item("Rice", 1, 150)]}]
    trip.snap()
    e = trip.get()["expenses"][0]
    assert len(trip.get()["payments"]) == 4  # what the warning shows
    assert trip.api.delete(trip.url).status_code == 204
    for client in (trip.api, asha):
        assert client.get(trip.url).status_code == 404 and client.get("/api/v1/groups").json() == []
        assert client.get(f"/api/v1/expenses/{e['id']}").status_code == 404
        assert client.get(f"/api/v1/photos/{e['photos'][0]}").status_code == 404
    assert Client().get(f"/api/v1/join/{trip.group.link}").json()["detail"] == "This group was deleted."
    mine, hers = trip.api.get("/api/v1/groups/deleted").json(), asha.get("/api/v1/groups/deleted").json()
    assert (mine[0]["by"], mine[0]["days"], mine[0]["mine"], hers[0]["mine"]) == ("Rithvik", 30, True, False)
    assert asha.post(f"{trip.url}/restore").status_code == 422
    assert trip.api.post(f"{trip.url}/restore").json()["expenses"][0]["title"] == "Shop"
    assert asha.get(trip.url).status_code == 200


def test_after_thirty_days_it_is_gone(trip, reader):
    reader.answers["first"] = [{"title": "Shop", "total": "150", "items": [item("Rice", 1, 150)]}]
    trip.snap()
    path = Photo.objects.get().path
    trip.api.delete(trip.url)
    Group.objects.update(deleted_at=timezone.now() - timedelta(days=29))
    trip.api.get("/api/v1/groups")
    assert Group.objects.exists() and path.exists()
    Group.objects.update(deleted_at=timezone.now() - timedelta(days=31))
    trip.api.get("/api/v1/groups")
    assert not Group.objects.exists() and not path.exists() and not Part.objects.exists()
    assert {p.name for p in Profile.objects.all()} == {"Rithvik", "Asha"}  # those with a phone stay


def test_archiving_is_only_for_me_and_ends_with_news(trip, asha):
    assert trip.api.post(f"{trip.url}/archive", {"on": True}, **J).status_code == 204
    assert (
        trip.api.get("/api/v1/groups").json()[0]["archived"]
        and not asha.get("/api/v1/groups").json()[0]["archived"]
    )
    trip.add("Late bill", 100, client=asha)
    assert not trip.api.get("/api/v1/groups").json()[0]["archived"]


def test_paise_are_not_debts(trip):
    dev, kiran = trip.ids("Dev", "Kiran")
    trip.add("Rounding", 0.40, "Dev", weights=None, shares={kiran: 40})
    assert not any(trip.balances().values()) and trip.get()["payments"] == []
    assert trip.api.delete(f"/api/v1/members/{kiran}").status_code == 204
    trip.add("Real", 1, "Dev", "Rithvik")
    assert trip.balances()["Rithvik"] == -100 and len(trip.get()["payments"]) == 1
    assert trip.api.delete(f"/api/v1/members/{dev}").status_code == 422


# ---- one profile, many groups ------------------------------------------------------------------------------


def test_my_upi_id_is_the_same_everywhere_and_only_mine(trip, flat, asha):
    r = trip.api.patch("/api/v1/me", {"upi": " Rithvik.N@OkAxis "}, **J)
    assert r.json()["upi"] == "rithvik.n@okaxis"
    assert member(trip, "Rithvik")["upi"] == "rithvik.n@okaxis"
    assert trip.api.get(f"/api/v1/groups/{flat[0].pk}").json()["members"][0]["upi"] == "rithvik.n@okaxis"
    assert Change.objects.filter(text="changed their UPI ID").count() == 2  # both groups can see it
    # Nobody can send my payments to somebody else, admin or not.
    trip.api.patch(f"/api/v1/members/{trip.seats['Asha']}", {"role": "admin"}, **J)
    r = patch(asha, trip.seats["Rithvik"], upi="asha@okaxis")
    assert r.status_code == 422 and "Only Rithvik can change that" in r.json()["detail"]
    r = patch(trip.api, trip.seats["Asha"], upi="me@okaxis")
    assert r.status_code == 422


@pytest.mark.parametrize(
    "given,kept",
    [("upi://pay?pa=abhi%40ybl&pn=Abhi", "abhi@ybl"), ("9876543210@paytm", "9876543210@paytm"), ("", "")],
)
def test_upi_ids(given, kept):
    assert people.clean_upi(given) == kept


@pytest.mark.parametrize("bad", ["abhi", "@okaxis", "abhi@", "a b@c d@e", "<b>@okaxis"])
def test_not_a_upi_id(trip, bad):
    assert trip.api.patch("/api/v1/me", {"upi": bad}, **J).status_code == 422


def test_an_admin_can_note_it_for_somebody_who_has_not_joined(trip, asha):
    assert patch(asha, trip.seats["Dev"], upi="dev@ybl").status_code == 422
    assert patch(trip.api, trip.seats["Dev"], upi="dev@ybl").status_code == 200
    assert Change.objects.first().text == "set Dev's UPI ID"
    phone = Client()
    phone.post(f"/api/v1/join/{trip.group.link}", {"member": trip.seats["Dev"]}, **J)
    assert phone.get("/api/v1/me").json()["upi"] == "dev@ybl"  # it was waiting for them
    assert patch(trip.api, trip.seats["Dev"], upi="me@ybl").status_code == 422  # and now it's theirs


def test_a_new_name_goes_along(trip, flat):
    trip.api.patch("/api/v1/me", {"name": "Rithvik N"}, **J)
    assert member(trip, "Rithvik N") and Member.objects.filter(name="Rithvik N").count() == 2
    trip.api.patch(
        f"/api/v1/members/{trip.seats['Rithvik']}", {"name": "Boss"}, **J
    )  # a nickname in one group
    trip.api.patch("/api/v1/me", {"name": "Rithvik"}, **J)
    assert member(trip, "Boss") and flat[0].members.get(user=trip.me).name == "Rithvik"


def test_the_same_person_in_two_groups(trip, flat):
    patch(trip.api, trip.seats["Dev"], upi="dev@ybl")
    found = trip.api.get("/api/v1/people/same").json()
    assert [(f["name"], sorted(f["groups"]), f["opens"]) for f in found] == [("Dev", ["Flat", "Trip"], [])]
    assert trip.api.post("/api/v1/people/same", {"members": found[0]["members"]}, **J).json() == []
    there = flat[1]["dev"].pk
    assert trip.api.get(f"/api/v1/members/{there}").json() == {"groups": ["Trip"], "shared": True}
    assert trip.api.get(f"/api/v1/groups/{flat[0].pk}").json()["members"][1]["upi"] == "dev@ybl"
    # Not the same after all.
    assert trip.api.post(f"/api/v1/members/{there}/split").status_code == 204
    assert trip.api.get(f"/api/v1/members/{there}").json() == {"groups": [], "shared": False}


def test_joining_one_group_does_not_open_the_other(trip, flat):
    trip.api.post("/api/v1/people/same", {"members": [trip.seats["Dev"], flat[1]["dev"].pk]}, **J)
    dev = Client()
    dev.post(f"/api/v1/join/{trip.group.link}", {"member": trip.seats["Dev"]}, **J)
    dev.patch("/api/v1/me", {"upi": "dev@ybl"}, **J)
    url = f"/api/v1/groups/{flat[0].pk}"
    assert dev.get(url).status_code == 404 and len(dev.get("/api/v1/groups").json()) == 1
    g = trip.api.get(url).json()
    assert g["members"][1]["upi"] == ""  # what they say about themselves doesn't count here yet
    assert g["knocks"][0]["elsewhere"] and g["knocks"][0]["member"] == flat[1]["dev"].pk
    trip.api.post(f"/api/v1/knocks/{g['knocks'][0]['id']}/answer", {"ok": True}, **J)
    assert dev.get(url).json()["me"] == flat[1]["dev"].pk and len(dev.get("/api/v1/groups").json()) == 2
    assert dev.get(url).json()["members"][1]["upi"] == "dev@ybl"


def test_saying_no_keeps_them_out(trip, flat):
    trip.api.post("/api/v1/people/same", {"members": [trip.seats["Dev"], flat[1]["dev"].pk]}, **J)
    dev = Client()
    dev.post(f"/api/v1/join/{trip.group.link}", {"member": trip.seats["Dev"]}, **J)
    knock = Knock.objects.get()
    trip.api.post(f"/api/v1/knocks/{knock.pk}/answer", {"ok": False}, **J)
    assert dev.get(f"/api/v1/groups/{flat[0].pk}").status_code == 404
    assert Member.objects.get(pk=flat[1]["dev"].pk).user_id is None


def test_joining_up_with_somebody_who_joined_says_what_it_opens(trip, flat):
    dev = Client()
    dev.post(f"/api/v1/join/{trip.group.link}", {"member": trip.seats["Dev"]}, **J)
    found = trip.api.get("/api/v1/people/same").json()[0]
    assert found["opens"] == ["Flat"]
    trip.api.post("/api/v1/people/same", {"members": found["members"]}, **J)
    assert dev.get(f"/api/v1/groups/{flat[0].pk}").status_code == 200
    assert Change.objects.filter(group=flat[0], text="let dev in").exists()


def test_only_groups_i_am_in_can_be_joined_up(trip, flat, asha):
    ids = [trip.seats["Dev"], flat[1]["dev"].pk]
    assert asha.post("/api/v1/people/same", {"members": ids}, **J).status_code == 422
    assert asha.get("/api/v1/people/same").json() == []
    assert asha.get(f"/api/v1/members/{flat[1]['dev'].pk}").status_code == 404
    mine = [trip.seats["Rithvik"], flat[1]["dev"].pk]
    assert trip.api.post("/api/v1/people/same", {"members": mine}, **J).status_code == 422


# ---- twice in one group ------------------------------------------------------------------------------------


def test_merging_two_names(trip, reader):
    trip.add("Dinner", 1000)
    trip.add("Cab", 300, "Kiran", "Kiran", "Rithvik")
    reader.answers["first"] = [SHACK]
    trip.answer(trip.snap(), value="mine")
    before, dev, kiran = trip.balances(), *trip.ids("Dev", "Kiran")
    phone = Client()
    phone.post(f"/api/v1/join/{trip.group.link}", {"member": kiran}, **J)  # Kiran's phone, Dev's name
    r = trip.api.post(f"/api/v1/members/{dev}/merge", {"gone": kiran}, **J)
    assert r.status_code == 200, r.content
    after = trip.balances()
    assert (
        "Kiran" not in after and after["Dev"] == before["Dev"] + before["Kiran"] and sum(after.values()) == 0
    )
    assert phone.get(trip.url).json()["me"] == dev
    bill = Expense.objects.exclude(bill__isnull=True).get().bill
    assert all(kiran not in i["who"] and len(i["who"]) == len(set(i["who"])) for i in bill["items"])
    assert (
        trip.api.post(f"/api/v1/members/{dev}/merge", {"gone": trip.seats["Asha"]}, **J).status_code == 422
    )  # both joined


# ---- counting as two ---------------------------------------------------------------------------------------


def test_a_couple_counts_as_two(trip, reader):
    assert patch(trip.api, trip.seats["Kiran"], weight=2).json()["members"][4]["weight"] == 2
    patch(trip.api, trip.seats["Meera"], weight=0)
    reader.answers["first"] = [
        {"title": "Lunch", "total": "1000", "items": [item("Thali", 5, 500, "one"), item("Curry", 1, 500)]}
    ]
    s = trip.snap()
    assert s["state"] == "saved"  # five thalis for four people, one of them two: nothing to ask
    shares = {
        p["member"]: p["share"] for p in trip.api.get(f"/api/v1/expenses/{s['expense']}").json()["parts"]
    }
    assert shares == {
        **dict.fromkeys(trip.ids("Rithvik", "Asha", "Dev"), 200_00),
        trip.seats["Kiran"]: 400_00,
    }
    assert patch(trip.api, trip.seats["Kiran"], weight=-1).status_code == 422


# ---- doors -------------------------------------------------------------------------------------------------


def test_a_door_can_only_be_tried_so_often(trip):
    burglar = Client(headers={"CF-Connecting-IP": "203.0.113.9"})
    codes = [burglar.post("/api/v1/in", {"token": "x"}, **J).status_code for _ in range(12)]
    assert codes[:10] == [404] * 10 and codes[-1] == 429
    assert (
        Client(headers={"CF-Connecting-IP": "203.0.113.10"})
        .post("/api/v1/in", {"token": "x"}, **J)
        .status_code
        == 404
    )


def test_a_new_phone_is_no_admin_because_a_member_said_so(trip, asha):
    phone = Client()
    k = phone.post(f"/api/v1/join/{trip.group.link}/knock", {"member": trip.seats["Rithvik"]}, **J).json()
    asha.post(f"/api/v1/knocks/{k['id']}/answer", {"ok": True}, **J)
    phone.get(f"/api/v1/knocks/{k['id']}")
    roles = {m["name"]: m["role"] for m in phone.get(trip.url).json()["members"]}
    assert roles["Rithvik"] == "member" and roles["Asha"] == "admin"


# ---- the groups that are there already ---------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_the_migration():
    executor = MigrationExecutor(connection)
    executor.migrate([("quits", "0001_initial")])
    old = executor.loader.project_state([("quits", "0001_initial")]).apps
    U, G, M = (old.get_model("quits", n) for n in ("User", "Group", "Member"))
    me, asha = U.objects.create(handle="me", name="Me"), U.objects.create(handle="asha", name="Asha")
    a, b, c = (
        G.objects.create(name="A", created_by=me, link="a"),
        G.objects.create(name="B", link="b"),
        G.objects.create(name="C", link="c"),
    )
    for g, n, u, p in (
        (a, "Asha", asha, 0),
        (a, "Me", me, 1),
        (a, "Dev", None, 2),
        (b, "Asha", asha, 0),
        (b, "Dev", None, 1),
        (c, "Dev", None, 0),
    ):
        M.objects.create(group=g, name=n, user=u, position=p)
    executor = MigrationExecutor(connection)
    executor.migrate(executor.loader.graph.leaf_nodes())
    assert Profile.objects.count() == 5  # two people with phones, and three separate Devs
    assert Member.objects.filter(name="Asha").values("profile").distinct().count() == 1
    assert set(Member.objects.filter(role="admin").values_list("group__name", "name")) == {
        ("A", "Me"),
        ("B", "Asha"),
    }
    Group.objects.all().delete()
    Profile.objects.all().delete()
    User.objects.all().delete()
