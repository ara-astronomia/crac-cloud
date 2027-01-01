import logging

import pytest
from unittest.mock import MagicMock, patch
from crac_cloud.grpc_cloud.telescope_cloud import TelescopeClient
from crac_cloud.grpc_cloud.rpc import FAST_READ_TIMEOUT
from crac_cloud.state import GLOBAL_CLIENT_STATE
from crac_protobuf import telescope_pb2, button_pb2
from tests.conftest import FakeRpcError


@pytest.fixture(scope="module")
def client():
    return TelescopeClient(host="localhost", port=50051)


def _first_enum_value(enum_type):
    descriptor = enum_type.DESCRIPTOR
    entry = next(iter(descriptor.values_by_number.items()))
    return entry[0], entry[1].name


def _make_response(n_buttons: int):
    status_val, status_name = _first_enum_value(telescope_pb2.TelescopeStatus)
    speed_val, speed_name = _first_enum_value(telescope_pb2.TelescopeSpeed)
    pier_val, pier_name = _first_enum_value(telescope_pb2.PierSide)
    label_val, label_name = _first_enum_value(button_pb2.ButtonLabel)

    mock = MagicMock()
    mock.status = status_val
    mock.speed = speed_val
    mock.pier_side = pier_val
    mock.eq_coords.ra = 10.0
    mock.eq_coords.dec = 20.0
    mock.aa_coords.alt = 45.0
    mock.aa_coords.az = 180.0

    buttons = []
    for _ in range(n_buttons):
        btn = MagicMock()
        btn.label = label_val
        btn.metadata = "btn_meta"
        btn.is_disabled = False
        btn.is_visible = True
        buttons.append(btn)
    mock.buttons_gui = buttons

    return mock, status_name, speed_name, pier_name, label_name


class TestParseTelescopeResponse:
    def test_basic_fields_are_parsed(self, client):
        mock_response, status_name, speed_name, pier_name, label_name = _make_response(1)
        result = client._parse_response(mock_response)

        assert result["status"] == status_name
        assert result["speed"] == speed_name
        assert result["pier_side"] == pier_name
        assert result["eq_coords"] == {"ra": 10.0, "dec": 20.0}
        assert result["aa_coords"] == {"alt": 45.0, "az": 180.0}
        assert len(result["buttons_gui"]) == 1
        assert result["gui"]["label"] == label_name

    def test_no_buttons_gui_returns_fallback(self, client):
        mock_response, *_ = _make_response(0)
        result = client._parse_response(mock_response)

        assert result["buttons_gui"] == []
        assert result["gui"] == {"label": "LABEL_ERROR", "is_disabled": True}


class TestGetStatusTimeout:
    def test_uses_short_timeout_for_a_fast_read(self, client):
        mock_response, *_ = _make_response(0)
        captured = {}

        def fake_set_action(request, **kwargs):
            captured.update(kwargs)
            return mock_response

        with patch.object(client.stub, "SetAction", side_effect=fake_set_action):
            client.get_status()

        assert captured["timeout"] == FAST_READ_TIMEOUT

    def test_get_autolight_status_uses_short_timeout_too(self, client):
        captured = {}

        def fake_set_action(request, **kwargs):
            captured.update(kwargs)
            return MagicMock()

        with patch.object(client.stub, "SetAction", side_effect=fake_set_action):
            client.get_autolight_status()

        assert captured["timeout"] == FAST_READ_TIMEOUT


class TestGrpcFailuresReturn200WithError:
    """Backend communication errors come back as a payload with an 'error' key, not as an exception."""

    def test_set_action_returns_error_instead_of_raising(self, client):
        with patch.object(client.stub, "SetAction", side_effect=FakeRpcError("boom")):
            result = client.set_action(telescope_pb2.PARK_POSITION)

        assert result == {"error": "boom"}

    def test_connect_returns_error_instead_of_raising(self, client):
        with patch.object(client.stub, "SetAction", side_effect=FakeRpcError("boom")):
            result = client.connect()

        assert result == {"error": "boom"}


class TestGetAutolightStatus:
    """The poll must survive a response without the autolight field."""

    def test_real_response_without_autolight_field_returns_unknown_without_error_log(self, client, caplog):
        response = telescope_pb2.TelescopeResponse()
        with patch.object(client.stub, "SetAction", return_value=response):
            with caplog.at_level(logging.DEBUG, logger="crac_cloud.grpc_cloud.telescope_cloud"):
                result = client.get_autolight_status()

        assert result == {"key": "KEY_AUTOLIGHT", "status": "UNKNOWN"}
        assert [r for r in caplog.records if r.levelno >= logging.ERROR] == []

    def test_request_still_carries_the_global_flag(self, client):
        captured = {}

        def fake_set_action(request, **kwargs):
            captured["autolight"] = request.autolight
            return telescope_pb2.TelescopeResponse()

        GLOBAL_CLIENT_STATE.autolight_status = True
        try:
            with patch.object(client.stub, "SetAction", side_effect=fake_set_action):
                client.get_autolight_status()
        finally:
            GLOBAL_CLIENT_STATE.autolight_status = False

        assert captured["autolight"] is True

    def test_rpc_failure_returns_unknown_and_logs_the_error(self, client, caplog):
        with patch.object(client.stub, "SetAction", side_effect=FakeRpcError("boom")):
            with caplog.at_level(logging.ERROR, logger="crac_cloud.grpc_cloud.telescope_cloud"):
                result = client.get_autolight_status()

        assert result == {"key": "KEY_AUTOLIGHT", "status": "UNKNOWN"}
        assert any(r.levelno >= logging.ERROR for r in caplog.records)
