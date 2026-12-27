from __future__ import annotations

import json
import threading
import time
from datetime import UTC, datetime
from pathlib import Path

from .models import JobRecord, JobState
from .paths import validate_job_id


def utc_now() -> str:
    return datetime.now(UTC).isoformat()


class JobStore:
    def __init__(self, jobs_dir: Path) -> None:
        self.jobs_dir = jobs_dir
        self.jobs_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        # The form is a short-lived bridge to the polling server, not part of job history.
        self._forms: dict[str, tuple[float, str]] = {}

    def _path(self, job_id: str) -> Path:
        return self.jobs_dir / f"{validate_job_id(job_id)}.json"

    def create(self, record: JobRecord) -> tuple[JobRecord, bool]:
        with self._lock:
            target = self._path(record.job_id)
            if target.exists():
                return self.get(record.job_id), False
            now = utc_now()
            record.created_at = now
            record.updated_at = now
            self._write(record)
            return record, True

    def get(self, job_id: str) -> JobRecord:
        with self._lock:
            with self._path(job_id).open("r", encoding="utf-8") as job_file:
                record = JobRecord.from_dict(json.load(job_file))
            self._expire_forms()
            record.transmission.result_form_json = self._forms.get(job_id, (0, ""))[1]
            return record

    def exists(self, job_id: str) -> bool:
        return self._path(job_id).exists()

    def save(self, record: JobRecord) -> JobRecord:
        with self._lock:
            record.updated_at = utc_now()
            self._write(record)
            return record

    def set_state(self, record: JobRecord, state: JobState) -> JobRecord:
        record.state = state
        return self.save(record)

    def mark_interrupted_jobs_stalled(self) -> list[JobRecord]:
        terminal = {JobState.SUCCESS, JobState.FAILED, JobState.STALLED, JobState.READY_TO_TRANSMIT}
        interrupted: list[JobRecord] = []
        for job_path in self.jobs_dir.glob("*.json"):
            with self._lock:
                with job_path.open("r", encoding="utf-8") as job_file:
                    record = JobRecord.from_dict(json.load(job_file))
                if record.state not in terminal:
                    record.state = JobState.STALLED
                    record.error_code = "AGENT_RESTARTED"
                    record.error_message = "작업 중 에이전트가 재시작되었습니다. 서버에서 새 job_id로 재요청하세요."
                    self.save(record)
                    interrupted.append(record)
        return interrupted

    def purge_expired(self, retention_days: int) -> int:
        cutoff = datetime.now(UTC).timestamp() - retention_days * 24 * 60 * 60
        terminal = {JobState.SUCCESS, JobState.FAILED, JobState.STALLED, JobState.READY_TO_TRANSMIT}
        deleted = 0
        for job_path in self.jobs_dir.glob("*.json"):
            with self._lock:
                try:
                    with job_path.open("r", encoding="utf-8") as job_file:
                        record = JobRecord.from_dict(json.load(job_file))
                    updated = datetime.fromisoformat(record.updated_at).timestamp()
                except (OSError, ValueError, json.JSONDecodeError):
                    continue
                if record.state in terminal and updated < cutoff:
                    job_path.unlink(missing_ok=True)
                    deleted += 1
        return deleted

    def _expire_forms(self) -> None:
        now = time.monotonic()
        for key, (deadline, _) in list(self._forms.items()):
            if deadline <= now:
                del self._forms[key]

    def _write(self, record: JobRecord) -> None:
        target = self._path(record.job_id)
        temporary = target.with_suffix(".json.tmp")
        with temporary.open("w", encoding="utf-8", newline="\n") as job_file:
            data = record.to_dict()
            form = data["transmission"].pop("result_form_json", "")
            json.dump(data, job_file, ensure_ascii=False, indent=2)
            job_file.flush()
        temporary.replace(target)
        self._expire_forms()
        if form:
            self._forms[record.job_id] = (time.monotonic() + 15 * 60, form)
        else:
            self._forms.pop(record.job_id, None)
