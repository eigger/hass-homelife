"""Shared furniture, seats and the steps of scheduled activities."""

from .. import birthday, christmas, comforts, kimjang, pyeongsang, yutnori
from ..routine import connected

# Shared leisure: first tick in the 53-tick cycle and how many ticks it lasts.
SHARED_WINDOWS = {
    "dining_table": (0, 3),
    "tea_table": (13, 3),
    "board_game": (26, 4),  # the last one puts the game away
    "game_console": (39, 3),
    "photo_booth": (8, 3),
    "home_theater": (46, 4),  # the last one is the applause at the end
    "dartboard": (3, 3),
    "karaoke": (17, 4),
    "puzzle_table": (30, 4),
    "floor_table": (50, 3),
}
# What each of two people does tick by tick. "win" stands for the result, which alternates.
SHARED_STEPS = {
    "photo_booth": (
        ("booth_pose", "booth_pose"),
        ("booth_heart", "booth_heart"),
        # One holds the strip of pictures, the other looks at it.
        ("booth_print", "booth_look"),
    ),
    "dartboard": (
        ("dart_throw", "dart_watch"),
        ("dart_watch", "dart_throw"),
        ("win", "win"),
    ),
    "karaoke": (
        ("karaoke_sing", "karaoke_clap"),
        ("karaoke_clap", "karaoke_sing"),
        ("karaoke_duet", "karaoke_duet"),
        ("karaoke_bow", "karaoke_bow"),
    ),
    "puzzle_table": (
        ("puzzle_sort", "puzzle_sort"),
        ("puzzle_place", "puzzle_find"),
        ("puzzle_find", "puzzle_place"),
        ("puzzle_done", "puzzle_done"),
    ),
}
# The same without company.
SOLO_STEPS = {
    "photo_booth": ("booth_pose", "booth_heart", "booth_print"),
    "dartboard": ("dart_throw", "dart_throw", "dart_bull"),
    "karaoke": ("karaoke_sing", "karaoke_sing", "karaoke_sing", "karaoke_bow"),
    "puzzle_table": ("puzzle_sort", "puzzle_place", "puzzle_place", "puzzle_done"),
}
# What one person can also enjoy without company.
SOLO_SHARED = ("game_console", "home_theater", "floor_table", *SOLO_STEPS)
# A meal cooked on a portable burner at the floor table: what two people do, then what one
# does alone. Stew and pork take turns by the cycle, so the dish stays the same when
# somebody joins or leaves in between.
FLOOR_MEALS = (
    (
        (("stew_cook", "stew_wait"), ("stew_eat", "stew_eat")),
        ("stew_cook", "stew_eat"),
    ),
    (
        (("pork_grill", "pork_wait"), ("pork_feed", "pork_taste")),
        ("pork_grill", "pork_eat"),
    ),
)
FLOOR_TIDY = ("floor_clear", "floor_wipe")
MEAL_TABLES = frozenset({"dining_table", "floor_table"})
# What is watched from the seats of the room instead of having its own.
SCREEN_KINDS = ("game_console", "home_theater")


def leisure(
    home,
    slot,
    candidates,
    views,
):
    """Replace only idle plans, once both people's higher priorities are known."""
    cycle, tick = divmod(slot, 53)
    kind = next(
        (
            k
            for k, (start, ticks) in SHARED_WINDOWS.items()
            if start <= tick < start + ticks
        ),
        None,
    )
    if not kind or not candidates:
        return
    phase = tick - SHARED_WINDOWS[kind][0]
    for room in {v["current_room_id"] for _, v in candidates}:
        items = [i for i in home.furniture.values() if i.room_id == room]
        if kind in MEAL_TABLES and {i.kind for i in items} >= MEAL_TABLES:
            # The dining table comes right after the floor table. Nobody eats twice in a
            # row: they take turns, two cycles each so that both dishes are cooked.
            floor_turn = (cycle - (kind == "dining_table")) // 2 % 2 == 0
            if floor_turn != (kind == "floor_table"):
                continue
        people = [(m, v) for m, v in candidates if v["current_room_id"] == room]
        pair = next(
            (
                [a, b]
                for n, a in enumerate(people)
                for b in people[n + 1 :]
                if connected(a[0], b[0])
            ),
            None,
        )
        if not pair and kind not in SOLO_SHARED:
            continue
        players = pair or people[:1]
        # Their ordinary seats can be reused. A sofa without a seat index is
        # occupied in full (nap). Keep all other plans, including TV viewers.
        ids = {m.id for m, _ in players}
        busy = {
            (v["furniture_id"], v["seat_index"]) for v in views if v["id"] not in ids
        }

        def free(item, seat=None, busy=busy):
            return (item.id, None) not in busy and (item.id, seat) not in busy

        tv = None
        if kind in SCREEN_KINDS:
            station = next((i for i in items if i.kind == kind and free(i)), None)
            watching = {v["tv_id"] for v in views if v["id"] not in ids}
            # A home theater is its own screen.
            tv = (
                station
                if kind == "home_theater"
                else next(
                    (
                        i
                        for i in items
                        if i.kind == "tv" and i.id not in watching and free(i)
                    ),
                    None,
                )
            )
            places = [
                (i, seat)
                for chair in ("sofa", "armchair", "chair")
                for i in items
                if i.kind == chair
                for seat in ((0, 1) if chair == "sofa" else (None,))
                if free(i, seat)
            ]
            if not station or not tv or not places:
                continue
            if len(places) == 1 and len(players) == 2:
                # If the only chair already has a sitter, let that person play.
                players = [
                    next(
                        (p for p in players if p[1]["furniture_id"] == places[0][0].id),
                        players[0],
                    )
                ]
                if any(
                    v["tv_id"] == tv.id and v["id"] != players[0][0].id for v in views
                ):
                    continue
        else:
            station = next(
                (i for i in items if i.kind == kind and free(i, 0) and free(i, 1)), None
            )
            if not station:
                continue
            places = [(station, 0), (station, 1)]

        _play(players, places, kind, phase, cycle, station, tv)


def _play(players, places, kind, phase, cycle, station, tv):
    for n, (member, view) in enumerate(players):
        item, seat = places[n]
        if kind == "dining_table":
            activity, step = "snack", "meal"
        elif kind == "tea_table":
            activity, step = ("drink", "tea") if phase < 2 else ("sit", "clear")
        elif kind == "floor_table":
            # Only the tick at the food feeds them.
            activity = ("play", "snack", "sit")[phase]
            together, alone = FLOOR_MEALS[cycle % 2]
            if phase == 2:
                step = FLOOR_TIDY[n]
            elif len(players) == 2:
                step = together[phase][n]
            else:
                step = alone[phase]
        elif kind in SHARED_STEPS:
            activity = "play"
            if len(players) == 1:
                step = SOLO_STEPS[kind][phase]
            else:
                step = SHARED_STEPS[kind][phase][n]
                if step == "win" and cycle % 2 != n:
                    step = "lose"
        elif kind == "home_theater":
            activity = "play"
            if phase == 0:
                # Popcorn is shared within reach, on the same sofa.
                together = len(players) == 2 and places[0][0].id == places[1][0].id
                step = ("popcorn_share", "popcorn_take")[n] if together else "popcorn"
            elif phase == 2:
                # A comedy and a scary film take turns.
                step = "movie_laugh" if cycle % 2 else "movie_scare"
            else:
                step = "movie" if phase == 1 else "movie_clap"
        elif phase == 3:
            activity, step = "sit", "clear"
        else:
            activity = "play"
            if phase == 2:
                step = "win" if cycle % 2 == n else "lose"
            elif tv:
                step = "console"
            else:
                step = "move" if phase == n else "think"
        view.update(
            activity=activity,
            shared_step=step,
            shared_id=station.id,
            shared_peer_id=players[1 - n][0].id if len(players) == 2 else None,
            furniture_id=item.id,
            furniture_kind=item.kind,
            seat_index=seat,
            x=item.x,
            y=item.y,
            tv_id=tv.id if tv else None,
        )
        # A voluntary meal/game must not trigger the continuation
        # thresholds for an urgent hunger/fun recovery on the next read.
        member.planned_activity = {
            "snack": "shared_meal",
            "play": "shared_game",
        }.get(activity, activity)


def event_pair(home, slot, event, run, people, views, party=None, come=None):
    """Show this tick of ``event`` for the two who can take part; return the run or None.

    ``people`` are free for it and ``run`` is the one under way. A later step needs the
    same two at the same mat; the first one takes the first pair by room and ID. For what
    one may do alone, too, ``party`` holds who may take part and whether they may come to
    a room from elsewhere. ``come`` says whether two may come to a prop that was laid
    out for them: nobody chose its room, so they are not expected to be there already.
    """
    phase = event.phase_of(slot)
    if phase is None:
        return None
    if run:
        mat = home.furniture.get(run["mat"]) or home.props.get(run["mat"])
        pairs = [[p for who in run["pair"] for p in people if p[0].id == who]]
        mats = [mat] if mat else []
    elif party:
        pairs, _ = party
        mats = home.floor_items()
    else:
        pairs = [
            [a, b]
            for n, a in enumerate(people)
            for b in people[n + 1 :]
            if connected(a[0], b[0])
        ]
        mats = home.floor_items()
    mats = sorted((i for i in mats if i.kind == event.MAT), key=lambda item: item.id)
    size = len(run["pair"]) if run else 2
    if party and not run:
        found = next(
            (
                (item, pair)
                for pair in pairs
                # A table in the room of whose birthday it is goes first.
                for item in sorted(
                    mats, key=lambda i: i.room_id != pair[0][1]["current_room_id"]
                )
                if party[1](item.room_id, pair)
                or all(view["current_room_id"] == item.room_id for _, view in pair)
            ),
            None,
        )
    else:
        found = next(
            (
                (item, pair)
                # Those who are there already go before those who have to come.
                for coming in (False, True)
                for item in mats
                for pair in pairs
                if len(pair) == size
                and (
                    come is not None
                    and item.id in home.props
                    and come(item.room_id, pair)
                    if coming
                    else all(
                        view["current_room_id"] == item.room_id for _, view in pair
                    )
                )
            ),
            None,
        )
    if not found:
        return None
    mat, pair = found
    if event is yutnori:
        steps = yutnori.steps_at(slot)
    elif len(pair) == 1:
        steps = (event.ALONE[phase],)
    else:
        steps = event.STEPS[phase]
    cast = []
    for n, (member, view) in enumerate(pair):
        item, seat, step = mat, n, steps[n]
        if step == "kimjang_store":
            taken = {v["furniture_id"] for v in views if v["id"] != member.id}
            fridge = next(
                (
                    i
                    for i in sorted(home.furniture.values(), key=lambda i: i.id)
                    if i.kind == kimjang.KIMCHI_FRIDGE
                    and i.room_id == mat.room_id
                    and i.id not in taken
                ),
                None,
            )
            if fridge:
                item, seat = fridge, None
            else:
                step = "kimjang_tidy"
        restful = step in pyeongsang.RESTFUL or step in comforts.RESTFUL
        meal = step in birthday.MEALS
        view.update(
            activity="rest" if restful else "snack" if meal else "play",
            shared_step=step,
            shared_id=mat.id,
            shared_peer_id=pair[1 - n][0].id if len(pair) == 2 else None,
            current_room_id=mat.room_id,
            furniture_id=item.id,
            furniture_kind=item.kind,
            seat_index=seat,
            opening_id=None,
            x=item.x,
            y=item.y,
            tv_id=None,
        )
        if event is birthday.DOL:
            view["dol_pick"] = birthday.pick_of(pair[0][0].id)
        if event is christmas.GIFTS:
            view["present"] = christmas.present_for(member.id)
        cast.append(
            {
                key: view.get(key)
                for key in (
                    "id",
                    "activity",
                    "furniture_id",
                    "seat_index",
                    "x",
                    "y",
                    "present",
                )
            }
            | {"step": step}
        )
        member.planned_activity = (
            "rest" if restful else "shared_meal" if meal else "shared_game"
        )
    return {
        "mat": mat.id,
        "pair": tuple(member.id for member, _ in pair),
        "slot": slot,
        "phase": phase,
        # What each tick showed, for the scene of the memory book.
        "trail": [
            tick for tick in (run or {}).get("trail", ()) if tick["phase"] < phase
        ]
        + [{"phase": phase, "cast": cast}],
    }
