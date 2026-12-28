from ninja.security import APIKeyCookie


class Session(APIKeyCookie):
    """Django's session. Ninja checks the CSRF token for cookies on every unsafe request."""

    param_name = "sessionid"

    def authenticate(self, request, key):
        return request.user if request.user.is_authenticated and request.user.is_active else None


session = Session()
