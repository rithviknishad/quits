from django.core.management.base import BaseCommand, CommandError

from quits.models import SignInLink, User


class Command(BaseCommand):
    help = "Print a one-time link that signs somebody in, for a lost phone."

    def add_arguments(self, parser):
        parser.add_argument("handle")

    def handle(self, handle, **_):
        user = User.objects.filter(handle=handle.lower()).first()
        if not user:
            raise CommandError(f"There's no {handle}.")
        self.stdout.write(SignInLink.make(user))
