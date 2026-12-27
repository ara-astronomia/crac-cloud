import inspect
from unittest.mock import MagicMock, Mock, patch

import grpc
import pytest
from fastapi import HTTPException

import crac_cloud.routers.scheduler_router as scheduler_router
from crac_cloud.grpc_cloud.scheduler_cloud import SchedulerUnavailable


def container_with(error=None, payload=None):
    container = Mock()
    if error is not None:
        container.scheduler_client.call.side_effect = error
    else:
        container.scheduler_client.call.return_value = payload or {"state": "IDLE"}
    return container


class FakeRpcError(grpc.RpcError):
    def __init__(self, code, details="details"):
        super().__init__()
        self._code = code
        self._details = details

    def code(self):
        return self._code

    def details(self):
        return self._details


def rpc_error(code, details="details"):
    return FakeRpcError(code, details)


class TestRoutesAreSync:
    @pytest.mark.parametrize("endpoint", [
        scheduler_router.current, scheduler_router.validate, scheduler_router.start,
        scheduler_router.control, scheduler_router.devices, scheduler_router.save_devices,
    ])
    def test_route_is_not_a_coroutine(self, endpoint):
        """Runs in FastAPI's threadpool, so a slow gRPC call cannot block the event loop."""
        assert not inspect.iscoroutinefunction(endpoint)


class TestDelegation:
    def test_current_delegates_to_the_client(self):
        container = container_with(payload={"state": "RUNNING"})
        assert scheduler_router.current(container) == {"state": "RUNNING"}
        container.scheduler_client.call.assert_called_once_with("Current", {})

    def test_validate_passes_the_plan_through(self):
        container = container_with(payload={"valid": True})
        plan = {"name": "Night", "steps": []}
        assert scheduler_router.validate(plan, container) == {"valid": True}
        container.scheduler_client.call.assert_called_once_with("Validate", plan)


class TestErrorMapping:
    def test_invalid_payload_is_422(self):
        with pytest.raises(HTTPException) as exc:
            scheduler_router.validate({}, container_with(error=ValueError("bad")))
        assert exc.value.status_code == 422

    def test_missing_contract_is_503(self):
        with pytest.raises(HTTPException) as exc:
            scheduler_router.current(container_with(error=SchedulerUnavailable()))
        assert exc.value.status_code == 503

    def test_invalid_plan_is_422(self):
        with pytest.raises(HTTPException) as exc:
            scheduler_router.start({}, container_with(
                error=rpc_error(grpc.StatusCode.INVALID_ARGUMENT)))
        assert exc.value.status_code == 422
        assert exc.value.detail == "details"

    @pytest.mark.parametrize("code", [
        grpc.StatusCode.FAILED_PRECONDITION,
        grpc.StatusCode.ALREADY_EXISTS,
    ])
    def test_rejected_commands_are_409(self, code):
        with pytest.raises(HTTPException) as exc:
            scheduler_router.start({}, container_with(error=rpc_error(code)))
        assert exc.value.status_code == 409
        assert exc.value.detail == "details"

    def test_slow_current_is_504(self):
        error = rpc_error(grpc.StatusCode.DEADLINE_EXCEEDED)
        with pytest.raises(HTTPException) as exc:
            scheduler_router.current(container_with(error=error))
        assert exc.value.status_code == 504

    def test_slow_command_is_not_504(self):
        error = rpc_error(grpc.StatusCode.DEADLINE_EXCEEDED)
        with pytest.raises(HTTPException) as exc:
            scheduler_router.start({}, container_with(error=error))
        assert exc.value.status_code == 503

    def test_unreachable_server_is_503(self):
        error = rpc_error(grpc.StatusCode.UNAVAILABLE)
        with pytest.raises(HTTPException) as exc:
            scheduler_router.devices(container_with(error=error))
        assert exc.value.status_code == 503
