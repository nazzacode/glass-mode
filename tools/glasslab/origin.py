"""what the add button may ask for: a public https origin and nothing else (no path, query, port, login, address). The
browser side sends only this; the helper checks it again because it is the one that opens a page and starts programs."""
import ipaddress, re, socket

HOST = re.compile(r"(?=.{4,253}\Z)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?=[a-z0-9-]*[a-z])[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])\Z")
PRIVATE = re.compile(r"\.(local|localhost|localdomain|internal|intranet|lan|home|corp|private|test|example|invalid|onion|arpa)\Z|\.ts\.net\Z")


LOCKED = re.compile(r"\A(addons|accounts|support|discovery\.addons|content\.cdn)\.(mozilla\.org|firefox\.com|mozilla\.net)\Z")   # Firefox lets no extension touch these


def host_of(origin):
    """"https://www.example.com" → "www.example.com"; anything else → None"""
    if not isinstance(origin, str) or not origin.startswith("https://"):
        return None
    host = origin[len("https://"):]
    return host if HOST.match(host) and not PRIVATE.search("." + host) and not LOCKED.search(host) else None


def site_of(host):
    """the name a style is kept under: www. is the same site"""
    return host.removeprefix("www.")


def public(host, resolve=socket.getaddrinfo):
    """does every address of this host lie on the public internet? (a public name can point into the home network)"""
    try:
        return all(ipaddress.ip_address(a[4][0].split("%")[0]).is_global for a in resolve(host, 443, type=socket.SOCK_STREAM))
    except (OSError, ValueError):
        return False
