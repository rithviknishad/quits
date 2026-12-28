from datetime import UTC, datetime, timedelta

from quits.decide import Known, adds_up, decide, needs_second_look, paise, weigh
from quits.money import split
from quits.readers import Bill

from .conftest import SHACK, item

NOW = datetime(2026, 12, 28, 21, tzinfo=UTC)
PEOPLE = {1: "Rithvik", 2: "Asha", 3: "Dev", 4: "Meera", 5: "Kiran"}


def known(**extra):
    return Known(members=PEOPLE, me=1, at=NOW, **extra)


def bill(*items, total="", charges=(), **extra):
    return Bill.model_validate(
        {"title": "Dinner", "items": items, "total": str(total), "charges": charges, **extra}
    )


def ask(b, answers=None, **extra):
    return decide(b, answers or {}, known(**extra))


def test_a_shared_bill_needs_nothing():
    d = ask(
        bill(
            item("Biryani", 2, 500),
            item("Raita", 1, 60),
            total=588,
            charges=[{"name": "GST", "amount": "28"}],
        )
    )
    assert d.question is None and d.amount == 588_00 and d.payer == 1
    assert [i.how for i in d.items] == ["shared", "shared"]


def test_thalis_and_beers():
    b = Bill.model_validate(SHACK)
    d = ask(b)
    assert (d.question.title, d.question.pick, d.question.left) == (
        "Who didn't have the fish thali?",
        [1, 2, 3, 4, 5],
        2,
    )
    who = {"0": {"who": [1, 2, 3, 4], "how": "asked"}}
    d = ask(b, {"who": who})
    assert (d.question.title, d.question.pick, d.question.left) == ("Who had the beer?", [], 1)
    d = ask(b, {"who": who | {"1": {"who": [1, 3], "how": "asked"}}})
    assert d.question is None
    shares = split(d.amount, weigh(d.items, d.charges), first=1)
    assert shares == {1: 691_00, 2: 502_00, 3: 691_00, 4: 502_00, 5: 176_00}


def test_tax_already_in_the_prices():
    d = ask(bill(item("Rice", 1, 500), total=500, charges=[{"name": "incl. GST", "amount": "24"}]))
    assert d.question is None and d.charges == [] and d.amount == 500_00


def test_a_sum_that_fails_is_asked_about():
    b = bill(item("Rice", 1, 500), total=575, charges=[{"name": "GST", "amount": "25"}])
    assert not adds_up(b) and needs_second_look(b)
    d = ask(b)
    assert d.question.kind == "total" and [o["value"] for o in d.question.options] == ["bill", "lines"]
    assert ask(b, {"total": "lines"}).amount == 525_00
    assert ask(b, {"total": "bill"}).amount == 575_00


def test_a_proven_sum_needs_no_second_look_even_when_blurred():
    assert not needs_second_look(bill(item("Rice", 1, 500), total=500, unsure=True))
    assert needs_second_look(bill(total=500, unsure=True))
    # Rate times quantity catches a misread quantity that the total can't.
    assert needs_second_look(bill(item("Beer", 3, 360, rate="180"), total=360))


def test_small_lines_are_shared_without_a_word():
    d = ask(bill(item("Tea", 1, 20, "one"), item("Rice", 1, 480), total=500))
    assert d.question is None and d.items[0].how == "small"


def test_it_learns():
    b = bill(item("Filter coffee", 2, 160, "one"), total=160)
    once = ask(b, habits={"filter coffee": ([1, 4], 1)})
    assert once.question.pick == [1, 4] and "last time" in once.question.detail
    twice = ask(b, habits={"filter coffee": ([1, 4], 2)})
    assert twice.question is None and twice.items[0].who == [1, 4] and twice.items[0].how == "learned"
    # Somebody who left the group is forgotten.
    assert ask(b, habits={"filter coffee": ([99], 5)}).question.pick == []


def test_many_personal_dishes_are_one_question():
    dishes = [item(n, 1, 200, "one") for n in ("Dosa", "Pongal", "Idli", "Vada")]
    assert ask(bill(*dishes, total=800)).question.kind == "tell"
    assert ask(bill(*dishes, total=800), {"told": True}).question.title == "Who had the dosa?"
    assert ask(bill(*dishes, total=800), can_tell=False).question.kind == "who"


def test_liquor_vat_follows_the_drinkers():
    b = bill(
        item("Meals", 5, 1000, "one"),
        item("Beer", 2, 500, "one", who=["Dev", "Asha"]),
        total=1650,
        charges=[{"name": "GST", "amount": "50"}, {"name": "VAT", "amount": "100", "on": ["Beer"]}],
    )
    d = ask(b)
    assert d.question is None
    w = weigh(d.items, d.charges)
    assert sum(w.values()) == 1650_00
    assert round(w[3] - w[1]) == round((500_00 * (1 + 50 / 1500) + 100_00) / 2)


def test_a_payment_slip():
    slip = {"kind": "payment", "total": "899"}
    d = ask(bill(**slip))
    assert d.question.title == "Who is this for?" and len(d.question.pick) == 5
    d = ask(bill(**slip, payer="MEERA K"))
    assert d.question.title == "Did Meera pay this?"
    d = ask(bill(**slip, payer="MEERA K"), {"payer": "4", "who": {"0": {"who": [1, 4], "how": "asked"}}})
    assert d.question is None and d.payer == 4 and d.items[0].who == [1, 4]


def test_the_same_bill_from_two_phones():
    recent = [("x", "Dinner", 500_00, NOW - timedelta(minutes=20), "Asha")]
    b = bill(item("Rice", 1, 500), total=500)
    assert ask(b, recent=recent).question.detail == "Asha already added Dinner, ₹500."
    assert ask(b, {"same": "no"}, recent=recent).question is None
    long_ago = [("x", "Dinner", 500_00, NOW - timedelta(hours=5), "Asha")]
    assert ask(b, recent=long_ago).question is None


def test_a_sentence():
    d = ask(Bill(kind="sentence", title="Cab", total="640", payer="Meera", who=["Dev", "I", "nobody"]))
    assert d.question is None and d.payer == 4 and d.items[0].who == [1, 3]


def test_nothing_to_pay():
    assert ask(Bill(kind="none")).nothing
    assert ask(Bill()).nothing


def test_paise():
    assert [paise(x) for x in ("1,250.50", "₹ 99", "", None, "n/a", "-20", 0.1)] == [
        125050,
        9900,
        0,
        0,
        0,
        -2000,
        10,
    ]


def test_a_big_group_is_asked_who_was_there():
    b = Bill.model_validate(SHACK)
    d = ask(b, usual=[1, 3])
    assert (d.question.kind, d.question.pick) == ("there", [1, 3])
    d = ask(b, {"there": [1, 2, 3, 4]}, usual=[1, 3])
    # Four thalis for the four who were there: nothing to ask. And nobody else is on it.
    assert d.question.title == "Who had the beer?" and "4 of you" in d.question.detail
    d = ask(b, {"there": [1, 3]}, usual=[1, 3])
    assert d.question is None and all(i.who == [1, 3] for i in d.items)
    # Somebody who was named doesn't have to be there.
    assert (
        ask(Bill(kind="sentence", title="Cab", total="640", who=["Asha", "me"]), usual=[1, 3]).question
        is None
    )
    slip = ask(bill(kind="payment", total="899"), {"there": [1, 4]}, usual=[1, 3])
    assert slip.question is None and slip.items[0].who == [1, 4]
