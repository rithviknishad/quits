import random
from fractions import Fraction

import pytest

from quits.money import payments, show, split


def test_the_leftover_rupee_goes_to_whoever_paid():
    assert split(1000_00, {"a": 1, "b": 1, "c": 1}, first="c") == {"a": 333_00, "b": 333_00, "c": 334_00}


def test_paise_only_when_the_bill_has_them():
    assert split(100_00, {"a": 1, "b": 1, "c": 1}, first="a") == {"a": 34_00, "b": 33_00, "c": 33_00}
    assert split(100_01, {"a": 1, "b": 1, "c": 1}, first="a") == {"a": 33_34, "b": 33_34, "c": 33_33}


def test_an_income_is_split_the_same_way():
    assert split(-1000_00, {"a": 1, "b": 1, "c": 1}, first="a") == {"a": -334_00, "b": -333_00, "c": -333_00}


def test_nobody():
    with pytest.raises(ValueError):
        split(100, {"a": 0})


def test_any_split_adds_up():
    rng = random.Random(1)
    for _ in range(3000):
        weights = {n: Fraction(rng.randint(0, 900), rng.randint(1, 7)) for n in range(rng.randint(1, 9))}
        if not any(weights.values()):
            continue
        amount = rng.randint(1, 5_000_000)
        parts = split(amount, weights, first=0)
        assert sum(parts.values()) == amount
        assert all(v >= 0 for v in parts.values())
        unit = 1 if amount % 100 else 100
        total = sum(weights.values())
        assert all(abs(v - amount * weights[k] / total) < unit for k, v in parts.items())


def test_payments_settle_everything():
    rng = random.Random(2)
    for _ in range(400):
        n = rng.randint(2, 9)
        balances = {i: rng.randint(-3, 3) * 100 for i in range(n - 1)}
        balances[n - 1] = -sum(balances.values())
        plan = payments(balances)
        left = dict(balances)
        for payer, to, amount in plan:
            assert amount > 0
            left[payer] += amount
            left[to] -= amount
        assert not any(left.values())
        assert len(plan) <= max(0, sum(1 for v in balances.values() if v) - 1)


def test_two_pairs_need_two_payments():
    # Largest against largest would take three.
    assert len(payments({"a": -7_00, "b": -5_00, "c": 5_00, "d": 7_00})) == 2
    assert len(payments({"a": 6_00, "b": 4_00, "c": -3_00, "d": -3_00, "e": -4_00})) == 3


def test_dust_is_left_lying():
    assert payments({"a": 99, "b": -99}) == []
    assert payments({"a": 500_40, "b": -500_00, "c": -40}) == [("b", "a", 500_00)]


def test_a_crowd_is_settled_too():
    balances = {i: (i - 15) * 100 for i in range(31)}
    assert len(payments(balances)) <= 30


def test_balances_must_cancel_out():
    with pytest.raises(ValueError):
        payments({"a": 5, "b": -4})


def test_show():
    assert show(1234567_00) == "₹12,34,567"
    assert show(-5_05) == "-₹5.05"
    assert show(1234567_00, "EUR") == "€1,234,567"
