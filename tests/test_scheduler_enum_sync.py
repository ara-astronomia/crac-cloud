"""The frontend copies the scheduler protobuf enums by hand in
scheduler-plan.js. These tests fail when crac-protobuf renumbers an enum
and the copy is not updated."""
import re
from pathlib import Path

from crac_protobuf.scheduler_pb2 import Command, Wait

PLAN_JS = Path(__file__).parent.parent / "crac_cloud" / "static" / "js" / "scheduler-plan.js"


def _js_keys(block_name):
    source = PLAN_JS.read_text()
    match = re.search(rf"const {block_name} = \{{(.*?)\}};", source, re.S)
    assert match, f"{block_name} not found in scheduler-plan.js"
    return set(re.findall(r"(\w+):", match.group(1)))


def js_command_keys():
    keys = _js_keys("commands")
    for role in _js_keys("roles"):
        keys.add(f"INDIGO_{role.upper()}_CONNECT")
        keys.add(f"INDIGO_{role.upper()}_DISCONNECT")
    return keys


def proto_names(enum):
    return {name for name in enum.keys() if name != "UNSPECIFIED"}


def test_command_actions_match_the_proto_enum():
    assert js_command_keys() == proto_names(Command.Action)


def test_wait_conditions_match_the_proto_enum():
    assert _js_keys("conditions") == proto_names(Wait.Condition)
