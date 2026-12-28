"""What a reader returns. Only files in this folder may name an AI vendor."""

from dataclasses import dataclass
from typing import Literal, Protocol

from pydantic import BaseModel, ConfigDict, Field


class Item(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    name: str = Field(description="As printed, but readable: Btr Naan is Butter naan.")
    qty: int = Field(default=1, description="How many portions. 1 when it isn't printed.")
    rate: str = Field(default="", description="The price of one, exactly as printed. Empty when it isn't.")
    amount: str = Field(description="The line's total, digit for digit, without a currency sign.")
    for_: Literal["one", "all"] = Field(
        default="all",
        alias="for",
        description="one: a portion is one person's own, like a thali, a meal, a coffee, an alcoholic drink or a "
        "ticket. all: it's for the table or the group, like curries, breads, rice, starters, snacks, water, a "
        "room, a cab or groceries.",
    )
    who: list[str] = Field(
        default_factory=list, description="Only if the picture or the words clearly say whose it is."
    )


class Charge(BaseModel):
    name: str
    amount: str = Field(description="As printed. A discount has a minus sign.")
    on: list[str] = Field(
        default_factory=list,
        description="Names of the items it applies to, when that isn't all of them, like VAT on liquor.",
    )


class Bill(BaseModel):
    kind: Literal["bill", "payment", "sentence", "none"] = Field(
        default="bill",
        description="payment: a screenshot or slip of a payment. none: there is nothing to pay in it.",
    )
    title: str = Field(default="", description="What it was, in one to three words: the place or the thing.")
    total: str = Field(
        default="", description="The final amount paid, digit for digit. Empty if not visible."
    )
    payer: str = Field(default="", description="Who paid, only if the picture or the words say so.")
    who: list[str] = Field(
        default_factory=list, description="For something without lines: who shares it, only if it says so."
    )
    items: list[Item] = Field(default_factory=list)
    charges: list[Charge] = Field(default_factory=list)
    unsure: bool = Field(
        default=False, description="True if any digit is blurred, cut off or could be another one."
    )


class Correction(BaseModel):
    """What somebody's sentence changes about a split."""

    class Row(BaseModel):
        i: int = Field(description="The number of the line.")
        who: list[str] = Field(description="Everybody who shares that line now.")

    items: list[Row] = Field(default_factory=list, description="Only the lines whose people change.")
    payer: str = Field(default="", description="Only if they say who paid.")
    say: str = Field(description="One short sentence on what changed, or one short question if it's unclear.")


@dataclass
class Result:
    value: Bill | Correction
    model: str
    cost_usd: float = 0.0
    seconds: float = 0.0


class ReadError(Exception):
    """It couldn't be read now. The message is shown to the user."""


class Reader(Protocol):
    def read(self, photos: list[bytes], people: list[str], *, second: bool = False) -> Result: ...
    def understand(self, text: str, people: list[str], me: str) -> Result: ...
    def correct(self, split: dict, text: str, me: str) -> Result: ...
