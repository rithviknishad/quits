from django.http import Http404
from ninja import NinjaAPI

from .. import ledger, photos, scans
from .account import router as account
from .groups import router as groups

api = NinjaAPI(title="Quits", version="1", urls_namespace="v1", description="Split expenses with friends.")
api.add_router("", account)
api.add_router("", groups)


@api.exception_handler(ledger.Stale)
@api.exception_handler(scans.NotNow)
def _not_now(request, e):
    return api.create_response(request, {"detail": str(e)}, status=409)


@api.exception_handler(ledger.Wrong)
@api.exception_handler(photos.BadPhoto)
def _wrong(request, e):
    return api.create_response(request, {"detail": str(e)}, status=422)


@api.exception_handler(Http404)
def _missing(request, e):
    return api.create_response(request, {"detail": "That isn't here any more."}, status=404)
