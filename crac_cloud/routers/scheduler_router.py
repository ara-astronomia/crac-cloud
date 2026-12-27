"""Forward scheduler requests to the authoritative server."""

import grpc
from fastapi import APIRouter, Depends, HTTPException

from crac_cloud.grpc_cloud.scheduler_cloud import SchedulerUnavailable
from crac_cloud.grpc_service import get_grpc_container

router = APIRouter(prefix="/scheduler", tags=["Scheduler"])


def _call(container, method, data):
    try:
        return container.scheduler_client.call(method, data)
    except ValueError as exc:
        raise HTTPException(422, "Formato sequenza non valido") from exc
    except SchedulerUnavailable as exc:
        raise HTTPException(503, "Contratto Scheduler non installato") from exc
    except grpc.RpcError as exc:
        if exc.code() == grpc.StatusCode.DEADLINE_EXCEEDED and method == "Current":
            raise HTTPException(504, "Risposta dello Scheduler in ritardo. Stato della sequenza da verificare.") from exc
        if exc.code() == grpc.StatusCode.INVALID_ARGUMENT:
            raise HTTPException(422, exc.details() or "Richiesta non valida")
        if exc.code() in (grpc.StatusCode.FAILED_PRECONDITION,
                          grpc.StatusCode.ALREADY_EXISTS):
            raise HTTPException(409, exc.details() or "Richiesta rifiutata dal server") from exc
        raise HTTPException(503, "Scheduler non raggiungibile. Verifica lo stato.") from exc


@router.get("/current")
def current(container=Depends(get_grpc_container)):
    return _call(container, "Current", {})


@router.post("/validate")
def validate(plan: dict, container=Depends(get_grpc_container)):
    return _call(container, "Validate", plan)


@router.post("/start")
def start(request: dict, container=Depends(get_grpc_container)):
    return _call(container, "Start", request)


@router.post("/control")
def control(request: dict, container=Depends(get_grpc_container)):
    return _call(container, "Control", request)


@router.get("/devices")
def devices(container=Depends(get_grpc_container)):
    return _call(container, "GetDevices", {})


@router.post("/devices")
def save_devices(selection: dict, container=Depends(get_grpc_container)):
    return _call(container, "SaveDevices", selection)
