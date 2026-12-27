"""Scheduler RPC adapter, compatible with installations predating Scheduler."""

import grpc
from google.protobuf.json_format import MessageToDict, ParseDict, ParseError

from .rpc import COMMAND_TIMEOUT, FAST_READ_TIMEOUT


class SchedulerUnavailable(Exception):
    pass


class SchedulerClient:
    def __init__(self, host, port):
        self.channel = grpc.insecure_channel(f"{host}:{port}")
        # Import and stub are built once here; the import error is re-raised
        # in call() so a missing contract never prevents the app from starting
        # (the container singleton is instantiated at import time).
        self._import_error = None
        try:
            from crac_protobuf import scheduler_pb2 as pb, scheduler_pb2_grpc
        except ImportError as exc:
            self._import_error = exc
            self.pb = None
            self.stub = None
        else:
            self.pb = pb
            self.stub = scheduler_pb2_grpc.SchedulerStub(self.channel)

    def call(self, operation, data):
        if self._import_error is not None:
            raise SchedulerUnavailable from self._import_error
        pb = self.pb
        if operation in ("GetDevices", "SaveDevices") and not hasattr(pb, "DeviceSelection"):
            raise SchedulerUnavailable
        requests = {"Validate": pb.Plan, "Current": pb.CurrentRequest,
                    "Start": pb.StartRequest, "Control": pb.ControlRequest}
        try:
            if operation == "GetDevices":
                requests[operation] = pb.CurrentRequest
            elif operation == "SaveDevices":
                requests[operation] = pb.DeviceSelection
            request = ParseDict(data, requests[operation]())
        except (ParseError, TypeError, ValueError, KeyError) as exc:
            raise ValueError("Invalid scheduler request") from exc
        timeout = FAST_READ_TIMEOUT if operation == "Current" else COMMAND_TIMEOUT
        return MessageToDict(getattr(self.stub, operation)(request, timeout=timeout),
                             preserving_proto_field_name=True)
