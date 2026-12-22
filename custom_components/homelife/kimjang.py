"""Kimjang (O-12): two friends make the winter's kimchi once a year, then eat it.

The steps follow from the plan slot. A run lives only while Home Assistant runs and is
given up when either friend has something more pressing; the next cycle tries again.
What is saved is one pantry row, written when the last step is planned. It counts the
portions left and stays at zero, so it also says that this year's kimchi is made.
"""

MAT = "kimjang_mat"
KIMCHI_FRIDGE = "kimchi_fridge"
KINDS = (MAT, KIMCHI_FRIDGE)

# First tick in the 53-tick cycle of shared leisure; no other shared window uses these.
START = 21
# What each of the two does tick by tick.
STEPS = (
    ("kimjang_salt", "kimjang_season"),
    ("kimjang_rub", "kimjang_rub"),
    ("kimjang_feed", "kimjang_taste"),
    ("kimjang_pack", "kimjang_pack"),
    # The first one carries the tub to a kimchi refrigerator of the same room.
    ("kimjang_store", "kimjang_tidy"),
)
LAST = len(STEPS) - 1
HOURS = range(9, 20)
PORTIONS = 30
# What goes well into the seasoning; tomatoes do not.
SEASONING = ("sprouts", "herbs")


def year_of(local, southern=False):
    """The year whose kimjang may be held at this local time, or None out of season."""
    months = (5, 6) if southern else (11, 12)
    return local.year if local.month in months else None


def phase_of(slot):
    """Which step this tick is, or None."""
    phase = slot % 53 - START
    return phase if 0 <= phase <= LAST else None


def _row(home):
    return next((r for r in home.pantry.values() if r["result"] == "kimchi"), None)


def made(home, year):
    """Whether the kimchi of this year is done, eaten or not."""
    row = _row(home)
    return row is not None and row["year"] == year


def portions(home):
    row = _row(home)
    return row["left"] if row else 0


def store(home, year, makers, now, crop=None):
    """Put the new kimchi away in place of last year's; ``crop`` is used up."""
    old = _row(home)
    if old:
        del home.pantry[old["id"]]
    if crop:
        home.pantry.pop(crop["id"], None)
    key = f"kimjang:{year}"
    row = home.pantry[key] = {
        "id": key,
        "result": "kimchi",
        "year": year,
        "created_at": now,
        "left": PORTIONS,
        "makers": [{"id": who.id, "name": who.name} for who in makers],
        **{k: crop[k] if crop else None for k in ("crop", "grower", "grower_name")},
    }
    return row


def take(home):
    """One portion for a meal, or None. ``first`` marks the first taste."""
    row = _row(home)
    if not row or not row["left"]:
        return None
    first = row["left"] == PORTIONS
    row["left"] -= 1
    return {"makers": [dict(who) for who in row["makers"]], "first": first}


def _text(value):
    return isinstance(value, str) and 0 < len(value) <= 256


def clean(raw):
    """A saved kimchi row with every field checked, or None."""
    year, left, at = raw.get("year"), raw.get("left"), raw.get("created_at")
    makers = raw.get("makers")
    if (
        type(year) is not int
        or raw.get("id") != f"kimjang:{year}"
        or type(left) is not int
        or not 0 <= left <= PORTIONS
        or type(at) not in (int, float)
        or not 0 <= at < 1e12
        or not isinstance(makers, list)
        or len(makers) != 2
        or not all(
            isinstance(who, dict) and _text(who.get("id")) and _text(who.get("name"))
            for who in makers
        )
    ):
        return None
    source = {k: raw.get(k) for k in ("crop", "grower", "grower_name")}
    if source["crop"] not in SEASONING or not all(map(_text, source.values())):
        source = dict.fromkeys(source)
    return {
        "id": raw["id"],
        "result": "kimchi",
        "year": year,
        "created_at": at,
        "left": left,
        "makers": [{"id": who["id"], "name": who["name"]} for who in makers],
        **source,
    }


def restore(home, raw):
    """Keep the newest valid kimchi of a saved pantry."""
    rows = [
        row
        for key, value in raw.items()
        if isinstance(value, dict)
        and value.get("result") == "kimchi"
        and key == value.get("id")
        and (row := clean(value))
    ]
    if rows:
        row = max(rows, key=lambda row: row["created_at"])
        home.pantry[row["id"]] = row
