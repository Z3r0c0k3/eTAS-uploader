from __future__ import annotations

import logging
import queue
import shutil
import threading
import time
from pathlib import Path

from .config import AgentConfig
from .dtr2txt import Dtr2TxtConverter
from .etas_client import EtasClientUploader
from .gnc import GncConverter
from .itr_archive import ItrArchivePreparer
from .job_store import JobStore
from .models import DeviceType, JobRecord, JobRequest, JobState, SubmitMode
from .paths import resolve_dtr_file, resolve_itr_archive_file, validate_job_id
from .ui import UiAutomationError, save_desktop_screenshot, terminate_processes


LOGGER = logging.getLogger(__name__)
MIN_SUCCESSFUL_TRANSMISSIONS = 10


class JobPipeline:
    """GUI 작업을 반드시 하나씩만 실행하는 단일 워커 큐."""

    def __init__(
        self,
        config: AgentConfig,
        *,
        converter: Dtr2TxtConverter | None = None,
        gnc_converter: GncConverter | None = None,
        uploader: EtasClientUploader | None = None,
        itr_preparer: ItrArchivePreparer | None = None,
        store: JobStore | None = None,
    ) -> None:
        self.config = config
        self.converter = converter or Dtr2TxtConverter(config)
        self.gnc_converter = gnc_converter or GncConverter(config)
        self.uploader = uploader or EtasClientUploader(config)
        self.itr_preparer = itr_preparer or ItrArchivePreparer(config)
        self.store = store or JobStore(config.state_dir / "jobs")
        self._queue: queue.Queue[JobRequest | None] = queue.Queue()
        self._thread = threading.Thread(target=self._worker, name="etas-gui-worker", daemon=True)
        self._started = False

    def start(self) -> None:
        if self._started:
            return
        interrupted = self.store.mark_interrupted_jobs_stalled()
        for record in interrupted:
            self._delete_work_directory(record.job_id)
            if bool(getattr(self.config, "delete_inputs_after_job", True)):
                self._delete_input(record.device_type, record.dtr_file_name)
        self._purge_stale_inputs()
        retention_days = int(getattr(self.config, "job_retention_days", 90))
        self.store.purge_expired(retention_days)
        screenshot_cutoff = time.time() - retention_days * 24 * 60 * 60
        for screenshot in (self.config.state_dir / "screenshots").glob("*-failed.png"):
            try:
                if screenshot.stat().st_mtime < screenshot_cutoff:
                    screenshot.unlink(missing_ok=True)
            except OSError:
                LOGGER.exception("보유기간이 지난 실패 화면 삭제 실패: %s", screenshot)
        self._thread.start()
        self._started = True

    def stop(self) -> None:
        if not self._started:
            return
        self._queue.put(None)
        self._thread.join(timeout=10)

    def _resolve_input(self, device_type: DeviceType, file_name: str) -> Path:
        gnc = device_type is DeviceType.GNC_2000
        if device_type is DeviceType.ITR_100L or (gnc and file_name.casefold().endswith(".tar.gz")):
            return resolve_itr_archive_file(self.config.itr_input_dir, file_name)
        return resolve_dtr_file(self.config.input_dir, file_name, gnc=gnc)

    def submit(self, request: JobRequest) -> tuple[JobRecord, bool]:
        validate_job_id(request.job_id)
        self._resolve_input(request.device_type, request.dtr_file_name)
        if not request.etas_user or not request.etas_password:
            raise ValueError("eTAS 계정 ID와 비밀번호가 필요합니다")
        record = JobRecord(
            job_id=request.job_id,
            dtr_file_name=request.dtr_file_name,
            mode=request.mode,
            device_type=request.device_type,
        )
        record, created = self.store.create(record)
        if created:
            self._queue.put(request)
        return record, created

    def get(self, job_id: str) -> JobRecord:
        return self.store.get(validate_job_id(job_id))

    def _worker(self) -> None:
        while True:
            try:
                request = self._queue.get(timeout=60 * 60)
            except queue.Empty:
                self._purge_stale_inputs()
                continue
            if request is None:
                return
            self._process(request)
            self._purge_stale_inputs()

    def _delete_input(self, device_type: DeviceType, file_name: str) -> None:
        try:
            source = self._resolve_input(device_type, file_name)
            source.unlink(missing_ok=True)
        except FileNotFoundError:
            pass
        except Exception:
            LOGGER.exception("중단된 작업의 Windows 입력 원본 삭제 실패: %s", file_name)

    def _delete_work_directory(self, job_id: str) -> None:
        try:
            root = (self.config.state_dir / "work").resolve()
            target = root / validate_job_id(job_id)
            if target.resolve() != target:
                raise ValueError("작업 폴더의 실제 경로가 다릅니다")
            shutil.rmtree(target)
        except FileNotFoundError:
            pass
        except Exception:
            LOGGER.exception("작업 종료 후 임시 변환파일 삭제 실패")

    def _purge_stale_inputs(self) -> None:
        retention_days = int(getattr(self.config, "input_retention_days", 7))
        cutoff = time.time() - retention_days * 24 * 60 * 60
        for root in (self.config.input_dir, self.config.itr_input_dir):
            try:
                candidates = tuple(root.iterdir())
            except FileNotFoundError:
                continue
            for candidate in candidates:
                name = candidate.name.casefold()
                if not candidate.is_file() or not (
                    name.endswith((".dtr", ".d20"))
                    or name.endswith(".tar.gz")
                    or name.endswith(".part")
                ):
                    continue
                try:
                    if candidate.stat().st_mtime < cutoff:
                        candidate.unlink(missing_ok=True)
                except OSError:
                    LOGGER.exception("보유기간이 지난 Windows 입력 원본 삭제 실패: %s", candidate)

    def _process(self, request: JobRequest) -> None:
        record = self.store.get(request.job_id)
        source: Path | None = None
        try:
            source = self._resolve_input(request.device_type, request.dtr_file_name)
            self.store.set_state(record, JobState.CONVERTING)
            if request.device_type is DeviceType.GNC_2000:
                conversion = self.gnc_converter.convert(
                    request.job_id, source, request.original_file_name
                )
            elif request.device_type is DeviceType.ITR_100L:
                conversion = self.itr_preparer.prepare(request.job_id, source)
            else:
                conversion = self.converter.convert(request.job_id, source)
            record.outputs = list(conversion.files)
            self.store.save(record)

            self.store.set_state(record, JobState.VALIDATING)

            def on_validation(summary) -> None:
                record.validation = summary
                record.state = (
                    JobState.TRANSMITTING
                    if request.mode is SubmitMode.TRANSMIT
                    else JobState.READY_TO_TRANSMIT
                )
                self.store.save(record)

            upload_result = self.uploader.upload(
                # 작업별 폴더에는 이번 변환 결과만 있으므로 파일 선택창에서
                # Ctrl+A를 사용해도 C:\\eTAS의 이전 작업 파일이 섞이지 않는다.
                files=[Path(item.staged_path) for item in conversion.files],
                username=request.etas_user,
                password=request.etas_password,
                transmit=request.mode is SubmitMode.TRANSMIT,
                on_validation=on_validation,
            )
            record.validation = upload_result.validation
            if upload_result.transmission is not None:
                record.transmission = upload_result.transmission
            if not upload_result.transmitted:
                record.state = JobState.READY_TO_TRANSMIT
            elif record.transmission.succeeded >= MIN_SUCCESSFUL_TRANSMISSIONS:
                record.state = JobState.SUCCESS
                record.error_code = ""
                record.error_message = ""
            else:
                record.state = JobState.FAILED
                record.error_code = "ETAS_TRANSMIT_INSUFFICIENT_SUCCESS"
                record.error_message = (
                    f"공단 전송 {record.transmission.total}건 중 "
                    f"{record.transmission.succeeded}건 완료, "
                    f"{record.transmission.failed}건 실패: "
                    f"성공 {MIN_SUCCESSFUL_TRANSMISSIONS}건 미만"
                )
            self.store.save(record)
        except Exception as error:
            LOGGER.exception("작업 %s 처리 실패", request.job_id)
            record.state = JobState.FAILED
            record.error_code = (
                error.code if isinstance(error, UiAutomationError) else type(error).__name__
            )
            record.error_message = str(error)
            self.store.save(record)
            save_desktop_screenshot(
                self.config.state_dir / "screenshots" / f"{request.job_id}-failed.png"
            )
        finally:
            eco = self.converter if request.device_type is DeviceType.ECO_DTG_1000 else None
            clear_converted_files = getattr(eco, "clear_converted_files", None)
            if clear_converted_files is not None:
                try:
                    # 업로드에는 작업별 격리 폴더의 복사본을 사용하므로 원본 변환
                    # 디렉터리는 각 GUI 창을 닫기 전에 안전하게 비울 수 있다.
                    clear_converted_files()
                except Exception:
                    LOGGER.exception("작업 종료 후 C:\\eTAS 변환파일 삭제 실패")
            for name, component in (
                ("eTASClient", self.uploader),
                ("DTR2Txt", eco),
            ):
                close = getattr(component, "close", None)
                if close is None:
                    continue
                try:
                    close()
                except Exception:
                    LOGGER.exception("작업 종료 후 %s 프로그램 종료 실패", name)
            if getattr(self.config, "capture_result_link", False) and request.mode is SubmitMode.TRANSMIT:
                try:
                    terminate_processes(names={"chrome.exe"})
                except Exception:
                    LOGGER.exception("작업 종료 후 Chrome 종료 실패")
            if source is not None and bool(getattr(self.config, "delete_inputs_after_job", True)):
                try:
                    source.unlink(missing_ok=True)
                except Exception:
                    LOGGER.exception("작업 종료 후 Windows 입력 원본 삭제 실패: %s", source)
            self._delete_work_directory(request.job_id)
