"""What residents may ask the user about: an opt-in list with permanent exclusions.

Pure and free of Home Assistant objects, so the server can re-check every request
against it. Nothing here ever calls a service; a resident only ever asks.
"""

from collections.abc import Iterable, Mapping
from typing import Any

from .const import REQUEST_KINDS

# Never requestable, whatever the settings say.
EXCLUDED_DOMAINS = frozenset(
    {"lock", "alarm_control_panel", "siren", "valve", "camera"}
)
EXCLUDED_COVER_CLASSES = frozenset({"garage", "gate", "door"})
# The only domains that can ever be made requestable.
REQUESTABLE_DOMAINS = frozenset(
    {"light", "switch", "climate", "cover", "media_player", "fan"}
)
# Furniture whose switch is a lamp; any other switch could be a socket for anything.
LAMP_FURNITURE = frozenset({"floor_lamp"})
# The one other furniture whose switch is known: it can only be asked to clean the air.
PURIFIER_FURNITURE = frozenset({"air_purifier"})
# Furniture whose media player is never "music": a TV plays programmes. Perception,
# growth and memories read this too, so what can be asked for is what counts.
NON_MUSIC_FURNITURE = frozenset({"tv"})
KIND_DOMAINS: dict[str, frozenset[str]] = {
    "light_up": frozenset({"light", "switch"}),
    "light_down": frozenset({"light", "switch"}),
    "heat": frozenset({"climate"}),
    "cool": frozenset({"climate", "fan"}),
    "sunlight": frozenset({"cover"}),
    "music": frozenset({"media_player"}),
    "ventilate": frozenset({"cover", "fan", "switch"}),
}


def parse_key(key: Any) -> tuple[str, str] | None:
    """Split an object key into (type, id) for the three supported types."""
    if not isinstance(key, str):
        return None
    target_type, _, target_id = key.partition(":")
    if target_type in ("furniture", "opening", "light", "shade") and target_id:
        return target_type, target_id
    return None


def domain_requestable(domain: str, device_class: str | None = None) -> bool:
    """Whether entities of this domain (and cover class) may ever be requestable."""
    if domain in EXCLUDED_DOMAINS or domain not in REQUESTABLE_DOMAINS:
        return False
    if domain != "cover" or device_class is None:
        return True
    # A class that is not a name could be any of the excluded ones.
    return isinstance(device_class, str) and device_class not in EXCLUDED_COVER_CLASSES


def eligible_kinds(
    key: str,
    domain: str,
    device_class: str | None = None,
    object_kind: str | None = None,
) -> tuple[str, ...]:
    """The request kinds an object bound to this entity could ever be asked about."""
    parsed = parse_key(key)
    if parsed is None or not domain_requestable(domain, device_class):
        return ()
    target_type = parsed[0]
    purifier = target_type == "furniture" and object_kind in PURIFIER_FURNITURE
    if domain == "switch" and not (
        target_type == "light"
        or purifier
        or (target_type == "furniture" and object_kind in LAMP_FURNITURE)
    ):
        return ()
    if domain == "cover" and target_type == "opening" and object_kind != "window":
        return ()
    # A shade layer is a cover; the sheer lets the light in either way.
    if target_type == "shade" and (domain != "cover" or key.endswith(":sheer")):
        return ()
    if domain == "light" and target_type == "opening":
        return ()
    if target_type == "opening" and domain != "cover":
        return ()
    if target_type == "light" and domain not in ("light", "switch"):
        return ()
    return tuple(
        kind
        for kind in REQUEST_KINDS
        if domain in KIND_DOMAINS[kind]
        # A purifier's switch turns on a purifier, never a light.
        and not (domain == "switch" and purifier and kind != "ventilate")
        and not (domain == "switch" and not purifier and kind == "ventilate")
        # Only a window that says it is one: not a curtain, blind or unknown cover.
        and not (
            kind == "ventilate"
            and domain == "cover"
            and not (target_type == "opening" and device_class == "window")
        )
        and not (
            kind == "music"
            and target_type == "furniture"
            and object_kind in NON_MUSIC_FURNITURE
        )
    )


def allowed(
    key: str,
    kind: str,
    requestable: Mapping[str, Iterable[str]],
    domain: str,
    device_class: str | None = None,
    object_kind: str | None = None,
) -> bool:
    """Whether the user opted this object in for this kind, and the policy permits it."""
    return kind in requestable.get(key, ()) and kind in eligible_kinds(
        key, domain, device_class, object_kind
    )


def clean_requestable(raw: Any) -> dict[str, list[str]]:
    """Keep only well-formed saved opt-ins (the server re-checks domains on use)."""
    if not isinstance(raw, dict):
        return {}
    result: dict[str, list[str]] = {}
    for key, kinds in raw.items():
        if parse_key(key) is None or not isinstance(kinds, (list, tuple)):
            continue
        clean = [kind for kind in REQUEST_KINDS if kind in kinds]
        if clean:
            result[key] = clean
    return result
