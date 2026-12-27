from __future__ import annotations

from dataclasses import asdict, dataclass, field
from enum import StrEnum
from pathlib import Path
from typing import Any


class JobState(StrEnum):
    QUEUED = "QUEUED"
    CONVERTING = "CONVERTING"
    VALIDATING = "VALIDATING"
    READY_TO_TRANSMIT = "READY_TO_TRANSMIT"
    TRANSMITTING = "TRANSMITTING"
    SUCCESS = "SUCCESS"
    FAILED = "FAILED"
    STALLED = "STALLED"


class SubmitMode(StrEnum):
    VALIDATE_ONLY = "VALIDATE_ONLY"
    TRANSMIT = "TRANSMIT"


class DeviceType(StrEnum):
    ECO_DTG_1000 = "ECO_DTG_1000"
    ITR_100L = "ITR_100L"
    GNC_2000 = "GNC_2000"


@dataclass(frozen=True, slots=True)
class JobRequest:
    job_id: str
    dtr_file_name: str
    etas_user: str
    etas_password: str
    device_type: DeviceType = DeviceType.ECO_DTG_1000
    mode: SubmitMode = SubmitMode.VALIDATE_ONLY
    original_file_name: str = ""


@dataclass(frozen=True, slots=True)
class OutputFile:
    name: str
    source_path: str
    staged_path: str
    size: int


@dataclass(slots=True)
class ValidationSummary:
    total: int = 0
    transferable: int = 0
    rejected: int = 0
    raw_status: str = ""


@dataclass(slots=True)
class TransmissionSummary:
    total: int = 0
    succeeded: int = 0
    failed: int = 0
    raw_status: str = ""
    result_url: str = ""
    result_form_json: str = ""


@dataclass(slots=True)
class JobRecord:
    job_id: str
    dtr_file_name: str
    mode: SubmitMode
    device_type: DeviceType = DeviceType.ECO_DTG_1000
    state: JobState = JobState.QUEUED
    created_at: str = ""
    updated_at: str = ""
    error_code: str = ""
    error_message: str = ""
    outputs: list[OutputFile] = field(default_factory=list)
    validation: ValidationSummary = field(default_factory=ValidationSummary)
    transmission: TransmissionSummary = field(default_factory=TransmissionSummary)

    def to_dict(self) -> dict[str, Any]:
        result = asdict(self)
        result["mode"] = self.mode.value
        result["device_type"] = self.device_type.value
        result["state"] = self.state.value
        return result

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "JobRecord":
        return cls(
            job_id=data["job_id"],
            dtr_file_name=data["dtr_file_name"],
            mode=SubmitMode(data["mode"]),
            device_type=DeviceType(data.get("device_type", "ECO_DTG_1000")),
            state=JobState(data["state"]),
            created_at=data.get("created_at", ""),
            updated_at=data.get("updated_at", ""),
            error_code=data.get("error_code", ""),
            error_message=data.get("error_message", ""),
            outputs=[OutputFile(**item) for item in data.get("outputs", [])],
            validation=ValidationSummary(**data.get("validation", {})),
            transmission=TransmissionSummary(**data.get("transmission", {})),
        )


@dataclass(frozen=True, slots=True)
class ConversionResult:
    source: Path
    files: tuple[OutputFile, ...]


@dataclass(frozen=True, slots=True)
class UploadResult:
    validation: ValidationSummary
    transmitted: bool
    transmission: TransmissionSummary | None = None
