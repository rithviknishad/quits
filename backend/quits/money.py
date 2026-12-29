"""Every sum in the app. Pure functions on whole paise: no database, no AI, no floating point."""

from collections.abc import Hashable, Mapping, Sequence
from fractions import Fraction

DUST = 1_00  # less than a rupee isn't a debt: it's rounding that nobody will ever pay
EXACT_UP_TO = 15  # people with a balance; beyond this the search for the fewest payments gets slow


def split(amount: int, weights: Mapping[Hashable, Fraction | int], first: Hashable = None) -> dict:
    """Divide an amount by weight. The parts always add up to it.

    Parts are whole rupees unless the amount itself has paise. What is left over goes to the largest
    remainders, and on a tie to `first`: whoever paid.
    """
    who = [k for k, w in weights.items() if w > 0]
    if not who:
        raise ValueError("Nobody to split between.")
    sign, amount = (-1 if amount < 0 else 1), abs(amount)
    unit = 1 if amount % 100 else 100
    units, total = amount // unit, sum(Fraction(weights[k]) for k in who)
    exact = {k: units * Fraction(weights[k]) / total for k in who}
    parts = {k: int(x) for k, x in exact.items()}
    left = units - sum(parts.values())
    order = sorted(who, key=lambda k: (-(exact[k] - parts[k]), k != first, who.index(k)))
    for k in order[:left]:
        parts[k] += 1
    return {k: sign * unit * n for k, n in parts.items()}


def payments(balances: Mapping[Hashable, int]) -> list[tuple[Hashable, Hashable, int]]:
    """The fewest payments that settle everything but dust, as (from, to, amount).

    Settling a group of n people takes at most n-1 payments. Cutting it into as many parts as possible that
    each add up to zero saves one payment per part, so the search is for the best cut.
    """
    open_ = [(k, v) for k, v in balances.items() if v]
    if sum(v for _, v in open_):
        raise ValueError("The balances don't add up to zero.")
    parts = _zero_parts(open_) if len(open_) <= EXACT_UP_TO else [open_]
    out = []
    for part in parts:
        left = dict(part)
        while any(left.values()):
            debtor = min(left, key=left.get)
            creditor = max(left, key=left.get)
            paid = min(-left[debtor], left[creditor])
            left[debtor] += paid
            left[creditor] -= paid
            out.append((debtor, creditor, paid))
    return sorted((p for p in out if p[2] >= DUST), key=lambda p: -p[2])


def owed(balance: int) -> int:
    """A balance as people see it: dust counts as quits."""
    return balance if abs(balance) >= DUST else 0


def _zero_parts(people: Sequence[tuple[Hashable, int]]) -> list[list[tuple[Hashable, int]]]:
    """The most zero-sum parts, by going over all subsets once."""
    n = len(people)
    if n < 4:  # fewer can't hold two parts
        return [list(people)] if people else []
    size = 1 << n
    sums, best, last = [0] * size, [0] * size, [0] * size
    for mask in range(1, size):
        low = mask & -mask
        sums[mask] = sums[mask ^ low] + people[low.bit_length() - 1][1]
        top, rest = -1, mask
        while rest:
            bit = rest & -rest
            rest ^= bit
            if best[mask ^ bit] > top:
                top, last[mask] = best[mask ^ bit], bit
        best[mask] = top + (sums[mask] == 0)
    parts, current, mask = [], [], size - 1
    while mask:
        if sums[mask] == 0 and current:
            parts.append(current)
            current = []
        current.append(people[last[mask].bit_length() - 1])
        mask ^= last[mask]
    return [*parts, current]


def show(paise: int, currency: str = "INR") -> str:
    """₹12,34,567.50, the way a bill in that currency writes it."""
    sign, (whole, cents) = "-" if paise < 0 else "", divmod(abs(paise), 100)
    text = _indian(whole) if currency == "INR" else f"{whole:,}"
    symbol = {"INR": "₹", "EUR": "€", "USD": "$", "GBP": "£"}.get(currency, currency + " ")
    return f"{sign}{symbol}{text}" + (f".{cents:02d}" if cents else "")


def _indian(value: int) -> str:
    s = str(value)
    head, tail = s[:-3], s[-3:]
    groups = []
    while head:
        groups.insert(0, head[-2:])
        head = head[:-2]
    return ",".join([*groups, tail])
