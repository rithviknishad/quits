"""How often a door may be knocked on. Counted in this process, which is the only one."""

from ninja.throttling import SimpleRateThrottle


class PerAddress(SimpleRateThrottle):
    """For doors without a sign-in. Cloudflare says who is asking; anything else is inside the house."""

    def get_cache_key(self, request):
        address = request.headers.get("CF-Connecting-IP") or request.META.get("REMOTE_ADDR", "")
        return f"door-{request.resolver_match.view_name}-{self.rate}-{address}"


class PerPerson(SimpleRateThrottle):
    def get_cache_key(self, request):
        return f"person-{request.resolver_match.view_name}-{self.rate}-{request.user.pk}"


def per_address(rate: str) -> list:
    return [PerAddress(rate)]


def per_person(rate: str) -> list:
    return [PerPerson(rate)]
