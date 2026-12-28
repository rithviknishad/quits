from django.core.management.base import BaseCommand, CommandError

from quits.models import SignInLink, User


class Command(BaseCommand):
    help = "Create the first person and print a one-time link that signs them in."

    def add_arguments(self, parser):
        parser.add_argument("handle")
        parser.add_argument("--name", default="")

    def handle(self, handle, name, **_):
        if User.objects.filter(handle=handle.lower()).exists():
            raise CommandError(f"{handle} already exists. Use: manage.py sign_in_link {handle}")
        user = User.objects.create_user(name or handle, handle, is_admin=True)
        self.stdout.write(SignInLink.make(user))
