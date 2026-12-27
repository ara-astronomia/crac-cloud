"""The frontend copies the device action enums by hand in scheduler-plan.js.
These tests fail when crac-protobuf renames an enum value and the copy is
not updated."""
import re
from pathlib import Path

from crac_protobuf import button_pb2, cover_mirror_pb2, curtains_pb2, roof_pb2, telescope_pb2
from crac_protobuf.scheduler_pb2 import IndigoAgentCommand, Wait

PLAN_JS = Path(__file__).parent.parent / "crac_cloud" / "static" / "js" / "scheduler-plan.js"

TARGET_ENUMS = {
    "telescope": telescope_pb2.TelescopeAction,
    "roof": roof_pb2.RoofAction,
    "curtains": curtains_pb2.CurtainsAction,
    "cover_mirror": cover_mirror_pb2.CoverMirrorAction,
}


def _source():
    return PLAN_JS.read_text()


def _block(name):
    match = re.search(rf"const {name} = \{{(.*?)\n    \}};", _source(), re.S)
    assert match, f"{name} not found in scheduler-plan.js"
    return match.group(1)


def _keys(block):
    return set(re.findall(r"(\w+):", block))


def test_target_actions_exist_in_the_proto_enums():
    for target, enum in TARGET_ENUMS.items():
        match = re.search(rf"{target}: \{{(.*?)\}},", _block("targets"), re.S)
        assert match, f"{target} not found in the targets table"
        names = _keys(match.group(1))
        assert names, f"{target} has no actions"
        unknown = names - set(enum.keys())
        assert not unknown, f"{target}: actions missing from the proto enum: {unknown}"


def test_button_types_and_actions_exist_in_the_proto_enums():
    unknown = _keys(_block("buttons")) - set(button_pb2.ButtonType.keys())
    assert not unknown, f"button types missing from the proto enum: {unknown}"
    match = re.search(r"\[\['(\w+)','(\w+)'\],\['(\w+)','(\w+)'\]\]", _source())
    assert match, "button action pairs not found in scheduler-plan.js"
    actions = {match.group(1), match.group(3)}
    unknown = actions - set(button_pb2.ButtonAction.keys())
    assert not unknown, f"button actions missing from the proto enum: {unknown}"


def test_indigo_agent_devices_cover_the_proto_enum():
    devices = set(re.findall(r":\s*'([^']*)'", _block("roleDevices")))
    expected = set(IndigoAgentCommand.Device.keys()) - {"INDIGO_AGENT_DEVICE_UNSPECIFIED"}
    assert devices == expected


def test_wait_conditions_match_the_proto_enum():
    assert _keys(_block("conditions")) == set(Wait.Condition.keys()) - {"UNSPECIFIED"}
