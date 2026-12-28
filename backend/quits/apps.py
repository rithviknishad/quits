from django.apps import AppConfig


class QuitsConfig(AppConfig):
    name = "quits"

    def ready(self):
        from . import photos  # noqa: F401 - registers the clean-up of deleted photos
