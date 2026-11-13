"""Outbound URL checks shared by the image resolver and the image proxy.

Both paths fetch URLs that can originate from model output or from a request,
so neither may reach localhost, a LAN address, a cloud metadata endpoint or a
non-web port. DNS is resolved here and every returned address must be public.
Redirects are validated hop by hop by the opener below.
"""

import ipaddress
import socket
import urllib.parse
import urllib.request

_ALLOWED_SCHEMES = {"http", "https"}
# Image hosts live on the web ports. Restricting the target port removes an
# easy way to probe unauthenticated services on unusual ports.
_ALLOWED_PORTS = {None, 80, 443}


def is_public_host(host: str) -> bool:
    if not host:
        return False
    try:
        addresses = socket.getaddrinfo(host, None)
    except Exception:
        return False
    for info in addresses:
        try:
            address = ipaddress.ip_address(info[4][0])
        except ValueError:
            return False
        if (
            address.is_private
            or address.is_loopback
            or address.is_link_local
            or address.is_multicast
            or address.is_reserved
            or address.is_unspecified
        ):
            return False
    return True


def is_public_url(url: str) -> bool:
    if not isinstance(url, str) or len(url) > 2048:
        return False
    try:
        parsed = urllib.parse.urlparse(url)
    except ValueError:
        return False
    if parsed.scheme not in _ALLOWED_SCHEMES:
        return False
    # Credentials in a URL can smuggle a different authority past naive parsers.
    if parsed.username or parsed.password:
        return False
    try:
        port = parsed.port
    except ValueError:
        return False
    if port not in _ALLOWED_PORTS:
        return False
    return is_public_host((parsed.hostname or "").lower())


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Validate every redirect hop, not just the first URL."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not is_public_url(newurl):
            raise ValueError("redirect target is not allowed")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_OPENER = urllib.request.build_opener(_SafeRedirectHandler)


def open_public(request: urllib.request.Request, timeout: float):
    """Open a request only after its URL and every redirect pass the guard."""
    if not is_public_url(request.full_url):
        raise ValueError("URL is not allowed")
    return _OPENER.open(request, timeout=timeout)
