"""What every other test leans on: the same ids and the same moment in every run."""

import re
from pathlib import Path
from uuid import uuid4

from homeassistant.util import dt as dt_util

import custom_components.homelife

from .conftest import ID_MODULES, START, START_SPREAD


async def test_ids_and_time_are_fixed_before_the_entry_is_set_up(entry, request):
    seed = request.config.getoption("--seed", 0)
    now = dt_util.utcnow()
    assert now == START if not seed else START <= now < START + START_SPREAD
    assert ID_MODULES and all(module.uuid4 is not uuid4 for module in ID_MODULES)


def test_the_product_draws_nothing_the_tests_do_not_fix():
    """Only ``from uuid import uuid4`` is replaced: any other way in would stay random."""
    other = re.compile(
        r"^\s*(import (uuid|random|secrets)\b|from (random|secrets) import\b"
        r"|from uuid import (?!uuid4$))",
        re.MULTILINE,
    )
    root = Path(custom_components.homelife.__file__).parent
    assert not [p.name for p in root.rglob("*.py") if other.search(p.read_text())]
