"""Everybody becomes a profile, and every group gets its admin.

Somebody who has joined is one profile in all their groups. A name nobody has claimed gets a profile of its own:
whether the Asha here is the Asha there is for people to say, not for a migration to guess.
"""

import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


def fill(apps, schema_editor):
    User, Profile = apps.get_model("quits", "User"), apps.get_model("quits", "Profile")
    Group, Member = apps.get_model("quits", "Group"), apps.get_model("quits", "Member")
    for user in User.objects.all():
        profile = Profile.objects.create(user=user, name=user.name)
        Member.objects.filter(user=user).update(profile=profile)
    for member in Member.objects.filter(profile=None):
        Member.objects.filter(pk=member.pk).update(profile=Profile.objects.create(name=member.name))
    for group in Group.objects.all():
        here = Member.objects.filter(group=group, left_at=None).exclude(user=None).order_by("created_at", "position")
        # Whoever started it, or else whoever has been in it longest.
        first = here.filter(user=group.created_by_id).first() or here.first()
        if first:
            Member.objects.filter(pk=first.pk).update(role="admin")


class Migration(migrations.Migration):
    dependencies = [("quits", "0001_initial")]

    operations = [
        migrations.CreateModel(
            name="Profile",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("name", models.CharField(max_length=40)),
                ("upi", models.CharField(blank=True, default="", max_length=120)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "user",
                    models.OneToOneField(
                        null=True,
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="profile",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
        ),
        migrations.AddField("group", "deleted_at", models.DateTimeField(null=True)),
        migrations.AddField("group", "deleted_by", models.CharField(blank=True, default="", max_length=40)),
        migrations.AddField(
            "knock",
            "wants",
            models.ForeignKey(
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="+",
                to=settings.AUTH_USER_MODEL,
            ),
        ),
        migrations.AddField("member", "aliases", models.JSONField(default=list)),
        migrations.AddField("member", "archived_at", models.DateTimeField(null=True)),
        migrations.AddField(
            "member",
            "role",
            models.CharField(
                choices=[("member", "member"), ("admin", "admin")], default="member", max_length=10
            ),
        ),
        migrations.AddField("member", "weight", models.DecimalField(decimal_places=2, default=1, max_digits=4)),
        migrations.AddField(
            "member",
            "profile",
            models.ForeignKey(
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="members",
                to="quits.profile",
            ),
        ),
        migrations.RunPython(fill, migrations.RunPython.noop),
        migrations.AlterField(
            "member",
            "profile",
            models.ForeignKey(
                on_delete=django.db.models.deletion.PROTECT, related_name="members", to="quits.profile"
            ),
        ),
    ]
