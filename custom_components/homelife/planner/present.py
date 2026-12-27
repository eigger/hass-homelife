"""What one resident's decision looks like to a screen. It decides and records nothing."""

from typing import Any

from .. import creativity, feelings

COMPUTER_MODES = {
    "calm": ("type", "video", "game"),
    "playful": ("game", "video", "type"),
    "social": ("video", "game", "type"),
}


def _computer_mode(member, slot: int) -> str:
    """Typing, gaming or watching video: stable for a few minutes, never random."""
    order = COMPUTER_MODES.get(member.personality, COMPUTER_MODES["calm"])
    return order[(slot // 8) % len(order)]


def view(
    home,
    member,
    now: float,
    *,
    slot: int,
    current_room_id: str,
    activity: str,
    x,
    y,
    furniture_id,
    furniture_kind,
    opening_id,
    seat_index,
    borrowed: bool,
    meal_kind,
    dish,
    kimchi,
    coffee_stage,
    mirror_step,
    wash_step,
    shower_step,
    toilet_step,
    pet_bed_step,
    calendar_step,
    cat_tree_step,
    cat_prop_step,
    care_step,
    exercise_step,
    household_step,
    household_source_id,
    ball_role,
    comfort,
    coping,
    tv_id,
    daily_talk,
) -> dict[str, Any]:
    """The resident as planned, with what was decided for this tick."""
    return {
        **home._member_view(member),
        **({"borrowed_book": True} if borrowed else {}),
        "current_room_id": current_room_id,
        "activity": activity,
        "x": x,
        "y": y,
        "furniture_id": furniture_id,
        "furniture_kind": furniture_kind,
        "opening_id": opening_id,
        "seat_index": seat_index,
        "meal_kind": meal_kind,
        **({"dish": dict(dish)} if dish else {}),
        **({"kimchi": True} if kimchi else {}),
        "computer_mode": _computer_mode(member, slot)
        if activity == "computer"
        else None,
        "coffee_stage": coffee_stage,
        "mirror_step": mirror_step,
        "wash_step": wash_step,
        "shower_step": shower_step,
        "toilet_step": toilet_step,
        "pet_bed_step": pet_bed_step,
        "calendar_step": calendar_step,
        "cat_tree_step": cat_tree_step,
        "cat_prop_step": cat_prop_step,
        "pet_care_step": care_step,
        "exercise_step": exercise_step,
        "household_step": household_step,
        "household_source_id": household_source_id,
        "ball_step": ball_role[1] if ball_role else None,
        "ball_partner_id": ball_role[2] if ball_role else None,
        "comfort": comfort,
        "coping": coping,
        "adaptation": feelings.adaptation_summary(member),
        "social_peer_id": None,
        "tv_id": tv_id,
        "player": home._player_snapshot(
            member.player_last_at,
            member.player_reaction,
            member.player_reaction_until,
            now,
        ),
        "daily_talk": daily_talk,
        "daily_story": home._daily_story(member, now) if daily_talk else None,
        "memory_recall": home._recall_memory(member) if daily_talk else None,
        "needs": home._needs_view(member),
    }


def music(member, recital) -> dict[str, Any]:
    """What somebody at an instrument is playing."""
    return {
        "step": "recital" if recital else "practice",
        "level": creativity.level(member),
        **({key: recital[key] for key in ("kind", "topic", "seed")} if recital else {}),
    }
