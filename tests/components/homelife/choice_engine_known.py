"""What ``main`` already gets wrong in the homes of ``choice_engine`` (CHOICE-02).

Measured on c129632, with limits tightened in CHOICE-02-A to D and CHOICE-04.
An unlisted case is faultless. Lower or remove limits. One is raised only when the cause
of every new fault is known and harmless and the sum of that fault falls.

CHOICE-04 measured the table anew: short sleeps fell from 98 to 6 in all and wakings in
another room from 156 to 149. Five cases have one more of the latter (or of a sleeper
moved) than before, each somebody hungry or in dry or hot air at another time of the day.

CHOICE-05 measured it again: wakings in another room fell from 149 to 141, and short
sleeps rose from 6 to 9. Each of the six new ones is a cat got up by the heat, cold or
dry air, or by a friend at play. Over five energies to begin with the means are 160 and
153 wakings, 7.0 and 8.8 short sleeps. The one late read is a nap that the heat ends
within the tick; ``main`` has it too from two of those five energies.
"""

# case -> {fault: value}. "night_asleep" is the least percent allowed, the rest the most.
KNOWN = {
    "dry/living/utility/solo/day": {"woken_away": 1},
    "dry/living/utility/solo/night": {"woken_away": 2},
    "dry/living/utility/pets/day": {"woken_away": 3},
    "dry/living/utility/pets/night": {"woken_away": 2},
    "dry/living/utility/many/day": {"woken_away": 5},
    "dry/living/utility/many/night": {"woken_away": 8},
    "dry/turning/utility/solo/day": {"woken_away": 1},
    "dry/turning/utility/solo/night": {"woken_away": 1},
    "dry/turning/utility/pets/day": {"woken_away": 2},
    "dry/turning/utility/pets/night": {"woken_away": 1},
    "dry/turning/utility/many/day": {"woken_away": 3},
    "dry/turning/utility/many/night": {"moved_sleeper": 1, "woken_away": 5},
    "dry/turning/bedroom/solo/day": {"woken_away": 1},
    "dry/turning/bedroom/solo/night": {"woken_away": 2},
    "dry/turning/bedroom/pets/day": {"woken_away": 1},
    "dry/turning/bedroom/pets/night": {"woken_away": 2},
    "dry/turning/bedroom/many/day": {"woken_away": 3},
    "dry/turning/bedroom/many/night": {"woken_away": 7},
    "humid/living/utility/solo/night": {"woken_away": 2},
    "humid/living/utility/pets/night": {"woken_away": 2},
    "humid/living/utility/many/day": {"woken_away": 1},
    "humid/living/utility/many/night": {"woken_away": 8},
    "humid/turning/utility/solo/night": {"woken_away": 1},
    "humid/turning/utility/pets/day": {"woken_away": 1},
    "humid/turning/utility/pets/night": {"woken_away": 1},
    "humid/turning/utility/many/night": {"woken_away": 5},
    "humid/turning/bedroom/solo/night": {"woken_away": 2},
    "humid/turning/bedroom/pets/night": {"woken_away": 2},
    "humid/turning/bedroom/many/night": {"woken_away": 6},
    "hot/all/utility/many/night": {"short_sleep": 2},
    "hot/all/bedroom/many/night": {"short_sleep": 2},
    "hot/living/utility/solo/night": {"woken_away": 2},
    "hot/living/utility/pets/night": {"woken_away": 2},
    "hot/living/utility/many/day": {"woken_away": 1},
    "hot/living/utility/many/night": {"woken_away": 7},
    "hot/turning/utility/solo/night": {"woken_away": 1},
    "hot/turning/utility/pets/night": {"woken_away": 1},
    "hot/turning/utility/many/night": {"woken_away": 4},
    "hot/turning/bedroom/solo/day": {"woken_away": 1},
    "hot/turning/bedroom/solo/night": {"woken_away": 2},
    "hot/turning/bedroom/pets/day": {"woken_away": 4},
    "hot/turning/bedroom/pets/night": {"woken_away": 2},
    "hot/turning/bedroom/many/day": {"woken_away": 1},
    "hot/turning/bedroom/many/night": {"woken_away": 6},
    "cold/all/bedroom/solo/night": {"night_asleep": 39},
    "cold/all/bedroom/pets/night": {"night_asleep": 39},
    "cold/all/bedroom/many/night": {"night_asleep": 39},
    "cold/living/utility/solo/night": {"woken_away": 2},
    "cold/living/utility/pets/night": {"woken_away": 2},
    "cold/living/utility/many/night": {"woken_away": 4, "short_sleep": 1},
    "cold/turning/utility/solo/night": {"woken_away": 1},
    "cold/turning/utility/pets/day": {"woken_away": 1},
    "cold/turning/utility/pets/night": {"woken_away": 1},
    "cold/turning/utility/many/night": {"woken_away": 2, "short_sleep": 1},
    "cold/turning/bedroom/solo/day": {"woken_away": 1},
    "cold/turning/bedroom/solo/night": {"woken_away": 1},
    "cold/turning/bedroom/pets/day": {"woken_away": 1},
    "cold/turning/bedroom/pets/night": {"woken_away": 2},
    "cold/turning/bedroom/many/day": {"woken_away": 1},
    "cold/turning/bedroom/many/night": {"woken_away": 5},
    "cold/living/utility/many/day": {"woken_away": 2},
    "dry/all/bedroom/many/day": {"short_sleep": 1},
    "dry/all/utility/pets/day": {"short_sleep": 1},
    "hot/all/bedroom/pets/night": {"short_sleep": 1},
    "hot/all/utility/many/day": {"late_read": 1},
}
