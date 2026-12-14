"""Tests for added resident daily routines."""

from custom_components.homelife.apartment import Apartment, ResidentMember
from custom_components.homelife.routine import STEP, advance_needs, choose_activity


def test_routine_needs_and_offline_progress():
    """Offline progress matches regular updates and survives storage."""
    online = ResidentMember("a", "A", "cat", "home", needs_updated_at=0)
    offline = ResidentMember("b", "B", "cat", "home", needs_updated_at=0)
    hour = lambda timestamp: int(timestamp // 3600) % 24
    for now in range(STEP, 86401, STEP):
        advance_needs(online, now, hour)
    advance_needs(offline, 86400, hour)
    assert (online.energy, online.hunger, online.fun) == (
        offline.energy,
        offline.hunger,
        offline.fun,
    )
    assert (offline.energy, offline.hunger, offline.fun) != (80, 80, 80)
    apartment = Apartment.starter()
    apartment.residents[offline.id] = offline
    restored = Apartment.restore(apartment.dump()).residents[offline.id]
    assert restored == offline


def test_routine_priorities_and_legacy_defaults():
    """Time and each low need influence decisions; old saves get defaults."""
    assert choose_activity(60, 80, 80, 23) == "sleep"
    assert choose_activity(20, 10, 10, 12) == "sleep"
    assert choose_activity(80, 20, 80, 12) == "cook"
    assert choose_activity(80, 80, 20, 12) == "play"
    data = Apartment.starter().dump()
    data["residents"] = [{"id": "a", "name": "A", "kind": "cat", "room_id": "home"}]
    resident = Apartment.restore(data).residents["a"]
    assert (resident.energy, resident.hunger, resident.fun) == (80, 80, 80)
    assert resident.needs_updated_at is None
