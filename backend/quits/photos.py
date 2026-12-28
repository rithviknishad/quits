"""Photos as they are kept: upright, at most 2000 px, JPEG, with location and other metadata removed."""

import hashlib
import io
import threading
from datetime import datetime, timedelta, timezone

import pillow_heif
from django.conf import settings
from django.db.models.signals import post_delete
from django.dispatch import receiver
from PIL import ExifTags, Image, ImageOps, UnidentifiedImageError

from .models import Photo

pillow_heif.register_heif_opener()
MAX_EDGE = 2000
MAX_PIXELS = 50_000_000  # the largest a phone makes
_one_at_a_time = threading.Lock()  # so memory is bounded by one open photo, not by how many people upload


class BadPhoto(Exception):
    pass


def clean(data: bytes) -> tuple[bytes, datetime | None]:
    """The photo to keep, and when it was taken if it says so."""
    if len(data) > settings.MAX_PHOTO_BYTES:
        raise BadPhoto("That photo is too large.")
    try:
        with _one_at_a_time, Image.open(io.BytesIO(data)) as image:
            if image.width * image.height > MAX_PIXELS:
                raise BadPhoto("That photo is too large.")
            taken = _taken_at(image)
            # Shrink before anything makes a copy: 48 megapixels take 144 MB each time.
            image.draft("RGB", (MAX_EDGE, MAX_EDGE))  # lets a JPEG be decoded at a fraction of its size
            image.thumbnail((MAX_EDGE, MAX_EDGE), Image.Resampling.LANCZOS)
            image = ImageOps.exif_transpose(image).convert("RGB")
            out = io.BytesIO()
            image.save(out, "JPEG", quality=88, optimize=True)
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError, Image.DecompressionBombError) as e:
        raise BadPhoto("That file isn't a photo I can open.") from e
    return out.getvalue(), taken


def _taken_at(image) -> datetime | None:
    exif = image.getexif().get_ifd(ExifTags.IFD.Exif)
    text, offset = exif.get(ExifTags.Base.DateTimeOriginal), exif.get(ExifTags.Base.OffsetTimeOriginal)
    if not isinstance(text, str) or not isinstance(offset, str):
        return None  # without a zone the time can't be placed
    try:
        sign = -1 if offset.startswith("-") else 1
        hours, minutes = offset.lstrip("+-").split(":")
        tz = timezone(sign * timedelta(hours=int(hours), minutes=int(minutes)))
        return datetime.strptime(text, "%Y:%m:%d %H:%M:%S").replace(tzinfo=tz)
    except ValueError:
        return None


def store(scan, position: int, jpeg: bytes) -> Photo:
    photo = Photo(scan=scan, position=position, sha256=hashlib.sha256(jpeg).hexdigest())
    if not photo.path.exists():
        photo.path.parent.mkdir(parents=True, exist_ok=True)
        part = photo.path.with_suffix(f".{photo.pk}.part")
        part.write_bytes(jpeg)
        part.rename(photo.path)
    photo.save()
    return photo


@receiver(post_delete, sender=Photo)
def _remove_file(instance: Photo, **_):
    if not Photo.objects.filter(sha256=instance.sha256).exists():
        instance.path.unlink(missing_ok=True)
