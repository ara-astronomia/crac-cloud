from unittest.mock import MagicMock

import pytest

from crac_cloud.grpc_cloud.rpc import COMMAND_TIMEOUT, FAST_READ_TIMEOUT
from crac_cloud.grpc_cloud.scheduler_cloud import SchedulerClient, SchedulerUnavailable
from crac_protobuf import scheduler_pb2 as pb


def make_client():
    client = SchedulerClient(host="localhost", port=50051)
    client.stub = MagicMock()
    return client


class TestStubIsBuiltOnce:
    def test_stub_exists_after_construction(self):
        client = SchedulerClient(host="localhost", port=50051)
        assert client.stub is not None

    def test_call_uses_the_shared_stub(self):
        client = make_client()
        client.stub.Validate.return_value = pb.Validation(valid=True)
        client.call("Validate", {"name": "Night", "steps": []})
        client.stub.Validate.assert_called_once()


class TestTimeouts:
    def test_current_uses_the_fast_read_timeout(self):
        client = make_client()
        client.stub.Current.return_value = pb.Run()
        client.call("Current", {})
        assert client.stub.Current.call_args.kwargs["timeout"] == FAST_READ_TIMEOUT

    @pytest.mark.parametrize("operation,payload", [
        ("Validate", {"name": "Night", "steps": []}),
        ("Start", {"plan": {"name": "Night", "steps": []}, "request_id": "abc"}),
        ("Control", {"run_id": "abc", "action": "PAUSE"}),
        ("GetDevices", {}),
        ("SaveDevices", {"names": {}, "revision": "r"}),
    ])
    def test_commands_use_the_command_timeout(self, operation, payload):
        client = make_client()
        getattr(client.stub, operation).return_value = (
            pb.DeviceCatalog() if operation in ("GetDevices", "SaveDevices")
            else pb.Validation() if operation == "Validate" else pb.Run())
        client.call(operation, payload)
        assert getattr(client.stub, operation).call_args.kwargs["timeout"] == COMMAND_TIMEOUT


class TestRequestBuilding:
    def test_validate_builds_a_plan_message(self):
        client = make_client()
        client.stub.Validate.return_value = pb.Validation()
        client.call("Validate", {"name": "Night", "steps": []})
        request = client.stub.Validate.call_args.args[0]
        assert isinstance(request, pb.Plan)
        assert request.name == "Night"

    def test_control_accepts_the_enum_name(self):
        client = make_client()
        client.stub.Control.return_value = pb.Run()
        client.call("Control", {"run_id": "abc", "action": "STOP"})
        request = client.stub.Control.call_args.args[0]
        assert request.action == pb.ControlRequest.STOP

    def test_invalid_payload_is_a_value_error(self):
        client = make_client()
        with pytest.raises(ValueError):
            client.call("Validate", {"steps": "not-a-list"})

    def test_unknown_operation_is_a_value_error(self):
        client = make_client()
        with pytest.raises(ValueError):
            client.call("NoSuchRpc", {})


class TestUnavailableContract:
    def test_import_error_is_reraised_as_unavailable(self):
        client = make_client()
        client._import_error = ImportError("no scheduler module")
        with pytest.raises(SchedulerUnavailable):
            client.call("Current", {})

    def test_version_error_is_reraised_as_unavailable(self):
        from google.protobuf.runtime_version import VersionError
        client = make_client()
        client._import_error = VersionError("gencode 6.31.1, runtime older")
        with pytest.raises(SchedulerUnavailable):
            client.call("Current", {})

    def test_response_is_a_dict_with_proto_field_names(self):
        client = make_client()
        client.stub.Current.return_value = pb.Run(run_id="abc", step_number=3)
        result = client.call("Current", {})
        assert result["run_id"] == "abc"
        assert result["step_number"] == 3


class TestContractImportErrorClassification:
    """Version-skew errors must degrade to SchedulerUnavailable, not crash
    the app at import time."""

    def test_import_error_is_recognized(self):
        from crac_cloud.grpc_cloud.scheduler_cloud import _is_contract_import_error
        assert _is_contract_import_error(ImportError("missing"))

    def test_grpcio_runtime_error_is_recognized(self):
        from crac_cloud.grpc_cloud.scheduler_cloud import _is_contract_import_error
        assert _is_contract_import_error(RuntimeError("grpcio>=1.80.0 required"))

    def test_protobuf_version_error_is_recognized(self):
        from google.protobuf.runtime_version import VersionError
        from crac_cloud.grpc_cloud.scheduler_cloud import _is_contract_import_error
        assert _is_contract_import_error(VersionError("runtime too old"))

    def test_unrelated_errors_are_not_recognized(self):
        from crac_cloud.grpc_cloud.scheduler_cloud import _is_contract_import_error
        assert not _is_contract_import_error(ValueError("boom"))
        assert not _is_contract_import_error(KeyError("boom"))
