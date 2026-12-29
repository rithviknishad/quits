import json
import sys

from django.core.management.base import BaseCommand, CommandError

from quits import settleup
from quits.models import User


class Command(BaseCommand):
    help = "Bring groups over from Settle Up. Reads the dump on standard input. Safe to run again."

    def add_arguments(self, parser):
        parser.add_argument("--owner", required=True)

    def handle(self, owner, **_):
        user = User.objects.filter(handle=owner.lower()).first()
        if not user:
            raise CommandError(f"There's no {owner} yet. Create them first.")
        try:
            doc = json.load(sys.stdin)
        except ValueError as e:
            raise CommandError("Nothing readable came from Settle Up.") from e
        failed = 0
        for r in settleup.bring(doc, user):
            if r.problem:
                failed += 1
                self.stdout.write(f"NOT brought over: {r.name}. {r.problem}")
            elif r.note:
                self.stdout.write(f"{r.name}: {r.note}")
            else:
                self.stdout.write(f"{r.name}: {r.new} new, {r.changed} changed, {r.same} already here")
        if failed:
            raise CommandError(f"{failed} group(s) didn't match, and nothing of them was kept.")
