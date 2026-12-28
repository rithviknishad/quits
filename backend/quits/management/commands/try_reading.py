import json
import sys

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from quits import photos
from quits.decide import adds_up, needs_second_look
from quits.readers import ReadError, get_reader


class Command(BaseCommand):
    help = "Read a photo from standard input with the real models and print what they saw. Saves nothing, costs a little."

    def add_arguments(self, parser):
        parser.add_argument("--second", action="store_true", help="Ask the stronger model")
        parser.add_argument("--people", default="Asha,Dev,Meera")

    def handle(self, second, people, **_):
        reader = get_reader()
        if not reader:
            raise CommandError("No reader is set up: ANTHROPIC_API_KEY is missing.")
        try:
            jpeg, _taken = photos.clean(sys.stdin.buffer.read())
            result = reader.read([jpeg], people.split(","), second=second)
        except (photos.BadPhoto, ReadError) as e:
            raise CommandError(str(e)) from e
        bill = result.value
        self.stdout.write(json.dumps(bill.model_dump(by_alias=True), indent=1, ensure_ascii=False))
        verdict = "adds up" if adds_up(bill) else "does NOT add up"
        more = (
            ", would look again with " + settings.SECOND_MODEL
            if needs_second_look(bill) and not second
            else ""
        )
        self.stdout.write(f"{result.model}: {verdict}{more}. {result.seconds:.1f} s, ${result.cost_usd:.4f}")
