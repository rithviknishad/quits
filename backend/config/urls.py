from django.conf import settings
from django.db import connection
from django.http import Http404, HttpResponse, JsonResponse
from django.urls import path, re_path

from quits.api import api


def health(request):
    """For the cluster and Gatus: the process answers and its database opens."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT 1")
    return JsonResponse({"ok": True})


def app(request, path=""):
    """Every other address is a screen of the app, which does its own routing."""
    index = settings.FRONTEND_DIR / "index.html"
    if not index.is_file() or "." in path.rsplit("/", 1)[-1]:
        raise Http404
    response = HttpResponse(index.read_bytes(), content_type="text/html; charset=utf-8")
    response["Cache-Control"] = "no-cache"
    if settings.ORIGIN.startswith("https://"):
        # Django would only add this to requests it sees as https, and the proxy's last step is plain http.
        response["Strict-Transport-Security"] = "max-age=31536000"
    # A group's link is its key, so no page of the app belongs in a search engine.
    response["X-Robots-Tag"] = "noindex, nofollow"
    return response


urlpatterns = [
    path("healthz", health),
    path("api/v1/", api.urls),
    re_path(r"^(?!api/|static/)(?P<path>.*)$", app),
]
